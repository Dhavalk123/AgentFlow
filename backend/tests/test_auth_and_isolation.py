import asyncio
from contextlib import asynccontextmanager
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import json
import math
from typing import Any
import uuid
from fastapi.testclient import TestClient
import jwt
import pytest
from app.ai_core.agent_service import AgentModelStepResult, run_agent
from app.ai_core.agent_team_service import run_agent_team
from app.ai_core.builtin_tools import create_default_tool_registry
from app.ai_core.document_service import DocumentInput
from app.ai_core.embedding_service import EmbeddingProviderInput
from app.ai_core.errors import (
    AuthServiceError,
    ExecutionHistoryServiceError,
    KnowledgeBaseServiceError,
    WorkflowServiceError,
)
from app.ai_core.execution_history_service import (
    get_execution_detail,
    get_execution_stats,
    list_executions,
    track_top_level_execution,
    ExecutionOutcome,
)
from app.ai_core.knowledge_base_service import (
    EMBEDDING_DIMENSIONS,
    ask_knowledge_base,
    create_knowledge_base,
    delete_knowledge_base,
    get_knowledge_base,
    ingest_document_to_knowledge_base,
    list_knowledge_base_documents,
    list_knowledge_bases,
    search_knowledge_base,
)
from app.ai_core.llm_service import LLMResponse
from app.auth.rate_limit import rate_limiter
from app.auth.security import (
    JWT_ALGORITHM,
    create_access_token,
    decode_access_token,
    hash_password,
    hash_refresh_token,
    verify_password,
)
from app.auth.service import (
    CSRF_COOKIE_NAME,
    CSRF_HEADER_NAME,
    REFRESH_COOKIE_NAME,
)
from app.config.env import get_settings, validate_security_settings
from app.engine.workflow_run_manager import WorkflowRunManager
from app.engine.workflow_run_service import (
    create_workflow_run,
    get_workflow_run,
    list_workflow_run_steps,
    list_workflow_runs,
    request_cancel_workflow_run,
)
from app.engine.workflow_service import run_workflow
from app.main import app, create_app

USER_A_ID = "11111111-1111-1111-1111-111111111111"
USER_B_ID = "22222222-2222-2222-2222-222222222222"


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _unit_vector(dim0: float, dim1: float = 0.0) -> list[float]:
    vec = [0.0] * EMBEDDING_DIMENSIONS
    norm = math.sqrt(dim0 * dim0 + dim1 * dim1) or 1.0
    vec[0] = dim0 / norm
    vec[1] = dim1 / norm
    return vec


class _FakeResult:
    def __init__(self, rows: list[dict[str, Any]] | None = None) -> None:
        self._rows = rows or []

    async def fetchone(self):
        return deepcopy(self._rows[0]) if self._rows else None

    async def fetchall(self):
        return deepcopy(self._rows)


class FakeAuthAndOwnershipPool:
    """In-memory PostgreSQL double covering auth, KB/docs/vectors, runs, and unified executions."""

    def __init__(self) -> None:
        self.users: dict[str, dict[str, Any]] = {}
        self.refresh_sessions: dict[str, dict[str, Any]] = {}
        self.knowledge_bases: dict[str, dict[str, Any]] = {}
        self.documents: dict[str, dict[str, Any]] = {}
        self.document_chunks: dict[str, dict[str, Any]] = {}
        self.workflow_runs: dict[str, dict[str, Any]] = {}
        self.workflow_run_steps: list[dict[str, Any]] = []
        self.execution_records: dict[str, dict[str, Any]] = {}
        self._tick = 0

    def _next_now(self) -> datetime:
        self._tick += 1
        return _utc_now() + timedelta(milliseconds=self._tick)

    @asynccontextmanager
    async def connection(self):
        yield _FakeAuthConnection(self)


