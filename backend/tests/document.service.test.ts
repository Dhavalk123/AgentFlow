import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DocumentServiceError,
  MAX_FILE_SIZE_BYTES,
  cleanExtractedText,
  processDocument,
} from '../src/ai-core/document.service.js';

/**
 * Builds a minimal, valid PDF 1.4 Buffer in memory for deterministic unit testing
 * without requiring binary fixtures on disk.
 */
function buildSyntheticPdf(contentStream: string): Buffer {
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(contentStream, 'utf8')} >>\nstream\n${contentStream}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];

  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }

  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }

  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

describe('document.service', () => {
  it('cleans text conservatively while preserving paragraphs, punctuation, names, and numbers', () => {
    const raw =
      '\uFEFF  Dr. Priya Sharma,   PhD.  \r\n\tInvoice #2026-04:  $1,250.50! \r\n\r\n\r\n  Second paragraph stays intact.  ';
    const cleaned = cleanExtractedText(raw);

    assert.equal(
      cleaned,
      'Dr. Priya Sharma, PhD.\nInvoice #2026-04: $1,250.50!\n\nSecond paragraph stays intact.',
    );
  });

  it('processes a valid UTF-8 TXT document with counts and chunks', async () => {
    const content =
      'AgentFlow Module 5 processes documents.\r\n\r\nIt preserves names like Priya Sharma, punctuation, and numbers like 42.';
    const result = await processDocument(
      {
        buffer: Buffer.from(content, 'utf8'),
        filename: 'notes.txt',
        mimeType: 'text/plain',
      },
      { chunkSize: 60, overlap: 10 },
    );

    assert.equal(result.filename, 'notes.txt');
    assert.equal(result.fileType, 'txt');
    assert.equal(result.fileSize, Buffer.byteLength(content, 'utf8'));
    assert.equal(result.pageCount, null);
    assert.ok(result.text.includes('\n\n'));
    assert.equal(result.characterCount, result.text.length);
    assert.equal(result.wordCount, 16);
    assert.equal(result.chunkCount, result.chunks.length);
    assert.ok(result.chunkCount >= 2);
  });

  it('extracts text and page count from a valid synthetic PDF fixture', async () => {
    const pdfBuffer = buildSyntheticPdf(
      'BT /F1 12 Tf 72 720 Td (Hello AgentFlow PDF 2026!) Tj ET',
    );

    const result = await processDocument({
      buffer: pdfBuffer,
      filename: 'sample.pdf',
      mimeType: 'application/pdf',
    });

    assert.equal(result.filename, 'sample.pdf');
    assert.equal(result.fileType, 'pdf');
    assert.equal(result.pageCount, 1);
    assert.ok(result.text.includes('Hello AgentFlow PDF 2026!'));
    assert.equal(result.characterCount, result.text.length);
    assert.equal(result.wordCount, 4);
    assert.equal(result.chunkCount, 1);
  });

  it('rejects scanned/image-only PDFs with OCR_NOT_SUPPORTED', async () => {
    const emptyTextPdf = buildSyntheticPdf('BT ET');

    await assert.rejects(
      () =>
        processDocument({
          buffer: emptyTextPdf,
          filename: 'scan.pdf',
          mimeType: 'application/pdf',
        }),
      (err: unknown) =>
        err instanceof DocumentServiceError &&
        err.code === 'OCR_NOT_SUPPORTED' &&
        err.statusCode === 422,
    );
  });

  it('rejects empty, oversized, unsupported, and corrupted documents', async () => {
    await assert.rejects(
      () =>
        processDocument({
          buffer: Buffer.alloc(0),
          filename: 'empty.txt',
          mimeType: 'text/plain',
        }),
      (err: unknown) =>
        err instanceof DocumentServiceError &&
        err.code === 'EMPTY_DOCUMENT' &&
        err.statusCode === 400,
    );

    await assert.rejects(
      () =>
        processDocument({
          buffer: Buffer.from('   \n\t  ', 'utf8'),
          filename: 'blank.txt',
          mimeType: 'text/plain',
        }),
      (err: unknown) =>
        err instanceof DocumentServiceError &&
        err.code === 'EMPTY_DOCUMENT' &&
        err.statusCode === 400,
    );

    await assert.rejects(
      () =>
        processDocument({
          buffer: Buffer.alloc(MAX_FILE_SIZE_BYTES + 1, 0x61),
          filename: 'huge.txt',
          mimeType: 'text/plain',
        }),
      (err: unknown) =>
        err instanceof DocumentServiceError &&
        err.code === 'FILE_TOO_LARGE' &&
        err.statusCode === 413,
    );

    await assert.rejects(
      () =>
        processDocument({
          buffer: Buffer.from('hello'),
          filename: 'archive.docx',
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        }),
      (err: unknown) =>
        err instanceof DocumentServiceError &&
        err.code === 'UNSUPPORTED_FILE_TYPE' &&
        err.statusCode === 400,
    );

    // Spoofed MIME type: .pdf extension paired with text/plain MIME or non-PDF bytes.
    await assert.rejects(
      () =>
        processDocument({
          buffer: Buffer.from('Not actually a PDF'),
          filename: 'fake.pdf',
          mimeType: 'application/pdf',
        }),
      (err: unknown) =>
        err instanceof DocumentServiceError &&
        err.code === 'CORRUPTED_DOCUMENT' &&
        err.statusCode === 400,
    );

    // Corrupted PDF header present, invalid PDF structure.
    await assert.rejects(
      () =>
        processDocument({
          buffer: Buffer.from('%PDF-1.4\ncorrupted-bytes', 'utf8'),
          filename: 'broken.pdf',
          mimeType: 'application/pdf',
        }),
      (err: unknown) =>
        err instanceof DocumentServiceError &&
        err.code === 'CORRUPTED_DOCUMENT' &&
        err.statusCode === 400,
    );

    // Invalid UTF-8 bytes in .txt file.
    await assert.rejects(
      () =>
        processDocument({
          buffer: Buffer.from([0xff, 0xfe, 0xfd]),
          filename: 'bad-utf8.txt',
          mimeType: 'text/plain',
        }),
      (err: unknown) =>
        err instanceof DocumentServiceError &&
        err.code === 'CORRUPTED_DOCUMENT' &&
        err.statusCode === 400,
    );

    // Binary NUL byte inside .txt file.
    await assert.rejects(
      () =>
        processDocument({
          buffer: Buffer.from('hello\x00world', 'utf8'),
          filename: 'binary.txt',
          mimeType: 'text/plain',
        }),
      (err: unknown) =>
        err instanceof DocumentServiceError &&
        err.code === 'CORRUPTED_DOCUMENT' &&
        err.statusCode === 400,
    );
  });
});
