from typing import Any, Literal
from pydantic import BaseModel, ConfigDict, Field, StrictFloat, StrictInt, StrictStr

ScalarValue = str | int | float | bool | None
ExtractedFieldValue = ScalarValue | list[ScalarValue]


class ErrorResponse(BaseModel):
    error: str = Field(..., description="Human-readable error description.")
    code: str = Field(..., description="Machine-readable error code.")
    execution: dict[str, Any] | None = Field(
        default=None,
        description="Optional sanitized partial execution trace when a multi-step agent fails after prior steps.",
    )


class HealthResponse(BaseModel):
    status: str = Field(..., description="Service health status.")
    message: str = Field(..., description="Status message.")
    timestamp: str = Field(..., description="UTC ISO-8601 timestamp.")


class GenerateTextRequest(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        json_schema_extra={
            "example": {
                "prompt": "Explain what an API is in two simple sentences.",
                "systemInstruction": "Use clear, beginner-friendly English.",
            }
        },
    )

    prompt: StrictStr = Field(
        ...,
        description="User prompt text to send to the Gemini model (max 10,000 characters).",
    )
    systemInstruction: StrictStr | None = Field(
        default=None,
        description="Optional system instruction guiding the model's behavior (max 4,000 characters).",
    )


class GenerateTextResponse(BaseModel):
    text: str = Field(..., description="Generated text returned by the model.")
    model: str = Field(..., description="Gemini model identifier used.")


class TemplateParameterSchema(BaseModel):
    name: str
    type: Literal["string", "string[]", "enum", "object"]
    required: bool
    description: str
    allowedValues: list[str] | None = None
    defaultValue: str | None = None


class PromptTemplateSchema(BaseModel):
    id: str
    name: str
    description: str
    parameters: list[TemplateParameterSchema]


class PromptTemplatesListResponse(BaseModel):
    templates: list[PromptTemplateSchema]


class RenderPromptRequest(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        json_schema_extra={
            "example": {
                "templateId": "summarization",
                "params": {
                    "text": "AgentFlow is a modular AI workflow automation platform built with Python and FastAPI.",
                    "length": "short",
                    "tone": "concise",
                    "format": "bullets",
                },
            }
        },
    )

    templateId: StrictStr = Field(
        ...,
        description="ID of the prompt template to render (e.g. summarization, extraction, general).",
    )
    params: dict[str, Any] = Field(
        ...,
        description="Template-specific parameters matching the selected template schema.",
    )


class RenderPromptResponse(BaseModel):
    templateId: str
    prompt: str
    systemInstruction: str | None = None


class SummarizeRequest(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        json_schema_extra={
            "example": {
                "text": "AgentFlow is a modular AI workflow automation platform built with Python and FastAPI. Its backend separates LLM integration, prompt management, document processing, and semantic retrieval into independent modules.",
                "length": "short",
                "tone": "concise",
                "format": "paragraph",
            }
        },
    )

    text: StrictStr = Field(..., description="Source text to summarize.")
    length: Literal["short", "medium", "long"] | None = Field(
        default=None,
        description="Target summary length (defaults to medium).",
    )
    tone: Literal["neutral", "professional", "casual", "concise"] | None = Field(
        default=None,
        description="Summary writing tone (defaults to neutral).",
    )
    format: Literal["paragraph", "bullets"] | None = Field(
        default=None,
        description="Output format (defaults to paragraph).",
    )


class SummarizeResponse(BaseModel):
    summary: str
    model: str
    originalWordCount: int
    summaryWordCount: int
    reductionPercentage: float


class ExtractRequest(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        json_schema_extra={
            "example": {
                "text": "Order #ORD-204 was placed by Priya Sharma on 2026-12-01 for 149.99 USD.",
                "fields": [
                    "order_id",
                    "customer_name",
                    "total_amount",
                    "shipping_tracking",
                ],
                "fieldTypes": {
                    "order_id": "string",
                    "customer_name": "string",
                    "total_amount": "number",
                },
                "tone": "concise",
            }
        },
    )

    text: StrictStr = Field(..., description="Source text to extract fields from.")
    fields: list[StrictStr] = Field(
        ...,
        description="List of field names to extract (1 to 25 unique safe names).",
    )
    fieldTypes: dict[StrictStr, Literal["string", "number", "boolean"]] | None = Field(
        default=None,
        description="Optional mapping from requested field names to native JSON types (string, number, boolean).",
    )
    tone: Literal["neutral", "professional", "casual", "concise"] | None = Field(
        default=None,
        description="Writing tone for extracted values (defaults to neutral).",
    )