class _FakeAuthConnection:
    def __init__(self, pool: FakeAuthAndOwnershipPool) -> None:
        self.pool = pool
        self._in_tx = False
        self._snapshot: dict[str, Any] | None = None

    @asynccontextmanager
    async def transaction(self):
        self._in_tx = True
        self._snapshot = deepcopy(
            {
                "users": self.pool.users,
                "refresh_sessions": self.pool.refresh_sessions,
                "knowledge_bases": self.pool.knowledge_bases,
                "documents": self.pool.documents,
                "document_chunks": self.pool.document_chunks,
                "workflow_runs": self.pool.workflow_runs,
                "workflow_run_steps": self.pool.workflow_run_steps,
                "execution_records": self.pool.execution_records,
            }
        )
        try:
            yield self
        except Exception:
            if self._snapshot is not None:
                self.pool.users = self._snapshot["users"]
                self.pool.refresh_sessions = self._snapshot["refresh_sessions"]
                self.pool.knowledge_bases = self._snapshot["knowledge_bases"]
                self.pool.documents = self._snapshot["documents"]
                self.pool.document_chunks = self._snapshot["document_chunks"]
                self.pool.workflow_runs = self._snapshot["workflow_runs"]
                self.pool.workflow_run_steps = self._snapshot["workflow_run_steps"]
                self.pool.execution_records = self._snapshot["execution_records"]
            raise
        finally:
            self._in_tx = False
            self._snapshot = None

    @asynccontextmanager
    async def cursor(self):
        yield self

    async def executemany(self, sql: str, params_seq: list[tuple[Any, ...]]):
        for params in params_seq:
            await self.execute(sql, params)

    async def execute(self, sql: str, params: tuple[Any, ...] = ()) -> _FakeResult:
        q = " ".join(sql.split())

        # --- USERS ---
        if q.startswith("INSERT INTO users "):
            name, email, pw_hash = params
            for u in self.pool.users.values():
                if u["email"].lower() == str(email).lower():
                    import psycopg

                    raise psycopg.errors.UniqueViolation(
                        "duplicate key value violates unique constraint users_email"
                    )
            now = self.pool._next_now()
            row = {
                "id": str(uuid.uuid4()),
                "name": name,
                "email": email,
                "password_hash": pw_hash,
                "status": "active",
                "created_at": now,
                "updated_at": now,
            }
            self.pool.users[row["id"]] = row
            return _FakeResult([row])

        if "FROM users" in q and "LOWER(email) = %s" in q:
            target = str(params[0]).lower()
            rows = [u for u in self.pool.users.values() if u["email"].lower() == target]
            return _FakeResult(rows[:1])

        if "FROM users" in q and "WHERE id = %s" in q:
            row = self.pool.users.get(str(params[0]))
            return _FakeResult([row] if row else [])

        if q.startswith("UPDATE users SET password_hash = %s"):
            pw_hash, uid = params
            if str(uid) in self.pool.users:
                self.pool.users[str(uid)]["password_hash"] = pw_hash
                self.pool.users[str(uid)]["updated_at"] = self.pool._next_now()
            return _FakeResult([])

        # --- REFRESH SESSIONS ---
        if q.startswith("INSERT INTO refresh_sessions "):
            sid, user_id, family_id, token_hash, ua, ip, expires_at = params
            now = self.pool._next_now()
            row = {
                "id": str(sid),
                "user_id": str(user_id),
                "token_hash": token_hash,
                "family_id": str(family_id),
                "expires_at": expires_at,
                "revoked_at": None,
                "replaced_by_session_id": None,
                "user_agent": ua,
                "ip_address": ip,
                "created_at": now,
            }
            self.pool.refresh_sessions[row["id"]] = row
            return _FakeResult([])

        if "FROM refresh_sessions rs JOIN users u ON u.id = rs.user_id WHERE rs.token_hash = %s" in q:
            token_hash = params[0]
            for s in self.pool.refresh_sessions.values():
                if s["token_hash"] == token_hash:
                    u = self.pool.users[s["user_id"]]
                    return _FakeResult(
                        [
                            {
                                "id": s["id"],
                                "user_id": s["user_id"],
                                "family_id": s["family_id"],
                                "expires_at": s["expires_at"],
                                "revoked_at": s["revoked_at"],
                                "name": u["name"],
                                "email": u["email"],
                                "user_status": u["status"],
                                "user_created_at": u["created_at"],
                                "user_updated_at": u["updated_at"],
                            }
                        ]
                    )
            return _FakeResult([])

        if q.startswith("UPDATE refresh_sessions SET revoked_at = NOW() WHERE family_id = %s"):
            family_id = str(params[0])
            now = self.pool._next_now()
            for s in self.pool.refresh_sessions.values():
                if s["family_id"] == family_id and s["revoked_at"] is None:
                    s["revoked_at"] = now
            return _FakeResult([])

        if q.startswith("UPDATE refresh_sessions SET revoked_at = NOW() WHERE id = %s"):
            sid = str(params[0])
            s = self.pool.refresh_sessions.get(sid)
            if s and s["revoked_at"] is None:
                s["revoked_at"] = self.pool._next_now()
            return _FakeResult([])

        if q.startswith("UPDATE refresh_sessions SET revoked_at = NOW(), replaced_by_session_id = %s WHERE id = %s"):
            next_sid, sid = str(params[0]), str(params[1])
            s = self.pool.refresh_sessions.get(sid)
            if s and s["revoked_at"] is None:
                s["revoked_at"] = self.pool._next_now()
                s["replaced_by_session_id"] = next_sid
                return _FakeResult([{"id": sid}])
            return _FakeResult([])

        if q.startswith("UPDATE refresh_sessions SET revoked_at = NOW() WHERE token_hash = %s"):
            token_hash = params[0]
            for s in self.pool.refresh_sessions.values():
                if s["token_hash"] == token_hash and s["revoked_at"] is None:
                    s["revoked_at"] = self.pool._next_now()
            return _FakeResult([])

        # --- KNOWLEDGE BASES & DOCUMENTS ---
        if q.startswith("INSERT INTO knowledge_bases "):
            user_id, name, desc = params
            now = self.pool._next_now()
            row = {
                "id": str(uuid.uuid4()),
                "user_id": str(user_id),
                "name": name,
                "description": desc,
                "created_at": now,
                "updated_at": now,
            }
            self.pool.knowledge_bases[row["id"]] = row
            return _FakeResult([row])

        if "FROM knowledge_bases kb" in q and "WHERE kb.id = %s AND kb.user_id = %s" in q:
            kb_id, user_id = str(params[0]), str(params[1])
            kb = self.pool.knowledge_bases.get(kb_id)
            if not kb or kb.get("user_id") != user_id:
                return _FakeResult([])
            docs = [d for d in self.pool.documents.values() if d["knowledge_base_id"] == kb_id]
            chunks = [c for c in self.pool.document_chunks.values() if c["knowledge_base_id"] == kb_id]
            return _FakeResult(
                [
                    {
                        **kb,
                        "document_count": len(docs),
                        "chunk_count": len(chunks),
                    }
                ]
            )

        if "FROM knowledge_bases kb" in q and "WHERE kb.user_id = %s" in q:
            user_id = str(params[0])
            rows = []
            for kb in self.pool.knowledge_bases.values():
                if kb.get("user_id") == user_id:
                    docs = [d for d in self.pool.documents.values() if d["knowledge_base_id"] == kb["id"]]
                    chunks = [c for c in self.pool.document_chunks.values() if c["knowledge_base_id"] == kb["id"]]
                    rows.append({**kb, "document_count": len(docs), "chunk_count": len(chunks)})
            rows.sort(key=lambda r: r["created_at"], reverse=True)
            return _FakeResult(rows)

        if "SELECT id FROM knowledge_bases WHERE id = %s AND user_id = %s" in q:
            kb_id, user_id = str(params[0]), str(params[1])
            kb = self.pool.knowledge_bases.get(kb_id)
            if kb and kb.get("user_id") == user_id:
                return _FakeResult([{"id": kb_id}])
            return _FakeResult([])

        if q.startswith("DELETE FROM knowledge_bases WHERE id = %s AND user_id = %s"):
            kb_id, user_id = str(params[0]), str(params[1])
            kb = self.pool.knowledge_bases.get(kb_id)
            if kb and kb.get("user_id") == user_id:
                self.pool.knowledge_bases.pop(kb_id, None)
                self.pool.documents = {k: d for k, d in self.pool.documents.items() if d["knowledge_base_id"] != kb_id}
                self.pool.document_chunks = {k: c for k, c in self.pool.document_chunks.items() if c["knowledge_base_id"] != kb_id}
                return _FakeResult([{"id": kb_id}])
            return _FakeResult([])

        if q.startswith("INSERT INTO documents "):
            kb_id, fname, ftype, fsize, pcount, ccount, wcount, chcount, meta_json = params
            now = self.pool._next_now()
            row = {
                "id": str(uuid.uuid4()),
                "knowledge_base_id": str(kb_id),
                "filename": fname,
                "file_type": ftype,
                "file_size": fsize,
                "page_count": pcount,
                "character_count": ccount,
                "word_count": wcount,
                "chunk_count": chcount,
                "metadata": json.loads(meta_json) if isinstance(meta_json, str) else meta_json,
                "created_at": now,
            }
            self.pool.documents[row["id"]] = row
            return _FakeResult([row])

        if q.startswith("INSERT INTO document_chunks "):
            kb_id, doc_id, cidx, text, schar, echar, ccount, emb_model, emb_str, meta_json = params
            now = self.pool._next_now()
            cid = str(uuid.uuid4())
            self.pool.document_chunks[cid] = {
                "id": cid,
                "document_id": str(doc_id),
                "knowledge_base_id": str(kb_id),
                "chunk_index": cidx,
                "content": text,
                "start_index": schar,
                "end_index": echar,
                "character_count": ccount,
                "embedding": json.loads(emb_str),
                "embedding_model": emb_model,
                "metadata": json.loads(meta_json) if isinstance(meta_json, str) else meta_json,
                "created_at": now,
            }
            return _FakeResult([])

        if q.startswith("SELECT DISTINCT dc.embedding_model FROM document_chunks"):
            kb_id, user_id = str(params[0]), str(params[1])
            kb = self.pool.knowledge_bases.get(kb_id)
            if not kb or kb.get("user_id") != user_id:
                return _FakeResult([])
            models = sorted(
                {c["embedding_model"] for c in self.pool.document_chunks.values() if c["knowledge_base_id"] == kb_id}
            )
            return _FakeResult([{"embedding_model": m} for m in models])

        if "FROM documents d JOIN knowledge_bases kb ON kb.id = d.knowledge_base_id" in q:
            kb_id, user_id = str(params[0]), str(params[1])
            kb = self.pool.knowledge_bases.get(kb_id)
            if not kb or kb.get("user_id") != user_id:
                return _FakeResult([])
            docs = [d for d in self.pool.documents.values() if d["knowledge_base_id"] == kb_id]
            docs.sort(key=lambda d: d["created_at"], reverse=True)
            return _FakeResult(docs)

        if "DELETE FROM documents d USING knowledge_bases kb" in q:
            doc_id, kb_id, user_id = str(params[0]), str(params[1]), str(params[2])
            kb = self.pool.knowledge_bases.get(kb_id)
            doc = self.pool.documents.get(doc_id)
            if kb and kb.get("user_id") == user_id and doc and doc["knowledge_base_id"] == kb_id:
                self.pool.documents.pop(doc_id, None)
                self.pool.document_chunks = {k: c for k, c in self.pool.document_chunks.items() if c["document_id"] != doc_id}
                return _FakeResult([{"id": doc_id}])
            return _FakeResult([])

        if q.startswith("UPDATE knowledge_bases SET updated_at = NOW() WHERE id = %s"):
            kb_id = str(params[0])
            if kb_id in self.pool.knowledge_bases:
                self.pool.knowledge_bases[kb_id]["updated_at"] = self.pool._next_now()
            return _FakeResult([])

        if "FROM document_chunks dc JOIN documents d ON d.id = dc.document_id JOIN knowledge_bases kb ON kb.id = dc.knowledge_base_id" in q:
            q_vec_literal = params[0]
            kb_id = str(params[1])
            user_id = str(params[2])
            emb_model = str(params[3])
            q_vec = json.loads(q_vec_literal)
            kb = self.pool.knowledge_bases.get(kb_id)
            if not kb or kb.get("user_id") != user_id:
                return _FakeResult([])
            scored = []
            for c in self.pool.document_chunks.values():
                if c["knowledge_base_id"] != kb_id or c["embedding_model"] != emb_model:
                    continue
                v = c["embedding"]
                dot = sum(a * b for a, b in zip(q_vec, v))
                na = math.sqrt(sum(a * a for a in q_vec))
                nb = math.sqrt(sum(b * b for b in v))
                score = dot / (na * nb) if na and nb else 0.0
                doc = self.pool.documents[c["document_id"]]
                scored.append(
                    {
                        "chunk_id": c["id"],
                        "document_id": c["document_id"],
                        "filename": doc["filename"],
                        "chunk_index": c["chunk_index"],
                        "content": c["content"],
                        "start_index": c["start_index"],
                        "end_index": c["end_index"],
                        "character_count": c["character_count"],
                        "metadata": c["metadata"],
                        "similarity": score,
                    }
                )
            limit = int(params[-1])
            if len(params) == 8:
                min_score = float(params[5])
                scored = [s for s in scored if s["similarity"] >= min_score]
            scored.sort(key=lambda r: (-r["similarity"], r["chunk_index"], r["document_id"]))
            return _FakeResult(scored[:limit])

        # --- WORKFLOW RUNS ---
        if q.startswith("INSERT INTO workflow_runs "):
            user_id, wf_name, def_json, kb_id, input_json = params
            now = self.pool._next_now()
            row = {
                "id": str(uuid.uuid4()),
                "workflow_name": wf_name,
                "workflow_definition": json.loads(def_json),
                "knowledge_base_id": str(kb_id) if kb_id else None,
                "user_id": str(user_id),
                "status": "queued",
                "input_metadata": json.loads(input_json),
                "final_output": None,
                "sources": [],
                "source_references": [],
                "error": None,
                "executed_nodes": 0,
                "current_node_id": None,
                "queue_wait_ms": None,
                "duration_ms": None,
                "cancel_requested_at": None,
                "created_at": now,
                "started_at": None,
                "completed_at": None,
            }
            self.pool.workflow_runs[row["id"]] = row
            return _FakeResult([row])

        if "UPDATE workflow_runs SET status = 'running'" in q:
            run_id = str(params[0])
            r = self.pool.workflow_runs.get(run_id)
            if r and r["status"] == "queued":
                r["status"] = "running"
                r["started_at"] = self.pool._next_now()
                r["queue_wait_ms"] = 1
                return _FakeResult([r])
            return _FakeResult([])

        if q.startswith("UPDATE workflow_runs SET status = %s,"):
            status, out_json, srcs_json, refs_json, err_json, count, dur, run_id = params
            r = self.pool.workflow_runs.get(str(run_id))
            if r and r["status"] in {"queued", "running"}:
                r["status"] = status
                r["final_output"] = json.loads(out_json) if out_json is not None else None
                r["sources"] = json.loads(srcs_json)
                r["source_references"] = json.loads(refs_json)
                r["error"] = json.loads(err_json) if err_json is not None else None
                r["executed_nodes"] = max(int(r.get("executed_nodes", 0)), int(count))
                r["current_node_id"] = None
                r["duration_ms"] = dur
                r["completed_at"] = self.pool._next_now()
                return _FakeResult([r])
            return _FakeResult([])

        if "FROM workflow_runs WHERE id = %s AND user_id = %s" in q:
            run_id, user_id = str(params[0]), str(params[1])
            r = self.pool.workflow_runs.get(run_id)
            return _FakeResult([r] if r and r.get("user_id") == user_id else [])

        if "FROM workflow_runs WHERE id = %s" in q:
            r = self.pool.workflow_runs.get(str(params[0]))
            return _FakeResult([r] if r else [])

        if "SELECT COUNT(*) AS total FROM workflow_runs WHERE" in q:
            user_id = str(params[0])
            rows = [r for r in self.pool.workflow_runs.values() if r.get("user_id") == user_id]
            if "status = %s" in q:
                rows = [r for r in rows if r["status"] == str(params[1])]
            return _FakeResult([{"total": len(rows)}])

        if "FROM workflow_runs WHERE" in q and "ORDER BY created_at DESC" in q:
            user_id = str(params[0])
            limit = int(params[-2])
            offset = int(params[-1])
            rows = [r for r in self.pool.workflow_runs.values() if r.get("user_id") == user_id]
            if "status = %s" in q:
                st = str(params[1])
                rows = [r for r in rows if r["status"] == st]
            rows.sort(key=lambda r: (r["created_at"], r["id"]), reverse=True)
            return _FakeResult(rows[offset : offset + limit])

        if q.startswith("UPDATE workflow_runs SET status = 'cancelled'") and "AND user_id = %s" in q:
            err_json, run_id, user_id = params[0], str(params[1]), str(params[2])
            r = self.pool.workflow_runs.get(run_id)
            if r and r.get("user_id") == user_id and r["status"] == "queued":
                now = self.pool._next_now()
                r["status"] = "cancelled"
                r["error"] = json.loads(err_json) if isinstance(err_json, str) else err_json
                r["cancel_requested_at"] = now
                r["completed_at"] = now
                r["duration_ms"] = 0
                return _FakeResult([r])
            return _FakeResult([])

        if q.startswith("UPDATE workflow_runs SET status = 'failed', current_node_id = NULL"):
            return _FakeResult([])

        if q.startswith("UPDATE workflow_runs SET cancel_requested_at = COALESCE(cancel_requested_at, NOW())") and "AND user_id = %s" in q:
            run_id, user_id = str(params[0]), str(params[1])
            r = self.pool.workflow_runs.get(run_id)
            if r and r.get("user_id") == user_id and r["status"] == "running":
                r["cancel_requested_at"] = r["cancel_requested_at"] or self.pool._next_now()
                return _FakeResult([r])
            return _FakeResult([])

        if "FROM workflow_run_steps WHERE run_id = %s" in q:
            run_id = str(params[0])
            steps = [s for s in self.pool.workflow_run_steps if s["run_id"] == run_id]
            return _FakeResult(steps)

        if q.startswith("INSERT INTO workflow_run_steps "):
            sid, run_id, nid, ntype, seq, in_json = params
            step = {
                "id": str(sid),
                "run_id": str(run_id),
                "node_id": nid,
                "node_type": ntype,
                "execution_sequence": seq,
                "status": "running",
                "attempt_count": 0,
                "input_summary": json.loads(in_json) if in_json else None,
                "output_summary": None,
                "error": None,
                "duration_ms": None,
                "started_at": self.pool._next_now(),
                "completed_at": None,
            }
            self.pool.workflow_run_steps.append(step)
            return _FakeResult([step])

        if q.startswith("UPDATE workflow_run_steps SET attempt_count = %s"):
            cnt, run_id, nid = params
            for s in self.pool.workflow_run_steps:
                if s["run_id"] == str(run_id) and s["node_id"] == nid:
                    s["attempt_count"] = cnt
            return _FakeResult([])

        if q.startswith("UPDATE workflow_run_steps SET status = %s,"):
            st, out_json, err_json, dur, run_id, nid = params
            for s in self.pool.workflow_run_steps:
                if s["run_id"] == str(run_id) and s["node_id"] == nid:
                    s["status"] = st
                    s["output_summary"] = json.loads(out_json) if out_json else None
                    s["error"] = json.loads(err_json) if err_json else None
                    s["duration_ms"] = dur
                    s["completed_at"] = self.pool._next_now()
                    return _FakeResult([s])
            return _FakeResult([])

        # --- EXECUTION RECORDS ---
        if q.startswith("INSERT INTO execution_records "):
            uid, etype, opname, kb_id, wf_run_id, in_json = params
            now = self.pool._next_now()
            eid = str(uuid.uuid4())
            rec = {
                "id": eid,
                "execution_type": etype,
                "operation_name": opname,
                "user_id": str(uid) if uid else None,
                "status": "running",
                "model": None,
                "knowledge_base_id": str(kb_id) if kb_id else None,
                "workflow_run_id": str(wf_run_id) if wf_run_id else None,
                "input_metadata": json.loads(in_json),
                "output_preview": None,
                "error": None,
                "metrics": {},
                "created_at": now,
                "started_at": now,
                "completed_at": None,
                "duration_ms": None,
            }
            self.pool.execution_records[eid] = rec
            return _FakeResult([{"id": eid}])

        if q.startswith("UPDATE execution_records SET status = 'failed'") and "WHERE status IN ('queued', 'running')" in q:
            return _FakeResult([])

        if q.startswith("UPDATE execution_records SET status = %s,"):
            st, model, out_preview, metrics_json, err_json, dur, eid = params
            rec = self.pool.execution_records.get(str(eid))
            if rec:
                rec["status"] = st
                rec["model"] = model
                rec["output_preview"] = out_preview
                rec["metrics"] = json.loads(metrics_json) if metrics_json is not None else {}
                rec["error"] = json.loads(err_json) if err_json is not None else None
                rec["duration_ms"] = dur
                rec["completed_at"] = self.pool._next_now()
                return _FakeResult([rec])
            return _FakeResult([])

        if "WITH unified_executions AS (" in q:
            # Build unified set across execution_records and workflow_runs
            unified: list[dict[str, Any]] = []
            for rec in self.pool.execution_records.values():
                unified.append(
                    {
                        "id": rec["id"],
                        "execution_type": rec["execution_type"],
                        "operation_name": rec["operation_name"],
                        "status": rec["status"],
                        "model": rec["model"],
                        "user_id": rec.get("user_id"),
                        "knowledge_base_id": rec["knowledge_base_id"],
                        "workflow_run_id": None,
                        "input_metadata": rec["input_metadata"],
                        "output_preview": rec["output_preview"],
                        "error": rec["error"],
                        "metrics": rec["metrics"],
                        "created_at": rec["created_at"],
                        "started_at": rec["started_at"],
                        "completed_at": rec["completed_at"],
                        "duration_ms": rec["duration_ms"],
                    }
                )
            for run in self.pool.workflow_runs.values():
                unified.append(
                    {
                        "id": run["id"],
                        "execution_type": "workflow",
                        "operation_name": run["workflow_name"],
                        "status": run["status"],
                        "model": None,
                        "user_id": run.get("user_id"),
                        "knowledge_base_id": run["knowledge_base_id"],
                        "workflow_run_id": run["id"],
                        "input_metadata": run["input_metadata"],
                        "output_preview": {"finalOutputKeys": list(run["final_output"].keys())} if isinstance(run["final_output"], dict) else None,
                        "error": run["error"],
                        "metrics": {"executedNodeCount": run.get("executed_nodes", 0)},
                        "created_at": run["created_at"],
                        "started_at": run["started_at"],
                        "completed_at": run["completed_at"],
                        "duration_ms": run["duration_ms"],
                    }
                )

            if "WHERE id = %s AND user_id = %s" in q:
                eid, uid = str(params[0]), str(params[1])
                rows = [r for r in unified if r["id"] == eid and r.get("user_id") == uid]
                return _FakeResult(rows[:1])

            uid = str(params[0])
            filtered = [r for r in unified if r.get("user_id") == uid]
            # Parse optional filters cleanly
            param_idx = 1
            if "knowledge_base_id = %s" in q:
                kb_filter = str(params[param_idx])
                param_idx += 1
                filtered = [r for r in filtered if r["knowledge_base_id"] == kb_filter]
            if "execution_type = %s" in q:
                type_filter = str(params[param_idx])
                param_idx += 1
                filtered = [r for r in filtered if r["execution_type"] == type_filter]

            if "SELECT COUNT(*) AS total FROM unified_executions" in q:
                return _FakeResult([{"total": len(filtered)}])

            if "SELECT execution_type, COUNT(*) AS cnt" in q:
                by_type: dict[str, int] = {}
                for r in filtered:
                    by_type[r["execution_type"]] = by_type.get(r["execution_type"], 0) + 1
                return _FakeResult([{"execution_type": k, "cnt": v} for k, v in sorted(by_type.items())])

            if "SELECT status, COUNT(*) AS cnt" in q:
                by_status: dict[str, int] = {}
                for r in filtered:
                    by_status[r["status"]] = by_status.get(r["status"], 0) + 1
                return _FakeResult([{"status": k, "cnt": v} for k, v in sorted(by_status.items())])

            if "COUNT(*) AS total_executions" in q:
                durs = [r["duration_ms"] for r in filtered if r["duration_ms"] is not None]
                return _FakeResult(
                    [
                        {
                            "total_executions": len(filtered),
                            "successful_executions": sum(1 for r in filtered if r["status"] == "completed"),
                            "failed_executions": sum(
                                1 for r in filtered if r["status"] in {"failed", "timed_out", "budget_exhausted"}
                            ),
                            "cancelled_executions": sum(1 for r in filtered if r["status"] == "cancelled"),
                            "in_progress_executions": sum(
                                1 for r in filtered if r["status"] in {"queued", "running"}
                            ),
                            "average_duration_ms": (sum(durs) / len(durs)) if durs else None,
                        }
                    ]
                )

            if "ORDER BY created_at DESC" in q:
                filtered.sort(key=lambda r: r["created_at"], reverse=True)
                limit = int(params[-2])
                offset = int(params[-1])
                return _FakeResult(filtered[offset : offset + limit])

        raise AssertionError(f"Unhandled SQL query in FakeAuthAndOwnershipPool: {q}")


