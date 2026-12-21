import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent, FormEvent } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileText,
  MessageSquareText,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
  UploadCloud,
  Users,
  Workflow,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  useDeleteKnowledgeBaseDocument,
  useIngestKnowledgeBaseDocument,
  useKnowledgeBaseDocuments,
} from '../../hooks/useKnowledgeBases';
import { formatTimestamp } from '../../lib/executionUtils';
import {
  DEFAULT_CHUNK_OVERLAP,
  DEFAULT_CHUNK_SIZE,
  formatFileSize,
  getValidMaxOverlap,
  isUncertainIngestionError,
  MAX_CHUNK_SIZE,
  MAX_INGEST_CHUNKS,
  MAX_PDF_PAGES,
  validateChunkSettings,
  validateDocumentFile,
} from '../../lib/knowledgeBaseUtils';
import type {
  KnowledgeBaseDocumentResponse,
  KnowledgeBaseIngestResponse,
} from '../../types/api';
import { FriendlyErrorCard } from '../shared/FriendlyErrorCard';
import {
  Button,
  buttonStyles,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CopyButton,
  EmptyState,
  InfoHelp,
  Input,
  JsonViewer,
  LoadingSpinner,
  Skeleton,
  StatusIndicator,
} from '../ui';
import { DeleteConfirmModal } from './DeleteConfirmModal';

export interface DocumentsTabProps {
  kbId: string;
  onNavigateTab?: (tab: 'search' | 'ask') => void;
}