class ExtractResponse(BaseModel):
    data: dict[str, ExtractedFieldValue]
    model: str
    requestedFields: list[str]
    extractedFields: int
    missingFields: list[str]


class TextChunkSchema(BaseModel):
    id: int = Field(..., description="Sequential 1-based chunk ID.")
    text: str = Field(..., description="Chunk text slice.")
    startIndex: int = Field(..., description="Inclusive 0-based start offset.")
    endIndex: int = Field(..., description="Exclusive 0-based end offset.")
    characterCount: int = Field(..., description="Length of chunk text.")


class DocumentProcessResponse(BaseModel):
    filename: str
    fileType: Literal["pdf", "txt"]
    fileSize: int
    pageCount: int | None
    text: str
    characterCount: int
    wordCount: int
    chunkCount: int
    chunks: list[TextChunkSchema]


class ChunkDocumentRequest(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        json_schema_extra={
            "example": {
                "text": "AgentFlow splits long documents into overlapping chunks while preserving every character.",
                "chunkSize": 40,
                "overlap": 10,
            }
        },
    )

    text: StrictStr = Field(..., description="Text to split into overlapping chunks.")
    chunkSize: StrictInt | None = Field(
        default=None,
        description="Maximum characters per chunk (positive integer, default 1000).",
    )
    overlap: StrictInt | None = Field(
        default=None,
        description="Character overlap between consecutive chunks (non-negative integer < chunkSize, default 200).",
    )


class ChunkDocumentResponse(BaseModel):
    characterCount: int
    chunkCount: int
    chunks: list[TextChunkSchema]


class GenerateEmbeddingRequest(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        json_schema_extra={
            "example": {
                "text": "AgentFlow automates modular AI workflows.",
                "purpose": "document",
            }
        },
    )

    text: StrictStr = Field(..., description="Text to embed (max 10,000 characters).")
    purpose: Literal["document", "query"] | None = Field(
        default=None,
        description="Embedding retrieval purpose: document or query (defaults to document).",
    )


class GenerateEmbeddingResponse(BaseModel):
    embedding: list[float]
    model: str
    dimensions: int


class RetrievedChunkSchema(TextChunkSchema):
    score: float = Field(..., description="Cosine similarity score in [-1, 1].")


class RetrievalSearchRequest(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        json_schema_extra={
            "example": {
                "text": "Solar panels convert sunlight into clean electricity for homes. Bakers knead yeast dough to make fresh sourdough bread. Relational databases store structured tables using SQL.",
                "query": "How do solar panels produce electricity?",
                "chunkSize": 70,
                "overlap": 0,
                "topK": 2,
                "minScore": 0.2,
            }
        },
    )

    text: StrictStr = Field(..., description="Source text to chunk and search.")
    query: StrictStr = Field(..., description="Search query text.")
    chunkSize: StrictInt | None = Field(
        default=None,
        description="Optional chunk size in characters (default 1000).",
    )
    overlap: StrictInt | None = Field(
        default=None,
        description="Optional overlap in characters (default 200).",
    )
    topK: StrictInt | None = Field(
        default=None,
        description="Maximum number of ranked chunks to return (1 to 50, default 5).",
    )
    minScore: StrictInt | StrictFloat | None = Field(
        default=None,
        description="Optional minimum cosine similarity score in [-1, 1].",
    )


class RetrievalSearchResponse(BaseModel):
    query: str
    model: str
    dimensions: int
    totalChunks: int
    results: list[RetrievedChunkSchema]


class RagChunkInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: StrictInt = Field(..., description="Unique positive integer chunk ID.")
    text: StrictStr = Field(..., description="Chunk text content.")
    startIndex: StrictInt | None = Field(
        default=None, description="Optional inclusive start index."
    )
    endIndex: StrictInt | None = Field(
        default=None, description="Optional exclusive end index."
    )
    characterCount: StrictInt | None = Field(
        default=None, description="Optional character length."
    )
    metadata: dict[str, Any] | None = Field(
        default=None, description="Optional custom source metadata."
    )


