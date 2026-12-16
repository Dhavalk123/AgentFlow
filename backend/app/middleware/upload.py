from dataclasses import dataclass
from pathlib import Path
from fastapi import Request
from starlette.datastructures import UploadFile
from ..ai_core.document_service import MAX_FILE_SIZE_BYTES
from ..ai_core.errors import DocumentServiceError

ALLOWED_EXTENSIONS = frozenset({".pdf", ".txt"})
ALLOWED_MIME_TYPES_BY_EXT: dict[str, frozenset[str]] = {
    ".pdf": frozenset({"application/pdf"}),
    ".txt": frozenset({"text/plain"}),
}


@dataclass(frozen=True)
class UploadedDocumentPayload:
    content: bytes
    filename: str
    mime_type: str | None
    form_fields: dict[str, str]


def _normalize_mime(mime_type: str | None) -> str:
    if not mime_type:
        return ""
    return mime_type.split(";")[0].strip().lower()


def _validate_upload_metadata(filename: str, mime_type: str | None) -> None:
    ext = Path(filename).suffix.lower()
    mime = _normalize_mime(mime_type)

    if ext not in ALLOWED_EXTENSIONS:
        raise DocumentServiceError(
            "Unsupported file extension. Only .pdf and .txt files are allowed.",
            400,
            "UNSUPPORTED_FILE_TYPE",
        )

    allowed_mimes = ALLOWED_MIME_TYPES_BY_EXT[ext]
    if mime and mime not in allowed_mimes:
        raise DocumentServiceError(
            f'Unsupported MIME type "{mime}" for {ext} file.',
            400,
            "UNSUPPORTED_FILE_TYPE",
        )


async def _read_bounded_bytes(upload_file: UploadFile) -> bytes:
    """Reads up to MAX_FILE_SIZE_BYTES + 1 bytes into memory without writing to disk."""
    chunks: list[bytes] = []
    total_read = 0
    chunk_limit = 256 * 1024

    while True:
        chunk = await upload_file.read(chunk_limit)
        if not chunk:
            break
        total_read += len(chunk)
        if total_read > MAX_FILE_SIZE_BYTES:
            raise DocumentServiceError(
                f"Uploaded file exceeds the {MAX_FILE_SIZE_BYTES // (1024 * 1024)} MB size limit.",
                413,
                "FILE_TOO_LARGE",
            )
        chunks.append(chunk)

    return b"".join(chunks)


async def extract_single_upload(request: Request) -> UploadedDocumentPayload:
    """Validates a multipart/form-data request with one file in the 'file' field."""
    content_type = request.headers.get("content-type", "")
    if "multipart/form-data" not in content_type.lower():
        raise DocumentServiceError(
            'Content-Type must be "multipart/form-data".',
            400,
            "INVALID_UPLOAD",
        )

    try:
        form = await request.form(
            max_files=2,
            max_fields=20,
            max_part_size=64 * 1024,
        )
    except DocumentServiceError:
        raise
    except Exception as exc:
        message = str(exc).lower()
        if "size" in message or "too large" in message:
            raise DocumentServiceError(
                f"Uploaded file or form field exceeds size limits (max {MAX_FILE_SIZE_BYTES // (1024 * 1024)} MB per file).",
                413,
                "FILE_TOO_LARGE",
            ) from exc
        raise DocumentServiceError(
            "Invalid multipart upload request.",
            400,
            "INVALID_UPLOAD",
        ) from exc

    try:
        unexpected_file_fields = [
            key
            for key, value in form.multi_items()
            if isinstance(value, UploadFile) and key != "file"
        ]
        if unexpected_file_fields:
            raise DocumentServiceError(
                'Unexpected file field. Upload a single file using the "file" field.',
                400,
                "INVALID_UPLOAD",
            )

        file_items = [
            value for value in form.getlist("file") if isinstance(value, UploadFile)
        ]
        if len(file_items) == 0:
            raise DocumentServiceError(
                'No file uploaded. Attach a PDF or TXT file in the "file" field.',
                400,
                "MISSING_FILE",
            )

        if len(file_items) > 1:
            raise DocumentServiceError(
                "Only one file can be uploaded per request.",
                400,
                "INVALID_UPLOAD",
            )

        upload_file = file_items[0]
        filename = upload_file.filename or "document"
        mime_type = upload_file.content_type

        _validate_upload_metadata(filename, mime_type)
        content = await _read_bounded_bytes(upload_file)

        form_fields: dict[str, str] = {}
        for key, value in form.multi_items():
            if not isinstance(value, UploadFile):
                form_fields[key] = str(value)

        return UploadedDocumentPayload(
            content=content,
            filename=filename,
            mime_type=mime_type,
            form_fields=form_fields,
        )
    finally:
        await form.close()

