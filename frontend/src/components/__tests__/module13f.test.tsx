import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import { documentsApi } from '../../api/modules/documents';
import { llmApi, promptsApi } from '../../api/modules/llm';
import { retrievalApi } from '../../api/modules/retrieval';
import { textApi } from '../../api/modules/text';
import { queryKeys } from '../../lib/queryKeys';
import { WorkbenchPage } from '../../pages/WorkbenchPage';

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

function renderWorkbench(initialEntry = '/workbench', qc = createTestQueryClient()) {
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <WorkbenchPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Module 13F AI Workbench & Standalone Utilities', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('AI Playground validates empty prompt, blocks duplicate submit while pending, invalidates executions, and surfaces errors', async () => {
    const qc = createTestQueryClient();
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');

    let resolvePending!: (val: { text: string; model: string }) => void;
    const generateSpy = vi
      .spyOn(llmApi, 'generate')
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolvePending = resolve;
          }),
      )
      .mockRejectedValueOnce(
        new ApiError({
          message: 'Upstream quota exhausted',
          status: 429,
          code: 'RATE_LIMITED',
        }),
      );

    renderWorkbench('/workbench?tool=playground', qc);

    // 1. Empty validation
    fireEvent.click(screen.getByRole('button', { name: /generate response/i }));
    await waitFor(() => {
      expect(
        screen.getByText('Please enter a prompt before generating a response.'),
      ).toBeInTheDocument();
    });
    expect(generateSpy).not.toHaveBeenCalled();

    // 2. Submit valid prompt + optional system instruction
    fireEvent.change(screen.getByLabelText(/user prompt/i), {
      target: { value: 'Summarize AgentFlow modules.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /advanced instructions/i }));
    fireEvent.change(screen.getByLabelText(/system instruction/i), {
      target: { value: 'Keep it factual.' },
    });

    const submitBtn = screen.getByRole('button', { name: /generate response/i });
    fireEvent.click(submitBtn);
    // Immediate duplicate click while pending should be ignored
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(generateSpy).toHaveBeenCalledTimes(1);
    });
    expect(generateSpy.mock.calls[0][0]).toEqual({
      prompt: 'Summarize AgentFlow modules.',
      systemInstruction: 'Keep it factual.',
    });

    resolvePending({
      text: 'AgentFlow includes modules 1 through 13F.',
      model: 'gemini-2.5-flash',
    });

    await waitFor(() => {
      expect(screen.getByText('AgentFlow includes modules 1 through 13F.')).toBeInTheDocument();
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: queryKeys.executions.all });

    // 3. Error rendering on next failure
    fireEvent.click(screen.getByRole('button', { name: /generate response/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });
    expect(screen.getByRole('alert')).toHaveTextContent(/limit|rate|wait|try again/i);
  });

  it('Prompt Builder renders parameters cleanly and transfers to AI Playground without auto-executing LLM', async () => {
    const qc = createTestQueryClient();
    const listSpy = vi.spyOn(promptsApi, 'listTemplates').mockResolvedValue({
      templates: [
        {
          id: 'general',
          name: 'General Prompt',
          description: 'General assistant template.',
          parameters: [
            {
              name: 'question',
              type: 'string',
              required: true,
              description: 'Question text',
            },
          ],
        },
        {
          id: 'summarization',
          name: 'Summarization',
          description: 'Summarize document text.',
          parameters: [
            { name: 'text', type: 'string', required: true, description: 'Source text' },
            {
              name: 'length',
              type: 'enum',
              required: false,
              defaultValue: 'medium',
              allowedValues: ['short', 'medium', 'long'],
              description: 'Summary length',
            },
          ],
        },
      ],
    });
    const renderSpy = vi.spyOn(promptsApi, 'render').mockResolvedValue({
      templateId: 'general',
      prompt: 'Answer carefully: How do workflows work?',
      systemInstruction: 'You are a concise assistant.',
    });
    const generateSpy = vi.spyOn(llmApi, 'generate');

    renderWorkbench('/workbench?tool=prompts', qc);

    await waitFor(() => {
      expect(listSpy).toHaveBeenCalled();
      expect(screen.getByLabelText(/^question \*/i)).toBeInTheDocument();
    });

    // Required param validation before submit
    fireEvent.click(screen.getByRole('button', { name: /^render prompt$/i }));
    await waitFor(() => {
      expect(screen.getByText(/"question" is required for this template\./i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/^question \*/i), {
      target: { value: 'How do workflows work?' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^render prompt$/i }));

    await waitFor(() => {
      expect(renderSpy).toHaveBeenCalledWith({
        templateId: 'general',
        params: { question: 'How do workflows work?' },
      });
      expect(
        screen.getByText('Answer carefully: How do workflows work?'),
      ).toBeInTheDocument();
    });

    // Transfer to Playground must switch view + populate fields, WITHOUT calling llmApi.generate automatically
    fireEvent.click(screen.getByRole('button', { name: /send to ai playground/i }));
    await waitFor(() => {
      expect(screen.getByLabelText(/user prompt/i)).toHaveValue(
        'Answer carefully: How do workflows work?',
      );
    });
    expect(generateSpy).not.toHaveBeenCalled();
  });

  it('SummarizeUtility submits options, renders word-count metrics, and invalidates executions', async () => {
    const qc = createTestQueryClient();
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');
    const sumSpy = vi.spyOn(textApi, 'summarize').mockResolvedValue({
      summary: '- Revenue rose cleanly.',
      model: 'gemini-2.5-flash',
      originalWordCount: 40,
      summaryWordCount: 4,
      reductionPercentage: 90,
    });

    renderWorkbench('/workbench?tool=summarize', qc);

    fireEvent.click(screen.getByRole('button', { name: /insert sample report/i }));
    fireEvent.change(screen.getByLabelText(/summary length/i), { target: { value: 'short' } });
    fireEvent.change(screen.getByLabelText(/output format/i), { target: { value: 'bullets' } });
    fireEvent.click(screen.getByRole('button', { name: /^summarize text$/i }));

    await waitFor(() => {
      expect(sumSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          length: 'short',
          format: 'bullets',
          tone: 'neutral',
        }),
        expect.any(AbortSignal),
      );
      expect(screen.getByText('Revenue rose cleanly.')).toBeInTheDocument();
      expect(screen.getByText('90%')).toBeInTheDocument();
      expect(screen.getByText('10.00x')).toBeInTheDocument();
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: queryKeys.executions.all });
  });

  it('ExtractUtility supports field builder, rejects duplicate fields, sends typed schema, and displays native JSON values', async () => {
    const qc = createTestQueryClient();
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');
    const extractSpy = vi.spyOn(textApi, 'extract').mockResolvedValue({
      data: {
        companyName: 'NovaTech',
        yearsActive: 8,
        profitable: true,
        missingNote: null,
      },
      model: 'gemini-2.5-flash',
      requestedFields: ['companyName', 'yearsActive', 'profitable', 'missingNote'],
      extractedFields: 3,
      missingFields: ['missingNote'],
    });

    renderWorkbench('/workbench?tool=extract', qc);

    fireEvent.change(screen.getByLabelText(/source text/i), {
      target: { value: 'NovaTech has operated for 8 years and is profitable.' },
    });

    // Reject duplicate field names first
    fireEvent.change(screen.getByLabelText('Field 2 name'), {
      target: { value: 'companyName' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^extract information$/i }));
    await waitFor(() => {
      expect(screen.getByText(/Duplicate field name "companyName"/i)).toBeInTheDocument();
    });
    expect(extractSpy).not.toHaveBeenCalled();

    // Fix field names and set typed schema (number + boolean)
    fireEvent.change(screen.getByLabelText('Field 2 name'), { target: { value: 'yearsActive' } });
    fireEvent.change(screen.getByLabelText('Field 2 type'), { target: { value: 'number' } });
    fireEvent.change(screen.getByLabelText('Field 3 name'), { target: { value: 'profitable' } });
    fireEvent.change(screen.getByLabelText('Field 3 type'), { target: { value: 'boolean' } });
    fireEvent.change(screen.getByLabelText('Field 4 name'), { target: { value: 'missingNote' } });

    fireEvent.click(screen.getByRole('button', { name: /^extract information$/i }));

    await waitFor(() => {
      expect(extractSpy).toHaveBeenCalledWith(
        {
          text: 'NovaTech has operated for 8 years and is profitable.',
          fields: ['companyName', 'yearsActive', 'profitable', 'missingNote'],
          fieldTypes: {
            companyName: 'string',
            yearsActive: 'number',
            profitable: 'boolean',
            missingNote: 'string',
          },
          tone: 'concise',
        },
        expect.any(AbortSignal),
      );
      expect(screen.getByText('NovaTech')).toBeInTheDocument();
      expect(screen.getByText('true')).toBeInTheDocument();
      expect(screen.getByText(/Missing fields reported by backend:/i)).toBeInTheDocument();
      expect(screen.getAllByText('missingNote').length).toBeGreaterThanOrEqual(2);
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: queryKeys.executions.all });
  });

  it('DocumentsUtility validates unsupported files, processes TXT upload cleanly, filters chunks, and transfers chunks to RAG without DB persistence', async () => {
    const qc = createTestQueryClient();
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');
    const processSpy = vi.spyOn(documentsApi, 'process').mockResolvedValue({
      filename: 'policy.txt',
      fileType: 'txt',
      fileSize: 120,
      pageCount: null,
      text: 'Annual leave policy is 20 days. Support response SLA is 4 hours.',
      characterCount: 64,
      wordCount: 12,
      chunkCount: 2,
      chunks: [
        {
          id: 1,
          text: 'Annual leave policy is 20 days.',
          startIndex: 0,
          endIndex: 31,
          characterCount: 31,
        },
        {
          id: 2,
          text: 'Support response SLA is 4 hours.',
          startIndex: 32,
          endIndex: 64,
          characterCount: 32,
        },
      ],
    });

    renderWorkbench('/workbench?tool=documents', qc);

    const input = screen.getByLabelText(/select pdf or txt document/i) as HTMLInputElement;

    // 1. Reject invalid file extension
    const badFile = new File(['abc'], 'notes.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    fireEvent.change(input, { target: { files: [badFile] } });
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/PDF|TXT/i);
    });

    // 2. Accept valid TXT file and submit
    const txtFile = new File(
      ['Annual leave policy is 20 days. Support response SLA is 4 hours.'],
      'policy.txt',
      { type: 'text/plain' },
    );
    fireEvent.change(input, { target: { files: [txtFile] } });
    fireEvent.click(screen.getByRole('button', { name: /^process document$/i }));

    await waitFor(() => {
      expect(processSpy).toHaveBeenCalledWith(
        expect.objectContaining({ file: txtFile }),
        expect.any(AbortSignal),
      );
      expect(screen.getByText(/Processed Document: policy\.txt/i)).toBeInTheDocument();
    });
    // Stateless document processing must NOT invalidate execution history
    expect(invalidateSpy).not.toHaveBeenCalled();

    // 3. Filter chunks by text
    fireEvent.change(screen.getByLabelText(/filter returned chunks/i), { target: { value: 'SLA' } });
    expect(screen.getByText(/Returned Chunks \(1 of 2\)/i)).toBeInTheDocument();

    // 4. Transfer chunks into RAG Playground (Pre-Chunked JSON mode)
    fireEvent.click(screen.getByRole('button', { name: /rag playground \(2 chunks max\)/i }));
    await waitFor(() => {
      expect(screen.getByLabelText(/pre-chunked segments json/i)).toBeInTheDocument();
      expect(screen.getByText(/transferred 2 document chunks/i)).toBeInTheDocument();
    });
  });

  it('EmbeddingsUtility embeds single text, displays preview + full toggle, and keeps execution history untouched', async () => {
    const qc = createTestQueryClient();
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');
    const mockVector = Array.from({ length: 3072 }, (_, idx) => (idx === 0 ? 0.5 : 0.01));
    const embedSpy = vi.spyOn(retrievalApi, 'generateEmbedding').mockResolvedValue({
      model: 'gemini-embedding-001',
      dimensions: 3072,
      embedding: mockVector,
    });

    renderWorkbench('/workbench?tool=embeddings', qc);

    fireEvent.change(screen.getByLabelText(/text to embed/i), {
      target: { value: 'Vector similarity query' },
    });
    fireEvent.change(screen.getByLabelText(/embedding purpose/i), {
      target: { value: 'query' },
    });
    fireEvent.click(screen.getByRole('button', { name: /generate representation/i }));

    await waitFor(() => {
      expect(embedSpy).toHaveBeenCalledWith(
        { text: 'Vector similarity query', purpose: 'query' },
        expect.any(AbortSignal),
      );
      expect(screen.getByText(`${(3072).toLocaleString()} dims`)).toBeInTheDocument();
      expect(
        screen.getByText(new RegExp(`first 16 of ${(3072).toLocaleString()} dimensions`, 'i')),
      ).toBeInTheDocument();
    });
    expect(invalidateSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /expand full vector/i }));
    expect(
      screen.getByText(new RegExp(`Complete Vector \\(${(3072).toLocaleString()} values\\)`, 'i')),
    ).toBeInTheDocument();
  });

  it('RetrievalUtility handles ranked matches and empty-match threshold feedback without crashing', async () => {
    const qc = createTestQueryClient();
    const searchSpy = vi
      .spyOn(retrievalApi, 'search')
      .mockResolvedValueOnce({
        model: 'gemini-embedding-001',
        dimensions: 3072,
        query: 'How do solar panels work?',
        totalChunks: 3,
        results: [
          {
            id: 1,
            text: 'Solar panels convert sunlight directly into clean electricity.',
            startIndex: 0,
            endIndex: 60,
            characterCount: 60,
            score: 0.8812,
          },
        ],
      })
      .mockResolvedValueOnce({
        model: 'gemini-embedding-001',
        dimensions: 3072,
        query: 'Quantum gravity',
        totalChunks: 1,
        results: [],
      });

    renderWorkbench('/workbench?tool=retrieval', qc);

    fireEvent.click(screen.getByRole('button', { name: /insert multi-topic sample/i }));
    fireEvent.click(screen.getByRole('button', { name: /search information/i }));

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByText('Chunk #1 · Range [0..60) · 60 chars')).toBeInTheDocument();
      expect(
        screen.getByText(/cosine embedding proximity \[-1, 1\]/i),
      ).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/search query/i), {
      target: { value: 'Quantum gravity' },
    });
    fireEvent.click(screen.getByRole('button', { name: /search information/i }));

    await waitFor(() => {
      expect(
        screen.getByText('No segments met your relevance threshold'),
      ).toBeInTheDocument();
    });
  });

  it('RagPlaygroundUtility separates cited vs retrieved sources, supports pre-chunked mode, handles insufficient context, and invalidates executions', async () => {
    const qc = createTestQueryClient();
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');

    const ragSpy = vi
      .spyOn(retrievalApi, 'askRag')
      .mockResolvedValueOnce({
        answer: 'AgentFlow uses pypdf for PDF text extraction [Source 1].',
        model: 'gemini-2.5-flash',
        insufficientContext: false,
        retrievedChunks: 2,
        usedChunks: 2,
        contextCharacterCount: 150,
        sourceReferences: ['Source 1'],
        sources: [
          {
            reference: 'Source 1',
            id: 1,
            score: 0.91,
            startIndex: 0,
            endIndex: 75,
            characterCount: 45,
            cited: true,
            text: 'AgentFlow uses pypdf for PDF text extraction.',
          },
          {
            reference: 'Source 2',
            id: 2,
            score: 0.45,
            startIndex: 75,
            endIndex: 150,
            characterCount: 33,
            cited: false,
            text: 'Frontend uses React and Tailwind.',
          },
        ],
      })
      .mockResolvedValueOnce({
        answer: 'I do not have enough information in the provided context.',
        model: null,
        insufficientContext: true,
        retrievedChunks: 0,
        usedChunks: 0,
        contextCharacterCount: 0,
        sourceReferences: [],
        sources: [],
      });

    renderWorkbench('/workbench?tool=rag', qc);

    fireEvent.click(screen.getByRole('button', { name: /insert architecture sample/i }));
    fireEvent.click(screen.getByRole('button', { name: /answer using supplied info/i }));

    await waitFor(() => {
      expect(ragSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/Sources Cited in Answer \(1\)/i)).toBeInTheDocument();
      expect(
        screen.getByText(/Retrieved Segments \(Not Cited\) \(1\)/i),
      ).toBeInTheDocument();
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: queryKeys.executions.all });

    // Switch to Pre-Chunked JSON mode and test insufficientContext response
    fireEvent.click(screen.getByRole('button', { name: /pre-chunked json/i }));
    fireEvent.change(screen.getByLabelText(/question to answer/i), {
      target: { value: 'What is our Mars mission budget?' },
    });
    fireEvent.change(screen.getByLabelText(/pre-chunked segments json/i), {
      target: { value: '[{"id": 1, "text": "Only local coffee expenses here."}]' },
    });
    fireEvent.click(screen.getByRole('button', { name: /answer using supplied info/i }));

    await waitFor(() => {
      expect(ragSpy).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          question: 'What is our Mars mission budget?',
          chunks: [{ id: 1, text: 'Only local coffee expenses here.' }],
        }),
        expect.any(AbortSignal),
      );
      expect(screen.getByText('Insufficient Matching Context')).toBeInTheDocument();
      expect(screen.getByText('None (skipped)')).toBeInTheDocument();
    });
  });

  it('Workbench split workspace renders meaningful output placeholders prior to execution across utilities without fake stats', async () => {
    const qc = createTestQueryClient();
    const sumSpy = vi.spyOn(textApi, 'summarize').mockResolvedValueOnce({
      summary: 'Short crisp summary.',
      model: 'gemini-2.5-flash',
      originalWordCount: 12,
      summaryWordCount: 3,
      reductionPercentage: 75,
    });

    renderWorkbench('/workbench?tool=summarize', qc);

    expect(screen.getByText('Generated Summary Output')).toBeInTheDocument();
    expect(screen.queryByText('Word Count Comparison')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/source text/i), {
      target: { value: 'One two three four five six seven eight nine ten eleven twelve.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^summarize text$/i }));

    await waitFor(() => {
      expect(sumSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByText('Word Count Comparison')).toBeInTheDocument();
      expect(screen.getByText('3 vs 12 words')).toBeInTheDocument();
    });
    expect(screen.queryByText('Generated Summary Output')).not.toBeInTheDocument();
  });
});