class RagAskRequest(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        json_schema_extra={
            "example": {
                "question": "What does AgentFlow use for document text extraction?",
                "chunks": [
                    {
                        "id": 1,
                        "text": "AgentFlow uses Python and FastAPI for backend routing and pypdf for PDF text extraction.",
                        "startIndex": 0,
                        "endIndex": 87,
                        "characterCount": 87,
                        "metadata": {"source": "architecture.txt"},
                    },
                    {
                        "id": 2,
                        "text": "The frontend is built with React, Vite, and TypeScript.",
                        "startIndex": 88,
                        "endIndex": 143,
                        "characterCount": 55,
                        "metadata": {"source": "architecture.txt"},
                    },
                ],
                "topK": 3,
                "minScore": 0.2,
                "tone": "concise",
            }
        },
    )

    question: StrictStr = Field(..., description="User question to answer from context.")
    chunks: list[RagChunkInput] | None = Field(
        default=None,
        description="Pre-chunked document segments (provide either chunks or text).",
    )
    text: StrictStr | None = Field(
        default=None,
        description="Raw document text to chunk automatically (provide either chunks or text).",
    )
    chunkSize: StrictInt | None = Field(
        default=None,
        description="Optional chunk size in characters when text is supplied.",
    )
    overlap: StrictInt | None = Field(
        default=None,
        description="Optional chunk overlap in characters when text is supplied.",
    )
    topK: StrictInt | None = Field(
        default=None,
        description="Maximum number of retrieved chunks to pass as context (1 to 50, default 5).",
    )
    minScore: StrictInt | StrictFloat | None = Field(
        default=None,
        description="Optional minimum cosine similarity score in [-1, 1].",
    )
    tone: Literal["neutral", "professional", "casual", "concise"] | None = Field(
        default=None,
        description="Optional response tone (defaults to neutral).",
    )


class RagSourceSchema(BaseModel):
    id: int
    reference: str
    text: str
    score: float
    cited: bool
    startIndex: int
    endIndex: int
    characterCount: int
    metadata: dict[str, Any] | None = None


class RagAskResponse(BaseModel):
    answer: str
    sources: list[RagSourceSchema]
    sourceReferences: list[str]
    retrievedChunks: int
    usedChunks: int
    contextCharacterCount: int
    model: str | None
    insufficientContext: bool


class KnowledgeBaseCreateRequest(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        json_schema_extra={
            "example": {
                "name": "Engineering Docs",
                "description": "Architecture notes and onboarding guides.",
            }
        },
    )

    name: StrictStr = Field(..., description="Knowledge base name (1 to 120 characters).")
    description: StrictStr | None = Field(
        default="",
        description="Optional knowledge base description (max 1,000 characters).",
    )


class KnowledgeBaseResponse(BaseModel):
    id: str
    name: str
    description: str
    documentCount: int
    chunkCount: int
    createdAt: str
    updatedAt: str


class KnowledgeBaseListResponse(BaseModel):
    knowledgeBases: list[KnowledgeBaseResponse]


class DeleteResourceResponse(BaseModel):
    deleted: bool
    id: str


class KnowledgeBaseDocumentResponse(BaseModel):
    id: str
    knowledgeBaseId: str
    filename: str
    fileType: Literal["pdf", "txt"]
    fileSize: int
    pageCount: int | None
    characterCount: int
    wordCount: int
    chunkCount: int
    metadata: dict[str, Any]
    createdAt: str


class KnowledgeBaseIngestResponse(KnowledgeBaseDocumentResponse):
    embeddingModel: str
    dimensions: int


class KnowledgeBaseDocumentListResponse(BaseModel):
    knowledgeBaseId: str
    documents: list[KnowledgeBaseDocumentResponse]


class KnowledgeBaseDocumentDeleteResponse(DeleteResourceResponse):
    knowledgeBaseId: str


class KnowledgeBaseSearchRequest(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        json_schema_extra={
            "example": {
                "query": "How does AgentFlow store document embeddings?",
                "topK": 5,
                "minScore": 0.25,
            }
        },
    )

    query: StrictStr = Field(..., description="Search query text.")
    topK: StrictInt | None = Field(
        default=None,
        description="Maximum number of matching chunks to return (1 to 50, default 5).",
    )
    minScore: StrictInt | StrictFloat | None = Field(
        default=None,
        description="Optional minimum cosine similarity score in [-1, 1].",
    )


class KnowledgeBaseChunkResultSchema(BaseModel):
    chunkId: str
    documentId: str
    filename: str
    chunkIndex: int
    text: str
    startIndex: int
    endIndex: int
    characterCount: int
    score: float
    metadata: dict[str, Any]


class KnowledgeBaseSearchResponse(BaseModel):
    knowledgeBaseId: str
    query: str
    model: str
    dimensions: int
    totalResults: int
    results: list[KnowledgeBaseChunkResultSchema]


