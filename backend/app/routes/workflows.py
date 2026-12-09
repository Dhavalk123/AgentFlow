from fastapi import APIRouter
from ..engine.templates import list_workflow_templates
from ..engine.validator import validate_workflow
from ..engine.workflow_service import run_workflow
from ..schemas import (
    ErrorResponse,
    WorkflowDefinitionSchema,
    WorkflowRunRequest,
    WorkflowRunResponse,
    WorkflowTemplateListResponse,
    WorkflowValidateResponse,
)

router = APIRouter(tags=["Workflows"])


@router.get(
    "/templates",
    response_model=WorkflowTemplateListResponse,
    summary="List built-in workflow templates",
    description="Returns reusable starter workflow definitions ready for validation or execution.",
)
async def list_workflow_templates_route() -> WorkflowTemplateListResponse:
    templates = list_workflow_templates()
    return WorkflowTemplateListResponse.model_validate(
        {"templates": templates, "totalTemplates": len(templates)}
    )


@router.post(
    "/validate",
    response_model=WorkflowValidateResponse,
    summary="Validate a workflow definition",
    description="Validates workflow DAG structure, node configs, branching rules, registered tools, and data references.",
    responses={
        400: {"model": ErrorResponse, "description": "Invalid workflow definition, cycle, unknown tool, or bad reference."},
    },
)
async def validate_workflow_route(
    payload: WorkflowDefinitionSchema,
) -> WorkflowValidateResponse:
    result = validate_workflow(payload.model_dump(exclude_none=True))
    return WorkflowValidateResponse.model_validate(
        {
            "valid": result.valid,
            "name": result.definition.name,
            "entryNode": result.definition.entry_node,
            "knowledgeBaseId": result.definition.knowledge_base_id,
            "nodeCount": result.node_count,
            "edgeCount": result.edge_count,
            "reachableNodes": list(result.reachable_nodes),
            "warnings": list(result.warnings),
        }
    )


@router.post(
    "/run",
    response_model=WorkflowRunResponse,
    summary="Execute a deterministic AI workflow",
    description=(
        "Validates and executes a DAG workflow across input, tool, agent, condition, and output nodes "
        "within bounded limits, returning final output and per-node execution trace."
    ),
    responses={
        400: {"model": ErrorResponse, "description": "Invalid workflow definition or missing required inputs."},
        404: {"model": ErrorResponse, "description": "Scoped knowledge base not found."},
        503: {"model": ErrorResponse, "description": "Database temporarily unavailable when verifying KB scope."},
    },
)
async def run_workflow_route(payload: WorkflowRunRequest) -> WorkflowRunResponse:
    result = await run_workflow(
        payload.workflow.model_dump(exclude_none=True),
        payload.inputs,
    )
    return WorkflowRunResponse.model_validate(result)
