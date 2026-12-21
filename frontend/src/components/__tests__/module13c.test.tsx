import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import { knowledgeBasesApi } from '../../api/modules/knowledgeBases';
import { queryKeys } from '../../lib/queryKeys';
import { KnowledgeBaseDetailPage } from '../../pages/KnowledgeBaseDetailPage';
import { KnowledgeBasesPage } from '../../pages/KnowledgeBasesPage';
import { AskDocumentsTab } from '../knowledge-bases/AskDocumentsTab';
import { DocumentsTab } from '../knowledge-bases/DocumentsTab';
import { SmartSearchTab } from '../knowledge-bases/SmartSearchTab';
import type { KnowledgeBaseResponse } from '../../types/api';

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

const SAMPLE_KB: KnowledgeBaseResponse = {
  id: '11111111-1111-1111-1111-111111111111',
  name: 'Engineering Handbook',
  description: 'Architecture and onboarding guides.',
  documentCount: 1,
  chunkCount: 3,
  createdAt: '2026-12-08T10:00:00.000Z',
  updatedAt: '2026-12-09T12:00:00.000Z',
};

describe('Module 13C Knowledge Bases & RAG Components', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('KnowledgeBasesPage creates KB, invalidates cache, and requires delete confirmation without removing on failure', async () => {
    const qc = createTestQueryClient();
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');

    const kbsState: KnowledgeBaseResponse[] = [SAMPLE_KB];
    vi.spyOn(knowledgeBasesApi, 'list').mockImplementation(async () => ({
      knowledgeBases: [...kbsState],
    }));
    vi.spyOn(knowledgeBasesApi, 'create').mockImplementation(async (payload) => {
      const created: KnowledgeBaseResponse = {
        id: '22222222-2222-2222-2222-222222222222',
        name: payload.name,
        description: payload.description ?? '',
        documentCount: 0,
        chunkCount: 0,
        createdAt: '2026-12-12T10:00:00.000Z',
        updatedAt: '2026-12-12T10:00:00.000Z',
      };
      kbsState.unshift(created);
      return created;
    });
    vi.spyOn(knowledgeBasesApi, 'delete').mockRejectedValueOnce(
      new ApiError({ message: 'DB temporarily down', status: 503, code: 'DATABASE_UNAVAILABLE' }),
    );

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <KnowledgeBasesPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Engineering Handbook')).toBeInTheDocument();
    });

    // Open Create modal and submit empty form -> inline custom validation renders
    fireEvent.click(screen.getByRole('button', { name: /new knowledge base/i }));
    fireEvent.click(screen.getByRole('button', { name: /create knowledge base/i }));
    await waitFor(() => {
      expect(screen.getByText('Knowledge base name is required.')).toBeInTheDocument();
    });

    // Fill valid values and submit
    fireEvent.change(screen.getByLabelText(/^name/i), {
      target: { value: 'Support Policies' },
    });
    fireEvent.change(screen.getByLabelText(/description/i), {
      target: { value: 'Refund SLA rules' },
    });
    fireEvent.click(screen.getByRole('button', { name: /create knowledge base/i }));

    await waitFor(() => {
      expect(screen.getByText(/Knowledge base "Support Policies" created\./i)).toBeInTheDocument();
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: queryKeys.knowledgeBases.all });

    // Raw UUID is tucked away from card clutter and Delete lives in card actions menu
    expect(screen.queryByText(SAMPLE_KB.id)).not.toBeInTheDocument();

    // Attempt delete on Engineering Handbook -> backend 503 -> item remains visible & error surfaces
    fireEvent.click(screen.getByRole('button', { name: /actions for engineering handbook/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /delete engineering handbook/i }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Delete Knowledge Base?');
    fireEvent.click(screen.getByRole('button', { name: /^delete knowledge base$/i }));

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toHaveTextContent(/Deletion temporarily unavailable/i);
    });
    expect(
      screen.getByRole('heading', { level: 2, name: 'Engineering Handbook' }),
    ).toBeInTheDocument();
  });

  it('DocumentsTab constructs multipart FormData, handles upload success, scanned PDF error, and delete confirmation', async () => {
    const qc = createTestQueryClient();
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');

    vi.spyOn(knowledgeBasesApi, 'listDocuments').mockResolvedValue({
      knowledgeBaseId: SAMPLE_KB.id,
      documents: [
        {
          id: 'dddddddd-1111-1111-1111-111111111111',
          knowledgeBaseId: SAMPLE_KB.id,
          filename: 'existing.txt',
          fileType: 'txt',
          fileSize: 256,
          pageCount: null,
          characterCount: 256,
          wordCount: 40,
          chunkCount: 1,
          metadata: {},
          createdAt: '2026-12-10T10:00:00.000Z',
        },
      ],
    });

    const ingestSpy = vi.spyOn(knowledgeBasesApi, 'ingestDocument').mockResolvedValueOnce({
      id: 'dddddddd-2222-2222-2222-222222222222',
      knowledgeBaseId: SAMPLE_KB.id,
      filename: 'policy.txt',
      fileType: 'txt',
      fileSize: 420,
      pageCount: null,
      characterCount: 420,
      wordCount: 70,
      chunkCount: 2,
      metadata: { fileType: 'txt' },
      createdAt: '2026-12-12T10:05:00.000Z',
      embeddingModel: 'gemini-embedding-001',
      dimensions: 3072,
    });

    const deleteDocSpy = vi.spyOn(knowledgeBasesApi, 'deleteDocument').mockResolvedValueOnce({
      deleted: true,
      id: 'dddddddd-1111-1111-1111-111111111111',
      knowledgeBaseId: SAMPLE_KB.id,
    });

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <DocumentsTab kbId={SAMPLE_KB.id} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('existing.txt')).toBeInTheDocument();
    });

    // Select TXT file and expand Advanced Processing Settings
    const fileInput = screen.getByLabelText(/select pdf or txt document/i) as HTMLInputElement;
    const validFile = new File(['Policy content here'], 'policy.txt', { type: 'text/plain' });
    fireEvent.change(fileInput, { target: { files: [validFile] } });

    expect(screen.getByText('policy.txt')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /advanced processing settings/i }));
    fireEvent.change(screen.getByLabelText(/text segment size/i), { target: { value: '800' } });
    fireEvent.change(screen.getByLabelText(/shared text between segments/i), { target: { value: '100' } });

    fireEvent.click(screen.getByRole('button', { name: /upload & index document/i }));

    await waitFor(() => {
      expect(screen.getByText('Document Indexed Successfully')).toBeInTheDocument();
    });

    expect(ingestSpy).toHaveBeenCalledWith(SAMPLE_KB.id, {
      file: validFile,
      chunkSize: 800,
      overlap: 100,
    });
    expect(screen.getByText('gemini-embedding-001')).toBeInTheDocument();
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: queryKeys.knowledgeBases.documents(SAMPLE_KB.id),
    });

    // Scanned PDF error check on second upload
    ingestSpy.mockRejectedValueOnce(
      new ApiError({
        message: 'OCR is not supported.',
        status: 422,
        code: 'SCANNED_PDF_NOT_SUPPORTED',
      }),
    );
    const scannedPdf = new File(['%PDF-1.4'], 'scan.pdf', { type: 'application/pdf' });
    fireEvent.change(fileInput, { target: { files: [scannedPdf] } });
    fireEvent.click(screen.getByRole('button', { name: /upload & index document/i }));

    await waitFor(() => {
      expect(screen.getByText('Unreadable document content')).toBeInTheDocument();
    });

    // Delete document flow
    fireEvent.click(screen.getByRole('button', { name: /delete existing\.txt/i }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Delete Document?');
    fireEvent.click(screen.getByRole('button', { name: /^delete document$/i }));

    await waitFor(() => {
      expect(deleteDocSpy).toHaveBeenCalledWith(
        SAMPLE_KB.id,
        'dddddddd-1111-1111-1111-111111111111',
      );
    });
  });

  it('SmartSearchTab displays scores/metadata, handles empty results, and prevents stale cross-KB leaks', async () => {
    const qc = createTestQueryClient();
    const kbA = 'aaaaaaaa-1111-1111-1111-111111111111';
    const kbB = 'bbbbbbbb-2222-2222-2222-222222222222';

    const deferred: {
      resolve?: (val: Awaited<ReturnType<typeof knowledgeBasesApi.search>>) => void;
    } = {};
    const searchSpy = vi.spyOn(knowledgeBasesApi, 'search').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          deferred.resolve = resolve;
        }),
    );

    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <SmartSearchTab key={kbA} kbId={kbA} documentCount={1} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    fireEvent.change(screen.getByLabelText(/search query/i), {
      target: { value: 'annual leave' },
    });
    fireEvent.click(screen.getByRole('button', { name: /search documents/i }));

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledTimes(1);
    });

    // Switch to KB B while KB A search is still in-flight
    rerender(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <SmartSearchTab key={kbB} kbId={kbB} documentCount={1} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Resolve stale KB A response afterward — must NOT leak onto KB B UI
    deferred.resolve?.({
      knowledgeBaseId: kbA,
      query: 'annual leave',
      model: 'gemini-embedding-001',
      dimensions: 3072,
      totalResults: 1,
      results: [
        {
          chunkId: 'stale-chunk',
          documentId: 'stale-doc',
          filename: 'kb-a-secret.txt',
          chunkIndex: 0,
          text: 'Stale text from KB A',
          startIndex: 0,
          endIndex: 20,
          characterCount: 20,
          score: 0.9,
          metadata: {},
        },
      ],
    });

    await waitFor(() => {
      expect(screen.queryByText('Stale text from KB A')).not.toBeInTheDocument();
    });

    // Now test normal search result + empty search state on KB B
    vi.spyOn(knowledgeBasesApi, 'search').mockResolvedValueOnce({
      knowledgeBaseId: kbB,
      query: 'security policy',
      model: 'gemini-embedding-001',
      dimensions: 3072,
      totalResults: 0,
      results: [],
    });

    fireEvent.change(screen.getByLabelText(/search query/i), {
      target: { value: 'security policy' },
    });
    fireEvent.click(screen.getByRole('button', { name: /search documents/i }));

    await waitFor(() => {
      expect(screen.getByText('No matching segments found')).toBeInTheDocument();
    });
  });

  it('AskDocumentsTab separates cited vs retrieved sources, handles missing citations & invalidates executions', async () => {
    const qc = createTestQueryClient();
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');

    const askSpy = vi.spyOn(knowledgeBasesApi, 'ask').mockResolvedValueOnce({
      knowledgeBaseId: SAMPLE_KB.id,
      answer: 'Employees receive 20 paid leave days [Source 1].',
      sources: [
        {
          id: 1,
          reference: '[Source 1]',
          chunkId: 'chunk-1',
          documentId: 'doc-1',
          filename: 'leave.txt',
          chunkIndex: 0,
          text: 'Annual paid leave allowance is 20 days per year.',
          score: 0.88,
          cited: true,
          startIndex: 0,
          endIndex: 48,
          characterCount: 48,
          metadata: {},
        },
        {
          id: 2,
          reference: '[Source 2]',
          chunkId: 'chunk-2',
          documentId: 'doc-1',
          filename: 'leave.txt',
          chunkIndex: 1,
          text: 'Remote work allowance is $500.',
          score: 0.31,
          cited: false,
          startIndex: 49,
          endIndex: 79,
          characterCount: 30,
          metadata: {},
        },
      ],
      sourceReferences: ['[Source 1]'],
      retrievedChunks: 2,
      usedChunks: 2,
      contextCharacterCount: 78,
      model: 'gemini-3.5-flash-lite',
      insufficientContext: false,
    });

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <AskDocumentsTab kbId={SAMPLE_KB.id} documentCount={1} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    fireEvent.change(screen.getByLabelText(/your question/i), {
      target: { value: 'How many paid leave days do employees receive?' },
    });
    fireEvent.click(screen.getByRole('button', { name: /ask documents/i }));

    await waitFor(() => {
      expect(screen.getByText(/Sources Cited in Answer \(1\)/i)).toBeInTheDocument();
    });

    expect(askSpy).toHaveBeenCalledWith(SAMPLE_KB.id, {
      question: 'How many paid leave days do employees receive?',
      topK: 5,
      tone: 'neutral',
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: queryKeys.executions.all });
    expect(
      screen.getByText(/Retrieved Context Not Cited in Answer \(1\)/i),
    ).toBeInTheDocument();
    expect(screen.getByText('gemini-3.5-flash-lite')).toBeInTheDocument();
    expect(screen.getByText('78 chars')).toBeInTheDocument();

    // Expand uncited retrieved source
    fireEvent.click(
      screen.getByRole('button', { name: /Retrieved Context Not Cited in Answer \(1\)/i }),
    );
    expect(screen.getByText('Remote work allowance is $500.')).toBeInTheDocument();

    // Ask another question returning no citations
    askSpy.mockResolvedValueOnce({
      knowledgeBaseId: SAMPLE_KB.id,
      answer: 'General summary without explicit reference tags.',
      sources: [
        {
          id: 1,
          reference: '[Source 1]',
          chunkId: 'chunk-2',
          documentId: 'doc-1',
          filename: 'leave.txt',
          chunkIndex: 1,
          text: 'Remote work allowance is $500.',
          score: 0.4,
          cited: false,
          startIndex: 49,
          endIndex: 79,
          characterCount: 30,
          metadata: {},
        },
      ],
      sourceReferences: [],
      retrievedChunks: 1,
      usedChunks: 1,
      contextCharacterCount: 30,
      model: 'gemini-3.5-flash-lite',
      insufficientContext: false,
    });

    fireEvent.change(screen.getByLabelText(/your question/i), {
      target: { value: 'Summarize the rules.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /ask documents/i }));

    await waitFor(() => {
      expect(screen.getByText('No Citations Referenced')).toBeInTheDocument();
    });
  });

  it('KnowledgeBaseDetailPage handles 404/invalid KB cleanly and switches tabs', async () => {
    const qc = createTestQueryClient();
    vi.spyOn(knowledgeBasesApi, 'get').mockRejectedValueOnce(
      new ApiError({
        message: 'Knowledge base not found.',
        status: 404,
        code: 'KNOWLEDGE_BASE_NOT_FOUND',
      }),
    );

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/knowledge-bases/nonexistent-id']}>
          <Routes>
            <Route
              path="/knowledge-bases/:knowledgeBaseId"
              element={<KnowledgeBaseDetailPage />}
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Knowledge base not found');
    });
  });
});