class KnowledgeBaseAskRequest(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        json_schema_extra={
            "example": {
                "question": "How does AgentFlow store document embeddings?",
                "topK": 5,
                "minScore": 0.25,
                "tone": "concise",
            }
        },
    )

    question: StrictStr = Field(..., description="User question to answer from the knowledge base.")
    topK: StrictInt | None = Field(
        default=None,
        description="Maximum number of retrieved chunks to include (1 to 50, default 5).",
    )
    minScore: StrictInt | StrictFloat | None = Field(
        default=None,
        description="Optional minimum cosine similarity score in [-1, 1].",
    )
    tone: Literal["neutral", "professional", "casual", "concise"] | None = Field(
        default=None,
        description="Optional writing tone (defaults to neutral).",
    )


class KnowledgeBaseRagSourceSchema(RagSourceSchema):
    chunkId: str
    documentId: str
    filename: str
    chunkIndex: int


class KnowledgeBaseAskResponse(BaseModel):
    knowledgeBaseId: str
    answer: str
    sources: list[KnowledgeBaseRagSourceSchema]
    sourceReferences: list[str]
    retrievedChunks: int
    usedChunks: int
    contextCharacterCount: int
    model: str | None
    insufficientContext: bool


class ToolSchema(BaseModel):
    name: str
    description: str
    inputSchema: dict[str, Any]
    requiresKnowledgeBase: bool


class ToolListResponse(BaseModel):
    tools: list[ToolSchema]
    totalTools: int


class AgentRunRequest(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        json_schema_extra={
            "example": {
                "task": "Find the annual leave policy and summarize it.",
                "knowledgeBaseId": "00000000-0000-0000-0000-000000000000",
                "maxSteps": 5,
            }
        },
    )

    task: StrictStr = Field(
        ...,
        description="Natural-language task for the agent to complete (max 4,000 characters).",
    )
    knowledgeBaseId: StrictStr | None = Field(
        default=None,
        description="Optional knowledge base UUID scoping knowledge-base tools for this run.",
    )
    maxSteps: StrictInt | None = Field(
        default=None,
        description="Maximum agent reasoning iterations (1 to 10, default 5).",
    )


class AgentTraceErrorSchema(BaseModel):
    code: str
    message: str


class AgentTraceStepSchema(BaseModel):
    step: int
    iteration: int
    toolName: str
    arguments: dict[str, Any]
    status: Literal["completed", "failed", "timed_out"]
    resultSummary: str | None = None
    durationMs: int
    error: AgentTraceErrorSchema | None = None


class AgentSourceSchema(BaseModel):
    chunkId: str | None = None
    documentId: str | None = None
    filename: str | None = None
    chunkIndex: int | None = None
    score: float | None = None
    reference: str | None = None
    cited: bool = False


class AgentRunResponse(BaseModel):
    answer: str
    status: Literal[
        "completed",
        "max_steps_reached",
        "max_tool_calls_reached",
        "timed_out",
    ]
    model: str | None
    knowledgeBaseId: str | None
    stepsExecuted: int
    totalToolCalls: int
    durationMs: int
    sources: list[AgentSourceSchema]
    sourceReferences: list[str]
    trace: list[AgentTraceStepSchema]


class WorkflowPositionSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    x: StrictInt | StrictFloat
    y: StrictInt | StrictFloat


class WorkflowRetryPolicySchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    maxRetries: StrictInt = Field(
        default=0,
        description="Additional retry count for eligible transient errors (0 to 2, default 0).",
    )


class WorkflowNodeSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: StrictStr = Field(..., description="Unique node identifier.")
    type: Literal["input", "tool", "agent", "agent_team", "condition", "output"] = Field(
        ..., description="Workflow node type."
    )
    label: StrictStr | None = Field(default=None, description="Optional visual display label.")
    position: WorkflowPositionSchema | None = Field(
        default=None, description="Optional UI canvas coordinates for future visual editor."
    )
    config: dict[str, Any] = Field(
        default_factory=dict, description="Node-type-specific configuration."
    )
    retry: WorkflowRetryPolicySchema | None = Field(
        default=None, description="Optional bounded retry policy for tool and agent nodes."
    )


class WorkflowEdgeSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: StrictStr | None = Field(default=None, description="Optional edge identifier.")
    source: StrictStr = Field(..., description="Source node ID.")
    target: StrictStr = Field(..., description="Target node ID.")
    condition: Literal["true", "false"] | None = Field(
        default=None,
        description='Required branch selector ("true" or "false") when source is a condition node.',
    )


