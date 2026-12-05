import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ChunkingServiceError,
  DEFAULT_CHUNK_OVERLAP,
  DEFAULT_CHUNK_SIZE,
  MAX_CHUNK_COUNT,
  MAX_CHUNKING_INPUT_LENGTH,
  chunkText,
} from '../src/ai-core/chunking.service.js';

describe('chunking.service', () => {
  it('returns a single chunk when text is shorter than or equal to chunkSize', () => {
    const shortText = 'AgentFlow processes documents cleanly.';
    const chunks = chunkText(shortText);

    assert.equal(chunks.length, 1);
    assert.deepEqual(chunks[0], {
      id: 1,
      text: shortText,
      startIndex: 0,
      endIndex: shortText.length,
      characterCount: shortText.length,
    });

    const exactText = 'a'.repeat(50);
    const exactChunks = chunkText(exactText, { chunkSize: 50, overlap: 10 });
    assert.equal(exactChunks.length, 1);
    assert.equal(exactChunks[0].startIndex, 0);
    assert.equal(exactChunks[0].endIndex, 50);
  });

  it('splits text without overlap and preserves exact boundaries', () => {
    const text = '0123456789abcdefghij'; // 20 chars
    const chunks = chunkText(text, { chunkSize: 10, overlap: 0 });

    assert.equal(chunks.length, 2);
    assert.deepEqual(chunks[0], {
      id: 1,
      text: '0123456789',
      startIndex: 0,
      endIndex: 10,
      characterCount: 10,
    });
    assert.deepEqual(chunks[1], {
      id: 2,
      text: 'abcdefghij',
      startIndex: 10,
      endIndex: 20,
      characterCount: 10,
    });
  });

  it('splits text with overlap and avoids redundant trailing chunks on exact boundaries', () => {
    // 15 chars, chunkSize=10, overlap=5 -> step=5 -> [0..10), [5..15) (no extra [10..15)).
    const text = '0123456789abcde';
    const chunks = chunkText(text, { chunkSize: 10, overlap: 5 });

    assert.equal(chunks.length, 2);
    assert.equal(chunks[0].id, 1);
    assert.equal(chunks[0].startIndex, 0);
    assert.equal(chunks[0].endIndex, 10);
    assert.equal(chunks[0].text, '0123456789');

    assert.equal(chunks[1].id, 2);
    assert.equal(chunks[1].startIndex, 5);
    assert.equal(chunks[1].endIndex, 15);
    assert.equal(chunks[1].text, '56789abcde');
    assert.equal(chunks[1].characterCount, 10);
  });

  it('uses default chunkSize (1000) and overlap (200) with no missing characters across chunks', () => {
    const source = Array.from({ length: 2400 }, (_, i) =>
      String.fromCharCode(65 + (i % 26)),
    ).join('');

    const chunks = chunkText(source);
    assert.ok(chunks.length >= 3);
    assert.equal(chunks[0].characterCount, DEFAULT_CHUNK_SIZE);
    assert.equal(chunks[1].startIndex, DEFAULT_CHUNK_SIZE - DEFAULT_CHUNK_OVERLAP);

    // Verify every single index 0..source.length-1 is covered and matches slices.
    const covered = new Array<boolean>(source.length).fill(false);
    for (let idx = 0; idx < chunks.length; idx += 1) {
      const chunk = chunks[idx];
      assert.equal(chunk.id, idx + 1);
      assert.equal(chunk.characterCount, chunk.endIndex - chunk.startIndex);
      assert.equal(chunk.text, source.slice(chunk.startIndex, chunk.endIndex));

      if (idx > 0) {
        assert.ok(chunk.startIndex <= chunks[idx - 1].endIndex);
      }

      for (let pos = chunk.startIndex; pos < chunk.endIndex; pos += 1) {
        covered[pos] = true;
      }
    }

    assert.equal(covered.every(Boolean), true);
  });

  it('rejects invalid chunk configurations and empty text', () => {
    assert.throws(
      () => chunkText('   '),
      (err: unknown) =>
        err instanceof ChunkingServiceError &&
        err.code === 'INVALID_CHUNKING_INPUT',
    );

    const invalidOptions = [
      { chunkSize: 0, overlap: 0 },
      { chunkSize: -10, overlap: 0 },
      { chunkSize: 10.5, overlap: 0 },
      { chunkSize: 100, overlap: -1 },
      { chunkSize: 100, overlap: 1.5 },
      { chunkSize: 100, overlap: 100 },
      { chunkSize: 100, overlap: 150 },
    ];

    for (const opts of invalidOptions) {
      assert.throws(
        () => chunkText('Some sample text for chunking.', opts),
        (err: unknown) =>
          err instanceof ChunkingServiceError &&
          err.code === 'INVALID_CHUNK_OPTIONS' &&
          err.statusCode === 400,
      );
    }
  });

  it('rejects oversized input and excessive chunk counts', () => {
    const oversized = 'a'.repeat(MAX_CHUNKING_INPUT_LENGTH + 1);
    assert.throws(
      () => chunkText(oversized),
      (err: unknown) =>
        err instanceof ChunkingServiceError &&
        err.code === 'CHUNKING_LIMIT_EXCEEDED' &&
        err.statusCode === 400,
    );

    const manyChunksText = 'a'.repeat(MAX_CHUNK_COUNT + 50);
    assert.throws(
      () => chunkText(manyChunksText, { chunkSize: 1, overlap: 0 }),
      (err: unknown) =>
        err instanceof ChunkingServiceError &&
        err.code === 'CHUNKING_LIMIT_EXCEEDED' &&
        err.statusCode === 400,
    );
  });
});

