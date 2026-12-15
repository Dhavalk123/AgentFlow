from fastapi import APIRouter
from ..ai_core.builtin_tools import default_tool_registry
from ..auth.dependencies import CurrentUser
from ..schemas import ToolListResponse

router = APIRouter(tags=["Tools"])


@router.get(
    "",
    response_model=ToolListResponse,
    summary="List registered AI tools",
    description="Returns all registered AI tool definitions, descriptions, and JSON input schemas.",
)
@router.get("/", response_model=ToolListResponse, include_in_schema=False)
async def list_tools_route(_current_user: CurrentUser) -> ToolListResponse:
    specs = default_tool_registry.to_public_specs(include_kb_tools=True)
    return ToolListResponse.model_validate(
        {"tools": specs, "totalTools": len(specs)}
    )