_EXAMPLE_WORKFLOW_DEFINITION: dict[str, Any] = {
    "name": "Text Summarization Workflow",
    "description": "Summarize supplied text into concise bullet points.",
    "entryNode": "start",
    "nodes": [
        {
            "id": "start",
            "type": "input",
            "config": {"requiredFields": ["text"]},
        },
        {
            "id": "summarize",
            "type": "tool",
            "config": {
                "toolName": "summarize_text",
                "arguments": {
                    "text": "{{input.text}}",
                    "length": "short",
                    "tone": "concise",
                    "format": "bullets",
                },
            },
            "retry": {"maxRetries": 1},
        },
        {
            "id": "finish",
            "type": "output",
            "config": {
                "outputs": {
                    "summary": "{{nodes.summarize.output.summary}}",
                    "model": "{{nodes.summarize.output.model}}",
                }
            },
        },
    ],
    "edges": [
        {"source": "start", "target": "summarize"},
        {"source": "summarize", "target": "finish"},
    ],
}


class WorkflowDefinitionSchema(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        json_schema_extra={"example": _EXAMPLE_WORKFLOW_DEFINITION},
    )

    name: StrictStr = Field(..., description="Workflow name (max 120 characters).")
    description: StrictStr | None = Field(
        default=None, description="Optional workflow description (max 1,000 characters)."
    )
    entryNode: StrictStr = Field(..., description='Unique ID of the "input" entry node.')
    knowledgeBaseId: StrictStr | None = Field(
        default=None,
        description="Optional knowledge base UUID scoping all KB tools and agents in this workflow.",
    )
    nodes: list[WorkflowNodeSchema] = Field(..., description="Workflow nodes (1 to 20).")
    edges: list[WorkflowEdgeSchema] = Field(default_factory=list, description="Directed edges (max 40).")


class WorkflowValidateResponse(BaseModel):
    valid: bool
    name: str
    entryNode: str
    knowledgeBaseId: str | None
    nodeCount: int
    edgeCount: int
    reachableNodes: list[str]
    warnings: list[str]


class WorkflowRunRequest(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        json_schema_extra={
            "example": {
                "workflow": _EXAMPLE_WORKFLOW_DEFINITION,
                "inputs": {
                    "text": (
                        "AgentFlow provides a modular AI platform with document processing, "
                        "vector search, persistent knowledge bases, tool calling, and deterministic workflows."
                    )
                },
            }
        },
    )

    workflow: WorkflowDefinitionSchema = Field(..., description="Workflow DAG definition to execute.")
    inputs: dict[str, Any] = Field(
        default_factory=dict,
        description="Initial workflow inputs resolved via {{input.<field>}} references.",
    )


class WorkflowErrorSchema(BaseModel):
    code: str
    message: str


class WorkflowAgentMetadataSchema(BaseModel):
    status: str | None = None
    model: str | None = None
    stepsExecuted: int | None = None
    totalToolCalls: int | None = None
    sourceReferences: list[str] = Field(default_factory=list)
    trace: list[AgentTraceStepSchema] = Field(default_factory=list)


class WorkflowNodeTraceSchema(BaseModel):
    nodeId: str
    nodeType: Literal["input", "tool", "agent", "agent_team", "condition", "output"]
    status: Literal["completed", "failed", "timed_out"]
    attemptCount: int
    durationMs: int
    inputSummary: str | None = None
    outputSummary: str | None = None
    selectedBranch: Literal["true", "false"] | None = None
    agentMetadata: WorkflowAgentMetadataSchema | None = None
    error: WorkflowErrorSchema | None = None


class WorkflowRunResponse(BaseModel):
    status: Literal["completed", "failed", "timed_out"]
    workflowName: str
    knowledgeBaseId: str | None
    finalOutput: dict[str, Any] | None
    executedNodes: int
    durationMs: int
    sources: list[AgentSourceSchema]
    sourceReferences: list[str]
    error: WorkflowErrorSchema | None = None
    trace: list[WorkflowNodeTraceSchema]


WorkflowRunStatus = Literal[
    "queued",
    "running",
    "completed",
    "failed",
    "timed_out",
    "cancelled",
]

WorkflowStepStatus = Literal[
    "running",
    "completed",
    "failed",
    "timed_out",
    "cancelled",
]


class WorkflowRunSubmitResponse(BaseModel):
    runId: str
    workflowName: str
    knowledgeBaseId: str | None
    status: WorkflowRunStatus
    createdAt: str


class WorkflowRunSummarySchema(BaseModel):
    id: str
    workflowName: str
    knowledgeBaseId: str | None
    status: WorkflowRunStatus
    executedNodes: int
    currentNodeId: str | None = None
    durationMs: int | None = None
    queueWaitMs: int | None = None
    error: WorkflowErrorSchema | None = None
    cancelRequestedAt: str | None = None
    createdAt: str
    startedAt: str | None = None
    completedAt: str | None = None


