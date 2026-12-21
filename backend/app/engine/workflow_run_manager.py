import asyncio
from collections import deque
from dataclasses import dataclass
import inspect
import logging
from typing import Any
from psycopg_pool import AsyncConnectionPool
from ..ai_core.builtin_tools import default_tool_registry
from ..ai_core.errors import DatabaseServiceError, ServiceError, WorkflowServiceError
from ..ai_core.execution_history_service import recover_interrupted_executions
from ..ai_core.knowledge_base_service import get_knowledge_base
from ..ai_core.tool_registry import ToolRegistry
from ..config.env import get_settings
from .models import DEFAULT_RETRY_BACKOFF_SECONDS, DEFAULT_WORKFLOW_DURATION_SECONDS, MAX_WORKFLOW_DURATION_SECONDS
from .validator import validate_workflow
from .workflow_run_service import (
    PersistentWorkflowObserver,
    build_safe_input_metadata,
    create_workflow_run,
    finalize_workflow_run,
    recover_interrupted_runs,
    request_cancel_workflow_run,
)
from .workflow_service import (
    AgentRunnerFn,
    TeamRunnerFn,
    VerifyKbFn,
    _sanitize_error,
    _validate_inputs,
    run_workflow,
)

logger = logging.getLogger(__name__)

DEFAULT_MAX_CONCURRENT_RUNS = 2
DEFAULT_MAX_PENDING_RUNS = 20
DEFAULT_SHUTDOWN_GRACE_SECONDS = 5.0


@dataclass
class _PendingRunJob:
    run_id: str
    user_id: str
    raw_definition: dict[str, Any]
    raw_inputs: dict[str, Any]
    registry: ToolRegistry
    agent_runner: AgentRunnerFn | None
    team_runner: TeamRunnerFn | None
    verify_kb_fn: VerifyKbFn | None
    max_duration_seconds: float
    retry_backoff_seconds: float
    db_pool: AsyncConnectionPool | None


@dataclass
class _RunningRunHandle:
    run_id: str
    cancel_event: asyncio.Event
    shutdown_event: asyncio.Event
    execution_task: asyncio.Task[None] | None = None


