from dataclasses import dataclass
from io import BytesIO
from pathlib import Path
import re
from typing import Any, Literal
from pypdf import PdfReader
from pypdf import errors as pypdf_errors
from .chunking_service import MAX_CHUNKING_INPUT_LENGTH, TextChunk, chunk_text
from .errors import DocumentServiceError
from .summarizer_service import count_words

MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024  # 5 MB
MAX_PDF_PAGES = 100
MAX_EXTRACTED_TEXT_LENGTH = MAX_CHUNKING_INPUT_LENGTH

SupportedFileType = Literal["pdf", "txt"]

_PDF_MAGIC_BYTES = b"%PDF-"
_ALLOWED_PDF_MIME_TYPES = frozenset({"application/pdf"})
_ALLOWED_TXT_MIME_TYPES = frozenset({"text/plain"})


@dataclass(frozen=True)
class DocumentInput:
    content: bytes
    filename: str
    mime_type: str | None = None


def _sanitize_filename(raw_filename: str) -> str:
    base = Path(raw_filename or "document").name.strip()
    return base or "document"


def _normalize_mime_type(mime_type: str | None) -> str:
    if not mime_type:
        return ""
    return mime_type.split(";")[0].strip().lower()


def _resolve_file_type(filename: str, mime_type: str | None) -> SupportedFileType:
    ext = Path(filename).suffix.lower()
    normalized_mime = _normalize_mime_type(mime_type)

    if ext == ".pdf":
        if normalized_mime and normalized_mime not in _ALLOWED_PDF_MIME_TYPES:
            raise DocumentServiceError(
                "File extension (.pdf) does not match the declared MIME type.",
                400,
                "UNSUPPORTED_FILE_TYPE",
            )
        return "pdf"

    if ext == ".txt":
        if normalized_mime and normalized_mime not in _ALLOWED_TXT_MIME_TYPES:
            raise DocumentServiceError(
                "File extension (.txt) does not match the declared MIME type.",
                400,
                "UNSUPPORTED_FILE_TYPE",
            )
        return "txt"

    raise DocumentServiceError(
        "Unsupported file type. Only PDF (.pdf) and UTF-8 TXT (.txt) files are supported.",
        400,
        "UNSUPPORTED_FILE_TYPE",
    )


def clean_extracted_text(raw_text: str) -> str:
    """Conservatively cleans text while preserving paragraphs, punctuation, names, and numbers."""
    without_bom = raw_text.lstrip("\ufeff")
    normalized_newlines = without_bom.replace("\r\n", "\n").replace("\r", "\n")

    # Remove NUL and non-printable control characters except newline and tab.
    printable_only = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", normalized_newlines)

    cleaned_lines = [
        re.sub(r"[ \t]+", " ", line).strip() for line in printable_only.split("\n")
    ]
    collapsed_paragraphs = re.sub(r"\n{3,}", "\n\n", "\n".join(cleaned_lines))
    return collapsed_paragraphs.strip()


def _extract_txt_content(content: bytes) -> str:
    try:
        decoded = content.decode("utf-8", errors="strict")
    except UnicodeDecodeError as exc:
        raise DocumentServiceError(
            "TXT file is not valid UTF-8 text.",
            400,
            "CORRUPTED_DOCUMENT",
        ) from exc

    if re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", decoded):
        raise DocumentServiceError(
            "TXT file contains binary or non-text control characters.",
            400,
            "CORRUPTED_DOCUMENT",
        )

    return decoded


def _extract_pdf_content(content: bytes) -> tuple[str, int]:
    header_slice = content[: min(len(content), 1024)]
    if _PDF_MAGIC_BYTES not in header_slice:
        raise DocumentServiceError(
            "Invalid PDF file signature. The file does not appear to be a valid PDF.",
            400,
            "CORRUPTED_DOCUMENT",
        )

    stream = BytesIO(content)
    try:
        reader = PdfReader(stream, strict=False)
        if reader.is_encrypted:
            raise DocumentServiceError(
                "Encrypted or password-protected PDF documents are not supported.",
                400,
                "CORRUPTED_DOCUMENT",
            )

        page_count = len(reader.pages)
        if page_count <= 0:
            raise DocumentServiceError(
                "PDF document contains no readable pages.",
                400,
                "CORRUPTED_DOCUMENT",
            )

        if page_count > MAX_PDF_PAGES:
            raise DocumentServiceError(
                f"PDF exceeds maximum allowed limit of {MAX_PDF_PAGES} pages.",
                400,
                "DOCUMENT_LIMIT_EXCEEDED",
            )

        page_texts = [page.extract_text() or "" for page in reader.pages]
        return "\n\n".join(page_texts), page_count
    except DocumentServiceError:
        raise
    except (pypdf_errors.PyPdfError, ValueError, KeyError, TypeError, OSError) as exc:
        raise DocumentServiceError(
            "Failed to parse PDF document. The file may be corrupted or encrypted.",
            400,
            "CORRUPTED_DOCUMENT",
        ) from exc
    finally:
        stream.close()


def process_document(
    doc_input: DocumentInput,
    chunk_size: int | None = None,
    overlap: int | None = None,
) -> dict[str, Any]:
    """Extracts, cleans, measures, and chunks text from a PDF or UTF-8 TXT byte buffer."""
    if not isinstance(doc_input.content, (bytes, bytearray)):
        raise DocumentServiceError(
            "A valid file byte buffer is required.",
            400,
            "EMPTY_DOCUMENT",
        )

    raw_bytes = bytes(doc_input.content)
    filename = _sanitize_filename(doc_input.filename)
    file_size = len(raw_bytes)

    if file_size == 0:
        raise DocumentServiceError(
            "Uploaded document is empty.",
            400,
            "EMPTY_DOCUMENT",
        )

    if file_size > MAX_FILE_SIZE_BYTES:
        raise DocumentServiceError(
            f"File exceeds maximum allowed size of {MAX_FILE_SIZE_BYTES // (1024 * 1024)} MB.",
            413,
            "FILE_TOO_LARGE",
        )

    file_type = _resolve_file_type(filename, doc_input.mime_type)

    page_count: int | None = None
    if file_type == "pdf":
        raw_text, page_count = _extract_pdf_content(raw_bytes)
    else:
        raw_text = _extract_txt_content(raw_bytes)

    cleaned_text = clean_extracted_text(raw_text)
    if not cleaned_text:
        if file_type == "pdf":
            raise DocumentServiceError(
                "PDF contains no extractable text. Scanned PDFs require OCR, which is not supported yet.",
                422,
                "OCR_NOT_SUPPORTED",
            )
        raise DocumentServiceError(
            "TXT document contains no readable text.",
            400,
            "EMPTY_DOCUMENT",
        )

    if len(cleaned_text) > MAX_EXTRACTED_TEXT_LENGTH:
        raise DocumentServiceError(
            f"Extracted text exceeds maximum limit of {MAX_EXTRACTED_TEXT_LENGTH} characters.",
            400,
            "DOCUMENT_LIMIT_EXCEEDED",
        )

    chunks: list[TextChunk] = chunk_text(
        cleaned_text,
        chunk_size=chunk_size,
        overlap=overlap,
    )

    return {
        "filename": filename,
        "fileType": file_type,
        "fileSize": file_size,
        "pageCount": page_count,
        "text": cleaned_text,
        "characterCount": len(cleaned_text),
        "wordCount": count_words(cleaned_text),
        "chunkCount": len(chunks),
        "chunks": [chunk.to_dict() for chunk in chunks],
    }

