export type ScalarValue = string | number | boolean | null;
export type ExtractedFieldValue = ScalarValue | ScalarValue[];

export type ToneOption = 'neutral' | 'professional' | 'casual' | 'concise';
export type SummaryLength = 'short' | 'medium' | 'long';
export type SummaryFormat = 'paragraph' | 'bullets';
export type ExtractionFieldType = 'string' | 'number' | 'boolean';
export type EmbeddingPurpose = 'document' | 'query';

export interface ErrorResponse {
  error: string;
  code: string;
  execution?: Record<string, unknown> | null;
}

export interface HealthResponse {
  status: string;
  message: string;
  timestamp: string;
}

// LLM & Prompts
export interface GenerateTextRequest {
  prompt: string;
  systemInstruction?: string;
}

export interface GenerateTextResponse {
  text: string;
  model: string;
}

export interface TemplateParameterSchema {
  name: string;
  type: 'string' | 'string[]' | 'enum' | 'object';
  required: boolean;
  description: string;
  allowedValues?: string[] | null;
  defaultValue?: string | null;
}

export interface PromptTemplateSchema {
  id: string;
  name: string;
  description: string;
  parameters: TemplateParameterSchema[];
}

export interface PromptTemplatesListResponse {
  templates: PromptTemplateSchema[];
}

export interface RenderPromptRequest {
  templateId: string;
  params: Record<string, unknown>;
}

export interface RenderPromptResponse {
  templateId: string;
  prompt: string;
  systemInstruction?: string;
}

// Summarization & Extraction
export interface SummarizeRequest {
  text: string;
  length?: SummaryLength;
  tone?: ToneOption;
  format?: SummaryFormat;
}

export interface SummarizeResponse {
  summary: string;
  model: string;
  originalWordCount: number;
  summaryWordCount: number;
  reductionPercentage: number;
}

export interface ExtractRequest {
  text: string;
  fields: string[];
  fieldTypes?: Record<string, ExtractionFieldType>;
  tone?: ToneOption;
}

export interface ExtractResponse {
  data: Record<string, ExtractedFieldValue>;
  model: string;
  requestedFields: string[];
  extractedFields: number;
  missingFields: string[];
}

// Documents & Chunking
export interface TextChunkSchema {
  id: number;
  text: string;
  startIndex: number;
  endIndex: number;
  characterCount: number;
}

export interface DocumentProcessUploadParams {
  file: File;
  chunkSize?: number;
  overlap?: number;
}

export interface DocumentProcessResponse {
  filename: string;
  fileType: 'pdf' | 'txt';
  fileSize: number;
  pageCount: number | null;
  text: string;
  characterCount: number;
  wordCount: number;
  chunkCount: number;
  chunks: TextChunkSchema[];
}

export interface ChunkDocumentRequest {
  text: string;
  chunkSize?: number;
  overlap?: number;
}

export interface ChunkDocumentResponse {
  characterCount: number;
  chunkCount: number;
  chunks: TextChunkSchema[];
}

// Embeddings, Retrieval & Standalone RAG
export interface GenerateEmbeddingRequest {
  text: string;
  purpose?: EmbeddingPurpose;
}

export interface GenerateEmbeddingResponse {
  embedding: number[];
  model: string;
  dimensions: number;
}

export interface RetrievedChunkSchema extends TextChunkSchema {
  score: number;
}

export interface RetrievalSearchRequest {
  text: string;
  query: string;
  chunkSize?: number;
  overlap?: number;
  topK?: number;
  minScore?: number;
}

export interface RetrievalSearchResponse {
  query: string;
  model: string;
  dimensions: number;
  totalChunks: number;
  results: RetrievedChunkSchema[];
}

export interface RagChunkInput {
  id: number;
  text: string;
  startIndex?: number;
  endIndex?: number;
  characterCount?: number;
  metadata?: Record<string, unknown>;
}

export interface RagAskRequest {
  question: string;
  chunks?: RagChunkInput[];
  text?: string;
  chunkSize?: number;
  overlap?: number;
  topK?: number;
  minScore?: number;
  tone?: ToneOption;
}