export function DocumentsTab({ kbId, onNavigateTab }: DocumentsTabProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const docsQuery = useKnowledgeBaseDocuments(kbId);
  const ingestMutation = useIngestKnowledgeBaseDocument(kbId);
  const deleteDocMutation = useDeleteKnowledgeBaseDocument(kbId);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [showAdvanced, setShowAdvanced] = useState(false);
  const [chunkSizeInput, setChunkSizeInput] = useState(String(DEFAULT_CHUNK_SIZE));
  const [overlapInput, setOverlapInput] = useState(String(DEFAULT_CHUNK_OVERLAP));

  const [lastIngested, setLastIngested] = useState<KnowledgeBaseIngestResponse | null>(
    null,
  );
  const [expandedDocMeta, setExpandedDocMeta] = useState<Record<string, boolean>>({});
  const [deleteTarget, setDeleteTarget] = useState<KnowledgeBaseDocumentResponse | null>(
    null,
  );
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  useEffect(() => {
    setSelectedFile(null);
    setFileError(null);
    setLastIngested(null);
    setDeleteTarget(null);
    setStatusNotice(null);
    ingestMutation.reset();
    deleteDocMutation.reset();
  }, [kbId]);

  const chunkValidation = validateChunkSettings(chunkSizeInput, overlapInput);
  const documents = docsQuery.data?.documents ?? [];

  const handleSelectFile = (file: File | null | undefined) => {
    setLastIngested(null);
    setStatusNotice(null);
    ingestMutation.reset();

    if (!file) {
      setSelectedFile(null);
      setFileError(null);
      return;
    }

    const result = validateDocumentFile(file);
    if (!result.valid) {
      setSelectedFile(file);
      setFileError(result.error ?? 'Invalid file selected.');
      return;
    }

    setSelectedFile(file);
    setFileError(null);
  };

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    handleSelectFile(file);
    // Reset native value so choosing the same file again still fires onChange.
    event.target.value = '';
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    if (ingestMutation.isPending) {
      return;
    }
    const droppedFile = event.dataTransfer.files?.[0] ?? null;
    handleSelectFile(droppedFile);
  };

  const handleUploadSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (ingestMutation.isPending) {
      return;
    }

    const fileCheck = validateDocumentFile(selectedFile);
    if (!fileCheck.valid || !selectedFile) {
      setFileError(fileCheck.error ?? 'Please select a valid PDF or TXT file.');
      return;
    }

    if (!chunkValidation.valid) {
      setShowAdvanced(true);
      return;
    }

    setStatusNotice(null);
    try {
      const response = await ingestMutation.mutateAsync({
        file: selectedFile,
        chunkSize: chunkValidation.chunkSize,
        overlap: chunkValidation.overlap,
      });
      setLastIngested(response);
      setSelectedFile(null);
      setFileError(null);
    } catch {
      // Handled via ingestMutation.error UI below.
    }
  };

  const handleConfirmDeleteDoc = async () => {
    if (!deleteTarget) {
      return;
    }
    const name = deleteTarget.filename;
    try {
      await deleteDocMutation.mutateAsync(deleteTarget.id);
      setDeleteTarget(null);
      setStatusNotice(
        `Document "${name}" and its indexed text segments were deleted from this knowledge base.`,
      );
    } catch {
      // Surfacing error inside DeleteConfirmModal cleanly.
    }
  };

  const toggleDocMetadata = (docId: string) => {
    setExpandedDocMeta((prev) => ({ ...prev, [docId]: !prev[docId] }));
  };

  return (
    <div className="space-y-6">
      {/* Add Document Card */}
      <Card variant="elevated">
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#DBEAFE] text-[#0284C7]">
                <UploadCloud className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <span>Add Document</span>
              <InfoHelp topicId="documentIngestion" />
              <InfoHelp topicId="supportedFileTypes" ariaLabel="About supported file types and limits" />
            </CardTitle>
            <CardDescription>
              Upload a PDF or UTF-8 TXT file to split it into text segments, compute
              embeddings, and index it for search and Q&amp;A.
            </CardDescription>
          </div>
        </CardHeader>

        <CardContent>
          <form onSubmit={handleUploadSubmit} className="space-y-4">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.txt,application/pdf,text/plain"
              aria-label="Select PDF or TXT document"
              className="hidden"
              disabled={ingestMutation.isPending}
              onChange={handleFileInputChange}
            />

            {/* Drag and Drop Target */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                if (!ingestMutation.isPending) {
                  setIsDragging(true);
                }
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              className={`rounded-2xl border-2 border-dashed px-5 py-6 text-center transition-colors ${
                isDragging
                  ? 'border-[#635BDB] bg-[#EDE9FE]/55'
                  : 'border-[#CBD5E1] bg-[#F8FAFC] hover:border-[#94A3B8]'
              }`}
            >
              <div className="mx-auto mb-2.5 flex h-11 w-11 items-center justify-center rounded-2xl border border-[#DDD6FE] bg-[#EDE9FE] text-[#635BDB]">
                <UploadCloud className="h-5 w-5" aria-hidden="true" />
              </div>
              <p className="text-xs font-semibold text-[#1E293B]">
                Drag and drop a PDF or TXT file here, or choose one from your computer
              </p>
              <div className="mt-2.5 flex flex-wrap items-center justify-center gap-1.5 text-[11px]">
                <span className="rounded-full border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-0.5 text-[#475569]">
                  PDF or UTF-8 TXT
                </span>
                <span className="rounded-full border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-0.5 text-[#475569]">
                  Max 5 MB
                </span>
                <span className="rounded-full border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-0.5 text-[#475569]">
                  Up to {MAX_PDF_PAGES} PDF pages
                </span>
                <span className="rounded-full border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-0.5 text-[#475569]">
                  Max {MAX_INGEST_CHUNKS} segments (no OCR)
                </span>
              </div>
              <div className="mt-3.5">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={ingestMutation.isPending}
                  onClick={() => fileInputRef.current?.click()}
                >
                  Choose PDF or TXT File
                </Button>
              </div>
              <p className="mt-3 text-[11px] text-[#64748B] max-w-xl mx-auto leading-relaxed">
                Original binary files are discarded after processing. Extracted text chunks and
                3,072-dim vectors are saved in PostgreSQL and sent to Google Gemini for embeddings
                and Q&amp;A. Avoid sensitive files unless authorized.
              </p>
            </div>

            {/* Selected File Preview */}
            {selectedFile ? (
              <div className="rounded-xl border border-[#C7D2FE] bg-[#EEF2FF]/60 p-3.5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-3 min-w-0">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#C7D2FE] bg-[#FFFFFF] font-mono text-[10px] font-semibold text-[#5145CD]">
                    {selectedFile.name.toLowerCase().endsWith('.pdf') ? 'PDF' : 'TXT'}
                  </span>
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs font-semibold text-[#1E293B] truncate">
                      {selectedFile.name}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#475569]">
                      <span className="font-mono">{formatFileSize(selectedFile.size)}</span>
                      <span>·</span>
                      <code className="font-mono text-[#334155]">
                        {selectedFile.type || (selectedFile.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'text/plain')}
                      </code>
                      <span>· Ready for ingestion</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={ingestMutation.isPending}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    Replace
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label="Remove selected file"
                    disabled={ingestMutation.isPending}
                    onClick={() => handleSelectFile(null)}
                    leftIcon={<X className="h-3.5 w-3.5" />}
                  >
                    Remove
                  </Button>
                </div>
              </div>
            ) : null}

            {fileError ? (
              <div
                role="alert"
                className="rounded-xl border border-[#FECDD3] bg-[#FFF1F2] px-3.5 py-2.5 text-xs text-[#BE123C]"
              >
                {fileError}
              </div>
            ) : null}

            {/* Advanced Processing Settings */}
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]">
              <button
                type="button"
                aria-expanded={showAdvanced}
                onClick={() => setShowAdvanced((prev) => !prev)}
                className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left text-xs font-medium text-[#334155] hover:text-[#1E293B] cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <Settings2 className="h-3.5 w-3.5 text-[#635BDB]" aria-hidden="true" />
                  <span>Advanced Processing Settings</span>
                  <span className="font-mono text-[11px] text-[#64748B]">
                    ({chunkSizeInput || DEFAULT_CHUNK_SIZE} chars ·{' '}
                    {overlapInput || DEFAULT_CHUNK_OVERLAP} overlap)
                  </span>
                </span>
                {showAdvanced ? (
                  <ChevronDown className="h-4 w-4 text-[#64748B]" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-[#64748B]" aria-hidden="true" />
                )}
              </button>

              {showAdvanced ? (
                <div className="border-t border-[#E2E8F0] bg-[#FFFFFF] rounded-b-xl p-4 grid gap-4 sm:grid-cols-2">
                  <Input
                    type="number"
                    min={1}
                    max={MAX_CHUNK_SIZE}
                    step={1}
                    label="Text Segment Size (chunkSize)"
                    helpTopicId="chunkSize"
                    value={chunkSizeInput}
                    disabled={ingestMutation.isPending}
                    error={chunkValidation.errors.chunkSize}
                    hint={`Characters per segment (1–${MAX_CHUNK_SIZE.toLocaleString()}, default ${DEFAULT_CHUNK_SIZE}).`}
                    onChange={(e) => setChunkSizeInput(e.target.value)}
                  />

                  <Input
                    type="number"
                    min={0}
                    max={getValidMaxOverlap(chunkSizeInput)}
                    step={1}
                    label="Shared Text Between Segments (overlap)"
                    helpTopicId="chunkOverlap"
                    value={overlapInput}
                    disabled={ingestMutation.isPending}
                    error={chunkValidation.errors.overlap}
                    hint={`Characters repeated between consecutive segments (< segment size, default ${DEFAULT_CHUNK_OVERLAP}).`}
                    onChange={(e) => setOverlapInput(e.target.value)}
                  />
                </div>
              ) : null}
            </div>

            {/* Ingestion Loading State */}
            {ingestMutation.isPending ? (
              <div
                role="status"
                className="flex items-start gap-3 rounded-xl border border-[#BFDBFE] bg-[#DBEAFE]/65 p-3.5 text-xs text-[#1E40AF]"
              >
                <LoadingSpinner size="sm" label="Processing document" className="mt-0.5 shrink-0" />
                <div className="space-y-1">
                  <div className="font-semibold text-[#1E3A8A]">
                    AgentFlow is processing and indexing your document…
                  </div>
                  <p className="text-[#1E40AF]">
                    Extracting text, dividing into overlapping segments, generating 3072-dim
                    document embeddings, and saving atomically to PostgreSQL. Please keep this
                    page open.
                  </p>
                </div>
              </div>
            ) : null}

            {/* Uncertain Network Interruption vs Normal Error */}
            {ingestMutation.isError ? (
              isUncertainIngestionError(ingestMutation.error) ? (
                <div
                  role="alert"
                  className="rounded-xl border border-[#FED7AA] bg-[#FFEDD5]/75 p-4 space-y-2.5 text-xs"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle
                      className="h-4 w-4 text-[#D97706] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div className="space-y-1">
                      <div className="font-semibold text-[#7C2D12]">
                        Connection interrupted — ingestion outcome uncertain
                      </div>
                      <p className="text-[#9A3412] leading-relaxed">
                        The upload request was interrupted or timed out before a confirmation
                        arrived. Check the document inventory below before re-uploading so you do
                        not create a duplicate document if indexing completed on the server.
                      </p>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      void docsQuery.refetch();
                    }}
                    leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                  >
                    Refresh Document Inventory
                  </Button>
                </div>
              ) : (
                <FriendlyErrorCard
                  error={ingestMutation.error}
                  resourceLabel="Document ingestion"
                />
              )
            ) : null}

            <div className="flex justify-end">
              <Button
                type="submit"
                variant="primary"
                size="md"
                disabled={!selectedFile || Boolean(fileError) || !chunkValidation.valid}
                loading={ingestMutation.isPending}
                leftIcon={<UploadCloud className="h-4 w-4" />}
              >
                {ingestMutation.isPending ? 'Processing & Indexing…' : 'Upload & Index Document'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Successful Ingestion Summary */}
      {lastIngested ? (
        <Card className="border-[#A7F3D0] bg-[#D1FAE5]/45">
          <CardHeader className="border-[#A7F3D0]">
            <div className="flex items-start gap-2.5">
              <CheckCircle2
                className="h-4 w-4 text-[#059669] mt-0.5 shrink-0"
                aria-hidden="true"
              />
              <div>
                <CardTitle className="flex items-center gap-2 text-[#065F46]">
                  <span>Document Indexed Successfully</span>
                  <InfoHelp topicId="documentMetrics" />
                </CardTitle>
                <CardDescription className="text-[#047857]">
                  {lastIngested.filename} is stored and searchable in this knowledge base.
                </CardDescription>
              </div>
            </div>
            <CopyButton value={lastIngested.id} label="Copy Doc ID" />
          </CardHeader>

          <CardContent className="grid gap-2.5 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 text-xs">
            <div className="rounded-xl border border-[#A7F3D0] bg-[#FFFFFF]/85 px-3 py-2">
              <div className="text-[11px] text-[#047857]">Indexed Segments</div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-[#1E293B] tabular-nums">
                {lastIngested.chunkCount}
              </div>
            </div>
            <div className="rounded-xl border border-[#A7F3D0] bg-[#FFFFFF]/85 px-3 py-2">
              <div className="text-[11px] text-[#047857]">Word Count</div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-[#1E293B] tabular-nums">
                {lastIngested.wordCount.toLocaleString()}
              </div>
            </div>
            <div className="rounded-xl border border-[#A7F3D0] bg-[#FFFFFF]/85 px-3 py-2">
              <div className="text-[11px] text-[#047857]">Characters</div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-[#1E293B] tabular-nums">
                {lastIngested.characterCount.toLocaleString()}
              </div>
            </div>
            <div className="rounded-xl border border-[#A7F3D0] bg-[#FFFFFF]/85 px-3 py-2">
              <div className="text-[11px] text-[#047857]">PDF Pages</div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-[#1E293B] tabular-nums">
                {lastIngested.pageCount !== null ? lastIngested.pageCount : '—'}
              </div>
            </div>
            <div className="rounded-xl border border-[#A7F3D0] bg-[#FFFFFF]/85 px-3 py-2">
              <div className="text-[11px] text-[#047857]">Representation Model</div>
              <div className="mt-0.5 font-mono text-xs text-[#1E293B] break-all">
                {lastIngested.embeddingModel}
              </div>
            </div>
            <div className="rounded-xl border border-[#A7F3D0] bg-[#FFFFFF]/85 px-3 py-2">
              <div className="text-[11px] text-[#047857]">Vector Dimensions</div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-[#1E293B] tabular-nums">
                {lastIngested.dimensions}
              </div>
            </div>
          </CardContent>

          <div className="px-4 pb-4 pt-2 border-t border-[#A7F3D0] flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-xs font-medium text-[#065F46]">Next steps for this document:</span>
            <div className="flex flex-wrap items-center gap-2">
              {onNavigateTab ? (
                <>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={() => onNavigateTab('ask')}
                    leftIcon={<MessageSquareText className="h-3.5 w-3.5" />}
                  >
                    Ask Your Documents
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => onNavigateTab('search')}
                    leftIcon={<Search className="h-3.5 w-3.5" />}
                  >
                    Smart Search
                  </Button>
                </>
              ) : (
                <>
                  <Link
                    to={`/knowledge-bases/${encodeURIComponent(kbId)}?tab=ask`}
                    className={buttonStyles({ variant: 'primary', size: 'sm' })}
                  >
                    <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Ask Your Documents</span>
                  </Link>
                  <Link
                    to={`/knowledge-bases/${encodeURIComponent(kbId)}?tab=search`}
                    className={buttonStyles({ variant: 'secondary', size: 'sm' })}
                  >
                    <Search className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Smart Search</span>
                  </Link>
                </>
              )}
              <Link
                to={`/agents?kbId=${encodeURIComponent(kbId)}`}
                className={buttonStyles({ variant: 'secondary', size: 'sm' })}
              >
                <Bot className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Use in AI Agent</span>
              </Link>
              <Link
                to={`/agents?tab=multi-agent&kbId=${encodeURIComponent(kbId)}`}
                className={buttonStyles({ variant: 'secondary', size: 'sm' })}
              >
                <Users className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Use in Multi-Agent Team</span>
              </Link>
              <Link
                to={`/workflows?kbId=${encodeURIComponent(kbId)}`}
                className={buttonStyles({ variant: 'secondary', size: 'sm' })}
              >
                <Workflow className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Use in Workflow Studio</span>
              </Link>
            </div>
          </div>
        </Card>
      ) : null}

      {statusNotice ? (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-xl border border-[#A7F3D0] bg-[#D1FAE5]/70 px-4 py-2.5 text-xs text-[#065F46]"
        >
          <span>{statusNotice}</span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            className="text-[#047857] hover:text-[#065F46] font-medium cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {/* Document Inventory */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Document Inventory</CardTitle>
            <CardDescription>
              Indexed files currently stored inside this knowledge base ({documents.length}{' '}
              {documents.length === 1 ? 'document' : 'documents'}).
            </CardDescription>
          </div>
          <Button
            variant="secondary"
            size="sm"
            loading={docsQuery.isFetching}
            onClick={() => {
              void docsQuery.refetch();
            }}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh
          </Button>
        </CardHeader>

        <CardContent className="p-0">
          {docsQuery.isPending && !docsQuery.data ? (
            <div className="p-4 space-y-2.5">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : null}

          {docsQuery.isError && !docsQuery.data ? (
            <div className="p-4">
              <FriendlyErrorCard
                error={docsQuery.error}
                resourceLabel="Document list"
                onRetry={() => {
                  void docsQuery.refetch();
                }}
              />
            </div>
          ) : null}

          {!docsQuery.isPending && !docsQuery.isError && documents.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<FileText className="h-5 w-5" aria-hidden="true" />}
                title="No documents uploaded yet"
                description="Use the uploader above to add your first PDF or TXT document to this knowledge base."
              />
            </div>
          ) : null}

          {documents.length > 0 ? (
            <div className="divide-y divide-[#E2E8F0]">
              {documents.map((doc) => {
                const metaExpanded = Boolean(expandedDocMeta[doc.id]);
                const embeddingModelFromMeta =
                  typeof doc.metadata?.embeddingModel === 'string'
                    ? doc.metadata.embeddingModel
                    : null;

                return (
                  <div key={doc.id} className="p-4 space-y-3 hover:bg-[#F8FAFC]/60 transition-colors">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`inline-flex h-6 px-1.5 items-center justify-center rounded-md border font-mono text-[10px] font-semibold uppercase ${
                              doc.fileType === 'pdf'
                                ? 'border-[#FECDD3] bg-[#FFF1F2] text-[#BE123C]'
                                : 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]'
                            }`}
                          >
                            {doc.fileType}
                          </span>
                          <span className="text-sm font-semibold text-[#1E293B] break-all">
                            {doc.filename}
                          </span>
                          <StatusIndicator
                            status="completed"
                            label="Indexed"
                            showDot={false}
                          />
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#64748B]">
                          <span className="font-mono rounded bg-[#F0F2F8] px-1.5 py-0.5 text-[11px] text-[#334155]">
                            {formatFileSize(doc.fileSize)}
                          </span>
                          <span>
                            <strong className="font-mono text-[#1E293B]">{doc.chunkCount}</strong>{' '}
                            segments
                          </span>
                          <span>
                            <strong className="font-mono text-[#1E293B]">
                              {doc.wordCount.toLocaleString()}
                            </strong>{' '}
                            words
                          </span>
                          <span>
                            <strong className="font-mono text-[#1E293B]">
                              {doc.characterCount.toLocaleString()}
                            </strong>{' '}
                            chars
                          </span>
                          {doc.pageCount !== null ? (
                            <span>
                              <strong className="font-mono text-[#1E293B]">
                                {doc.pageCount}
                              </strong>{' '}
                              {doc.pageCount === 1 ? 'page' : 'pages'}
                            </span>
                          ) : null}
                          {embeddingModelFromMeta ? (
                            <span className="font-mono text-[11px] text-[#334155]">
                              {embeddingModelFromMeta}
                            </span>
                          ) : null}
                          <span>Added {formatTimestamp(doc.createdAt)}</span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px]">
                          <span className="text-[#64748B]">Document ID:</span>
                          <code className="font-mono text-[#334155]">{doc.id}</code>
                          <CopyButton value={doc.id} label="Copy ID" />
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => toggleDocMetadata(doc.id)}
                          aria-expanded={metaExpanded}
                          leftIcon={
                            metaExpanded ? (
                              <ChevronDown className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )
                          }
                        >
                          Metadata
                        </Button>
                        <Button
                          variant="danger"
                          size="sm"
                          aria-label={`Delete ${doc.filename}`}
                          onClick={() => {
                            deleteDocMutation.reset();
                            setDeleteTarget(doc);
                          }}
                          leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                        >
                          Delete
                        </Button>
                      </div>
                    </div>

                    {metaExpanded ? (
                      <JsonViewer data={doc} title={`Document Record (${doc.id.slice(0, 8)}…)`} />
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}
        </CardContent>
      </Card>

      <DeleteConfirmModal
        open={Boolean(deleteTarget)}
        onClose={() => {
          if (!deleteDocMutation.isPending) {
            deleteDocMutation.reset();
            setDeleteTarget(null);
          }
        }}
        onConfirm={handleConfirmDeleteDoc}
        isDeleting={deleteDocMutation.isPending}
        error={deleteDocMutation.error}
        title="Delete Document?"
        targetName={deleteTarget?.filename ?? ''}
        consequences={`Deleting this document permanently removes all ${deleteTarget?.chunkCount ?? 0} of its indexed text segments from this knowledge base. It will no longer appear in Smart Search results or Ask Your Documents answers.`}
        confirmLabel="Delete Document"
      />
    </div>
  );
}
