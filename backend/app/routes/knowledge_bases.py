import re
from fastapi import APIRouter, Request, status
from ..ai_core.document_service import DocumentInput
from ..ai_core.errors import ChunkingServiceError
from ..ai_core.execution_history_service import (
    ExecutionOutcome,
    build_safe_prompt_preview,
    track_top_level_execution,
)
from ..ai_core.knowledge_base_service import (
    ask_knowledge_base,
    create_knowledge_base,
    delete_knowledge_base,
    delete_knowledge_base_document,
    get_knowledge_base,
    ingest_document_to_knowledge_base,
    list_knowledge_base_documents,
    list_knowledge_bases,
    search_knowledge_base,
)
from ..auth.dependencies import AIRateLimitedUser, CurrentUser
from ..middleware.upload import extract_single_upload
from ..schemas import (
    DOCUMENT_PROCESS_OPENAPI_EXTRA,
    DeleteResourceResponse,
    ErrorResponse,
    KnowledgeBaseAskRequest,
    KnowledgeBaseAskResponse,
    KnowledgeBaseCreateRequest,
    KnowledgeBaseDocumentDeleteResponse,
    KnowledgeBaseDocumentListResponse,
    KnowledgeBaseIngestResponse,
    KnowledgeBaseListResponse,
    KnowledgeBaseResponse,
    KnowledgeBaseSearchRequest,
    KnowledgeBaseSearchResponse,
)

router = APIRouter(tags=["Knowledge Bases"])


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
    "",
    status_code=status.HTTP_201_CREATED,
    response_model=KnowledgeBaseResponse,
    summary="Create a knowledge base",
    responses={
        400: {"model": ErrorResponse, "description": "Invalid name or description."},
        500: {"model": ErrorResponse, "description": "Database not configured or error."},
        503: {"model": ErrorResponse, "description": "Database temporarily unavailable."},
    },
)
@router.post("/", status_code=status.HTTP_201_CREATED, response_model=KnowledgeBaseResponse, include_in_schema=False)
async def create_kb_route(
    payload: KnowledgeBaseCreateRequest,
    current_user: CurrentUser,
) -> KnowledgeBaseResponse:
    result = await create_knowledge_base(
        payload.name,
        payload.description or "",
        user_id=current_user.id,
    )
    return KnowledgeBaseResponse.model_validate(result)


@router.get(
    "",
    response_model=KnowledgeBaseListResponse,
    summary="List knowledge bases",
    responses={
        500: {"model": ErrorResponse, "description": "Database not configured or error."},
        503: {"model": ErrorResponse, "description": "Database temporarily unavailable."},
    },
)
@router.get("/", response_model=KnowledgeBaseListResponse, include_in_schema=False)
async def list_kbs_route(current_user: CurrentUser) -> KnowledgeBaseListResponse:
    items = await list_knowledge_bases(user_id=current_user.id)
    return KnowledgeBaseListResponse.model_validate({"knowledgeBases": items})


@router.get(
    "/{kb_id}",
    response_model=KnowledgeBaseResponse,
    summary="Get knowledge base details",
    responses={
        400: {"model": ErrorResponse, "description": "Invalid knowledge base ID."},
        404: {"model": ErrorResponse, "description": "Knowledge base not found."},
        500: {"model": ErrorResponse, "description": "Database error."},
    },
)
async def get_kb_route(kb_id: str, current_user: CurrentUser) -> KnowledgeBaseResponse:
    result = await get_knowledge_base(kb_id, user_id=current_user.id)
    return KnowledgeBaseResponse.model_validate(result)


@router.delete(
    "/{kb_id}",
    response_model=DeleteResourceResponse,
    summary="Delete a knowledge base",
    responses={
        400: {"model": ErrorResponse, "description": "Invalid knowledge base ID."},
        404: {"model": ErrorResponse, "description": "Knowledge base not found."},
        500: {"model": ErrorResponse, "description": "Database error."},
    },
)
async def delete_kb_route(kb_id: str, current_user: CurrentUser) -> DeleteResourceResponse:
    result = await delete_knowledge_base(kb_id, user_id=current_user.id)
    return DeleteResourceResponse.model_validate(result)


@router.post(
    "/{kb_id}/documents",
    status_code=status.HTTP_201_CREATED,
    response_model=KnowledgeBaseIngestResponse,
    summary="Ingest a PDF or TXT document into a knowledge base",
    openapi_extra=DOCUMENT_PROCESS_OPENAPI_EXTRA,
    responses={
        400: {"model": ErrorResponse, "description": "Invalid upload, chunk options, or document."},
        404: {"model": ErrorResponse, "description": "Knowledge base not found."},
        413: {"model": ErrorResponse, "description": "Uploaded file exceeds 5 MB limit."},
        422: {"model": ErrorResponse, "description": "Scanned PDF without extractable text."},
        429: {"model": ErrorResponse, "description": "AI provider rate limit exceeded."},
        502: {"model": ErrorResponse, "description": "AI provider or vector compatibility error."},
        503: {"model": ErrorResponse, "description": "Database or AI provider unavailable."},
    },
)
async def ingest_kb_document_route(
    kb_id: str,
    request: Request,
    current_user: AIRateLimitedUser,
) -> KnowledgeBaseIngestResponse:
    uploaded = await extract_single_upload(request)
    chunk_size = _parse_multipart_int(
        uploaded.form_fields.get("chunkSize"), "chunkSize"
    )
    overlap = _parse_multipart_int(uploaded.form_fields.get("overlap"), "overlap")

    result = await ingest_document_to_knowledge_base(
        kb_id,
        DocumentInput(
            content=uploaded.content,
            filename=uploaded.filename,
            mime_type=uploaded.mime_type,
        ),
        user_id=current_user.id,
        chunk_size=chunk_size,
        overlap=overlap,
    )
    return KnowledgeBaseIngestResponse.model_validate(result)


