import asyncio
import re
from fastapi import APIRouter, Request
from ..ai_core.chunking_service import chunk_text
from ..ai_core.document_service import DocumentInput, process_document
from ..ai_core.errors import ChunkingServiceError
from ..auth.dependencies import AIRateLimitedUser, CurrentUser
from ..middleware.upload import extract_single_upload
from ..schemas import (
    ChunkDocumentRequest,
    ChunkDocumentResponse,
    DOCUMENT_PROCESS_OPENAPI_EXTRA,
    DocumentProcessResponse,
    ErrorResponse,
)

router = APIRouter(tags=["Documents"])


def _parse_multipart_int(raw_value: str | None, field_name: str) -> int | None:
    if raw_value is None or raw_value == "":
        return None
    trimmed = raw_value.strip()
    if not trimmed:
        return None
    if not re.match(r"^-?\d+$", trimmed):
        raise ChunkingServiceError(
            f'Parameter "{field_name}" must be an integer.',
            400,
            "INVALID_CHUNK_OPTIONS",
        )
    return int(trimmed)


@router.post(
    "/process",
    response_model=DocumentProcessResponse,
    summary="Upload and process a PDF or TXT document",
    description="Accepts a single PDF or UTF-8 TXT file (max 5 MB) via multipart/form-data, cleans extracted text, computes word/character counts, and splits it into chunks.",
    openapi_extra=DOCUMENT_PROCESS_OPENAPI_EXTRA,
    responses={
        400: {"model": ErrorResponse, "description": "Missing, unsupported, empty, or corrupted file."},
        413: {"model": ErrorResponse, "description": "Uploaded file exceeds 5 MB limit."},
        422: {"model": ErrorResponse, "description": "Scanned PDF without extractable text (OCR not supported)."},
    },
)
async def process_document_route(
    request: Request,
    _current_user: AIRateLimitedUser,
) -> DocumentProcessResponse:
    uploaded = await extract_single_upload(request)

    chunk_size = _parse_multipart_int(
        uploaded.form_fields.get("chunkSize"), "chunkSize"
    )
    overlap = _parse_multipart_int(uploaded.form_fields.get("overlap"), "overlap")

    result = await asyncio.to_thread(
        process_document,
        DocumentInput(
            content=uploaded.content,
            filename=uploaded.filename,
            mime_type=uploaded.mime_type,
        ),
        chunk_size=chunk_size,
        overlap=overlap,
    )
    return DocumentProcessResponse.model_validate(result)


@router.post(
    "/chunk",
    response_model=ChunkDocumentResponse,
    summary="Chunk raw text",
    description="Splits plain text into overlapping character chunks with inclusive startIndex and exclusive endIndex.",
    responses={
        400: {"model": ErrorResponse, "description": "Invalid text, chunkSize, overlap, or limits."},
    },
)
async def chunk_document_route(
    payload: ChunkDocumentRequest,
    _current_user: CurrentUser,
) -> ChunkDocumentResponse:
    chunks = chunk_text(
        payload.text,
        chunk_size=payload.chunkSize,
        overlap=payload.overlap,
    )
    character_count = chunks[-1].end_index if chunks else 0

    return ChunkDocumentResponse.model_validate(
        {
            "characterCount": character_count,
            "chunkCount": len(chunks),
            "chunks": [chunk.to_dict() for chunk in chunks],
        }
    )
