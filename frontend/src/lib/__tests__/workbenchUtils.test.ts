import { describe, expect, it } from 'vitest';
import {
  computeEmbeddingStats,
  filterDocumentChunks,
  MAX_CHUNK_INPUT_LENGTH,
  MAX_EMBEDDING_TEXT_LENGTH,
  MAX_EXTRACT_FIELDS_COUNT,
  MAX_PROMPT_LENGTH,
  MAX_RETRIEVAL_CHUNKS,
  MAX_SUMMARIZE_TEXT_LENGTH,
  MAX_SYSTEM_INSTRUCTION_LENGTH,
  splitStandaloneRagSources,
  validateEmbeddingInput,
  validateExtractionInput,
  validatePlaygroundInput,
  validateRagPlaygroundInput,
  validateRetrievalPlaygroundInput,
  validateStandaloneChunkInput,
  validateSummarizeInput,
} from '../workbenchUtils';

describe('workbenchUtils', () => {
  it('validates AI Playground prompt and system instruction limits', () => {
    expect(
      validatePlaygroundInput({ prompt: '   ', systemInstruction: '' }),
    ).toMatchObject({
      valid: false,
      errors: { prompt: 'Please enter a prompt before generating a response.' },
    });

    expect(
      validatePlaygroundInput({
        prompt: 'a'.repeat(MAX_PROMPT_LENGTH + 1),
        systemInstruction: 'b'.repeat(MAX_SYSTEM_INSTRUCTION_LENGTH + 1),
      }),
    ).toMatchObject({
      valid: false,
      errors: {
        prompt: expect.stringContaining('10,000'),
        systemInstruction: expect.stringContaining('4,000'),
      },
    });

    expect(
      validatePlaygroundInput({
        prompt: '  Explain AgentFlow.  ',
        systemInstruction: '  Be concise. ',
      }),
    ).toEqual({
      valid: true,
      trimmedPrompt: 'Explain AgentFlow.',
      trimmedSystemInstruction: 'Be concise.',
      errors: {},
    });
  });

  it('validates summarization text bounds', () => {
    expect(validateSummarizeInput('')).toMatchObject({
      valid: false,
      error: expect.stringContaining('enter source text'),
    });
    expect(validateSummarizeInput('x'.repeat(MAX_SUMMARIZE_TEXT_LENGTH + 1))).toMatchObject({
      valid: false,
      error: expect.stringContaining('10,000'),
    });
    expect(validateSummarizeInput('  Valid article body.  ')).toEqual({
      valid: true,
      trimmedText: 'Valid article body.',
    });
  });

  it('validates structured extraction fields, duplicates, unsafe keys, and limits', () => {
    expect(
      validateExtractionInput({
        text: 'NovaTech revenue rose.',
        fields: [],
      }),
    ).toMatchObject({
      valid: false,
      errors: { fields: 'Add at least 1 field to extract.' },
    });

    expect(
      validateExtractionInput({
        text: 'NovaTech revenue rose.',
        fields: [
          { id: '1', name: 'Company', fieldType: 'string' },
          { id: '2', name: 'company', fieldType: 'string' },
        ],
      }),
    ).toMatchObject({
      valid: false,
      errors: { fields: expect.stringContaining('Duplicate field name') },
    });

    expect(
      validateExtractionInput({
        text: 'NovaTech revenue rose.',
        fields: [{ id: '1', name: '__proto__', fieldType: 'string' }],
      }),
    ).toMatchObject({
      valid: false,
      errors: { fields: expect.stringContaining('not permitted') },
    });

    expect(
      validateExtractionInput({
        text: 'NovaTech revenue rose.',
        fields: Array.from({ length: MAX_EXTRACT_FIELDS_COUNT + 1 }, (_, i) => ({
          id: String(i),
          name: `field_${i}`,
          fieldType: 'string' as const,
        })),
      }),
    ).toMatchObject({
      valid: false,
      errors: { fields: expect.stringContaining('25') },
    });

    expect(
      validateExtractionInput({
        text: '  NovaTech revenue hit 48.2M. ',
        fields: [
          { id: '1', name: ' companyName ', fieldType: 'string' },
          { id: '2', name: 'revenueMillions', fieldType: 'number' },
          { id: '3', name: 'profitable', fieldType: 'boolean' },
        ],
      }),
    ).toEqual({
      valid: true,
      trimmedText: 'NovaTech revenue hit 48.2M.',
      normalizedFields: ['companyName', 'revenueMillions', 'profitable'],
      fieldTypes: {
        companyName: 'string',
        revenueMillions: 'number',
        profitable: 'boolean',
      },
      errors: {},
    });
  });

  it('validates standalone chunk input and delegates overlap/chunkSize constraints', () => {
    expect(
      validateStandaloneChunkInput({
        text: '',
        chunkSizeInput: '100',
        overlapInput: '100',
      }),
    ).toMatchObject({
      valid: false,
      errors: {
        text: expect.stringContaining('enter text'),
        overlap: expect.any(String),
      },
    });

    expect(
      validateStandaloneChunkInput({
        text: 'x'.repeat(MAX_CHUNK_INPUT_LENGTH + 1),
        chunkSizeInput: '500',
        overlapInput: '50',
      }),
    ).toMatchObject({
      valid: false,
      errors: { text: expect.stringContaining(MAX_CHUNK_INPUT_LENGTH.toLocaleString()) },
    });

    expect(
      validateStandaloneChunkInput({
        text: 'Hello AgentFlow world',
        chunkSizeInput: '1000',
        overlapInput: '200',
      }),
    ).toEqual({
      valid: true,
      chunkSize: 1000,
      overlap: 200,
      errors: {},
    });
  });

  it('validates embedding text and computes finite deterministic vector stats', () => {
    expect(validateEmbeddingInput('')).toMatchObject({ valid: false });
    expect(validateEmbeddingInput('z'.repeat(MAX_EMBEDDING_TEXT_LENGTH + 1))).toMatchObject({
      valid: false,
    });
    expect(validateEmbeddingInput('  embed me ')).toEqual({
      valid: true,
      trimmedText: 'embed me',
    });

    expect(computeEmbeddingStats([])).toBeNull();
    expect(computeEmbeddingStats([1, Number.NaN])).toBeNull();
    expect(computeEmbeddingStats([3, -4, 0])).toEqual({
      dimensions: 3,
      min: -4,
      max: 3,
      mean: -1 / 3,
      l2Norm: 5,
      nonZeroCount: 2,
    });
  });

  it('validates stateless retrieval parameters cleanly', () => {
    expect(
      validateRetrievalPlaygroundInput({
        text: '',
        query: '',
        chunkSizeInput: '1000',
        overlapInput: '200',
        topKInput: '99',
        minScoreInput: '1.5',
      }),
    ).toMatchObject({
      valid: false,
      errors: {
        text: expect.any(String),
        query: expect.any(String),
        topK: expect.stringContaining(String(MAX_RETRIEVAL_CHUNKS)),
        minScore: expect.stringContaining('-1 and 1'),
      },
    });

    expect(
      validateRetrievalPlaygroundInput({
        text: 'Sample document text.',
        query: 'document',
        chunkSizeInput: '500',
        overlapInput: '50',
        topKInput: '3',
        minScoreInput: '0.25',
      }),
    ).toEqual({
      valid: true,
      trimmedText: 'Sample document text.',
      trimmedQuery: 'document',
      chunkSize: 500,
      overlap: 50,
      topK: 3,
      minScore: 0.25,
      errors: {},
    });
  });

  it('validates standalone RAG in raw-text and pre-chunked modes including duplicate/limit checks', () => {
    expect(
      validateRagPlaygroundInput({
        question: 'What is the refund policy?',
        sourceMode: 'chunks',
        text: '',
        chunksJson: '[{"id": 1, "text": "A"}, {"id": 1, "text": "B"}]',
        chunkSizeInput: '1000',
        overlapInput: '200',
        topKInput: '5',
        minScoreInput: '',
      }),
    ).toMatchObject({
      valid: false,
      errors: { chunks: 'Duplicate chunk ID 1 is not allowed.' },
    });

    const tooManyChunks = Array.from({ length: MAX_RETRIEVAL_CHUNKS + 1 }, (_, i) => ({
      id: i + 1,
      text: `Chunk ${i + 1}`,
    }));
    expect(
      validateRagPlaygroundInput({
        question: 'What is the policy?',
        sourceMode: 'chunks',
        text: '',
        chunksJson: JSON.stringify(tooManyChunks),
        chunkSizeInput: '1000',
        overlapInput: '200',
        topKInput: '5',
        minScoreInput: '',
      }),
    ).toMatchObject({
      valid: false,
      errors: { chunks: expect.stringContaining(String(MAX_RETRIEVAL_CHUNKS)) },
    });

    expect(
      validateRagPlaygroundInput({
        question: '  What is covered? ',
        sourceMode: 'chunks',
        text: '',
        chunksJson: '[{"id": 1, "text": "30-day refunds.", "startIndex": 0, "endIndex": 15}]',
        chunkSizeInput: '1000',
        overlapInput: '200',
        topKInput: '2',
        minScoreInput: '0.1',
      }),
    ).toEqual({
      valid: true,
      trimmedQuestion: 'What is covered?',
      parsedChunks: [{ id: 1, text: '30-day refunds.', startIndex: 0, endIndex: 15 }],
      chunkSize: undefined,
      overlap: undefined,
      topK: 2,
      minScore: 0.1,
      errors: {},
    });
  });

  it('splits cited vs retrieved-only RAG sources and filters document chunks cleanly', () => {
    const split = splitStandaloneRagSources([
      {
        reference: 'Source 1',
        id: 1,
        score: 0.91,
        startIndex: 0,
        endIndex: 50,
        characterCount: 5,
        cited: true,
        text: 'Cited',
      },
      {
        reference: 'Source 2',
        id: 2,
        score: 0.62,
        startIndex: 50,
        endIndex: 100,
        characterCount: 9,
        cited: false,
        text: 'Not cited',
      },
    ]);
    expect(split.citedSources).toHaveLength(1);
    expect(split.citedSources[0].id).toBe(1);
    expect(split.retrievedOnlySources).toHaveLength(1);
    expect(split.retrievedOnlySources[0].id).toBe(2);

    const filtered = filterDocumentChunks(
      [
        { id: 1, text: 'Refund terms', startIndex: 0, endIndex: 12, characterCount: 12 },
        { id: 2, text: 'Escalation SLA', startIndex: 12, endIndex: 26, characterCount: 14 },
      ],
      'escalation',
    );
    expect(filtered).toHaveLength(1);
    expect(filtered[0].id).toBe(2);
  });
});