class WorkflowRunManager:
    """Single-process bounded background workflow execution manager."""

    def __init__(
        self,
        *,
        max_concurrent: int = DEFAULT_MAX_CONCURRENT_RUNS,
        max_pending: int = DEFAULT_MAX_PENDING_RUNS,
        shutdown_grace_seconds: float = DEFAULT_SHUTDOWN_GRACE_SECONDS,
        db_pool: AsyncConnectionPool | None = None,
        registry: ToolRegistry | None = None,
        agent_runner: AgentRunnerFn | None = None,
        team_runner: TeamRunnerFn | None = None,
        verify_kb_fn: VerifyKbFn | None = None,
    ) -> None:
        if max_concurrent <= 0:
            raise ValueError("max_concurrent must be positive.")
        if max_pending <= 0:
            raise ValueError("max_pending must be positive.")

        self.max_concurrent = max_concurrent
        self.max_pending = max_pending
        self.shutdown_grace_seconds = shutdown_grace_seconds
        self._db_pool = db_pool
        self._registry = registry
        self._agent_runner = agent_runner
        self._team_runner = team_runner
        self._verify_kb_fn = verify_kb_fn

        self._loop: asyncio.AbstractEventLoop | None = None
        self._condition: asyncio.Condition | None = None
        self._pending_queue: deque[_PendingRunJob] = deque()
        self._running_jobs: dict[str, _RunningRunHandle] = {}
        self._worker_tasks: list[asyncio.Task[None]] = []
        self._reserved_slots = 0
        self._started = False
        self._shutting_down = False
        self._shutdown_event: asyncio.Event | None = None

    def _ensure_loop_state(self) -> asyncio.Condition:
        current_loop = asyncio.get_running_loop()
        if self._loop is not current_loop or self._condition is None:
            self._loop = current_loop
            self._condition = asyncio.Condition()
            self._pending_queue.clear()
            self._running_jobs.clear()
            self._worker_tasks.clear()
            self._reserved_slots = 0
            self._started = False
            self._shutting_down = False
            self._shutdown_event = asyncio.Event()
        assert self._condition is not None
        return self._condition

    def _on_worker_done(self, task: asyncio.Task[None]) -> None:
        if task.cancelled():
            return
        exc = task.exception()
        if exc is not None:
            logger.error(
                "[WorkflowRunManager] Background worker stopped unexpectedly: %s",
                type(exc).__name__,
            )

    def _ensure_workers_started(self) -> None:
        self._ensure_loop_state()
        if self._started or self._shutting_down:
            return
        self._started = True
        for idx in range(self.max_concurrent):
            worker = asyncio.create_task(
                self._worker_loop(),
                name=f"agentflow-workflow-worker-{idx}",
            )
            worker.add_done_callback(self._on_worker_done)
            self._worker_tasks.append(worker)

    async def startup(self) -> list[str]:
        """Recovers leftover interrupted runs and starts bounded worker tasks."""
        self._ensure_loop_state()
        self._shutting_down = False
        if self._shutdown_event is None:
            self._shutdown_event = asyncio.Event()
        else:
            self._shutdown_event.clear()

        recovered: list[str] = []
        if self._db_pool is not None or get_settings().database_url:
            try:
                recovered = await recover_interrupted_runs(db_pool=self._db_pool)
                if recovered:
                    logger.warning(
                        "[WorkflowRunManager] Marked %s interrupted workflow run(s) as SERVER_RESTARTED.",
                        len(recovered),
                    )
            except DatabaseServiceError as exc:
                if exc.code == "DATABASE_ERROR":
                    logger.warning(
                        "[WorkflowRunManager] Startup recovery skipped (%s) — verify migrations 001-006 are applied.",
                        exc.code,
                    )
                else:
                    logger.warning(
                        "[WorkflowRunManager] Startup recovery skipped (%s).",
                        exc.code,
                    )
            try:
                recovered_execs = await recover_interrupted_executions(db_pool=self._db_pool)
                if recovered_execs:
                    logger.warning(
                        "[ExecutionHistory] Marked %s interrupted execution(s) as SERVER_RESTARTED.",
                        len(recovered_execs),
                    )
            except DatabaseServiceError as exc:
                logger.warning(
                    "[ExecutionHistory] Startup recovery skipped (%s).",
                    exc.code,
                )

        self._ensure_workers_started()
        return recovered

    async def shutdown(self, grace_seconds: float | None = None) -> None:
        """Stops accepting new runs, waits briefly for active runs, and halts workers."""
        if self._loop is None or self._condition is None:
            return

        timeout_s = (
            self.shutdown_grace_seconds if grace_seconds is None else float(grace_seconds)
        )
        cond = self._condition
        async with cond:
            self._shutting_down = True
            if self._shutdown_event is not None:
                self._shutdown_event.set()
            queued_remaining = len(self._pending_queue)
            self._pending_queue.clear()
            cond.notify_all()

        active_exec_tasks = [
            handle.execution_task
            for handle in self._running_jobs.values()
            if handle.execution_task is not None and not handle.execution_task.done()
        ]
        if active_exec_tasks:
            done, pending = await asyncio.wait(
                active_exec_tasks, timeout=max(0.0, timeout_s)
            )
            for _ in done:
                pass
            if pending:
                for task in pending:
                    task.cancel()
                await asyncio.wait(pending, timeout=2.0)

        for worker in self._worker_tasks:
            if not worker.done():
                worker.cancel()
        if self._worker_tasks:
            await asyncio.gather(*self._worker_tasks, return_exceptions=True)

        if queued_remaining > 0 and (self._db_pool is not None or get_settings().database_url):
            try:
                await recover_interrupted_runs(
                    error_code="SERVER_RESTARTED",
                    error_message="Workflow execution was interrupted by server shutdown before starting.",
                    db_pool=self._db_pool,
                )
            except Exception:
                pass

        self._worker_tasks.clear()
        self._running_jobs.clear()
        self._reserved_slots = 0
        self._started = False
        self._condition = None
        self._loop = None

    async def submit_run(
        self,
        raw_definition: Any,
        raw_inputs: Any = None,
        *,
        user_id: str,
        registry: ToolRegistry | None = None,
        agent_runner: AgentRunnerFn | None = None,
        team_runner: TeamRunnerFn | None = None,
        verify_kb_fn: VerifyKbFn | None = None,
        max_duration_seconds: float = DEFAULT_WORKFLOW_DURATION_SECONDS,
        retry_backoff_seconds: float = DEFAULT_RETRY_BACKOFF_SECONDS,
        db_pool: AsyncConnectionPool | None = None,
    ) -> dict[str, Any]:
        """Validates workflow + inputs, persists queued run under user_id, and schedules execution."""
        if not isinstance(user_id, str) or not user_id.strip():
            raise WorkflowServiceError(
                "Authenticated user ownership is required.",
                401,
                "AUTHENTICATION_REQUIRED",
            )
        owner_uuid = user_id.strip()

        if (
            isinstance(max_duration_seconds, bool)
            or not isinstance(max_duration_seconds, (int, float))
            or max_duration_seconds <= 0
            or max_duration_seconds > MAX_WORKFLOW_DURATION_SECONDS
        ):
            raise WorkflowServiceError(
                f"max_duration_seconds must be between 0 and {MAX_WORKFLOW_DURATION_SECONDS}.",
                400,
                "INVALID_WORKFLOW",
            )

        cond = self._ensure_loop_state()
        if self._shutting_down:
            raise WorkflowServiceError(
                "Server is shutting down and cannot accept new workflow runs.",
                503,
                "WORKFLOW_MANAGER_SHUTTING_DOWN",
            )

        active_registry = registry or self._registry or default_tool_registry
        validation = validate_workflow(raw_definition, registry=active_registry)
        definition = validation.definition
        node_map = {n.id: n for n in definition.nodes}
        inputs = _validate_inputs(raw_inputs, node_map[definition.entry_node])

        active_verify_kb = verify_kb_fn or self._verify_kb_fn or get_knowledge_base
        if definition.knowledge_base_id is not None:
            if "user_id" in inspect.signature(active_verify_kb).parameters:
                await active_verify_kb(definition.knowledge_base_id, user_id=owner_uuid)
            else:
                await active_verify_kb(definition.knowledge_base_id)

        async with cond:
            if self._shutting_down:
                raise WorkflowServiceError(
                    "Server is shutting down and cannot accept new workflow runs.",
                    503,
                    "WORKFLOW_MANAGER_SHUTTING_DOWN",
                )
            if len(self._pending_queue) + self._reserved_slots >= self.max_pending:
                raise WorkflowServiceError(
                    f"Workflow execution queue is full (maximum {self.max_pending} pending runs). Please try again later.",
                    429,
                    "WORKFLOW_QUEUE_FULL",
                )
            self._reserved_slots += 1

        active_pool = db_pool or self._db_pool
        normalized_definition = (
            dict(raw_definition) if isinstance(raw_definition, dict) else {}
        )
        safe_input_meta = build_safe_input_metadata(inputs)

        try:
            submitted = await create_workflow_run(
                workflow_name=definition.name,
                workflow_definition=normalized_definition,
                knowledge_base_id=definition.knowledge_base_id,
                input_metadata=safe_input_meta,
                user_id=owner_uuid,
                db_pool=active_pool,
            )
        except Exception:
            async with cond:
                self._reserved_slots = max(0, self._reserved_slots - 1)
            raise

        job = _PendingRunJob(
            run_id=submitted["runId"],
            user_id=owner_uuid,
            raw_definition=normalized_definition,
            raw_inputs=inputs,
            registry=active_registry,
            agent_runner=agent_runner or self._agent_runner,
            team_runner=team_runner or self._team_runner,
            verify_kb_fn=active_verify_kb,
            max_duration_seconds=float(max_duration_seconds),
            retry_backoff_seconds=float(retry_backoff_seconds),
            db_pool=active_pool,
        )

        async with cond:
            self._reserved_slots = max(0, self._reserved_slots - 1)
            if self._shutting_down:
                await recover_interrupted_runs(db_pool=active_pool)
                raise WorkflowServiceError(
                    "Server is shutting down and cannot accept new workflow runs.",
                    503,
                    "WORKFLOW_MANAGER_SHUTTING_DOWN",
                )
            self._ensure_workers_started()
            self._pending_queue.append(job)
            cond.notify(1)

        # Yield once so an idle worker can claim the queued job before the next tight-loop submit.
        await asyncio.sleep(0)
        return submitted

    async def cancel_run(
        self,
        run_id: str,
        *,
        user_id: str,
        db_pool: AsyncConnectionPool | None = None,
    ) -> dict[str, Any]:
        """Requests atomic cancellation for a user-owned queued or running persistent run."""
        active_pool = db_pool or self._db_pool
        result, action = await request_cancel_workflow_run(
            run_id, user_id=user_id, db_pool=active_pool
        )
        target_id = result["runId"]

        if self._loop is asyncio.get_running_loop() and self._condition is not None:
            if action == "cancelled_queued":
                async with self._condition:
                    self._pending_queue = deque(
                        job for job in self._pending_queue if job.run_id != target_id
                    )
            elif action == "cancel_requested_running":
                handle = self._running_jobs.get(target_id)
                if handle is not None and not handle.cancel_event.is_set():
                    handle.cancel_event.set()
                    if handle.execution_task is not None and not handle.execution_task.done():
                        handle.execution_task.cancel()

        return result

    async def wait_until_idle(self, timeout: float = 5.0) -> None:
        """Waits until queued and active executions drain (primarily for tests)."""
        if self._loop is None or self._condition is None:
            return
        deadline = self._loop.time() + timeout
        async with self._condition:
            while self._pending_queue or self._running_jobs or self._reserved_slots > 0:
                remaining = deadline - self._loop.time()
                if remaining <= 0:
                    raise TimeoutError("Timed out waiting for workflow queue to drain.")
                await asyncio.wait_for(self._condition.wait(), timeout=remaining)

    async def _worker_loop(self) -> None:
        assert self._condition is not None
        assert self._shutdown_event is not None

        while True:
            job: _PendingRunJob | None = None
            async with self._condition:
                while not self._pending_queue and not self._shutting_down:
                    await self._condition.wait()
                if self._shutting_down:
                    return
                if self._pending_queue:
                    job = self._pending_queue.popleft()
                    handle = _RunningRunHandle(
                        run_id=job.run_id,
                        cancel_event=asyncio.Event(),
                        shutdown_event=self._shutdown_event,
                    )
                    exec_task = asyncio.create_task(
                        self._execute_job(job, handle),
                        name=f"agentflow-workflow-exec-{job.run_id}",
                    )
                    handle.execution_task = exec_task
                    self._running_jobs[job.run_id] = handle

            if job is not None:
                try:
                    await exec_task
                except asyncio.CancelledError:
                    pass
                finally:
                    async with self._condition:
                        self._running_jobs.pop(job.run_id, None)
                        self._condition.notify_all()

    async def _execute_job(
        self, job: _PendingRunJob, handle: _RunningRunHandle
    ) -> None:
        from .workflow_run_service import claim_queued_run

        claimed = await claim_queued_run(job.run_id, db_pool=job.db_pool)
        if claimed is None:
            return

        observer = PersistentWorkflowObserver(job.run_id, db_pool=job.db_pool)
        executed_nodes = 0
        duration_ms = 0
        sources: list[dict[str, Any]] = []
        source_refs: list[str] = []

        try:
            if handle.cancel_event.is_set():
                raise asyncio.CancelledError()

            result = await run_workflow(
                job.raw_definition,
                job.raw_inputs,
                registry=job.registry,
                agent_runner=job.agent_runner,
                team_runner=job.team_runner,
                verify_kb_fn=job.verify_kb_fn,
                max_duration_seconds=job.max_duration_seconds,
                retry_backoff_seconds=job.retry_backoff_seconds,
                observer=observer,
                cancel_event=handle.cancel_event,
                user_id=job.user_id,
            )
            executed_nodes = int(result.get("executedNodes") or 0)
            duration_ms = int(result.get("durationMs") or 0)
            sources = list(result.get("sources") or [])
            source_refs = list(result.get("sourceReferences") or [])

            await finalize_workflow_run(
                job.run_id,
                status=result["status"],
                final_output=result.get("finalOutput"),
                sources=sources,
                source_references=source_refs,
                error=result.get("error"),
                executed_nodes=executed_nodes,
                duration_ms=duration_ms,
                db_pool=job.db_pool,
            )
        except asyncio.CancelledError:
            if handle.shutdown_event.is_set():
                err_payload = {
                    "code": "SERVER_RESTARTED",
                    "message": "Workflow execution was interrupted by server shutdown.",
                }
                final_status = "failed"
            elif handle.cancel_event.is_set():
                err_payload = {
                    "code": "WORKFLOW_CANCELLED",
                    "message": "Workflow execution was cancelled.",
                }
                final_status = "cancelled"
            else:
                raise

            try:
                await finalize_workflow_run(
                    job.run_id,
                    status=final_status,
                    final_output=None,
                    sources=sources,
                    source_references=source_refs,
                    error=err_payload,
                    executed_nodes=executed_nodes,
                    duration_ms=duration_ms,
                    db_pool=job.db_pool,
                )
            except Exception as finalize_exc:
                logger.warning(
                    "[WorkflowRunManager] Failed to finalize interrupted run %s: %s",
                    job.run_id,
                    type(finalize_exc).__name__,
                )
        except Exception as exc:
            logger.error(
                "[WorkflowRunManager] Run %s failed with %s",
                job.run_id,
                type(exc).__name__,
            )
            if isinstance(exc, (ServiceError, TimeoutError)):
                err_payload = _sanitize_error(exc)
            else:
                err_payload = {
                    "code": "WORKFLOW_EXECUTION_ERROR",
                    "message": "Workflow execution failed unexpectedly.",
                }
            try:
                await finalize_workflow_run(
                    job.run_id,
                    status="failed",
                    final_output=None,
                    sources=sources,
                    source_references=source_refs,
                    error=err_payload,
                    executed_nodes=executed_nodes,
                    duration_ms=duration_ms,
                    db_pool=job.db_pool,
                )
            except Exception as finalize_exc:
                logger.error(
                    "[WorkflowRunManager] Failed to persist failure for run %s: %s",
                    job.run_id,
                    type(finalize_exc).__name__,
                )


workflow_run_manager = WorkflowRunManager()
