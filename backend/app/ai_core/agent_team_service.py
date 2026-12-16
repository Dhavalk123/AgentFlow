import asyncio
from dataclasses import dataclass
import inspect
import logging
import math
import re
import time
from typing import Any, Awaitable, Callable
import uuid
from .agent_service import (
    AgentModelStepFn,
    VerifyKbFn,
    _clean_text_preview,
    build_agent_system_instruction,
    run_agent,
)
from .builtin_tools import default_tool_registry
from .citations import SourceCitationTracker, parse_formal_citations, remap_agent_output
from .errors import AgentTeamServiceError, ServiceError, ToolRegistryError
from .knowledge_base_service import get_knowledge_base
from .tool_registry import ToolRegistry

logger = logging.getLogger(__name__)

MAX_TEAM_NAME_LENGTH = 120
MAX_TEAM_DESCRIPTION_LENGTH = 1_000
MAX_TEAM_AGENTS = 4
DEFAULT_TEAM_AGENT_STEPS = 3
MAX_TEAM_AGENT_STEPS = 5
MAX_TEAM_AGGREGATE_ITERATIONS = 20
MAX_TEAM_AGGREGATE_TOOL_CALLS = 15
DEFAULT_TEAM_DURATION_SECONDS = 180.0
MAX_TEAM_DURATION_SECONDS = 180.0
MAX_TEAM_TASK_LENGTH = 4_000
MAX_AGENT_NAME_LENGTH = 120
MAX_AGENT_ROLE_LENGTH = 200
MAX_AGENT_INSTRUCTIONS_LENGTH = 2_000
MAX_HANDOFF_CONTEXT_CHARS = 3_000
MAX_HANDOFF_ENTRY_CHARS = 900

_AGENT_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")
_SECRET_LEAK_RE = re.compile(
    r"(postgresql://\S+|postgres://\S+|AIza[0-9A-Za-z_-]+)", re.IGNORECASE
)
_ALLOWED_TEAM_KEYS = frozenset({"name", "description", "knowledgeBaseId", "agents"})
_ALLOWED_MEMBER_KEYS = frozenset(
    {"id", "name", "role", "instructions", "allowedTools", "maxSteps"}
)

AgentRunnerFn = Callable[..., Awaitable[dict[str, Any]]]


@dataclass(frozen=True)
class AgentTeamMemberSpec:
    """Validated configuration for one specialized sequential team member."""

    id: str
    name: str
    role: str
    instructions: str
    allowed_tools: tuple[str, ...]
    max_steps: int


@dataclass(frozen=True)
class AgentTeamDefinition:
    """Validated multi-agent team configuration."""

    name: str
    description: str
    knowledge_base_id: str | None
    agents: tuple[AgentTeamMemberSpec, ...]


@dataclass(frozen=True)
class AgentTeamValidationResult:
    """Result returned by validate_agent_team."""

    valid: bool
    definition: AgentTeamDefinition
    agent_count: int
    agent_ids: tuple[str, ...]
    warnings: tuple[str, ...] = ()


def _is_strict_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _sanitize_error(error: Exception) -> dict[str, str]:
    if isinstance(error, TimeoutError):
        return {
            "code": "TEAM_TIMEOUT",
            "message": "Agent team execution exceeded its deadline.",
        }
    if isinstance(error, ServiceError):
        safe_msg = _SECRET_LEAK_RE.sub("[REDACTED]", error.message)
        return {"code": error.code, "message": safe_msg}
    return {
        "code": "AGENT_TEAM_EXECUTION_ERROR",
        "message": "Agent team failed during execution.",
    }


def _validate_team_task(raw_task: Any) -> str:
    if not isinstance(raw_task, str) or not raw_task.strip():
        raise AgentTeamServiceError(
            'Parameter "task" must be a non-empty string.',
            400,
            "INVALID_AGENT_TEAM",
        )
    task = raw_task.strip()
    if len(task) > MAX_TEAM_TASK_LENGTH:
        raise AgentTeamServiceError(
            f'Parameter "task" exceeds maximum length of {MAX_TEAM_TASK_LENGTH} characters.',
            400,
            "INVALID_AGENT_TEAM",
        )
    return task