class WorkflowRunListResponse(BaseModel):
    runs: list[WorkflowRunSummarySchema]
    total: int
    limit: int
    offset: int


class WorkflowRunDetailResponse(WorkflowRunSummarySchema):
    inputMetadata: dict[str, Any] = Field(default_factory=dict)
    finalOutput: dict[str, Any] | None = None
    sources: list[AgentSourceSchema] = Field(default_factory=list)
    sourceReferences: list[str] = Field(default_factory=list)
    workflowDefinition: WorkflowDefinitionSchema | None = None


class WorkflowViewportSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    x: StrictInt | StrictFloat
    y: StrictInt | StrictFloat
    zoom: StrictInt | StrictFloat


class WorkflowPresentationSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    viewport: WorkflowViewportSchema | None = None


class SavedWorkflowSaveRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    definition: WorkflowDefinitionSchema = Field(
        ..., description="Validated workflow definition to persist."
    )
    presentation: WorkflowPresentationSchema | None = Field(
        default=None, description="Optional canvas viewport layout metadata."
    )


class SavedWorkflowResponse(BaseModel):
    id: str
    name: str
    description: str
    knowledgeBaseId: str | None = None
    knowledgeBaseMissing: bool = False
    definition: WorkflowDefinitionSchema
    presentation: dict[str, Any] | None = None
    createdAt: str
    updatedAt: str


class SavedWorkflowListResponse(BaseModel):
    workflows: list[SavedWorkflowResponse]
    total: int
    maxSaved: int


class WorkflowRunStepSchema(BaseModel):
    id: str
    runId: str
    nodeId: str
    nodeType: Literal["input", "tool", "agent", "agent_team", "condition", "output"]
    executionSequence: int
    status: WorkflowStepStatus
    attemptCount: int
    inputSummary: str | None = None
    outputSummary: str | None = None
    selectedBranch: Literal["true", "false"] | None = None
    agentMetadata: WorkflowAgentMetadataSchema | None = None
    error: WorkflowErrorSchema | None = None
    durationMs: int | None = None
    startedAt: str
    completedAt: str | None = None


class WorkflowRunStepListResponse(BaseModel):
    runId: str
    totalSteps: int
    steps: list[WorkflowRunStepSchema]


class WorkflowRunCancelResponse(BaseModel):
    runId: str
    status: WorkflowRunStatus
    cancelRequestedAt: str | None = None
    completedAt: str | None = None
    error: WorkflowErrorSchema | None = None


_EXAMPLE_AGENT_TEAM_DEFINITION: dict[str, Any] = {
    "name": "Document Analysis Team",
    "description": "Extract structured facts, analyze implications, and produce an executive summary.",
    "agents": [
        {
            "id": "extractor",
            "name": "Information Extraction Agent",
            "role": "Structured Extractor",
            "instructions": "Extract key entities, dates, metrics, and core topics using extract_structured_data.",
            "allowedTools": ["extract_structured_data"],
            "maxSteps": 3,
        },
        {
            "id": "analyst",
            "name": "Analysis Agent",
            "role": "Domain Analyst",
            "instructions": "Analyze the extracted facts and input text for risks and actionable insights.",
            "allowedTools": [],
            "maxSteps": 3,
        },
        {
            "id": "summarizer",
            "name": "Summary Agent",
            "role": "Executive Summarizer",
            "instructions": "Summarize the verified findings concisely using summarize_text.",
            "allowedTools": ["summarize_text"],
            "maxSteps": 2,
        },
    ],
}


class AgentTeamMemberSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: StrictStr = Field(..., description="Unique team member identifier.")
    name: StrictStr = Field(..., description="Display name of the specialized agent.")
    role: StrictStr = Field(..., description="Role/responsibility of this agent.")
    instructions: StrictStr = Field(..., description="Agent-specific operating instructions.")
    allowedTools: list[StrictStr] = Field(
        default_factory=list,
        description="Registered tools permitted for this agent.",
    )
    maxSteps: StrictInt | None = Field(
        default=None,
        description="Maximum reasoning steps for this agent (1 to 5, default 3).",
    )


class AgentTeamDefinitionSchema(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        json_schema_extra={"example": _EXAMPLE_AGENT_TEAM_DEFINITION},
    )

    name: StrictStr = Field(..., description="Agent team name (1 to 120 characters).")
    description: StrictStr | None = Field(
        default=None, description="Optional team description (max 1,000 characters)."
    )
    knowledgeBaseId: StrictStr | None = Field(
        default=None,
        description="Optional team-level knowledge base UUID inherited by KB-enabled agents.",
    )
    agents: list[AgentTeamMemberSchema] = Field(
        ..., description="Ordered list of specialized agents (1 to 4)."
    )