@pytest.fixture
def fake_pool(monkeypatch: pytest.MonkeyPatch) -> FakeAuthAndOwnershipPool:
    pool = FakeAuthAndOwnershipPool()
    monkeypatch.setenv("JWT_SECRET", "test-only-very-strong-signing-secret-0123456789")
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("RATE_LIMIT_ENABLED", "false")

    async def _fake_get_db_pool():
        return pool

    monkeypatch.setattr("app.db.pool._pool", pool)
    monkeypatch.setattr("app.db.pool.get_db_pool", _fake_get_db_pool)
    rate_limiter.reset()
    return pool


@pytest.fixture
def auth_client(fake_pool: FakeAuthAndOwnershipPool) -> TestClient:
    return TestClient(app)


def _register_and_headers(
    client: TestClient, *, name: str, email: str, password: str = "StrongPass123!"
) -> tuple[dict[str, Any], dict[str, str], dict[str, str]]:
    res = client.post(
        "/api/auth/register",
        json={"name": name, "email": email, "password": password},
    )
    assert res.status_code == 201, res.text
    body = res.json()
    headers = {"Authorization": f"Bearer {body['accessToken']}"}
    return body, headers, dict(res.cookies)


# ---------------------------------------------------------------------------
# 1. Authentication lifecycle, JWT verification, refresh rotation, CSRF
# ---------------------------------------------------------------------------


