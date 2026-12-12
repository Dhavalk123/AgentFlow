import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/client';
import {
  filterKnowledgeBases,
  formatFileSize,
  formatSimilarityScore,
  isUncertainIngestionError,
  MAX_UPLOAD_FILE_SIZE_BYTES,
  splitSourcesByCitation,
  tokenizeAnswerWithCitations,
  validateChunkSettings,
  validateDocumentFile,
  validateKbCreateInput,
  validateSearchOrAskInput,
} from '../knowledgeBaseUtils';
import type { KnowledgeBaseRagSourceSchema, KnowledgeBaseResponse } from '../../types/api';

describe('knowledgeBaseUtils — KB validation & filtering', () => {
  it('validates KB creation name and description boundaries', () => {
    expect(validateKbCreateInput('   ', '').valid).toBe(false);
    expect(validateKbCreateInput('   ', '').errors.name).toContain('required');
    expect(validateKbCreateInput('A'.repeat(121), '').errors.name).toContain('120');
    expect(validateKbCreateInput('Valid KB', 'B'.repeat(1001)).errors.description).toContain('1000');

    const ok = validateKbCreateInput('  Team Handbook  ', '  Company guidelines  ');
    expect(ok).toEqual({
      valid: true,
      trimmedName: 'Team Handbook',
      trimmedDescription: 'Company guidelines',
      errors: {},
    });
  });

  it('filters knowledge bases client-side by name and description', () => {
    const kbs: KnowledgeBaseResponse[] = [
      {
        id: '1',
        name: 'Engineering Runbooks',
        description: 'PostgreSQL failover procedures',
        documentCount: 2,
        chunkCount: 10,
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-02T00:00:00Z',
      },
      {
        id: '2',
        name: 'HR Benefits',
        description: 'Annual leave policy',
        documentCount: 1,
        chunkCount: 4,
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-02T00:00:00Z',
      },
    ];

    expect(filterKnowledgeBases(kbs, '')).toHaveLength(2);
    expect(filterKnowledgeBases(kbs, 'postgres').map((k) => k.id)).toEqual(['1']);
    expect(filterKnowledgeBases(kbs, 'hr').map((k) => k.id)).toEqual(['2']);
    expect(filterKnowledgeBases(kbs, 'nonexistent')).toHaveLength(0);
  });
});

describe('knowledgeBaseUtils — file & chunking validation', () => {
  it('validates file extension, MIME type, empty file, and 5 MB limit', () => {
    const emptyTxt = new File([], 'empty.txt', { type: 'text/plain' });
    expect(validateDocumentFile(emptyTxt)).toMatchObject({
      valid: false,
      error: expect.stringContaining('empty'),
    });

    const badExt = new File(['hello'], 'notes.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    expect(validateDocumentFile(badExt)).toMatchObject({
      valid: false,
      error: expect.stringContaining('Unsupported file type'),
    });

    const badMime = new File(['%PDF-1.4'], 'fake.pdf', { type: 'image/png' });
    expect(validateDocumentFile(badMime)).toMatchObject({
      valid: false,
      error: expect.stringContaining('mismatched MIME'),
    });

    const oversized = new File([new Uint8Array(MAX_UPLOAD_FILE_SIZE_BYTES + 1)], 'huge.pdf', {
      type: 'application/pdf',
    });
    expect(validateDocumentFile(oversized)).toMatchObject({
      valid: false,
      error: expect.stringContaining('5 MB'),
    });

    const validTxt = new File(['Hello AgentFlow'], 'guide.txt', { type: 'text/plain' });
    expect(validateDocumentFile(validTxt)).toEqual({ valid: true, fileType: 'txt' });

    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(2048)).toBe('2.0 KB');
    expect(formatFileSize(2 * 1024 * 1024)).toBe('2.00 MB');
  });

  it('validates chunk size and overlap bounds including overlap < chunkSize', () => {
    expect(validateChunkSettings('1000', '200')).toEqual({
      valid: true,
      chunkSize: 1000,
      overlap: 200,
      errors: {},
    });

    expect(validateChunkSettings('0', '0').valid).toBe(false);
    expect(validateChunkSettings('20001', '100').valid).toBe(false);
    expect(validateChunkSettings('500', '-1').valid).toBe(false);
    expect(validateChunkSettings('500', '500')).toMatchObject({
      valid: false,
      errors: { overlap: expect.stringContaining('smaller than segment size') },
    });
    expect(validateChunkSettings('10.5', '2').errors.chunkSize).toContain('whole number');
  });

  it('detects uncertain network/timeout ingestion errors accurately', () => {
    expect(
      isUncertainIngestionError(
        new ApiError({ message: 'Timeout', status: 0, code: 'REQUEST_TIMEOUT', isTimeout: true }),
      ),
    ).toBe(true);
    expect(
      isUncertainIngestionError(
        new ApiError({ message: 'Network drop', status: 0, code: 'NETWORK_ERROR', isNetworkError: true }),
      ),
    ).toBe(true);
    expect(
      isUncertainIngestionError(
        new ApiError({ message: 'Scanned PDF', status: 422, code: 'SCANNED_PDF' }),
      ),
    ).toBe(false);
  });
});