export interface RagSourceSchema {
  id: number;
  reference: string;
  text: string;
  score: number;
  cited: boolean;
  startIndex: number;
  endIndex: number;
  characterCount: number;
  metadata?: Record<string, unknown> | null;
}

export interface RagAskResponse {
  answer: string;
  sources: RagSourceSchema[];
  sourceReferences: string[];
  retrievedChunks: number;
  usedChunks: number;
  contextCharacterCount: number;
  model: string | null;
  insufficientContext: boolean;
}

// Knowledge Bases
export interface KnowledgeBaseCreateRequest {
  name: string;
  description?: string;
}

export interface KnowledgeBaseResponse {
  id: string;
  name: string;
  description: string;
  documentCount: number;
  chunkCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeBaseListResponse {
  knowledgeBases: KnowledgeBaseResponse[];
}

export interface DeleteResourceResponse {
  deleted: boolean;
  id: string;
}

export interface KnowledgeBaseDocumentResponse {
  id: string;
  knowledgeBaseId: string;
  filename: string;
  fileType: 'pdf' | 'txt';
  fileSize: number;
  pageCount: number | null;
  characterCount: number;
  wordCount: number;
  chunkCount: number;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface KnowledgeBaseIngestResponse extends KnowledgeBaseDocumentResponse {
  embeddingModel: string;
  dimensions: number;
}

export interface KnowledgeBaseDocumentListResponse {
  knowledgeBaseId: string;
  documents: KnowledgeBaseDocumentResponse[];
}

export interface KnowledgeBaseDocumentDeleteResponse extends DeleteResourceResponse {
  knowledgeBaseId: string;
}

export interface KnowledgeBaseSearchRequest {
  query: string;
  topK?: number;
  minScore?: number;
}

export interface KnowledgeBaseChunkResultSchema {
  chunkId: string;
  documentId: string;
  filename: string;
  chunkIndex: number;
  text: string;
  startIndex: number;
  endIndex: number;
  characterCount: number;
  score: number;
  metadata: Record<string, unknown>;
}

export interface KnowledgeBaseSearchResponse {
  knowledgeBaseId: string;
  query: string;
  model: string;
  dimensions: number;
  totalResults: number;
  results: KnowledgeBaseChunkResultSchema[];
}

export interface KnowledgeBaseAskRequest {
  question: string;
  topK?: number;
  minScore?: number;
  tone?: ToneOption;
}

export interface KnowledgeBaseRagSourceSchema extends RagSourceSchema {
  chunkId: string;
  documentId: string;
  filename: string;
  chunkIndex: number;
}

export interface KnowledgeBaseAskResponse {
  knowledgeBaseId: string;
  answer: string;
  sources: KnowledgeBaseRagSourceSchema[];
  sourceReferences: string[];
  retrievedChunks: number;
  usedChunks: number;
  contextCharacterCount: number;
  model: string | null;
  insufficientContext: boolean;
}

// Tools & Single Agent
export interface ToolSchema {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  requiresKnowledgeBase: boolean;
}

export interface ToolListResponse {
  tools: ToolSchema[];
  totalTools: number;
}

export interface AgentRunRequest {
  task: string;
  knowledgeBaseId?: string;
  maxSteps?: number;
}

export interface AgentTraceErrorSchema {
  code: string;
  message: string;
}

export interface AgentTraceStepSchema {
  step: number;
  iteration: number;
  toolName: string;
  arguments: Record<string, unknown>;
  status: 'completed' | 'failed' | 'timed_out';
  resultSummary?: string | null;
  durationMs: number;
  error?: AgentTraceErrorSchema | null;
}

export interface AgentSourceSchema {
  chunkId?: string | null;
  documentId?: string | null;
  filename?: string | null;
  chunkIndex?: number | null;
  score?: number | null;
  reference?: string | null;
  cited: boolean;
}

export type AgentRunStatus =
  | 'completed'
  | 'max_steps_reached'
  | 'max_tool_calls_reached'
  | 'timed_out';

export interface AgentRunResponse {
  answer: string;
  status: AgentRunStatus;
  model: string | null;
  knowledgeBaseId: string | null;
  stepsExecuted: number;
  totalToolCalls: number;
  durationMs: number;
  sources: AgentSourceSchema[];
  sourceReferences: string[];
  trace: AgentTraceStepSchema[];
}

// Agent Teams
export interface AgentTeamMemberSchema {
  id: string;
  name: string;
  role: string;
  instructions: string;
  allowedTools: string[];
  maxSteps?: number;
}

export interface AgentTeamDefinitionSchema {
  name: string;
  description?: string;
  knowledgeBaseId?: string;
  agents: AgentTeamMemberSchema[];
}

export interface AgentTeamValidateResponse {
  valid: boolean;
  name: string;
  description: string;
  knowledgeBaseId: string | null;
  agentCount: number;
  agentIds: string[];
  warnings: string[];
}

export interface AgentTeamRunRequest {
  team: AgentTeamDefinitionSchema;
  task: string;
}

export interface AgentTeamHandoffMetadataSchema {
  truncated: boolean;
  entryTruncated?: boolean;
  aggregateTruncated?: boolean;
  handoffCharacters: number;
  entryBoundedCharacters?: number | null;
  originalCharacters: number;
  includedAgentIds: string[];
}

export interface AgentTeamMemberResultSchema {
  agentId: string;
  name: string;
  role: string;
  status: string;
  model?: string | null;
  answer: string;
  allowedTools: string[];
  stepsExecuted: number;
  totalToolCalls: number;
  durationMs: number;
  handoffMetadata?: AgentTeamHandoffMetadataSchema | null;
  sources: AgentSourceSchema[];
  sourceReferences: string[];
  trace: AgentTraceStepSchema[];
  error?: WorkflowErrorSchema | null;
}

export type AgentTeamRunStatus = 'completed' | 'failed' | 'timed_out' | 'budget_exhausted';

export interface AgentTeamRunResponse {
  teamName: string;
  status: AgentTeamRunStatus;
  finalAnswer: string;
  knowledgeBaseId: string | null;
  agentResults: AgentTeamMemberResultSchema[];
  agentsExecuted: number;
  totalStepsExecuted: number;
  totalToolCalls: number;
  durationMs: number;
  sources: AgentSourceSchema[];
  sourceReferences: string[];
  error?: WorkflowErrorSchema | null;
}

export interface TemplateSampleInputSchema {
  id: string;
  label: string;
  description?: string | null;
  inputs: Record<string, unknown>;
}

export interface AgentTeamTemplateSchema {
  id: string;
  title: string;
  description: string;
  requiresKnowledgeBase: boolean;
  recommended?: boolean;
  sampleTask?: string | null;
  expectedOutputSummary?: string | null;
  approachExplanation?: string | null;
  definition: AgentTeamDefinitionSchema;
}

export interface AgentTeamTemplateListResponse {
  templates: AgentTeamTemplateSchema[];
  totalTemplates: number;
}

export interface SavedAgentTeamSaveRequest {
  definition: AgentTeamDefinitionSchema;
}

export interface SavedAgentTeamResponse {
  id: string;
  name: string;
  description: string;
  knowledgeBaseId?: string | null;
  knowledgeBaseMissing?: boolean;
  definition: AgentTeamDefinitionSchema;
  createdAt: string;
  updatedAt: string;
}

export interface SavedAgentTeamListResponse {
  teams: SavedAgentTeamResponse[];
  total: number;
  maxSaved: number;
}

// Workflows & Persistent Workflow Runs
export type WorkflowNodeType =
  | 'input'
  | 'tool'
  | 'agent'
  | 'agent_team'
  | 'condition'
  | 'output';

export type ConditionOperator =
  | 'equals'
  | 'not_equals'
  | 'greater_than'
  | 'greater_than_or_equal'
  | 'less_than'
  | 'less_than_or_equal'
  | 'contains'
  | 'exists';

export interface WorkflowPositionSchema {
  x: number;
  y: number;
}

export interface WorkflowRetryPolicySchema {
  maxRetries: number;
}

export interface WorkflowNodeSchema {
  id: string;
  type: WorkflowNodeType;
  label?: string;
  position?: WorkflowPositionSchema;
  config: Record<string, unknown>;
  retry?: WorkflowRetryPolicySchema;
}

export interface WorkflowEdgeSchema {
  id?: string;
  source: string;
  target: string;
  condition?: 'true' | 'false';
}

export interface WorkflowDefinitionSchema {
  name: string;
  description?: string;
  entryNode: string;
  knowledgeBaseId?: string;
  nodes: WorkflowNodeSchema[];
  edges: WorkflowEdgeSchema[];
}

export interface WorkflowValidateResponse {
  valid: boolean;
  name: string;
  entryNode: string;
  knowledgeBaseId: string | null;
  nodeCount: number;
  edgeCount: number;
  reachableNodes: string[];
  warnings: string[];
}

export interface WorkflowRunRequest {
  workflow: WorkflowDefinitionSchema;
  inputs: Record<string, unknown>;
}

export interface WorkflowErrorSchema {
  code: string;
  message: string;
}

export interface WorkflowAgentMetadataSchema {
  status?: string | null;
  model?: string | null;
  stepsExecuted?: number | null;
  totalToolCalls?: number | null;
  sourceReferences: string[];
  trace: AgentTraceStepSchema[];
}

export interface WorkflowNodeTraceSchema {
  nodeId: string;
  nodeType: WorkflowNodeType;
  status: 'completed' | 'failed' | 'timed_out';
  attemptCount: number;
  durationMs: number;
  inputSummary?: string | null;
  outputSummary?: string | null;
  selectedBranch?: 'true' | 'false' | null;
  agentMetadata?: WorkflowAgentMetadataSchema | null;
  error?: WorkflowErrorSchema | null;
}

export interface WorkflowRunResponse {
  status: 'completed' | 'failed' | 'timed_out';
  workflowName: string;
  knowledgeBaseId: string | null;
  finalOutput: Record<string, unknown> | null;
  executedNodes: number;
  durationMs: number;
  sources: AgentSourceSchema[];
  sourceReferences: string[];
  error?: WorkflowErrorSchema | null;
  trace: WorkflowNodeTraceSchema[];
}

export type WorkflowRunStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'timed_out'
  | 'cancelled';

export type WorkflowStepStatus =
  | 'running'
  | 'completed'
  | 'failed'
  | 'timed_out'
  | 'cancelled';

export interface WorkflowRunSubmitResponse {
  runId: string;
  workflowName: string;
  knowledgeBaseId: string | null;
  status: WorkflowRunStatus;
  createdAt: string;
}

export interface WorkflowRunSummarySchema {
  id: string;
  workflowName: string;
  knowledgeBaseId: string | null;
  status: WorkflowRunStatus;
  executedNodes: number;
  currentNodeId?: string | null;
  durationMs?: number | null;
  queueWaitMs?: number | null;
  error?: WorkflowErrorSchema | null;
  cancelRequestedAt?: string | null;
  createdAt: string;
  startedAt?: string | null;
  completedAt?: string | null;
}

export interface WorkflowRunListParams {
  limit?: number;
  offset?: number;
  status?: WorkflowRunStatus;
}

export interface WorkflowRunListResponse {
  runs: WorkflowRunSummarySchema[];
  total: number;
  limit: number;
  offset: number;
}

export interface WorkflowRunDetailResponse extends WorkflowRunSummarySchema {
  inputMetadata: Record<string, unknown>;
  finalOutput: Record<string, unknown> | null;
  sources: AgentSourceSchema[];
  sourceReferences: string[];
  workflowDefinition?: WorkflowDefinitionSchema | null;
}

export interface WorkflowPresentationSchema {
  viewport?: {
    x: number;
    y: number;
    zoom: number;
  };
}

export interface SavedWorkflowSaveRequest {
  definition: WorkflowDefinitionSchema;
  presentation?: WorkflowPresentationSchema;
}

export interface SavedWorkflowResponse {
  id: string;
  name: string;
  description: string;
  knowledgeBaseId?: string | null;
  knowledgeBaseMissing?: boolean;
  definition: WorkflowDefinitionSchema;
  presentation?: WorkflowPresentationSchema | null;
  createdAt: string;
  updatedAt: string;
}

export interface SavedWorkflowListResponse {
  workflows: SavedWorkflowResponse[];
  total: number;
  maxSaved: number;
}

export interface DeleteResourceResponse {
  deleted: boolean;
  id: string;
}

export interface WorkflowRunStepSchema {
  id: string;
  runId: string;
  nodeId: string;
  nodeType: WorkflowNodeType;
  executionSequence: number;
  status: WorkflowStepStatus;
  attemptCount: number;
  inputSummary?: string | null;
  outputSummary?: string | null;
  selectedBranch?: 'true' | 'false' | null;
  agentMetadata?: WorkflowAgentMetadataSchema | null;
  error?: WorkflowErrorSchema | null;
  durationMs?: number | null;
  startedAt: string;
  completedAt?: string | null;
}

export interface WorkflowRunStepListResponse {
  runId: string;
  totalSteps: number;
  steps: WorkflowRunStepSchema[];
}

export interface WorkflowRunCancelResponse {
  runId: string;
  status: WorkflowRunStatus;
  cancelRequestedAt?: string | null;
  completedAt?: string | null;
  error?: WorkflowErrorSchema | null;
}

export interface WorkflowTemplateSchema {
  id: string;
  title: string;
  description: string;
  requiredInputs: string[];
  requiresKnowledgeBase: boolean;
  recommended?: boolean;
  sampleInputs?: TemplateSampleInputSchema[];
  expectedOutputSummary?: string | null;
  approachExplanation?: string | null;
  definition: WorkflowDefinitionSchema;
}

export interface WorkflowTemplateListResponse {
  templates: WorkflowTemplateSchema[];
  totalTemplates: number;
}

// Unified Execution History
export type ExecutionType =
  | 'llm_generation'
  | 'summarization'
  | 'extraction'
  | 'rag'
  | 'agent'
  | 'agent_team'
  | 'workflow';

export type ExecutionStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'timed_out'
  | 'cancelled'
  | 'budget_exhausted';

export interface ExecutionListParams {
  limit?: number;
  offset?: number;
  executionType?: ExecutionType;
  status?: ExecutionStatus;
  knowledgeBaseId?: string;
  fromDate?: string;
  toDate?: string;
}

export interface ExecutionStatsParams {
  executionType?: ExecutionType;
  status?: ExecutionStatus;
  knowledgeBaseId?: string;
  fromDate?: string;
  toDate?: string;
}

export interface ExecutionSummarySchema {
  id: string;
  executionType: ExecutionType;
  operationName: string;
  status: ExecutionStatus;
  model?: string | null;
  knowledgeBaseId?: string | null;
  workflowRunId?: string | null;
  durationMs?: number | null;
  outputPreview?: string | null;
  metrics: Record<string, unknown>;
  error?: WorkflowErrorSchema | null;
  createdAt: string;
  startedAt?: string | null;
  completedAt?: string | null;
}

export interface ExecutionListResponse {
  executions: ExecutionSummarySchema[];
  total: number;
  limit: number;
  offset: number;
}

export interface ExecutionDetailResponse extends ExecutionSummarySchema {
  inputMetadata: Record<string, unknown>;
}

export interface ExecutionStatsResponse {
  totalExecutions: number;
  successfulExecutions: number;
  failedExecutions: number;
  cancelledExecutions: number;
  inProgressExecutions: number;
  averageDurationMs?: number | null;
  countsByType: Record<string, number>;
  countsByStatus: Record<string, number>;
}

// Authentication & User Session
export interface AuthUser {
  id: string;
  name: string;
  email: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface AuthTokenResponse {
  user: AuthUser;
  accessToken: string;
  tokenType: 'bearer';
  expiresIn: number;
}

export interface AuthLogoutResponse {
  loggedOut: boolean;
}

export interface AuthRegisterRequest {
  name: string;
  email: string;
  password: string;
  inviteCode?: string;
}

export interface AuthRegistrationPolicyResponse {
  mode: 'open' | 'invite_only' | 'closed';
  inviteCodeRequired: boolean;
}

export interface AuthLoginRequest {
  email: string;
  password: string;
}
