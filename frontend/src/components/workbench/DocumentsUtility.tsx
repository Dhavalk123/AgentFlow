import { useEffect, useId, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent, FormEvent } from 'react';
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Download,
  FileText,
  Play,
  Search,
  Scissors,
  Trash2,
  Upload,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { isApiError } from '../../api';
import { useChunkText, useProcessDocument } from '../../hooks/useWorkbench';
import {
  DEFAULT_CHUNK_OVERLAP,
  DEFAULT_CHUNK_SIZE,
  formatFileSize,
  getValidMaxOverlap,
  MAX_CHUNK_SIZE,
  MAX_PDF_PAGES,
  MAX_UPLOAD_FILE_SIZE_BYTES,
  validateChunkSettings,
  validateDocumentFile,
} from '../../lib/knowledgeBaseUtils';
import {
  filterDocumentChunks,
  MAX_CHUNK_COUNT,
  MAX_CHUNK_INPUT_LENGTH,
  validateStandaloneChunkInput,
} from '../../lib/workbenchUtils';
import type {
  ChunkDocumentResponse,
  DocumentProcessResponse,
  RagChunkInput,
  TextChunkSchema,
} from '../../types/api';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CopyButton,
  InfoHelp,
  Input,
  StatusIndicator,
  Textarea,
} from '../ui';
import {
  WorkbenchExampleButton,
  WorkbenchMetricsGrid,
  WorkbenchOutputPlaceholder,
  WorkbenchRawPayloadToggle,
  WorkbenchResultCard,
  WorkbenchSplitWorkspace,
  WorkbenchStatusFeedback,
} from './WorkbenchShared';

const PREVIEW_TEXT_CHARS = 800;