describe('knowledgeBaseUtils — search, scoring & RAG citations', () => {
  it('validates search and ask options (text, topK 1..50, minScore -1..1)', () => {
    expect(
      validateSearchOrAskInput({
        text: ' ',
        textLabel: 'Search query',
        topKInput: '5',
        minScoreInput: '',
      }).errors.text,
    ).toContain('enter a search query');

    expect(
      validateSearchOrAskInput({
        text: 'leave policy',
        textLabel: 'Question',
        topKInput: '51',
        minScoreInput: '-1.2',
      }),
    ).toMatchObject({
      valid: false,
      errors: {
        topK: expect.stringContaining('1 and 50'),
        minScore: expect.stringContaining('-1 and 1'),
      },
    });

    expect(
      validateSearchOrAskInput({
        text: '  annual leave  ',
        textLabel: 'Question',
        topKInput: '8',
        minScoreInput: '-0.25',
      }),
    ).toEqual({
      valid: true,
      trimmedText: 'annual leave',
      topK: 8,
      minScore: -0.25,
      errors: {},
    });
  });

  it('preserves negative and positive cosine scores with honest labels', () => {
    expect(formatSimilarityScore(0.81234)).toMatchObject({
      numericLabel: '0.812',
      descriptor: 'High similarity',
    });
    expect(formatSimilarityScore(-0.145)).toMatchObject({
      numericLabel: '-0.145',
      descriptor: 'Negative similarity',
    });
  });

  it('splits cited vs retrieved-only sources and tokenizes [Source N] safely', () => {
    const sources: KnowledgeBaseRagSourceSchema[] = [
      {
        id: 1,
        reference: '[Source 1]',
        chunkId: 'c1',
        documentId: 'd1',
        filename: 'policy.txt',
        chunkIndex: 0,
        text: 'Employees get 20 days leave.',
        score: 0.85,
        cited: true,
        startIndex: 0,
        endIndex: 28,
        characterCount: 28,
        metadata: {},
      },
      {
        id: 2,
        reference: '[Source 2]',
        chunkId: 'c2',
        documentId: 'd1',
        filename: 'policy.txt',
        chunkIndex: 1,
        text: 'Sick leave requires notice.',
        score: 0.42,
        cited: false,
        startIndex: 29,
        endIndex: 56,
        characterCount: 27,
        metadata: {},
      },
    ];

    const split = splitSourcesByCitation(sources);
    expect(split.citedSources.map((s) => s.id)).toEqual([1]);
    expect(split.uncitedSources.map((s) => s.id)).toEqual([2]);

    const segments = tokenizeAnswerWithCitations(
      'You receive 20 days [Source 1], not [Source 99].',
      new Set(['[Source 1]', '[Source 2]']),
    );
    expect(segments).toEqual([
      { type: 'text', content: 'You receive 20 days ' },
      { type: 'citation', content: '[Source 1]', reference: '[Source 1]' },
      { type: 'text', content: ', not ' },
      { type: 'text', content: '[Source 99]' },
      { type: 'text', content: '.' },
    ]);
  });
});
