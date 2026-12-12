# AgentFlow — Frontend-to-Backend Capability Coverage Checklist

Last updated: **Module 13C**

Legend for **Integration Status**:
- **API Wrapper Only**: Typed client method exists in `frontend/src/api/modules/`, UI scheduled for later Module 13 phase.
- **UI Implemented**: User-facing workspace page/component implemented and connected.
- **Live Verified**: End-to-end integration verified against running FastAPI + Neon PostgreSQL backend.

| Module / Capability | Method | Backend Endpoint | Frontend API Wrapper | Frontend Page / Component | Planned Phase | Integration Status | Testing Status | Known Limitations |
|---|---|---|---|---|---|---|---|---|
| **Health** | `GET` | `/api/health` | `healthApi.check` | `BackendHealthBadge`, `OverviewPage` | 13A / 13B | **Live Verified** | Browser verified | Verifies FastAPI HTTP reachability only, not DB or Gemini health. |
| **LLM Generation** | `POST` | `/api/llm/generate` | `llmApi.generate` | `WorkbenchPage` (shell) | 13F | **API Wrapper Only** | Type-checked | Synchronous request-response only (no streaming). |
| **Prompt Templates** | `GET` | `/api/prompts/templates` | `promptsApi.listTemplates` | `WorkbenchPage` (shell) | 13F | **API Wrapper Only** | Type-checked | Built-in read-only templates only. |
| **Prompt Rendering** | `POST` | `/api/prompts/render` | `promptsApi.render` | `WorkbenchPage` (shell) | 13F | **API Wrapper Only** | Type-checked | — |
| **Summarization** | `POST` | `/api/summarize` | `textApi.summarize` | `WorkbenchPage` (shell) | 13F | **API Wrapper Only** | Type-checked | — |
| **Structured Extraction** | `POST` | `/api/extract` | `textApi.extract` | `WorkbenchPage` (shell) | 13F | **API Wrapper Only** | Type-checked | Supports optional `fieldTypes` (`string`, `number`, `boolean`). |
| **Document Processing** | `POST` | `/api/documents/process` | `documentsApi.process` | `WorkbenchPage` (shell) | 13F | **API Wrapper Only** | Type-checked | Single PDF/TXT file <= 5 MB; scanned PDFs rejected (no OCR). |
| **Text Chunking** | `POST` | `/api/documents/chunk` | `documentsApi.chunk` | `WorkbenchPage` (shell) | 13F | **API Wrapper Only** | Type-checked | Character-based slicing. |
| **Embeddings** | `POST` | `/api/embeddings/generate` | `retrievalApi.generateEmbedding` | `WorkbenchPage` (shell) | 13F | **API Wrapper Only** | Type-checked | Fixed 3072 dimensions (`gemini-embedding-001`). |
| **Semantic Retrieval** | `POST` | `/api/retrieval/search` | `retrievalApi.search` | `WorkbenchPage` (shell) | 13F | **API Wrapper Only** | Type-checked | Bounded to max 50 chunks per request. |
| **Standalone RAG** | `POST` | `/api/rag/ask` | `retrievalApi.askRag` | `WorkbenchPage` (shell) | 13F | **API Wrapper Only** | Type-checked | Stateless; requires chunks or raw text per call. |
| **Create Knowledge Base** | `POST` | `/api/knowledge-bases` | `knowledgeBasesApi.create` | `CreateKnowledgeBaseModal` (`KnowledgeBasesPage`) | 13C | **Live Verified** | Unit + Component + Browser | No KB rename (`PATCH`) endpoint exists in backend. |
| **List Knowledge Bases** | `GET` | `/api/knowledge-bases` | `knowledgeBasesApi.list` | `KnowledgeBasesPage`, `KnowledgeBaseOverviewCard`, `ExecutionsPage` | 13B / 13C | **Live Verified** | Unit + Component + Browser | Client-side search filters loaded KB inventory only. |
| **Get Knowledge Base** | `GET` | `/api/knowledge-bases/{kb_id}` | `knowledgeBasesApi.get` | `KnowledgeBaseDetailPage` (`/knowledge-bases/:knowledgeBaseId`) | 13C | **Live Verified** | Component + Browser | Single-workspace mode (no user auth). |
| **Delete Knowledge Base** | `DELETE` | `/api/knowledge-bases/{kb_id}` | `knowledgeBasesApi.delete` | `DeleteConfirmModal` (`KnowledgeBasesPage`, `KnowledgeBaseDetailPage`) | 13C | **Live Verified** | Component + Browser | Cascades to documents/chunks; preserves historical workflow runs. |
| **Ingest KB Document** | `POST` | `/api/knowledge-bases/{kb_id}/documents` | `knowledgeBasesApi.ingestDocument` | `DocumentsTab` (`KnowledgeBaseDetailPage`) | 13C | **Live Verified** | Unit + Component (FormData) + Live Proxy | Single file/request <= 5 MB, <= 100 PDF pages, <= 200 chunks; no OCR. Browser file-picker upload verified via Vitest `FormData`; live ingest tested via Vite proxy due to Chrome MCP `upload_file` path restriction. |
| **List KB Documents** | `GET` | `/api/knowledge-bases/{kb_id}/documents` | `knowledgeBasesApi.listDocuments` | `DocumentsTab` (`KnowledgeBaseDetailPage`) | 13C | **Live Verified** | Component + Browser | Raw stored chunks browse endpoint and original file download do not exist in backend. |
| **Delete KB Document** | `DELETE` | `/api/knowledge-bases/{kb_id}/documents/{document_id}` | `knowledgeBasesApi.deleteDocument` | `DocumentsTab` + `DeleteConfirmModal` | 13C | **Live Verified** | Component + Browser | — |
| **Knowledge Base Search** | `POST` | `/api/knowledge-bases/{kb_id}/search` | `knowledgeBasesApi.search` | `SmartSearchTab` (`KnowledgeBaseDetailPage`) | 13C | **Live Verified** | Unit + Component + Browser | Exact `<=>` cosine scan (no HNSW/IVFFlat index); explicit submit only. |
| **Knowledge Base RAG** | `POST` | `/api/knowledge-bases/{kb_id}/ask` | `knowledgeBasesApi.ask` | `AskDocumentsTab` (`KnowledgeBaseDetailPage`) | 13C | **Live Verified** | Unit + Component + Browser | Single-turn grounded Q&A only (no persistent conversation memory or streaming). |
| **Tool Registry** | `GET` | `/api/tools` | `toolsApi.list` | `AgentsPage` (shell) | 13D | **API Wrapper Only** | Type-checked | Built-in tools only; KB tools require scoped `knowledgeBaseId`. |
| **Single-Agent Execution** | `POST` | `/api/agents/run` | `agentsApi.run` | `AgentsPage` (shell) | 13D | **API Wrapper Only** | Type-checked | Synchronous up to 60s budget; partial trace attached in `error.execution`. |
| **Multi-Agent Templates** | `GET` | `/api/agent-teams/templates` | `agentTeamsApi.listTemplates` | `AgentsPage` (shell) | 13D | **API Wrapper Only** | Type-checked | 3 built-in templates only (no DB template CRUD). |
| **Multi-Agent Validation** | `POST` | `/api/agent-teams/validate` | `agentTeamsApi.validate` | `AgentsPage` (shell) | 13D | **API Wrapper Only** | Type-checked | — |
| **Multi-Agent Execution** | `POST` | `/api/agent-teams/run` | `agentTeamsApi.run` | `AgentsPage` (shell) | 13D | **API Wrapper Only** | Type-checked | Synchronous up to 180s budget, max 4 agents. |
| **Workflow Templates** | `GET` | `/api/workflows/templates` | `workflowsApi.listTemplates` | `WorkflowStudioPage` (shell) | 13E | **API Wrapper Only** | Type-checked | 3 built-in templates only (no DB custom workflow save/load). |
| **Workflow Validation** | `POST` | `/api/workflows/validate` | `workflowsApi.validate` | `WorkflowStudioPage` (shell) | 13E | **API Wrapper Only** | Type-checked | Sequential + exclusive `true`/`false` branches only (no fan-out/loops). |
| **Sync Workflow Execution** | `POST` | `/api/workflows/run` | `workflowsApi.runSync` | `WorkflowStudioPage` (shell) | 13E | **API Wrapper Only** | Type-checked | Blocks up to 180s; cannot cancel via REST. |
| **Submit Persistent Run** | `POST` | `/api/workflows/runs` | `workflowsApi.submitRun` | `WorkflowStudioPage` (shell) | 13E | **API Wrapper Only** | Type-checked | Single-process queue (max 2 concurrent, 20 pending). |
| **List Workflow Runs** | `GET` | `/api/workflows/runs` | `workflowsApi.listRuns` | `ActiveWorkflowRunsCard` (`OverviewPage`) | 13B / 13E | **Live Verified** | Unit + Browser verified | Single `status` filter per query (active card merges `running` + `queued`). |
| **Workflow Run Details** | `GET` | `/api/workflows/runs/{run_id}` | `workflowsApi.getRun` | `WorkflowRunDetailPage` (shell) | 13E | **API Wrapper Only** | Type-checked | Backend does not expose snapshotted `workflow_definition` JSON in detail response. |
| **Workflow Step Traces** | `GET` | `/api/workflows/runs/{run_id}/steps` | `workflowsApi.getRunSteps` | `WorkflowRunDetailPage` (shell) | 13E | **API Wrapper Only** | Type-checked | — |
| **Cancel Workflow Run** | `POST` | `/api/workflows/runs/{run_id}/cancel` | `workflowsApi.cancelRun` | `ActiveWorkflowRunsCard` (`OverviewPage`) | 13B / 13E | **UI Implemented** | Component mocked + Type-checked | Cooperative async cancel; confirmation modal prevents accidental stop. |
| **Unified Execution History** | `GET` | `/api/executions` | `executionsApi.list` | `RecentActivityCard`, `ExecutionsPage` | 13B | **Live Verified** | Unit + Browser verified | Append-only history; `workflow` rows report `model: null`. |
| **Execution Statistics** | `GET` | `/api/executions/stats` | `executionsApi.stats` | `DashboardKpis`, `ExecutionAnalyticsCharts`, `ExecutionsPage` | 13B | **Live Verified** | Unit + Component + Browser verified | Aggregates counts & average duration; time-series trend endpoint absent in backend. |
| **Execution Details** | `GET` | `/api/executions/{execution_id}` | `executionsApi.get` | `ExecutionDetailDrawer` (`OverviewPage` & `ExecutionsPage`) | 13B | **Live Verified** | Component + Browser verified | `outputPreview` truncated by backend at 400 chars. |