class AgentTeamValidateResponse(BaseModel):
    valid: bool
    name: str
    description: str
    knowledgeBaseId: str | None
    agentCount: int
    agentIds: list[str]
    warnings: list[str] = Field(default_factory=list)


class AgentTeamRunRequest(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        json_schema_extra={
            "example": {
                "team": _EXAMPLE_AGENT_TEAM_DEFINITION,
                "task": (
                    "Analyze Q4 release readiness: backend tests reached 136 passing cases, migration 002 "
                    "was added on Dec 10, and team lead Priya Nair targets launch on Jan 15."
                ),
            }
        },
    )

    team: AgentTeamDefinitionSchema = Field(
        ..., description="Sequential multi-agent team definition."
    )
    task: StrictStr = Field(
        ..., description="User task to collaborate on (max 4,000 characters)."
    )


class AgentTeamHandoffMetadataSchema(BaseModel):
    truncated: bool
    entryTruncated: bool = False
    aggregateTruncated: bool = False
    handoffCharacters: int
    entryBoundedCharacters: int | None = None
    originalCharacters: int
    includedAgentIds: list[str]


class AgentTeamMemberResultSchema(BaseModel):
    agentId: str
    name: str
    role: str
    status: str
    model: str | None = None
    answer: str
    allowedTools: list[str]
    stepsExecuted: int
    totalToolCalls: int
    durationMs: int
    handoffMetadata: AgentTeamHandoffMetadataSchema | None = None
    sources: list[AgentSourceSchema] = Field(default_factory=list)
    sourceReferences: list[str] = Field(default_factory=list)
    trace: list[AgentTraceStepSchema] = Field(default_factory=list)
    error: WorkflowErrorSchema | None = None


class AgentTeamRunResponse(BaseModel):
    teamName: str
    status: Literal["completed", "failed", "timed_out", "budget_exhausted"]
    finalAnswer: str
    knowledgeBaseId: str | None
    agentResults: list[AgentTeamMemberResultSchema]
    agentsExecuted: int
    totalStepsExecuted: int
    totalToolCalls: int
    durationMs: int
    sources: list[AgentSourceSchema]
    sourceReferences: list[str]
    error: WorkflowErrorSchema | None = None


class SavedAgentTeamSaveRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    definition: AgentTeamDefinitionSchema = Field(
        ..., description="Validated multi-agent team definition to persist."
    )


class SavedAgentTeamResponse(BaseModel):
    id: str
    name: str
    description: str
    knowledgeBaseId: str | None = None
    knowledgeBaseMissing: bool = False
    definition: AgentTeamDefinitionSchema
    createdAt: str
    updatedAt: str


class SavedAgentTeamListResponse(BaseModel):
    teams: list[SavedAgentTeamResponse]
    total: int
    maxSaved: int


class TemplateSampleInputSchema(BaseModel):
    id: str
    label: str
    description: str | None = None
    inputs: dict[str, Any] = Field(default_factory=dict)


class AgentTeamTemplateSchema(BaseModel):
    id: str
    title: str
    description: str
    requiresKnowledgeBase: bool
    recommended: bool = True
    sampleTask: str | None = None
    expectedOutputSummary: str | None = None
    approachExplanation: str | None = None
    definition: AgentTeamDefinitionSchema


class AgentTeamTemplateListResponse(BaseModel):
    templates: list[AgentTeamTemplateSchema]
    totalTemplates: int


class WorkflowTemplateSchema(BaseModel):
    id: str
    title: str
    description: str
    requiredInputs: list[str]
    requiresKnowledgeBase: bool
    recommended: bool = True
    sampleInputs: list[TemplateSampleInputSchema] = Field(default_factory=list)
    expectedOutputSummary: str | None = None
    approachExplanation: str | None = None
    definition: WorkflowDefinitionSchema


class WorkflowTemplateListResponse(BaseModel):
    templates: list[WorkflowTemplateSchema]
    totalTemplates: int


ExecutionType = Literal[
    "llm_generation",
    "summarization",
    "extraction",
    "rag",
    "agent",
    "agent_team",
    "workflow",
]

ExecutionStatus = Literal[
    "queued",
    "running",
    "completed",
    "failed",
    "timed_out",
    "cancelled",
    "budget_exhausted",
]


class ExecutionSummarySchema(BaseModel):
    id: str
    executionType: ExecutionType
    operationName: str
    status: ExecutionStatus
    model: str | None = None
    knowledgeBaseId: str | None = None
    workflowRunId: str | None = None
    durationMs: int | None = None
    outputPreview: str | None = None
    metrics: dict[str, Any] = Field(default_factory=dict)
    error: WorkflowErrorSchema | None = None
    createdAt: str
    startedAt: str | None = None
    completedAt: str | None = None