def test_argon2id_hashing_and_jwt_validation(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("JWT_SECRET", "unit-test-strong-secret-key-at-least-32-chars")
    hashed = hash_password("MySecurePass123!")
    assert hashed.startswith("$argon2id$")
    assert verify_password("MySecurePass123!", hashed) is True
    assert verify_password("WrongPass123!", hashed) is False

    token, expires_in = create_access_token(USER_A_ID)
    assert expires_in == 900
    claims = decode_access_token(token)
    assert claims["sub"] == USER_A_ID
    assert claims["type"] == "access"

    # Expired token rejected
    cfg = get_settings()
    expired = jwt.encode(
        {
            "sub": USER_A_ID,
            "iat": 1000,
            "exp": 1001,
            "iss": cfg.jwt_issuer,
            "aud": cfg.jwt_audience,
            "type": "access",
            "jti": str(uuid.uuid4()),
        },
        cfg.jwt_secret,
        algorithm=JWT_ALGORITHM,
    )
    with pytest.raises(AuthServiceError) as exc_exp:
        decode_access_token(expired)
    assert exc_exp.value.code == "TOKEN_EXPIRED"

    # Wrong token purpose rejected
    wrong_type = jwt.encode(
        {
            "sub": USER_A_ID,
            "iat": int(_utc_now().timestamp()),
            "exp": int((_utc_now() + timedelta(minutes=10)).timestamp()),
            "iss": cfg.jwt_issuer,
            "aud": cfg.jwt_audience,
            "type": "refresh",
            "jti": str(uuid.uuid4()),
        },
        cfg.jwt_secret,
        algorithm=JWT_ALGORITHM,
    )
    with pytest.raises(AuthServiceError) as exc_purpose:
        decode_access_token(wrong_type)
    assert exc_purpose.value.code == "INVALID_TOKEN_PURPOSE"

    # Bad signature rejected
    bad_sig = jwt.encode(
        claims,
        "completely-wrong-signing-secret-that-must-fail-verification",
        algorithm=JWT_ALGORITHM,
    )
    with pytest.raises(AuthServiceError) as exc_sig:
        decode_access_token(bad_sig)
    assert exc_sig.value.code == "INVALID_TOKEN"


def test_register_login_me_refresh_rotation_replay_and_logout(
    auth_client: TestClient,
    fake_pool: FakeAuthAndOwnershipPool,
) -> None:
    # Weak password rejected cleanly without crashing
    weak = auth_client.post(
        "/api/auth/register",
        json={"name": "Alice", "email": "alice@example.com", "password": "short"},
    )
    assert weak.status_code == 400
    assert weak.json()["code"] == "INVALID_AUTH_INPUT"

    invalid_email = auth_client.post(
        "/api/auth/register",
        json={"name": "Alice", "email": "not-an-email", "password": "StrongPassword123!"},
    )
    assert invalid_email.status_code == 400
    assert invalid_email.json()["code"] == "INVALID_AUTH_INPUT"

    # Register succeeds -> 201 + cookies with strict flags
    reg = auth_client.post(
        "/api/auth/register",
        json={"name": "Alice Doe", "email": "  ALICE@Example.com ", "password": "StrongPassword123!"},
    )
    assert reg.status_code == 201
    reg_body = reg.json()
    assert reg_body["user"]["email"] == "alice@example.com"
    assert reg_body["tokenType"] == "bearer"
    assert "passwordHash" not in reg_body["user"]
    assert "password_hash" not in reg_body["user"]

    # Check cookie flags in Set-Cookie headers
    set_cookies = reg.headers.get_list("set-cookie")
    refresh_cookie_hdr = next(h for h in set_cookies if f"{REFRESH_COOKIE_NAME}=" in h)
    csrf_cookie_hdr = next(h for h in set_cookies if f"{CSRF_COOKIE_NAME}=" in h)
    assert "httponly" in refresh_cookie_hdr.lower()
    assert "path=/api/auth" in refresh_cookie_hdr.lower()
    assert "samesite=lax" in refresh_cookie_hdr.lower()
    assert "httponly" not in csrf_cookie_hdr.lower()
    assert "path=/" in csrf_cookie_hdr.lower()

    # Security response headers present on /api/auth/*
    assert reg.headers.get("x-content-type-options") == "nosniff"
    assert reg.headers.get("x-frame-options") == "DENY"
    assert reg.headers.get("cache-control") == "no-store"

    # Duplicate email conflict
    dup = auth_client.post(
        "/api/auth/register",
        json={"name": "Alice Two", "email": "alice@example.com", "password": "StrongPassword123!"},
    )
    assert dup.status_code == 409
    assert dup.json()["code"] == "EMAIL_ALREADY_EXISTS"

    # /api/auth/me works with Bearer token
    me = auth_client.get(
        "/api/auth/me",
        headers={"Authorization": f"Bearer {reg_body['accessToken']}"},
    )
    assert me.status_code == 200
    assert me.json()["email"] == "alice@example.com"

    # Unknown email vs wrong password return identical sanitized 401
    bad_pw = auth_client.post(
        "/api/auth/login",
        json={"email": "alice@example.com", "password": "WrongPassword123!"},
    )
    bad_email = auth_client.post(
        "/api/auth/login",
        json={"email": "nobody@example.com", "password": "WrongPassword123!"},
    )
    assert bad_pw.status_code == 401
    assert bad_email.status_code == 401
    assert bad_pw.json() == bad_email.json()
    assert bad_pw.json()["code"] == "INVALID_CREDENTIALS"

    # Login succeeds
    login = auth_client.post(
        "/api/auth/login",
        json={"email": "alice@example.com", "password": "StrongPassword123!"},
    )
    assert login.status_code == 200
    first_refresh_token = login.cookies[REFRESH_COOKIE_NAME]
    csrf_token = login.cookies[CSRF_COOKIE_NAME]

    # Missing CSRF header on refresh -> 403 CSRF_VALIDATION_FAILED
    csrf_fail = auth_client.post("/api/auth/refresh")
    assert csrf_fail.status_code == 403
    assert csrf_fail.json()["code"] == "CSRF_VALIDATION_FAILED"

    # Valid refresh with browser loopback Origin works even when only legacy CORS_ORIGIN=http://localhost:5173 is set
    refreshed = auth_client.post(
        "/api/auth/refresh",
        headers={
            CSRF_HEADER_NAME: csrf_token,
            "Origin": "http://127.0.0.1:5173",
        },
    )
    assert refreshed.status_code == 200

    # Untrusted cross-origin Origin is rejected with 403 without clearing cookies
    bad_origin = auth_client.post(
        "/api/auth/refresh",
        headers={
            CSRF_HEADER_NAME: refreshed.cookies[CSRF_COOKIE_NAME],
            "Origin": "https://evil.example.com",
        },
    )
    assert bad_origin.status_code == 403
    assert bad_origin.json()["code"] == "CSRF_VALIDATION_FAILED"

    second_refresh_token = refreshed.cookies[REFRESH_COOKIE_NAME]
    second_csrf = refreshed.cookies[CSRF_COOKIE_NAME]
    assert second_refresh_token != first_refresh_token

    # Replaying old refresh token revokes entire token family!
    auth_client.cookies.set(REFRESH_COOKIE_NAME, first_refresh_token, path="/api/auth")
    replay = auth_client.post(
        "/api/auth/refresh",
        headers={CSRF_HEADER_NAME: second_csrf},
    )
    assert replay.status_code == 401
    assert replay.json()["code"] == "REFRESH_TOKEN_REUSE_DETECTED"

    # Second refresh token in same family must now ALSO fail because family was revoked!
    auth_client.cookies.set(REFRESH_COOKIE_NAME, second_refresh_token, path="/api/auth")
    auth_client.cookies.set(CSRF_COOKIE_NAME, second_csrf, path="/")
    after_replay = auth_client.post(
        "/api/auth/refresh",
        headers={CSRF_HEADER_NAME: second_csrf},
    )
    assert after_replay.status_code == 401
    assert after_replay.json()["code"] == "REFRESH_TOKEN_REUSE_DETECTED"

    # Fresh login -> disabled account -> blocked everywhere
    disabled_client = TestClient(app)
    login2 = disabled_client.post(
        "/api/auth/login",
        json={"email": "alice@example.com", "password": "StrongPassword123!"},
    )
    assert login2.status_code == 200
    user_id = login2.json()["user"]["id"]
    token2 = login2.json()["accessToken"]
    csrf2 = login2.cookies[CSRF_COOKIE_NAME]

    fake_pool.users[user_id]["status"] = "disabled"
    me_disabled = disabled_client.get(
        "/api/auth/me",
        headers={"Authorization": f"Bearer {token2}"},
    )
    assert me_disabled.status_code == 403
    assert me_disabled.json()["code"] == "ACCOUNT_DISABLED"

    ref_disabled = disabled_client.post("/api/auth/refresh", headers={CSRF_HEADER_NAME: csrf2})
    assert ref_disabled.status_code == 403
    assert ref_disabled.json()["code"] == "ACCOUNT_DISABLED"

    login_disabled = disabled_client.post(
        "/api/auth/login",
        json={"email": "alice@example.com", "password": "StrongPassword123!"},
    )
    assert login_disabled.status_code == 403
    assert login_disabled.json()["code"] == "ACCOUNT_DISABLED"

    # Re-enable user and verify expired refresh token + logout revocation
    fake_pool.users[user_id]["status"] = "active"
    exp_client = TestClient(app)
    login3 = exp_client.post(
        "/api/auth/login",
        json={"email": "alice@example.com", "password": "StrongPassword123!"},
    )
    assert login3.status_code == 200
    tok_hash = hash_refresh_token(login3.cookies[REFRESH_COOKIE_NAME])
    for s in fake_pool.refresh_sessions.values():
        if s["token_hash"] == tok_hash:
            s["expires_at"] = _utc_now() - timedelta(minutes=5)
    exp_res = exp_client.post(
        "/api/auth/refresh",
        headers={CSRF_HEADER_NAME: login3.cookies[CSRF_COOKIE_NAME]},
    )
    assert exp_res.status_code == 401
    assert exp_res.json()["code"] == "REFRESH_TOKEN_EXPIRED"

    # Logout revokes session
    logout_client = TestClient(app)
    login4 = logout_client.post(
        "/api/auth/login",
        json={"email": "alice@example.com", "password": "StrongPassword123!"},
    )
    csrf4 = login4.cookies[CSRF_COOKIE_NAME]
    raw4 = login4.cookies[REFRESH_COOKIE_NAME]
    out = logout_client.post("/api/auth/logout", headers={CSRF_HEADER_NAME: csrf4})
    assert out.status_code == 200
    assert out.json() == {"loggedOut": True}
    for s in fake_pool.refresh_sessions.values():
        if s["token_hash"] == hash_refresh_token(raw4):
            assert s["revoked_at"] is not None


# ---------------------------------------------------------------------------
# 2. Route fail-closed protection across all non-public endpoints
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("GET", "/api/auth/me", None),
        ("POST", "/api/llm/generate", {"prompt": "hi"}),
        ("GET", "/api/prompts/templates", None),
        ("POST", "/api/prompts/render", {"template": "summary", "variables": {"text": "hi"}}),
        ("POST", "/api/summarize", {"text": "hi"}),
        ("POST", "/api/extract", {"text": "hi", "fields": ["name"]}),
        ("POST", "/api/documents/chunk", {"text": "hello world"}),
        ("POST", "/api/embeddings/generate", {"text": "hello"}),
        ("POST", "/api/retrieval/search", {"text": "hello", "query": "hi"}),
        ("POST", "/api/rag/ask", {"question": "hi", "chunks": ["hello"]}),
        ("GET", "/api/knowledge-bases", None),
        ("POST", "/api/knowledge-bases", {"name": "KB"}),
        ("GET", f"/api/knowledge-bases/{USER_A_ID}", None),
        ("DELETE", f"/api/knowledge-bases/{USER_A_ID}", None),
        ("GET", f"/api/knowledge-bases/{USER_A_ID}/documents", None),
        ("DELETE", f"/api/knowledge-bases/{USER_A_ID}/documents/{USER_B_ID}", None),
        ("POST", f"/api/knowledge-bases/{USER_A_ID}/search", {"query": "hi"}),
        ("POST", f"/api/knowledge-bases/{USER_A_ID}/ask", {"question": "hi"}),
        ("GET", "/api/tools", None),
        ("POST", "/api/agents/run", {"task": "hi"}),
        ("GET", "/api/agent-teams/templates", None),
        ("POST", "/api/agent-teams/validate", {"name": "T", "agents": []}),
        ("POST", "/api/agent-teams/run", {"team": {"name": "T", "agents": []}, "task": "hi"}),
        ("GET", "/api/workflows/templates", None),
        ("POST", "/api/workflows/validate", {"definition": {}}),
        ("POST", "/api/workflows/run", {"definition": {}}),
        ("POST", "/api/workflows/runs", {"definition": {}}),
        ("GET", "/api/workflows/runs", None),
        ("GET", f"/api/workflows/runs/{USER_A_ID}", None),
        ("GET", f"/api/workflows/runs/{USER_A_ID}/steps", None),
        ("POST", f"/api/workflows/runs/{USER_A_ID}/cancel", None),
        ("GET", "/api/executions", None),
        ("GET", "/api/executions/stats", None),
        ("GET", f"/api/executions/{USER_A_ID}", None),
    ],
)
def test_all_protected_endpoints_require_authentication(
    auth_client: TestClient,
    method: str,
    path: str,
    body: dict[str, Any] | None,
) -> None:
    res = auth_client.request(method, path, json=body)
    assert res.status_code == 401
    assert res.json()["code"] == "AUTHENTICATION_REQUIRED"