def validate_agent_team(
    raw_team: Any,
    *,
    registry: ToolRegistry | None = None,
) -> AgentTeamValidationResult:
    """Validates team metadata, agent definitions, permissions, limits, and KB scope."""
    if isinstance(raw_team, AgentTeamDefinition):
        return AgentTeamValidationResult(
            valid=True,
            definition=raw_team,
            agent_count=len(raw_team.agents),
            agent_ids=tuple(a.id for a in raw_team.agents),
        )

    if not isinstance(raw_team, dict):
        raise AgentTeamServiceError(
            "Agent team definition must be a JSON object.",
            400,
            "INVALID_AGENT_TEAM",
        )

    unknown_top = [k for k in raw_team if k not in _ALLOWED_TEAM_KEYS]
    if unknown_top:
        raise AgentTeamServiceError(
            f'Unsupported agent team property(s): {", ".join(unknown_top)}.',
            400,
            "INVALID_AGENT_TEAM",
        )

    raw_name = raw_team.get("name")
    if not isinstance(raw_name, str) or not raw_name.strip():
        raise AgentTeamServiceError(
            'Agent team "name" must be a non-empty string.',
            400,
            "INVALID_AGENT_TEAM",
        )
    name = raw_name.strip()
    if len(name) > MAX_TEAM_NAME_LENGTH:
        raise AgentTeamServiceError(
            f'Agent team "name" exceeds {MAX_TEAM_NAME_LENGTH} characters.',
            400,
            "INVALID_AGENT_TEAM",
        )

    raw_desc = raw_team.get("description", "")
    if raw_desc is None:
        description = ""
    elif isinstance(raw_desc, str):
        description = raw_desc.strip()
        if len(description) > MAX_TEAM_DESCRIPTION_LENGTH:
            raise AgentTeamServiceError(
                f'Agent team "description" exceeds {MAX_TEAM_DESCRIPTION_LENGTH} characters.',
                400,
                "INVALID_AGENT_TEAM",
            )
    else:
        raise AgentTeamServiceError(
            'Agent team "description" must be a string.',
            400,
            "INVALID_AGENT_TEAM",
        )

    raw_kb_id = raw_team.get("knowledgeBaseId")
    kb_uuid: str | None = None
    if raw_kb_id is not None:
        if not isinstance(raw_kb_id, str) or not raw_kb_id.strip():
            raise AgentTeamServiceError(
                'Agent team "knowledgeBaseId" must be a valid UUID string.',
                400,
                "INVALID_AGENT_TEAM",
            )
        try:
            kb_uuid = str(uuid.UUID(raw_kb_id.strip()))
        except ValueError as exc:
            raise AgentTeamServiceError(
                'Agent team "knowledgeBaseId" must be a valid UUID.',
                400,
                "INVALID_AGENT_TEAM",
            ) from exc

    raw_agents = raw_team.get("agents")
    if not isinstance(raw_agents, list) or len(raw_agents) == 0:
        raise AgentTeamServiceError(
            'Agent team "agents" must contain at least 1 agent definition.',
            400,
            "INVALID_AGENT_TEAM",
        )
    if len(raw_agents) > MAX_TEAM_AGENTS:
        raise AgentTeamServiceError(
            f"Agent team exceeds maximum limit of {MAX_TEAM_AGENTS} agents.",
            400,
            "TEAM_LIMIT_EXCEEDED",
        )

    active_registry = registry or default_tool_registry
    parsed_members: list[AgentTeamMemberSpec] = []
    seen_ids: set[str] = set()
    warnings: list[str] = []

    for idx, item in enumerate(raw_agents):
        if not isinstance(item, dict):
            raise AgentTeamServiceError(
                f"Agent definition at index {idx} must be an object.",
                400,
                "INVALID_AGENT_TEAM",
            )
        if "knowledgeBaseId" in item:
            raise AgentTeamServiceError(
                f'Agent at index {idx} cannot override team-level "knowledgeBaseId".',
                400,
                "INVALID_AGENT_TEAM",
            )
        unknown_m = [k for k in item if k not in _ALLOWED_MEMBER_KEYS]
        if unknown_m:
            raise AgentTeamServiceError(
                f'Unsupported property(s) on agent at index {idx}: {", ".join(unknown_m)}.',
                400,
                "INVALID_AGENT_TEAM",
            )

        raw_id = item.get("id")
        if not isinstance(raw_id, str) or not _AGENT_ID_RE.match(raw_id.strip()):
            raise AgentTeamServiceError(
                f'Invalid agent ID at index {idx}. Use 1-64 alphanumeric, "_" or "-" characters.',
                400,
                "INVALID_AGENT_TEAM",
            )
        agent_id = raw_id.strip()
        if agent_id in seen_ids:
            raise AgentTeamServiceError(
                f'Duplicate agent ID "{agent_id}" is not allowed in a team.',
                400,
                "DUPLICATE_AGENT_ID",
            )
        seen_ids.add(agent_id)

        raw_a_name = item.get("name")
        if not isinstance(raw_a_name, str) or not raw_a_name.strip():
            raise AgentTeamServiceError(
                f'Agent "{agent_id}" must define a non-empty string "name".',
                400,
                "INVALID_AGENT_TEAM",
            )
        a_name = raw_a_name.strip()
        if len(a_name) > MAX_AGENT_NAME_LENGTH:
            raise AgentTeamServiceError(
                f'Agent "{agent_id}" name exceeds {MAX_AGENT_NAME_LENGTH} characters.',
                400,
                "INVALID_AGENT_TEAM",
            )

        raw_role = item.get("role")
        if not isinstance(raw_role, str) or not raw_role.strip():
            raise AgentTeamServiceError(
                f'Agent "{agent_id}" must define a non-empty string "role".',
                400,
                "INVALID_AGENT_TEAM",
            )
        role = raw_role.strip()
        if len(role) > MAX_AGENT_ROLE_LENGTH:
            raise AgentTeamServiceError(
                f'Agent "{agent_id}" role exceeds {MAX_AGENT_ROLE_LENGTH} characters.',
                400,
                "INVALID_AGENT_TEAM",
            )

        raw_inst = item.get("instructions")
        if not isinstance(raw_inst, str) or not raw_inst.strip():
            raise AgentTeamServiceError(
                f'Agent "{agent_id}" must define non-empty "instructions".',
                400,
                "INVALID_AGENT_TEAM",
            )
        instructions = raw_inst.strip()
        if len(instructions) > MAX_AGENT_INSTRUCTIONS_LENGTH:
            raise AgentTeamServiceError(
                f'Agent "{agent_id}" instructions exceed {MAX_AGENT_INSTRUCTIONS_LENGTH} characters.',
                400,
                "INVALID_AGENT_TEAM",
            )

        raw_allowed = item.get("allowedTools", [])
        if raw_allowed is None:
            raw_allowed = []
        if not isinstance(raw_allowed, list):
            raise AgentTeamServiceError(
                f'Agent "{agent_id}" allowedTools must be a list of tool names.',
                400,
                "INVALID_AGENT_TEAM",
            )

        allowed_tools: list[str] = []
        seen_tools: set[str] = set()
        for t_idx, raw_tool in enumerate(raw_allowed):
            if not isinstance(raw_tool, str) or not raw_tool.strip():
                raise AgentTeamServiceError(
                    f'Agent "{agent_id}" allowedTools[{t_idx}] must be a non-empty tool name.',
                    400,
                    "INVALID_AGENT_TEAM",
                )
            t_name = raw_tool.strip()
            try:
                tool_def = active_registry.get(t_name)
            except ToolRegistryError as exc:
                raise AgentTeamServiceError(
                    f'Agent "{agent_id}" references unknown tool "{t_name}".',
                    400,
                    "UNKNOWN_TOOL",
                ) from exc
            if tool_def.requires_knowledge_base and kb_uuid is None:
                raise AgentTeamServiceError(
                    f'Agent "{agent_id}" tool "{t_name}" requires a team-level "knowledgeBaseId".',
                    400,
                    "KNOWLEDGE_BASE_SCOPE_REQUIRED",
                )
            if t_name not in seen_tools:
                seen_tools.add(t_name)
                allowed_tools.append(t_name)

        raw_steps = item.get("maxSteps", DEFAULT_TEAM_AGENT_STEPS)
        if raw_steps is None:
            raw_steps = DEFAULT_TEAM_AGENT_STEPS
        if (
            not _is_strict_int(raw_steps)
            or raw_steps < 1
            or raw_steps > MAX_TEAM_AGENT_STEPS
        ):
            raise AgentTeamServiceError(
                f'Agent "{agent_id}" maxSteps must be an integer between 1 and {MAX_TEAM_AGENT_STEPS}.',
                400,
                "INVALID_AGENT_TEAM",
            )

        parsed_members.append(
            AgentTeamMemberSpec(
                id=agent_id,
                name=a_name,
                role=role,
                instructions=instructions,
                allowed_tools=tuple(allowed_tools),
                max_steps=raw_steps,
            )
        )

    total_declared_steps = sum(m.max_steps for m in parsed_members)
    if total_declared_steps > MAX_TEAM_AGGREGATE_ITERATIONS:
        warnings.append(
            f"Declared member maxSteps sum ({total_declared_steps}) exceeds aggregate cap of {MAX_TEAM_AGGREGATE_ITERATIONS}."
        )

    definition = AgentTeamDefinition(
        name=name,
        description=description,
        knowledge_base_id=kb_uuid,
        agents=tuple(parsed_members),
    )
    return AgentTeamValidationResult(
        valid=True,
        definition=definition,
        agent_count=len(parsed_members),
        agent_ids=tuple(m.id for m in parsed_members),
        warnings=tuple(warnings),
    )