class ExecutionListResponse(BaseModel):
    executions: list[ExecutionSummarySchema]
    total: int
    limit: int
    offset: int


class ExecutionDetailResponse(ExecutionSummarySchema):
    inputMetadata: dict[str, Any] = Field(default_factory=dict)


class ExecutionStatsResponse(BaseModel):
    totalExecutions: int
    successfulExecutions: int
    failedExecutions: int
    cancelledExecutions: int
    inProgressExecutions: int
    averageDurationMs: float | None = None
    countsByType: dict[str, int] = Field(default_factory=dict)
    countsByStatus: dict[str, int] = Field(default_factory=dict)


class AuthRegisterRequest(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        json_schema_extra={
            "example": {
                "name": "Priya Nair",
                "email": "priya@example.com",
                "password": "StrongPassword123!",
            }
        },
    )

    name: StrictStr = Field(..., description="Display name (1 to 120 characters).")
    email: StrictStr = Field(..., description="Unique account email address.")
    password: StrictStr = Field(..., description="Account password (8 to 128 characters).")
    inviteCode: StrictStr | None = Field(
        default=None,
        description="Required when the deployment runs in invite_only registration mode.",
    )


class AuthRegistrationPolicyResponse(BaseModel):
    mode: Literal["open", "invite_only", "closed"]
    inviteCodeRequired: bool


class AuthLoginRequest(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        json_schema_extra={
            "example": {
                "email": "priya@example.com",
                "password": "StrongPassword123!",
            }
        },
    )

    email: StrictStr = Field(..., description="Registered account email address.")
    password: StrictStr = Field(..., description="Account password.")


class AuthUserResponse(BaseModel):
    id: str
    name: str
    email: str
    status: Literal["active", "disabled"]
    createdAt: str
    updatedAt: str


class AuthTokenResponse(BaseModel):
    user: AuthUserResponse
    accessToken: str
    tokenType: Literal["bearer"] = "bearer"
    expiresIn: int = Field(..., description="Access token lifetime in seconds.")


class AuthLogoutResponse(BaseModel):
    loggedOut: bool


DOCUMENT_PROCESS_OPENAPI_EXTRA: dict[str, Any] = {
    "requestBody": {
        "required": True,
        "content": {
            "multipart/form-data": {
                "schema": {
                    "type": "object",
                    "required": ["file"],
                    "properties": {
                        "file": {
                            "type": "string",
                            "format": "binary",
                            "description": "PDF (.pdf) or UTF-8 TXT (.txt) file to process (max 5 MB).",
                        },
                        "chunkSize": {
                            "type": "integer",
                            "minimum": 1,
                            "default": 1000,
                            "description": "Optional chunk size in characters.",
                        },
                        "overlap": {
                            "type": "integer",
                            "minimum": 0,
                            "default": 200,
                            "description": "Optional overlap between chunks in characters.",
                        },
                    },
                }
            }
        },
    }
}

OPENAPI_TAGS: list[dict[str, str]] = [
    {"name": "Health", "description": "Service health and status checks."},
    {"name": "Authentication", "description": "First-party user registration, login, session refresh, and logout."},
    {"name": "LLM", "description": "Direct text generation using Google Gemini."},
    {"name": "Prompts", "description": "Prompt template discovery and rendering."},
    {"name": "Summarization", "description": "Reusable AI text summarization."},
    {"name": "Extraction", "description": "Structured JSON data extraction."},
    {"name": "Documents", "description": "PDF/TXT processing and text chunking."},
    {"name": "Embeddings", "description": "Text embedding vector generation."},
    {"name": "Retrieval", "description": "Semantic chunk search using cosine similarity."},
    {"name": "RAG", "description": "Retrieval-Augmented Generation grounded in document context."},
    {"name": "Knowledge Bases", "description": "Persistent knowledge bases, document ingestion, semantic search, and grounded RAG."},
    {"name": "Tools", "description": "Discovery of registered AI tool definitions and input schemas."},
    {"name": "Agents", "description": "Bounded Gemini function-calling agent execution with trace output."},
    {"name": "Agent Teams", "description": "Bounded sequential multi-agent orchestration, validation, and team templates."},
    {"name": "Workflows", "description": "Deterministic DAG workflow validation, templates, and execution engine."},
    {"name": "Executions", "description": "Unified execution history, filtering, details, and aggregate statistics."},
]