@router.get(
    "/{kb_id}/documents",
    response_model=KnowledgeBaseDocumentListResponse,
    summary="List documents in a knowledge base",
    responses={
        400: {"model": ErrorResponse, "description": "Invalid knowledge base ID."},
        404: {"model": ErrorResponse, "description": "Knowledge base not found."},
        500: {"model": ErrorResponse, "description": "Database error."},
    },
)
async def list_kb_documents_route(
    kb_id: str, current_user: CurrentUser
) -> KnowledgeBaseDocumentListResponse:
    docs = await list_knowledge_base_documents(kb_id, user_id=current_user.id)
    return KnowledgeBaseDocumentListResponse.model_validate(
        {"knowledgeBaseId": kb_id.strip(), "documents": docs}
    )


@router.delete(
    "/{kb_id}/documents/{document_id}",
    response_model=KnowledgeBaseDocumentDeleteResponse,
    summary="Delete a document from a knowledge base",
    responses={
        400: {"model": ErrorResponse, "description": "Invalid ID."},
        404: {"model": ErrorResponse, "description": "Knowledge base or document not found."},
        500: {"model": ErrorResponse, "description": "Database error."},
    },
)
async def delete_kb_document_route(
    kb_id: str, document_id: str, current_user: CurrentUser
) -> KnowledgeBaseDocumentDeleteResponse:
    result = await delete_knowledge_base_document(
        kb_id, document_id, user_id=current_user.id
    )
    return KnowledgeBaseDocumentDeleteResponse.model_validate(result)


@router.post(
    "/{kb_id}/search",
    response_model=KnowledgeBaseSearchResponse,
    summary="Semantic search within a knowledge base",
    responses={
        400: {"model": ErrorResponse, "description": "Invalid query or search parameters."},
        404: {"model": ErrorResponse, "description": "Knowledge base not found."},
        429: {"model": ErrorResponse, "description": "AI provider rate limit exceeded."},
        502: {"model": ErrorResponse, "description": "Vector model mismatch or AI provider error."},
        503: {"model": ErrorResponse, "description": "Database or AI provider unavailable."},
    },
)
async def search_kb_route(
    kb_id: str,
    payload: KnowledgeBaseSearchRequest,
    current_user: AIRateLimitedUser,
) -> KnowledgeBaseSearchResponse:
    result = await search_knowledge_base(
        kb_id,
        payload.model_dump(exclude_none=True),
        user_id=current_user.id,
    )
    return KnowledgeBaseSearchResponse.model_validate(result)


@router.post(
    "/{kb_id}/ask",
    response_model=KnowledgeBaseAskResponse,
    summary="Ask a question grounded in a knowledge base (RAG)",
    responses={
        400: {"model": ErrorResponse, "description": "Invalid question or retrieval options."},
        404: {"model": ErrorResponse, "description": "Knowledge base not found."},
        429: {"model": ErrorResponse, "description": "AI provider rate limit exceeded."},
        502: {"model": ErrorResponse, "description": "Invalid citation, vector mismatch, or AI error."},
        503: {"model": ErrorResponse, "description": "Database or AI provider unavailable."},
        504: {"model": ErrorResponse, "description": "AI provider request timed out."},
    },
)
async def ask_kb_route(
    kb_id: str,
    payload: KnowledgeBaseAskRequest,
    current_user: AIRateLimitedUser,
) -> KnowledgeBaseAskResponse:
    params = payload.model_dump(exclude_none=True)
    result = await track_top_level_execution(
        execution_type="rag",
        operation_name="ask_knowledge_base",
        user_id=current_user.id,
        knowledge_base_id=kb_id,
        input_metadata={
            "questionLength": len(payload.question.strip()),
            "questionPreview": build_safe_prompt_preview(payload.question),
            "topK": payload.topK,
            "minScore": payload.minScore,
            "tone": payload.tone,
        },
        operation=lambda: ask_knowledge_base(kb_id, params, user_id=current_user.id),
        outcome_extractor=lambda res: ExecutionOutcome(
            status="completed",
            model=res.get("model"),
            output_preview=res.get("answer"),
            metrics={
                "retrievedChunks": res.get("retrievedChunks"),
                "usedChunks": res.get("usedChunks"),
                "sourceReferenceCount": len(res.get("sourceReferences") or []),
                "insufficientContext": bool(res.get("insufficientContext", False)),
            },
        ),
    )
    return KnowledgeBaseAskResponse.model_validate(result)