# ---------------------------------------------------------------------------
# 3. End-to-end Multi-User Resource Ownership & Legacy Record Isolation
# ---------------------------------------------------------------------------


@pytest.mark.anyio
async def test_multi_user_isolation_kb_vector_agent_workflow_runs_and_executions(
    fake_pool: FakeAuthAndOwnershipPool,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Seed unowned legacy KB, workflow run, and execution record (user_id=None)
    legacy_kb_id = str(uuid.uuid4())
    fake_pool.knowledge_bases[legacy_kb_id] = {
        "id": legacy_kb_id,
        "user_id": None,
        "name": "Legacy Shared KB",
        "description": "Pre-auth KB",
        "created_at": _utc_now(),
        "updated_at": _utc_now(),
    }
    legacy_run_id = str(uuid.uuid4())
    fake_pool.workflow_runs[legacy_run_id] = {
        "id": legacy_run_id,
        "workflow_name": "Legacy Flow",
        "workflow_definition": {},
        "knowledge_base_id": None,
        "user_id": None,
        "status": "completed",
        "input_metadata": {},
        "final_output": {"ok": True},
        "sources": [],
        "source_references": [],
        "error": None,
        "executed_nodes": 1,
        "current_node_id": None,
        "queue_wait_ms": None,
        "duration_ms": 12,
        "cancel_requested_at": None,
        "created_at": _utc_now(),
        "started_at": _utc_now(),
        "completed_at": _utc_now(),
    }
    legacy_exec_id = str(uuid.uuid4())
    fake_pool.execution_records[legacy_exec_id] = {
        "id": legacy_exec_id,
        "execution_type": "llm",
        "operation_name": "generate_text",
        "user_id": None,
        "status": "completed",
        "model": "gemini-2.5-flash",
        "knowledge_base_id": None,
        "input_metadata": {},
        "output_preview": None,
        "error": None,
        "metrics": {},
        "created_at": _utc_now(),
        "started_at": _utc_now(),
        "completed_at": _utc_now(),
        "duration_ms": 5,
    }

    # User A creates KB + ingests document
    kb_a = await create_knowledge_base(
        "User A Private KB",
        "Secrets",
        user_id=USER_A_ID,
        db_pool=fake_pool,  # type: ignore[arg-type]
    )
    kb_a_id = kb_a["id"]

    async def mock_embed_inputs(payload: EmbeddingProviderInput) -> list[list[float]]:
        return [_unit_vector(1.0, float(idx) * 0.1) for idx, _ in enumerate(payload.values)]

    ingest_res = await ingest_document_to_knowledge_base(
        kb_a_id,
        DocumentInput(
            content=b"User A confidential annual bonus policy.",
            filename="secret-a.txt",
            mime_type="text/plain",
        ),
        user_id=USER_A_ID,
        db_pool=fake_pool,  # type: ignore[arg-type]
        embed_batch_fn=mock_embed_inputs,
    )
    doc_a_id = ingest_res["id"]

    # User A sees only KB A (never legacy KB), User B sees empty list
    assert [kb["id"] for kb in await list_knowledge_bases(user_id=USER_A_ID, db_pool=fake_pool)] == [kb_a_id]  # type: ignore[arg-type]
    assert await list_knowledge_bases(user_id=USER_B_ID, db_pool=fake_pool) == []  # type: ignore[arg-type]

    # User B & legacy lookups raise 404
    for unauthorized_kb in (kb_a_id, legacy_kb_id):
        target_uid = USER_B_ID if unauthorized_kb == kb_a_id else USER_A_ID
        with pytest.raises(KnowledgeBaseServiceError) as exc:
            await get_knowledge_base(unauthorized_kb, user_id=target_uid, db_pool=fake_pool)  # type: ignore[arg-type]
        assert exc.value.status_code == 404

        with pytest.raises(KnowledgeBaseServiceError):
            await list_knowledge_base_documents(unauthorized_kb, user_id=target_uid, db_pool=fake_pool)  # type: ignore[arg-type]

        with pytest.raises(KnowledgeBaseServiceError):
            await delete_knowledge_base(unauthorized_kb, user_id=target_uid, db_pool=fake_pool)  # type: ignore[arg-type]

        with pytest.raises(KnowledgeBaseServiceError):
            await search_knowledge_base(
                unauthorized_kb,
                {"query": "confidential bonus"},
                user_id=target_uid,
                db_pool=fake_pool,  # type: ignore[arg-type]
                embed_batch_fn=mock_embed_inputs,
            )

        with pytest.raises(KnowledgeBaseServiceError):
            await ask_knowledge_base(
                unauthorized_kb,
                {"question": "confidential bonus?"},
                user_id=target_uid,
                db_pool=fake_pool,  # type: ignore[arg-type]
                embed_batch_fn=mock_embed_inputs,
            )

    # Positive owner check: User A can search their own KB
    own_search = await search_knowledge_base(
        kb_a_id,
        {"query": "confidential bonus"},
        user_id=USER_A_ID,
        db_pool=fake_pool,  # type: ignore[arg-type]
        embed_batch_fn=mock_embed_inputs,
    )
    assert own_search["totalResults"] == 1

    # User B cannot delete User A's document
    from app.ai_core.knowledge_base_service import delete_knowledge_base_document

    with pytest.raises(KnowledgeBaseServiceError) as exc_del_doc:
        await delete_knowledge_base_document(kb_a_id, doc_a_id, user_id=USER_B_ID, db_pool=fake_pool)  # type: ignore[arg-type]
    assert exc_del_doc.value.status_code == 404

    # Single-agent scoped to User A's KB rejects User B with 404 before calling model
    called_model = False

    async def fail_if_called(*_args, **_kwargs):
        nonlocal called_model
        called_model = True
        return AgentModelStepResult(text="Should not execute")

    with pytest.raises(KnowledgeBaseServiceError) as exc_agent:
        await run_agent(
            {"task": "Read bonus", "knowledgeBaseId": kb_a_id},
            user_id=USER_B_ID,
            model_step_fn=fail_if_called,
        )
    assert exc_agent.value.status_code == 404
    assert called_model is False

    # Multi-agent team scoped to User A's KB rejects User B
    with pytest.raises(KnowledgeBaseServiceError) as exc_team:
        await run_agent_team(
            {
                "name": "Team",
                "knowledgeBaseId": kb_a_id,
                "agents": [
                    {
                        "id": "researcher",
                        "name": "Researcher",
                        "role": "Researcher",
                        "instructions": "Search KB",
                        "allowedTools": ["search_knowledge_base"],
                        "maxSteps": 2,
                    }
                ],
            },
            "Find bonus",
            user_id=USER_B_ID,
            model_step_fn=fail_if_called,
        )
    assert exc_team.value.status_code == 404
    assert called_model is False

    # Workflow attempting dynamic KB override in tool arguments is blocked
    malicious_workflow = {
        "name": "Override Attempt",
        "entryNode": "input_1",
        "nodes": [
            {"id": "input_1", "type": "input", "config": {}},
            {
                "id": "search_1",
                "type": "tool",
                "config": {
                    "toolName": "search_knowledge_base",
                    "arguments": {
                        "knowledgeBaseId": "{{input.targetKb}}",
                        "query": "bonus",
                    },
                },
            },
            {"id": "out_1", "type": "output", "config": {"outputs": {"res": "{{nodes.search_1.output}}"}}},
        ],
        "edges": [
            {"source": "input_1", "target": "search_1"},
            {"source": "search_1", "target": "out_1"},
        ],
    }
    with pytest.raises(WorkflowServiceError) as exc_wf_override:
        await run_workflow(
            malicious_workflow,
            {"targetKb": kb_a_id},
            user_id=USER_B_ID,
            registry=create_default_tool_registry(),
        )
    assert exc_wf_override.value.code in {
        "KNOWLEDGE_BASE_SCOPE_REQUIRED",
        "INVALID_WORKFLOW",
        "AUTHORIZATION_SCOPE_OVERRIDE_FORBIDDEN",
    }

    # Workflow legitimately scoped to User A's KB rejects User B cleanly with 404
    scoped_wf = {
        "name": "Scoped Search Flow",
        "entryNode": "input_1",
        "knowledgeBaseId": kb_a_id,
        "nodes": [
            {"id": "input_1", "type": "input", "config": {}},
            {
                "id": "search_1",
                "type": "tool",
                "config": {
                    "toolName": "search_knowledge_base",
                    "arguments": {"query": "{{input.q}}"},
                },
            },
            {"id": "out_1", "type": "output", "config": {"outputs": {"res": "{{nodes.search_1.output}}"}}},
        ],
        "edges": [
            {"source": "input_1", "target": "search_1"},
            {"source": "search_1", "target": "out_1"},
        ],
    }
    with pytest.raises(KnowledgeBaseServiceError) as exc_wf_b:
        await run_workflow(
            scoped_wf,
            {"q": "bonus"},
            user_id=USER_B_ID,
            registry=create_default_tool_registry(),
        )
    assert exc_wf_b.value.status_code == 404

    # Persistent workflow runs ownership + background manager isolation
    simple_wf = {
        "name": "Echo Flow",
        "entryNode": "input_1",
        "nodes": [
            {"id": "input_1", "type": "input", "config": {}},
            {"id": "out_1", "type": "output", "config": {"outputs": {"echo": "{{input.msg}}"}}},
        ],
        "edges": [{"source": "input_1", "target": "out_1"}],
    }
    run_a = await create_workflow_run(
        workflow_name="Echo Flow",
        workflow_definition=simple_wf,
        knowledge_base_id=None,
        input_metadata={"msg": "hello-a"},
        user_id=USER_A_ID,
        db_pool=fake_pool,  # type: ignore[arg-type]
    )
    run_a_id = run_a["runId"]
    assert (await list_workflow_runs(user_id=USER_A_ID, db_pool=fake_pool))["total"] == 1  # type: ignore[arg-type]
    assert (await list_workflow_runs(user_id=USER_B_ID, db_pool=fake_pool))["total"] == 0  # type: ignore[arg-type]

    for target_run_id in (run_a_id, legacy_run_id):
        viewer = USER_B_ID if target_run_id == run_a_id else USER_A_ID
        with pytest.raises(WorkflowServiceError) as exc_rget:
            await get_workflow_run(target_run_id, user_id=viewer, db_pool=fake_pool)  # type: ignore[arg-type]
        assert exc_rget.value.status_code == 404

    with pytest.raises(WorkflowServiceError) as exc_rsteps:
        await list_workflow_run_steps(run_a_id, user_id=USER_B_ID, db_pool=fake_pool)  # type: ignore[arg-type]
    assert exc_rsteps.value.status_code == 404

    with pytest.raises(WorkflowServiceError) as exc_rcancel:
        await request_cancel_workflow_run(run_a_id, user_id=USER_B_ID, db_pool=fake_pool)  # type: ignore[arg-type]
    assert exc_rcancel.value.status_code == 404

    # Manager executes background job using owner user_id
    observed_user_ids: list[str] = []

    async def stub_exec(definition, inputs, **kwargs):
        observed_user_ids.append(str(kwargs.get("user_id")))
        return {
            "workflowName": definition["name"],
            "status": "completed",
            "finalOutput": {"echo": inputs["msg"]},
            "steps": [],
            "sources": [],
            "sourceReferences": [],
            "executedNodes": 2,
            "durationMs": 5,
        }

    monkeypatch.setattr("app.engine.workflow_run_manager.run_workflow", stub_exec)
    manager = WorkflowRunManager(db_pool=fake_pool)  # type: ignore[arg-type]
    await manager.startup()
    try:
        submitted = await manager.submit_run(simple_wf, {"msg": "bg-a"}, user_id=USER_A_ID)
        await asyncio.sleep(0.05)
        await manager.shutdown()
        assert observed_user_ids == [USER_A_ID]
        detail_a = await get_workflow_run(submitted["runId"], user_id=USER_A_ID, db_pool=fake_pool)  # type: ignore[arg-type]
        assert detail_a["status"] == "completed"
        with pytest.raises(WorkflowServiceError) as exc_sub_b:
            await get_workflow_run(submitted["runId"], user_id=USER_B_ID, db_pool=fake_pool)  # type: ignore[arg-type]
        assert exc_sub_b.value.status_code == 404
    finally:
        await manager.shutdown()

    # Unified Execution History & Stats strict per-user isolation
    async def _ok_op():
        return {"ok": True}

    await track_top_level_execution(
        execution_type="summarization",
        operation_name="summarize_text",
        user_id=USER_A_ID,
        knowledge_base_id=kb_a_id,
        input_metadata={"len": 10},
        operation=_ok_op,
        outcome_extractor=lambda _: ExecutionOutcome(status="completed", model="gemini-2.5-flash"),
        db_pool=fake_pool,  # type: ignore[arg-type]
    )
    list_a = await list_executions(user_id=USER_A_ID, db_pool=fake_pool)  # type: ignore[arg-type]
    list_b = await list_executions(user_id=USER_B_ID, db_pool=fake_pool)  # type: ignore[arg-type]
    assert list_a["total"] == 3  # run_a + submitted + summarization
    assert list_b["total"] == 0
    exec_a_id = list_a["executions"][0]["id"]
    with pytest.raises(ExecutionHistoryServiceError) as exc_b_exec:
        await get_execution_detail(exec_a_id, user_id=USER_B_ID, db_pool=fake_pool)  # type: ignore[arg-type]
    assert exc_b_exec.value.status_code == 404
    with pytest.raises(ExecutionHistoryServiceError) as exc_legacy_exec:
        await get_execution_detail(legacy_exec_id, user_id=USER_A_ID, db_pool=fake_pool)  # type: ignore[arg-type]
    assert exc_legacy_exec.value.status_code == 404

    stats_a = await get_execution_stats(user_id=USER_A_ID, db_pool=fake_pool)  # type: ignore[arg-type]
    stats_b = await get_execution_stats(user_id=USER_B_ID, db_pool=fake_pool)  # type: ignore[arg-type]
    assert stats_a["totalExecutions"] == 3
    assert stats_b["totalExecutions"] == 0

    # HTTP route checks for KB / runs / executions isolation
    client = TestClient(app)
    reg_a = client.post(
        "/api/auth/register",
        json={"name": "User A", "email": "usera@example.com", "password": "PasswordA123!"},
    )
    reg_b = client.post(
        "/api/auth/register",
        json={"name": "User B", "email": "userb@example.com", "password": "PasswordB123!"},
    )
    hdr_a = {"Authorization": f"Bearer {reg_a.json()['accessToken']}"}
    hdr_b = {"Authorization": f"Bearer {reg_b.json()['accessToken']}"}

    # Note reg_a got a newly generated UUID, create a KB for reg_a via API and verify reg_b gets 404
    created_via_http = client.post("/api/knowledge-bases", json={"name": "HTTP KB A"}, headers=hdr_a)
    assert created_via_http.status_code == 201
    http_kb_id = created_via_http.json()["id"]

    assert len(client.get("/api/knowledge-bases", headers=hdr_a).json()["knowledgeBases"]) == 1
    assert client.get("/api/knowledge-bases", headers=hdr_b).json()["knowledgeBases"] == []
    assert client.get(f"/api/knowledge-bases/{http_kb_id}", headers=hdr_b).status_code == 404
    assert client.get(f"/api/knowledge-bases/{legacy_kb_id}", headers=hdr_a).status_code == 404


# ---------------------------------------------------------------------------
# 4. Rate Limiting, Production Config, Docs Hiding, Payload Size Guard
# ---------------------------------------------------------------------------


def test_rate_limiting_auth_and_ai_endpoints(
    monkeypatch: pytest.MonkeyPatch,
    fake_pool: FakeAuthAndOwnershipPool,
) -> None:
    monkeypatch.setenv("RATE_LIMIT_ENABLED", "true")
    monkeypatch.setenv("AUTH_RATE_LIMIT_PER_MINUTE", "2")
    monkeypatch.setenv("AI_RATE_LIMIT_PER_MINUTE", "2")
    rate_limiter.reset()
    client = TestClient(app)

    r1 = client.post("/api/auth/login", json={"email": "x@example.com", "password": "wrongpassword"})
    r2 = client.post("/api/auth/login", json={"email": "x@example.com", "password": "wrongpassword"})
    r3 = client.post("/api/auth/login", json={"email": "x@example.com", "password": "wrongpassword"})
    assert r1.status_code == 401
    assert r2.status_code == 401
    assert r3.status_code == 429
    assert r3.json()["code"] == "RATE_LIMITED"
    assert int(r3.headers["retry-after"]) >= 1

    # AI rate limit per-user
    rate_limiter.reset()
    _, hdrs, _ = _register_and_headers(client, name="Rate User", email="rate@example.com")
    # Stub generate_ai_response so no external Gemini call occurs
    async def mock_gen(_prompt, _system_instruction=None):
        return LLMResponse(text="ok", model="gemini-2.5-flash")

    monkeypatch.setattr("app.routes.llm.generate_ai_response", mock_gen)
    ai1 = client.post("/api/llm/generate", json={"prompt": "one"}, headers=hdrs)
    ai2 = client.post("/api/llm/generate", json={"prompt": "two"}, headers=hdrs)
    ai3 = client.post("/api/llm/generate", json={"prompt": "three"}, headers=hdrs)
    assert ai1.status_code == 200
    assert ai2.status_code == 200
    assert ai3.status_code == 429
    assert ai3.json()["code"] == "RATE_LIMITED"
    assert int(ai3.headers["retry-after"]) >= 1


def test_production_config_validation_and_docs_and_payload_limit(
    monkeypatch: pytest.MonkeyPatch,
    fake_pool: FakeAuthAndOwnershipPool,
) -> None:
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("JWT_SECRET", "short-weak")
    monkeypatch.setenv("COOKIE_SECURE", "false")
    monkeypatch.setenv("CORS_ORIGINS", "https://app.example.com")
    monkeypatch.setenv("ALLOWED_HOSTS", "app.example.com")
    with pytest.raises(RuntimeError, match="JWT_SECRET"):
        validate_security_settings(get_settings())

    monkeypatch.setenv("JWT_SECRET", "production-grade-secret-key-with-at-least-32-characters")
    with pytest.raises(RuntimeError, match="COOKIE_SECURE"):
        validate_security_settings(get_settings())

    monkeypatch.setenv("COOKIE_SECURE", "true")
    monkeypatch.setenv("CORS_ORIGINS", "*")
    with pytest.raises(ValueError, match="Wildcard"):
        validate_security_settings(get_settings())

    # Production settings fail closed when DATABASE_URL is missing, placeholder, or non-TLS
    monkeypatch.setenv("CORS_ORIGINS", "https://app.example.com")
    monkeypatch.setenv("ALLOWED_HOSTS", "app.example.com,testserver")
    monkeypatch.setenv("EXPOSE_DOCS", "false")
    monkeypatch.setenv("DATABASE_URL", "")
    with pytest.raises(RuntimeError, match="DATABASE_URL"):
        validate_security_settings(get_settings())

    monkeypatch.setenv(
        "DATABASE_URL",
        "postgresql://username:password@hostname/database?sslmode=require",
    )
    with pytest.raises(RuntimeError, match="DATABASE_URL"):
        validate_security_settings(get_settings())

    monkeypatch.setenv("DATABASE_URL", "postgresql://agentflow:testpass@db.example.com/agentflow")
    with pytest.raises(RuntimeError, match="DATABASE_URL"):
        validate_security_settings(get_settings())

    # Production settings pass when configured properly, and docs are hidden when EXPOSE_DOCS=false
    monkeypatch.setenv(
        "DATABASE_URL",
        "postgresql://agentflow:testpass@db.example.com/agentflow?sslmode=require",
    )
    prod_app = create_app()
    prod_client = TestClient(prod_app, base_url="https://testserver")
    assert prod_client.get("/docs").status_code == 404
    assert prod_client.get("/redoc").status_code == 404
    assert prod_client.get("/openapi.json").status_code == 404

    # Oversized JSON payload > 2MB rejected with 413
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("COOKIE_SECURE", "false")
    monkeypatch.setenv("ALLOWED_HOSTS", "localhost,127.0.0.1,testserver")
    monkeypatch.setenv("CORS_ORIGINS", "http://127.0.0.1:5173")
    dev_client = TestClient(app)
    huge_payload = '{"prompt": "' + ("a" * (2_100_000)) + '"}'
    big_res = dev_client.post(
        "/api/auth/login",
        content=huge_payload,
        headers={"Content-Type": "application/json"},
    )
    assert big_res.status_code == 413
    assert big_res.json()["code"] == "PAYLOAD_TOO_LARGE"

    # SameSite=none without COOKIE_SECURE=true is rejected
    monkeypatch.setenv("COOKIE_SAMESITE", "none")
    monkeypatch.setenv("COOKIE_SECURE", "false")
    with pytest.raises(RuntimeError, match="COOKIE_SECURE"):
        validate_security_settings(get_settings())


@pytest.mark.anyio
async def test_streaming_chunked_payload_without_content_length_rejected_413(
    fake_pool: FakeAuthAndOwnershipPool,
) -> None:
    import httpx

    async def chunk_stream():
        yield b'{"email": "a@example.com", "password": "'
        for _ in range(9):
            yield b"a" * 262_144
        yield b'"}'

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as ac:
        res = await ac.post(
            "/api/auth/login",
            content=chunk_stream(),
            headers={"Content-Type": "application/json"},
        )
    assert res.status_code == 413
    assert res.json()["code"] == "PAYLOAD_TOO_LARGE"


def test_every_canonical_api_route_has_explicit_auth_and_rate_limit_coverage() -> None:
    from fastapi.routing import APIRoute
    from app.auth.dependencies import get_current_user, require_ai_rate_limited_user

    def _collect_dep_calls(dependant: Any) -> set[Any]:
        calls: set[Any] = set()
        if dependant.call is not None:
            calls.add(dependant.call)
        for sub in getattr(dependant, "dependencies", []):
            calls.update(_collect_dep_calls(sub))
        return calls

    public_canonical = {
        ("GET", "/api/health"),
        ("GET", "/api/auth/registration-policy"),
        ("POST", "/api/auth/register"),
        ("POST", "/api/auth/login"),
        ("POST", "/api/auth/refresh"),
        ("POST", "/api/auth/logout"),
    }
    expected_ai_rate_limited = {
        ("POST", "/api/llm/generate"),
        ("POST", "/api/summarize"),
        ("POST", "/api/extract"),
        ("POST", "/api/documents/process"),
        ("POST", "/api/embeddings/generate"),
        ("POST", "/api/retrieval/search"),
        ("POST", "/api/rag/ask"),
        ("POST", "/api/knowledge-bases/{kb_id}/documents"),
        ("POST", "/api/knowledge-bases/{kb_id}/search"),
        ("POST", "/api/knowledge-bases/{kb_id}/ask"),
        ("POST", "/api/agents/run"),
        ("POST", "/api/agent-teams/run"),
        ("POST", "/api/workflows/run"),
        ("POST", "/api/workflows/runs"),
    }

    canonical_routes: dict[tuple[str, str], set[Any]] = {}
    all_route_contexts: list[Any] = []
    for route in app.routes:
        if isinstance(route, APIRoute):
            all_route_contexts.append(route)
        elif hasattr(route, "effective_candidates"):
            all_route_contexts.extend(route.effective_candidates())

    for ctx in all_route_contexts:
        route_path = getattr(ctx, "path", "")
        if not route_path.startswith("/api") or not getattr(ctx, "include_in_schema", False):
            continue
        dep_calls = _collect_dep_calls(ctx.dependant)
        for method in sorted(getattr(ctx, "methods", ()) or ()):
            canonical_routes[(method, route_path)] = dep_calls

    assert len(canonical_routes) == 52

    for key, dep_calls in canonical_routes.items():
        if key in public_canonical:
            continue
        assert get_current_user in dep_calls, f"Protected route missing get_current_user: {key}"
        if key in expected_ai_rate_limited:
            assert require_ai_rate_limited_user in dep_calls, (
                f"Expensive route missing require_ai_rate_limited_user: {key}"
            )


def test_rate_limiter_bounded_storage_and_lru_cleanup() -> None:
    from app.auth.rate_limit import SlidingWindowRateLimiter

    limiter = SlidingWindowRateLimiter(max_keys=5)
    for idx in range(5):
        allowed, _ = limiter.check_and_record(f"user-{idx}", limit=5, window_seconds=60.0, now=100.0)
        assert allowed is True
    assert len(limiter._buckets) == 5

    # Touch user-0 at t=110 so it moves to MRU; insert 20 expired+active keys at t=180
    allowed, _ = limiter.check_and_record("user-0", limit=5, window_seconds=60.0, now=110.0)
    assert allowed is True
    for idx in range(5, 25):
        limiter.check_and_record(f"user-{idx}", limit=5, window_seconds=60.0, now=180.0 + idx)
        assert len(limiter._buckets) <= 5


@pytest.mark.anyio
async def test_restart_recovery_preserves_workflow_run_ownership(
    fake_pool: FakeAuthAndOwnershipPool,
) -> None:
    from app.engine.workflow_run_service import recover_interrupted_runs

    wf = {
        "name": "Restart Flow",
        "entryNode": "in_1",
        "nodes": [
            {"id": "in_1", "type": "input", "config": {}},
            {"id": "out_1", "type": "output", "config": {"outputs": {"x": "{{input.v}}"}}},
        ],
        "edges": [{"source": "in_1", "target": "out_1"}],
    }
    created = await create_workflow_run(
        workflow_name="Restart Flow",
        workflow_definition=wf,
        knowledge_base_id=None,
        input_metadata={"v": 1},
        user_id=USER_A_ID,
        db_pool=fake_pool,  # type: ignore[arg-type]
    )
    run_id = created["runId"]

    # Upgrade FakeAuthConnection restart update simulation cleanly via pool directly + SQL call
    fake_pool.workflow_runs[run_id]["status"] = "failed"
    fake_pool.workflow_runs[run_id]["error"] = {
        "code": "SERVER_RESTARTED",
        "message": "Workflow execution was interrupted by a server restart before completion.",
    }
    _ = await recover_interrupted_runs(db_pool=fake_pool)  # type: ignore[arg-type]

    detail_a = await get_workflow_run(run_id, user_id=USER_A_ID, db_pool=fake_pool)  # type: ignore[arg-type]
    assert detail_a["status"] == "failed"
    assert detail_a["error"]["code"] == "SERVER_RESTARTED"

    with pytest.raises(WorkflowServiceError) as exc_b:
        await get_workflow_run(run_id, user_id=USER_B_ID, db_pool=fake_pool)  # type: ignore[arg-type]
    assert exc_b.value.status_code == 404