def _build_handoff_context(
    completed_results: list[dict[str, Any]],
    *,
    max_total_chars: int = MAX_HANDOFF_CONTEXT_CHARS,
    max_entry_chars: int = MAX_HANDOFF_ENTRY_CHARS,
) -> tuple[str | None, dict[str, Any] | None]:
    """Serializes bounded previous agent outputs for the next agent without mutating results."""
    if not completed_results:
        return None, None

    untruncated_sections: list[str] = []
    raw_sections: list[tuple[str, str]] = []
    entry_truncated = False
    for member in completed_results:
        agent_id = str(member["agentId"])
        agent_name = str(member["name"])
        agent_role = str(member["role"])
        raw_answer = _SECRET_LEAK_RE.sub("[REDACTED]", str(member.get("answer") or ""))
        refs = [str(r) for r in (member.get("sourceReferences") or [])]

        unbounded_body = _clean_text_preview(raw_answer, len(raw_answer) + 1)
        entry_body = _clean_text_preview(raw_answer, max_entry_chars)
        if len(unbounded_body) > max_entry_chars:
            entry_truncated = True

        ref_line = f"\nCited sources: {', '.join(refs)}" if refs else ""
        untruncated_sections.append(
            f"[{agent_name} ({agent_role}, id={agent_id})]\n{unbounded_body}{ref_line}"
        )
        section = f"[{agent_name} ({agent_role}, id={agent_id})]\n{entry_body}{ref_line}"
        raw_sections.append((agent_id, section))

    original_chars = len("\n\n".join(untruncated_sections))
    full_entry_bounded = "\n\n".join(sec for _, sec in raw_sections)
    entry_bounded_chars = len(full_entry_bounded)

    if entry_bounded_chars <= max_total_chars:
        return full_entry_bounded, {
            "truncated": entry_truncated,
            "entryTruncated": entry_truncated,
            "aggregateTruncated": False,
            "handoffCharacters": entry_bounded_chars,
            "entryBoundedCharacters": entry_bounded_chars,
            "originalCharacters": original_chars,
            "includedAgentIds": [aid for aid, _ in raw_sections],
        }

    # Prefer keeping the most recent agent outputs first within budget, while preserving order.
    footer_template = "\n\n[handoff truncated: originalCharacters={orig}, includedAgents={inc}/{tot}]"
    selected_rev: list[tuple[str, str]] = []
    used_len = 0
    reserve = len(footer_template.format(orig=original_chars, inc=len(raw_sections), tot=len(raw_sections)))

    for aid, sec in reversed(raw_sections):
        sep = 2 if selected_rev else 0
        if used_len + sep + len(sec) + reserve <= max_total_chars:
            selected_rev.append((aid, sec))
            used_len += sep + len(sec)
        elif not selected_rev:
            # Always keep a truncated preview of at least the immediately preceding agent.
            avail = max(40, max_total_chars - reserve)
            selected_rev.append((aid, _clean_text_preview(sec, avail)))
            break
        else:
            break

    selected = list(reversed(selected_rev))
    footer = footer_template.format(
        orig=original_chars, inc=len(selected), tot=len(raw_sections)
    )
    rendered = "\n\n".join(sec for _, sec in selected) + footer
    if len(rendered) > max_total_chars:
        rendered = _clean_text_preview(rendered, max_total_chars)

    return rendered, {
        "truncated": True,
        "entryTruncated": entry_truncated,
        "aggregateTruncated": True,
        "handoffCharacters": len(rendered),
        "entryBoundedCharacters": entry_bounded_chars,
        "originalCharacters": original_chars,
        "includedAgentIds": [aid for aid, _ in selected],
    }