export function DocumentsUtility({
  incomingText,
  onTransferText,
  onTransferChunksToRag,
}: {
  incomingText: { id: number; text: string } | null;
  onTransferText: (target: 'summarize' | 'extract' | 'retrieval', text: string) => void;
  onTransferChunksToRag: (chunks: RagChunkInput[]) => void;
}) {
  const processMutation = useProcessDocument();
  const chunkMutation = useChunkText();
  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const chunkSearchId = useId();

  const [mode, setMode] = useState<'file' | 'chunk'>('file');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [rawText, setRawText] = useState('');
  const [chunkSizeInput, setChunkSizeInput] = useState(String(DEFAULT_CHUNK_SIZE));
  const [overlapInput, setOverlapInput] = useState(String(DEFAULT_CHUNK_OVERLAP));
  const [validationErrors, setValidationErrors] = useState<{
    file?: string;
    text?: string;
    chunkSize?: string;
    overlap?: string;
  }>({});
  const [stoppedByClient, setStoppedByClient] = useState(false);

  const [fileResult, setFileResult] = useState<{
    durationMs: number;
    data: DocumentProcessResponse;
  } | null>(null);
  const [chunkResult, setChunkResult] = useState<{
    durationMs: number;
    data: ChunkDocumentResponse;
  } | null>(null);

  const [showFullExtractedText, setShowFullExtractedText] = useState(false);
  const [chunkSearch, setChunkSearch] = useState('');

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    if (!incomingText) return;
    setMode('chunk');
    setRawText(incomingText.text);
    setValidationErrors({});
  }, [incomingText]);

  const handleFilePicked = (file: File | null) => {
    setSelectedFile(file);
    if (!file) {
      setValidationErrors((p) => ({ ...p, file: undefined }));
      return;
    }
    const check = validateDocumentFile(file);
    setValidationErrors((p) => ({ ...p, file: check.valid ? undefined : check.error }));
  };

  const handleFileSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (processMutation.isPending) return;

    const fileCheck = validateDocumentFile(selectedFile);
    const chunkCheck = validateChunkSettings(chunkSizeInput, overlapInput);
    if (!fileCheck.valid || !chunkCheck.valid || !selectedFile) {
      setValidationErrors({
        file: fileCheck.error,
        ...chunkCheck.errors,
      });
      return;
    }

    setValidationErrors({});
    setStoppedByClient(false);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const started = performance.now();

    try {
      const data = await processMutation.mutateAsync({
        params: {
          file: selectedFile,
          chunkSize: chunkCheck.chunkSize,
          overlap: chunkCheck.overlap,
        },
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setFileResult({
          durationMs: Math.round(performance.now() - started),
          data,
        });
        setShowFullExtractedText(false);
        setChunkSearch('');
      }
    } catch (err) {
      if (isApiError(err) && err.isAborted) return;
    }
  };

  const handleChunkSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (chunkMutation.isPending) return;

    const check = validateStandaloneChunkInput({
      text: rawText,
      chunkSizeInput,
      overlapInput,
    });
    if (!check.valid) {
      setValidationErrors(check.errors);
      return;
    }

    setValidationErrors({});
    const started = performance.now();
    try {
      const data = await chunkMutation.mutateAsync({
        text: rawText,
        chunkSize: check.chunkSize,
        overlap: check.overlap,
      });
      setChunkResult({
        durationMs: Math.round(performance.now() - started),
        data,
      });
      setChunkSearch('');
    } catch {
      // surfaced via chunkMutation.error
    }
  };

  const activeChunks: TextChunkSchema[] =
    mode === 'file' ? fileResult?.data.chunks ?? [] : chunkResult?.data.chunks ?? [];
  const filteredChunks = filterDocumentChunks(activeChunks, chunkSearch);

  const handleDownloadJson = (payload: unknown, filename: string) => {
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const isBusy = processMutation.isPending || chunkMutation.isPending;

  const hasActiveResult =
    (mode === 'file' && Boolean(fileResult)) || (mode === 'chunk' && Boolean(chunkResult));

  return (
    <WorkbenchSplitWorkspace
      input={
        <Card variant="elevated">
          <CardHeader>
            <div>
              <CardTitle className="flex items-center gap-2">
                <span>Document Processing &amp; Text Chunking</span>
                <InfoHelp topicId="workbenchDocuments" />
              </CardTitle>
              <CardDescription>
                Stateless extraction &amp; character slicing. Files processed here are never stored in
                the database or Knowledge Bases.
              </CardDescription>
            </div>
            <div className="flex items-center gap-1 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-1">
              <button
                type="button"
                onClick={() => {
                  setMode('file');
                  setValidationErrors({});
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  mode === 'file'
                    ? 'bg-[#635BDB] text-white font-semibold shadow-xs'
                    : 'text-[#475569] hover:text-[#1E293B]'
                }`}
              >
                Process File (PDF / TXT)
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('chunk');
                  setValidationErrors({});
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  mode === 'chunk'
                    ? 'bg-[#635BDB] text-white font-semibold shadow-xs'
                    : 'text-[#475569] hover:text-[#1E293B]'
                }`}
              >
                Split Raw Text (Chunker)
              </button>
            </div>
          </CardHeader>

          <CardContent className="space-y-4">
            {mode === 'file' ? (
              <form noValidate onSubmit={(e) => void handleFileSubmit(e)} className="space-y-4">
                {/* File Dropzone */}
                <div
                  onDragOver={(e: DragEvent<HTMLDivElement>) => {
                    e.preventDefault();
                    setDragActive(true);
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={(e: DragEvent<HTMLDivElement>) => {
                    e.preventDefault();
                    setDragActive(false);
                    const dropped = e.dataTransfer.files?.[0] ?? null;
                    handleFilePicked(dropped);
                  }}
                  className={`rounded-xl border-2 border-dashed p-5 text-center transition-colors ${
                    dragActive
                      ? 'border-[#635BDB] bg-[#EEF2FF]'
                      : 'border-[#CBD5E1] bg-[#F8FAFC]'
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,.txt,application/pdf,text/plain"
                    aria-label="Select PDF or TXT document"
                    className="sr-only"
                    onChange={(e: ChangeEvent<HTMLInputElement>) => {
                      const picked = e.target.files?.[0] ?? null;
                      handleFilePicked(picked);
                    }}
                  />

                  {selectedFile ? (
                    <div className="flex flex-col sm:flex-row items-center justify-between gap-3 text-left">
                      <div className="flex items-center gap-3 min-w-0">
                        <FileText className="h-5 w-5 text-[#635BDB] shrink-0" />
                        <div className="min-w-0">
                          <div className="font-semibold text-xs text-[#1E293B] truncate">
                            {selectedFile.name}
                          </div>
                          <div className="text-[11px] text-[#64748B]">
                            {formatFileSize(selectedFile.size)} · Ready to process (not yet uploaded)
                          </div>
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={isBusy}
                        onClick={() => {
                          handleFilePicked(null);
                          if (fileInputRef.current) fileInputRef.current.value = '';
                        }}
                        leftIcon={<Trash2 className="h-3.5 w-3.5 text-[#E11D48]" />}
                      >
                        Remove
                      </Button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <Upload className="mx-auto h-6 w-6 text-[#635BDB]" aria-hidden="true" />
                      <div className="text-xs text-[#475569]">
                        Drop a PDF or UTF-8 TXT file here, or{' '}
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="font-semibold text-[#5145CD] underline hover:text-[#4338CA] cursor-pointer"
                        >
                          browse files
                        </button>
                      </div>
                      <p className="flex items-center justify-center gap-1.5 text-[11px] text-[#64748B]">
                        <span>
                          Max {formatFileSize(MAX_UPLOAD_FILE_SIZE_BYTES)} · Up to {MAX_PDF_PAGES} PDF
                          pages · Scanned PDFs without text are rejected (OCR unsupported).
                        </span>
                        <InfoHelp topicId="supportedFileTypes" />
                      </p>
                    </div>
                  )}
                </div>

                {validationErrors.file ? (
                  <p role="alert" className="text-xs text-[#BE123C]">
                    {validationErrors.file}
                  </p>
                ) : null}

                <div className="grid gap-3 sm:grid-cols-2">
                  <Input
                    type="number"
                    min={1}
                    max={MAX_CHUNK_SIZE}
                    step={1}
                    label="Text Segment Size (chunkSize)"
                    helpTopicId="chunkSize"
                    value={chunkSizeInput}
                    disabled={isBusy}
                    error={validationErrors.chunkSize}
                    hint={`1 to ${MAX_CHUNK_SIZE.toLocaleString()} characters (default ${DEFAULT_CHUNK_SIZE}).`}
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
                    disabled={isBusy}
                    error={validationErrors.overlap}
                    hint={`0 to chunkSize - 1 (default ${DEFAULT_CHUNK_OVERLAP}).`}
                    onChange={(e) => setOverlapInput(e.target.value)}
                  />
                </div>

                <WorkbenchStatusFeedback
                  isPending={processMutation.isPending}
                  pendingLabel="Extracting and chunking uploaded document…"
                  error={processMutation.error}
                  resourceLabel="Document processing"
                  trackedInHistory={false}
                  stoppedByClient={stoppedByClient}
                  onStopWaiting={() => {
                    abortRef.current?.abort();
                    setStoppedByClient(true);
                  }}
                />

                <div className="flex justify-end">
                  <Button
                    type="submit"
                    variant="primary"
                    loading={processMutation.isPending}
                    leftIcon={<Play className="h-3.5 w-3.5" />}
                  >
                    {processMutation.isPending ? 'Processing…' : 'Process Document'}
                  </Button>
                </div>
              </form>
            ) : (
              <form noValidate onSubmit={(e) => void handleChunkSubmit(e)} className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-[#64748B]">
                    Example: Chunk size 80 with 20 overlap keeps 20 boundary characters shared between
                    consecutive segments so sentences are not cut blindly.
                  </span>
                  <WorkbenchExampleButton
                    label="Insert Sample Text"
                    disabled={isBusy}
                    onClick={() => {
                      setRawText(
                        'AgentFlow processes PDF and UTF-8 TXT documents into clean paragraphs before slicing text into overlapping character chunks. Each chunk records inclusive startIndex and exclusive endIndex values for downstream embedding and citation.',
                      );
                      setChunkSizeInput('80');
                      setOverlapInput('20');
                      setValidationErrors({});
                    }}
                  />
                </div>

                <Textarea
                  label="Raw Text to Split"
                  rows={5}
                  value={rawText}
                  disabled={isBusy}
                  error={validationErrors.text}
                  placeholder="Paste text to split into chunks via POST /api/documents/chunk…"
                  hint={`${rawText.length.toLocaleString()} / ${MAX_CHUNK_INPUT_LENGTH.toLocaleString()} characters · max ${MAX_CHUNK_COUNT.toLocaleString()} chunks`}
                  onChange={(e) => {
                    setRawText(e.target.value);
                    if (validationErrors.text) setValidationErrors((p) => ({ ...p, text: undefined }));
                  }}
                />

                <div className="grid gap-3 sm:grid-cols-2">
                  <Input
                    type="number"
                    min={1}
                    max={MAX_CHUNK_SIZE}
                    step={1}
                    label="Text Segment Size (chunkSize)"
                    helpTopicId="chunkSize"
                    value={chunkSizeInput}
                    disabled={isBusy}
                    error={validationErrors.chunkSize}
                    hint={`1 to ${MAX_CHUNK_SIZE.toLocaleString()} characters.`}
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
                    disabled={isBusy}
                    error={validationErrors.overlap}
                    hint="Must be smaller than chunkSize."
                    onChange={(e) => setOverlapInput(e.target.value)}
                  />
                </div>

                <WorkbenchStatusFeedback
                  isPending={chunkMutation.isPending}
                  pendingLabel="Splitting text via backend chunker…"
                  error={chunkMutation.error}
                  resourceLabel="Text chunking"
                  trackedInHistory={false}
                />

                <div className="flex justify-end">
                  <Button
                    type="submit"
                    variant="primary"
                    loading={chunkMutation.isPending}
                    leftIcon={<Scissors className="h-3.5 w-3.5" />}
                  >
                    {chunkMutation.isPending ? 'Splitting…' : 'Split Into Chunks'}
                  </Button>
                </div>
              </form>
            )}
          </CardContent>
        </Card>
      }
      output={
        hasActiveResult ? (
          <div className="space-y-6">
            {/* File Processing Result */}
            {mode === 'file' && fileResult ? (
              <WorkbenchResultCard
                title={`Processed Document: ${fileResult.data.filename}`}
                subtitle="Cleaned text and deterministic chunk offsets (stateless)"
                trackedInHistory={false}
                actions={
                  <div className="flex flex-wrap items-center gap-2">
                    <CopyButton value={fileResult.data.text} label="Copy Text" />
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => handleDownloadJson(fileResult.data, `${fileResult.data.filename}.json`)}
                      leftIcon={<Download className="h-3.5 w-3.5" />}
                    >
                      Export JSON
                    </Button>
                  </div>
                }
              >
                <WorkbenchMetricsGrid
                  durationMs={fileResult.durationMs}
                  metrics={[
                    { label: 'File Type', value: fileResult.data.fileType.toUpperCase() },
                    { label: 'File Size', value: formatFileSize(fileResult.data.fileSize) },
                    {
                      label: 'Page Count',
                      value:
                        fileResult.data.pageCount !== null
                          ? String(fileResult.data.pageCount)
                          : 'N/A (TXT)',
                    },
                    { label: 'Words', value: fileResult.data.wordCount.toLocaleString() },
                    { label: 'Characters', value: fileResult.data.characterCount.toLocaleString() },
                    { label: 'Chunks Created', value: fileResult.data.chunkCount.toLocaleString() },
                  ]}
                />

                {/* Cross-Utility Transfers */}
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#DDD6FE] bg-[#EDE9FE]/45 p-3 text-xs">
                  <span className="font-semibold text-[#4C1D95]">Use Extracted Output In:</span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => onTransferText('summarize', fileResult.data.text)}
                    rightIcon={<ArrowRight className="h-3 w-3" />}
                  >
                    Summarize
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => onTransferText('extract', fileResult.data.text)}
                    rightIcon={<ArrowRight className="h-3 w-3" />}
                  >
                    Extract Info
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setMode('chunk');
                      setRawText(fileResult.data.text);
                    }}
                    rightIcon={<ArrowRight className="h-3 w-3" />}
                  >
                    Re-Chunk Text
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => onTransferText('retrieval', fileResult.data.text)}
                    rightIcon={<ArrowRight className="h-3 w-3" />}
                  >
                    Smart Retrieval
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      onTransferChunksToRag(
                        fileResult.data.chunks.slice(0, 50).map((c) => ({
                          id: c.id,
                          text: c.text,
                          startIndex: c.startIndex,
                          endIndex: c.endIndex,
                          characterCount: c.characterCount,
                          metadata: { source: fileResult.data.filename },
                        })),
                      )
                    }
                    rightIcon={<ArrowRight className="h-3 w-3" />}
                  >
                    RAG Playground ({Math.min(50, fileResult.data.chunks.length)} chunks max)
                  </Button>
                  <Link
                    to="/knowledge-bases"
                    className="ml-auto text-[11px] font-medium text-[#5145CD] hover:underline"
                  >
                    Need permanent storage &gt;50 chunks? Save in Knowledge Bases →
                  </Link>
                </div>

                <p className="text-[11px] text-[#64748B]">
                  Stateless processing: neither the original uploaded file nor extracted chunks are
                  saved to PostgreSQL. Downstream AI calls send selected text to Google Gemini.
                </p>

                {/* Extracted Text Preview + Complete Toggle */}
                <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#1E293B]">
                      {showFullExtractedText || fileResult.data.text.length <= PREVIEW_TEXT_CHARS
                        ? 'Complete Extracted Text'
                        : `Extracted Text Preview (first ${PREVIEW_TEXT_CHARS} of ${fileResult.data.text.length.toLocaleString()} chars)`}
                    </span>
                    {fileResult.data.text.length > PREVIEW_TEXT_CHARS ? (
                      <button
                        type="button"
                        onClick={() => setShowFullExtractedText((p) => !p)}
                        className="inline-flex items-center gap-1 font-medium text-[#5145CD] hover:text-[#4338CA] cursor-pointer"
                      >
                        {showFullExtractedText ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" />
                        )}
                        <span>{showFullExtractedText ? 'Show Preview Only' : 'Expand Full Text'}</span>
                      </button>
                    ) : null}
                  </div>
                  <pre className="whitespace-pre-wrap text-xs text-[#334155] leading-relaxed max-h-80 overflow-y-auto">
                    {showFullExtractedText || fileResult.data.text.length <= PREVIEW_TEXT_CHARS
                      ? fileResult.data.text
                      : `${fileResult.data.text.slice(0, PREVIEW_TEXT_CHARS)}…`}
                  </pre>
                </div>
              </WorkbenchResultCard>
            ) : null}

            {/* Raw Chunking Result Metrics */}
            {mode === 'chunk' && chunkResult ? (
              <WorkbenchResultCard
                title="Text Chunking Result"
                subtitle="Deterministic overlapping slices (exclusive endIndex)"
                trackedInHistory={false}
                actions={
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        onTransferChunksToRag(
                          chunkResult.data.chunks.slice(0, 50).map((c) => ({
                            id: c.id,
                            text: c.text,
                            startIndex: c.startIndex,
                            endIndex: c.endIndex,
                            characterCount: c.characterCount,
                          })),
                        )
                      }
                      rightIcon={<ArrowRight className="h-3 w-3" />}
                    >
                      Send to RAG Playground
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => handleDownloadJson(chunkResult.data, 'chunks.json')}
                      leftIcon={<Download className="h-3.5 w-3.5" />}
                    >
                      Export JSON
                    </Button>
                  </div>
                }
              >
                <WorkbenchMetricsGrid
                  durationMs={chunkResult.durationMs}
                  metrics={[
                    {
                      label: 'Character Span',
                      value: chunkResult.data.characterCount.toLocaleString(),
                    },
                    {
                      label: 'Chunk Count',
                      value: chunkResult.data.chunkCount.toLocaleString(),
                    },
                    { label: 'Configured Chunk Size', value: chunkSizeInput || String(DEFAULT_CHUNK_SIZE) },
                    { label: 'Configured Overlap', value: overlapInput || String(DEFAULT_CHUNK_OVERLAP) },
                  ]}
                />
              </WorkbenchResultCard>
            ) : null}

            {/* Shared Chunk Inspector List */}
            {activeChunks.length > 0 ? (
              <Card>
                <CardHeader>
                  <div>
                    <CardTitle className="text-sm">
                      Returned Chunks ({filteredChunks.length} of {activeChunks.length})
                    </CardTitle>
                    <CardDescription>
                      Indices use inclusive startIndex and exclusive endIndex.
                    </CardDescription>
                  </div>
                  <div className="w-full sm:w-56">
                    <div className="relative">
                      <label htmlFor={chunkSearchId} className="sr-only">
                        Filter returned chunks
                      </label>
                      <Search className="h-3.5 w-3.5 text-[#64748B] absolute left-2.5 top-2.5" aria-hidden="true" />
                      <input
                        id={chunkSearchId}
                        name="chunkSearch"
                        type="text"
                        value={chunkSearch}
                        onChange={(e) => setChunkSearch(e.target.value)}
                        placeholder="Filter returned chunks…"
                        className="w-full h-8 rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] pl-8 pr-3 text-xs text-[#1E293B] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#635BDB]"
                      />
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-2.5 max-h-[420px] overflow-y-auto">
                  {filteredChunks.map((chunk) => (
                    <div
                      key={chunk.id}
                      className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusIndicator status="accent" label={`Chunk #${chunk.id}`} showDot={false} />
                          <span className="font-mono text-[11px] text-[#64748B]">
                            Range [{chunk.startIndex}..{chunk.endIndex}) · {chunk.characterCount} chars
                          </span>
                        </div>
                        <CopyButton value={chunk.text} label="Copy Chunk" />
                      </div>
                      <pre className="whitespace-pre-wrap text-xs text-[#334155] leading-relaxed font-sans">
                        {chunk.text}
                      </pre>
                    </div>
                  ))}
                </CardContent>
              </Card>
            ) : null}

            <WorkbenchRawPayloadToggle
              data={mode === 'file' ? fileResult?.data ?? null : chunkResult?.data ?? null}
            />
          </div>
        ) : (
          <WorkbenchOutputPlaceholder
            title="Document Extraction & Chunks"
            description="Upload a PDF/TXT file or split raw text on the left to inspect cleaned text, word/character/page counts, and overlapping chunk boundaries."
            hints={['Stateless (never persisted)', 'Filterable chunks', 'Transfer to RAG Playground']}
          />
        )
      }
    />
  );
}
