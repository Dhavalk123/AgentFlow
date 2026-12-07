import pytest
from app.ai_core.document_service import (
    DocumentInput,
    MAX_FILE_SIZE_BYTES,
    clean_extracted_text,
    process_document,
)
from app.ai_core.errors import DocumentServiceError


def _build_synthetic_pdf(content_stream: str) -> bytes:
    """Builds a minimal valid PDF 1.4 byte buffer for deterministic tests."""
    objects = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
        (
            f"4 0 obj\n<< /Length {len(content_stream.encode('utf-8'))} >>\nstream\n{content_stream}\nendstream\nendobj\n"
        ).encode("utf-8"),
        b"5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    ]

    pdf = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for obj in objects:
        offsets.append(len(pdf))
        pdf.extend(obj)

    xref_offset = len(pdf)
    pdf.extend(f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode("utf-8"))
    for i in range(1, len(objects) + 1):
        pdf.extend(f"{offsets[i]:010d} 00000 n \n".encode("utf-8"))

    pdf.extend(
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref_offset}\n%%EOF\n".encode(
            "utf-8"
        )
    )
    return bytes(pdf)


def test_clean_extracted_text_conservatively() -> None:
    raw = (
        "\ufeff  Dr. Priya Sharma,   PhD.  \r\n\tInvoice #2026-04:  $1,250.50! "
        "\r\n\r\n\r\n  Second paragraph stays intact.  "
    )
    assert (
        clean_extracted_text(raw)
        == "Dr. Priya Sharma, PhD.\nInvoice #2026-04: $1,250.50!\n\nSecond paragraph stays intact."
    )


def test_process_valid_utf8_txt() -> None:
    content = (
        "AgentFlow Module 5 processes documents.\r\n\r\n"
        "It preserves names like Priya Sharma, punctuation, and numbers like 42."
    )
    raw_bytes = content.encode("utf-8")
    result = process_document(
        DocumentInput(content=raw_bytes, filename="notes.txt", mime_type="text/plain"),
        chunk_size=60,
        overlap=10,
    )

    assert result["filename"] == "notes.txt"
    assert result["fileType"] == "txt"
    assert result["fileSize"] == len(raw_bytes)
    assert result["pageCount"] is None
    assert "\n\n" in result["text"]
    assert result["characterCount"] == len(result["text"])
    assert result["wordCount"] == 16
    assert result["chunkCount"] == len(result["chunks"])
    assert result["chunkCount"] >= 2


def test_process_valid_synthetic_pdf() -> None:
    pdf_bytes = _build_synthetic_pdf(
        "BT /F1 12 Tf 72 720 Td (Hello AgentFlow PDF 2026!) Tj ET"
    )
    result = process_document(
        DocumentInput(
            content=pdf_bytes, filename="sample.pdf", mime_type="application/pdf"
        )
    )

    assert result["filename"] == "sample.pdf"
    assert result["fileType"] == "pdf"
    assert result["pageCount"] == 1
    assert "Hello AgentFlow PDF 2026!" in result["text"]
    assert result["wordCount"] == 4
    assert result["chunkCount"] == 1


def test_rejects_scanned_pdf_without_extractable_text() -> None:
    empty_pdf = _build_synthetic_pdf("BT ET")
    with pytest.raises(DocumentServiceError) as exc_info:
        process_document(
            DocumentInput(
                content=empty_pdf, filename="scan.pdf", mime_type="application/pdf"
            )
        )
    assert exc_info.value.code == "OCR_NOT_SUPPORTED"
    assert exc_info.value.status_code == 422


def test_rejects_empty_oversized_unsupported_and_corrupted_documents() -> None:
    cases: list[tuple[DocumentInput, str, int]] = [
        (DocumentInput(b"", "empty.txt", "text/plain"), "EMPTY_DOCUMENT", 400),
        (DocumentInput(b"   \n\t ", "blank.txt", "text/plain"), "EMPTY_DOCUMENT", 400),
        (
            DocumentInput(b"a" * (MAX_FILE_SIZE_BYTES + 1), "big.txt", "text/plain"),
            "FILE_TOO_LARGE",
            413,
        ),
        (
            DocumentInput(
                b"hello",
                "archive.docx",
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            ),
            "UNSUPPORTED_FILE_TYPE",
            400,
        ),
        (
            DocumentInput(b"Not a PDF", "fake.pdf", "application/pdf"),
            "CORRUPTED_DOCUMENT",
            400,
        ),
        (
            DocumentInput(b"%PDF-1.4\ncorrupted-bytes", "broken.pdf", "application/pdf"),
            "CORRUPTED_DOCUMENT",
            400,
        ),
        (
            DocumentInput(bytes([0xFF, 0xFE, 0xFD]), "bad.txt", "text/plain"),
            "CORRUPTED_DOCUMENT",
            400,
        ),
        (
            DocumentInput(b"hello\x00world", "bin.txt", "text/plain"),
            "CORRUPTED_DOCUMENT",
            400,
        ),
    ]

    for doc_input, expected_code, expected_status in cases:
        with pytest.raises(DocumentServiceError) as exc_info:
            process_document(doc_input)
        assert exc_info.value.code == expected_code
        assert exc_info.value.status_code == expected_status