async def _verified_kb_noop(_kb_id: str, **_kwargs: Any) -> dict[str, Any]:
    return {"verified": True}


async def run_agent_team(
    raw_team: Any,
    raw_task: Any,
    *,
    registry: ToolRegistry | None = None,
    model_step_fn: AgentModelStepFn | None = None,
    agent_runner: AgentRunnerFn | None = None,
    verify_kb_fn: VerifyKbFn | None = None,
    max_duration_seconds: float = DEFAULT_TEAM_DURATION_SECONDS,
    max_aggregate_iterations: int = MAX_TEAM_AGGREGATE_ITERATIONS,
    max_aggregate_tool_calls: int = MAX_TEAM_AGGREGATE_TOOL_CALLS,
    user_id: str | None = None,
) -> dict[str, Any]:
    """Executes a bounded sequential multi-agent team reusing agent_service and citations."""
    active_registry = registry or default_tool_registry
    validation = validate_agent_team(raw_team, registry=active_registry)
    team = validation.definition
    task = _validate_team_task(raw_task)

    if (
        isinstance(max_duration_seconds, bool)
        or not isinstance(max_duration_seconds, (int, float))
        or not math.isfinite(max_duration_seconds)
        or max_duration_seconds <= 0
        or max_duration_seconds > MAX_TEAM_DURATION_SECONDS
    ):
        raise AgentTeamServiceError(
            f"max_duration_seconds must be between 0 and {MAX_TEAM_DURATION_SECONDS}.",
            400,
            "INVALID_AGENT_TEAM",
        )
    if (
        not _is_strict_int(max_aggregate_iterations)
        or max_aggregate_iterations < 1
        or max_aggregate_iterations > MAX_TEAM_AGGREGATE_ITERATIONS
    ):
        raise AgentTeamServiceError(
            f"max_aggregate_iterations must be between 1 and {MAX_TEAM_AGGREGATE_ITERATIONS}.",
            400,
            "INVALID_AGENT_TEAM",
        )
    if (
        not _is_strict_int(max_aggregate_tool_calls)
        or max_aggregate_tool_calls < 0
        or max_aggregate_tool_calls > MAX_TEAM_AGGREGATE_TOOL_CALLS
    ):
        raise AgentTeamServiceError(
            f"max_aggregate_tool_calls must be between 0 and {MAX_TEAM_AGGREGATE_TOOL_CALLS}.",
            400,
            "INVALID_AGENT_TEAM",
        )

    started_at = time.monotonic()
    deadline = started_at + float(max_duration_seconds)

    team_tracker = SourceCitationTracker()
    agent_results: list[dict[str, Any]] = []
    total_steps_used = 0
    total_tool_calls_used = 0
    team_status = "completed"
    final_answer = ""
    team_error: dict[str, str] | None = None

    run_agent_fn = agent_runner or run_agent

    if team.knowledge_base_id is not None:
        kb_verifier = verify_kb_fn or get_knowledge_base
        if "user_id" in inspect.signature(kb_verifier).parameters:
            await kb_verifier(team.knowledge_base_id, user_id=user_id)
        else:
            await kb_verifier(team.knowledge_base_id)

    try:
        async with asyncio.timeout(float(max_duration_seconds)):
            for member in team.agents:
                remaining_s = deadline - time.monotonic()
                if remaining_s <= 0:
                    raise TimeoutError("Agent team execution deadline exceeded.")

                remaining_iterations = max_aggregate_iterations - total_steps_used
                if remaining_iterations <= 0:
                    team_status = "budget_exhausted"
                    team_error = {
                        "code": "TEAM_BUDGET_EXHAUSTED",
                        "message": (
                            f"Aggregate iteration budget of {max_aggregate_iterations} exhausted "
                            f'before agent "{member.id}".'
                        ),
                    }
                    break

                remaining_tool_calls = max(0, max_aggregate_tool_calls - total_tool_calls_used)
                effective_max_steps = min(member.max_steps, remaining_iterations)
                member_registry = active_registry.subset(member.allowed_tools)
                member_system = build_agent_system_instruction(
                    agent_name=member.name,
                    role=member.role,
                    instructions=member.instructions,
                )
                handoff_text, handoff_meta = _build_handoff_context(agent_results)

                agent_payload: dict[str, Any] = {
                    "task": task,
                    "maxSteps": effective_max_steps,
                }
                if team.knowledge_base_id is not None:
                    agent_payload["knowledgeBaseId"] = team.knowledge_base_id

                agent_started = time.monotonic()
                try:
                    if run_agent_fn is run_agent:
                        agent_res = await run_agent_fn(
                            agent_payload,
                            registry=member_registry,
                            model_step_fn=model_step_fn,
                            verify_kb_fn=_verified_kb_noop
                            if team.knowledge_base_id is not None
                            else None,
                            max_total_tool_calls=remaining_tool_calls,
                            max_duration_seconds=remaining_s,
                            system_instruction=member_system,
                            handoff_context=handoff_text,
                            source_tracker=team_tracker,
                            user_id=user_id,
                        )
                    else:
                        sig_params = inspect.signature(run_agent_fn).parameters
                        call_kwargs: dict[str, Any] = {}
                        optional_kwargs = {
                            "registry": member_registry,
                            "model_step_fn": model_step_fn,
                            "max_total_tool_calls": remaining_tool_calls,
                            "max_duration_seconds": remaining_s,
                            "system_instruction": member_system,
                            "handoff_context": handoff_text,
                            "source_tracker": team_tracker,
                            "user_id": user_id,
                        }
                        for k, v in optional_kwargs.items():
                            if k in sig_params:
                                call_kwargs[k] = v
                        if "source_tracker" in sig_params:
                            agent_res = await run_agent_fn(agent_payload, **call_kwargs)
                        else:
                            raw_agent_res = await run_agent_fn(agent_payload, **call_kwargs)
                            agent_res = remap_agent_output(raw_agent_res, team_tracker)
                except asyncio.CancelledError:
                    raise
                except TimeoutError:
                    raise
                except Exception as exc:
                    partial_exec = getattr(exc, "partial_execution", None)
                    safe_err = _sanitize_error(exc)
                    if isinstance(partial_exec, dict):
                        p_steps = int(partial_exec.get("stepsExecuted") or 0)
                        p_tools = int(partial_exec.get("totalToolCalls") or 0)
                        total_steps_used += p_steps
                        total_tool_calls_used += p_tools
                        member_entry = {
                            "agentId": member.id,
                            "name": member.name,
                            "role": member.role,
                            "status": str(partial_exec.get("status") or "failed"),
                            "model": partial_exec.get("model"),
                            "answer": "",
                            "allowedTools": list(member.allowed_tools),
                            "stepsExecuted": p_steps,
                            "totalToolCalls": p_tools,
                            "durationMs": int(
                                partial_exec.get("durationMs")
                                or max(0, int((time.monotonic() - agent_started) * 1000))
                            ),
                            "handoffMetadata": handoff_meta,
                            "sources": list(partial_exec.get("sources") or []),
                            "sourceReferences": [],
                            "trace": list(partial_exec.get("trace") or []),
                            "error": partial_exec.get("error") or safe_err,
                        }
                    else:
                        member_entry = {
                            "agentId": member.id,
                            "name": member.name,
                            "role": member.role,
                            "status": "failed",
                            "model": None,
                            "answer": "",
                            "allowedTools": list(member.allowed_tools),
                            "stepsExecuted": 0,
                            "totalToolCalls": 0,
                            "durationMs": max(0, int((time.monotonic() - agent_started) * 1000)),
                            "handoffMetadata": handoff_meta,
                            "sources": [],
                            "sourceReferences": [],
                            "trace": [],
                            "error": safe_err,
                        }
                    agent_results.append(member_entry)
                    team_status = "failed"
                    team_error = safe_err
                    break

                m_steps = int(agent_res.get("stepsExecuted") or 0)
                m_tools = int(agent_res.get("totalToolCalls") or 0)
                total_steps_used += m_steps
                total_tool_calls_used += m_tools

                m_status = str(agent_res.get("status") or "failed")
                m_error: dict[str, str] | None = None

                if m_status == "timed_out":
                    m_error = {
                        "code": "TEAM_TIMEOUT",
                        "message": f'Agent "{member.id}" exceeded the remaining execution deadline.',
                    }
                    team_status = "timed_out"
                    team_error = m_error
                elif m_status in ("max_steps_reached", "max_tool_calls_reached"):
                    reason = (
                        "tool-call budget"
                        if m_status == "max_tool_calls_reached"
                        else "step budget"
                    )
                    m_error = {
                        "code": "TEAM_BUDGET_EXHAUSTED",
                        "message": f'Agent "{member.id}" exhausted its {reason} before completing.',
                    }
                    team_status = "budget_exhausted"
                    team_error = m_error
                elif m_status != "completed":
                    m_error = {
                        "code": "AGENT_TEAM_EXECUTION_ERROR",
                        "message": f'Agent "{member.id}" ended with non-completed status "{m_status}".',
                    }
                    team_status = "failed"
                    team_error = m_error

                member_entry = {
                    "agentId": member.id,
                    "name": member.name,
                    "role": member.role,
                    "status": m_status,
                    "model": agent_res.get("model"),
                    "answer": str(agent_res.get("answer") or ""),
                    "allowedTools": list(member.allowed_tools),
                    "stepsExecuted": m_steps,
                    "totalToolCalls": m_tools,
                    "durationMs": int(
                        agent_res.get("durationMs")
                        or max(0, int((time.monotonic() - agent_started) * 1000))
                    ),
                    "handoffMetadata": handoff_meta,
                    "sources": list(agent_res.get("sources") or []),
                    "sourceReferences": list(agent_res.get("sourceReferences") or []),
                    "trace": list(agent_res.get("trace") or []),
                    "error": m_error,
                }
                agent_results.append(member_entry)

                if m_status != "completed":
                    break

            if team_status == "completed" and agent_results:
                final_answer = str(agent_results[-1].get("answer") or "")

    except TimeoutError:
        team_status = "timed_out"
        team_error = {
            "code": "TEAM_TIMEOUT",
            "message": f"Agent team execution exceeded deadline of {max_duration_seconds} seconds.",
        }

    if team_status == "completed" and team_tracker.has_sources:
        final_cited_order = parse_formal_citations(
            final_answer,
            team_tracker.valid_citation_ids,
            error_factory=lambda msg: AgentTeamServiceError(
                msg, 502, "INVALID_SOURCE_REFERENCE"
            ),
        )
        sources_list, source_refs = team_tracker.finalize(
            cited_ids_override=set(final_cited_order),
            cited_order=final_cited_order,
        )
    else:
        if team_status != "completed" and team_error is not None and not final_answer:
            final_answer = team_error["message"]
        sources_list, source_refs = team_tracker.finalize(
            cited_ids_override=set(),
            cited_order=[],
        )

    total_duration_ms = max(0, int((time.monotonic() - started_at) * 1000))
    return {
        "teamName": team.name,
        "status": team_status,
        "finalAnswer": final_answer,
        "knowledgeBaseId": team.knowledge_base_id,
        "agentResults": agent_results,
        "agentsExecuted": len(agent_results),
        "totalStepsExecuted": total_steps_used,
        "totalToolCalls": total_tool_calls_used,
        "durationMs": total_duration_ms,
        "sources": sources_list,
        "sourceReferences": source_refs,
        "error": team_error,
    }
