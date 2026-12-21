from typing import Any

_BUILTIN_WORKFLOW_TEMPLATES: list[dict[str, Any]] = [
    {
        "id": "text-summarization",
        "title": "Text Summarization Workflow",
        "description": "Beginner-friendly 3-step sequential flow: accepts any text, generates a concise bulleted summary with summarize_text, and outputs reduction metrics.",
        "requiredInputs": ["text"],
        "requiresKnowledgeBase": False,
        "recommended": True,
        "approachExplanation": "Deterministic 3-node tool pipeline (Input -> Summarize Tool -> Output) with 1 automatic retry on transient failure.",
        "expectedOutputSummary": "Returns `summary` bullet points, `model` used, and word `reductionPercentage`.",
        "sampleInputs": [
            {
                "id": "architecture-notes",
                "label": "Load Technical Architecture Sample",
                "description": "Architecture overview demonstrating concise bullet summarization and word reduction.",
                "inputs": {
                    "text": (
                        "AgentFlow separates AI generation, prompt rendering, document parsing, vector search, "
                        "tool-using agents, and deterministic DAG workflows into reusable backend services. "
                        "Documents uploaded to private Knowledge Bases are extracted in memory, split into overlapping "
                        "segments, embedded into 3,072-dimension vectors with gemini-embedding-001, and stored in "
                        "PostgreSQL with pgvector. Both synchronous and persistent background workflow runs validate "
                        "graph structure and Enforce strict 180-second execution deadlines."
                    )
                },
            }
        ],
        "definition": {
            "name": "Text Summarization Workflow",
            "description": "Summarize supplied text into concise bullet points.",
            "entryNode": "start",
            "nodes": [
                {
                    "id": "start",
                    "type": "input",
                    "label": "Workflow Input",
                    "position": {"x": 80, "y": 160},
                    "config": {
                        "requiredFields": ["text"],
                        "description": "Provide raw text to summarize.",
                    },
                },
                {
                    "id": "summarize",
                    "type": "tool",
                    "label": "Summarize Text",
                    "position": {"x": 340, "y": 160},
                    "config": {
                        "toolName": "summarize_text",
                        "arguments": {
                            "text": "{{input.text}}",
                            "length": "medium",
                            "tone": "concise",
                            "format": "bullets",
                        },
                    },
                    "retry": {"maxRetries": 1},
                },
                {
                    "id": "finish",
                    "type": "output",
                    "label": "Summary Output",
                    "position": {"x": 600, "y": 160},
                    "config": {
                        "outputs": {
                            "summary": "{{nodes.summarize.output.summary}}",
                            "model": "{{nodes.summarize.output.model}}",
                            "reductionPercentage": "{{nodes.summarize.output.reductionPercentage}}",
                        }
                    },
                },
            ],
            "edges": [
                {"id": "e1", "source": "start", "target": "summarize"},
                {"id": "e2", "source": "summarize", "target": "finish"},
            ],
        },
    },
    {
        "id": "candidate-screening",
        "title": "Legacy Decision-Routing Workflow (Schema Example)",
        "description": "Legacy conditional routing example (kept for compatibility): extracts typed JSON fields, branches on yearsExperience >= 3, and runs summarization only on the True branch. For new demos, prefer Customer Escalation Triage & Policy Router.",
        "requiredInputs": ["text"],
        "requiresKnowledgeBase": False,
        "recommended": False,
        "approachExplanation": "Demonstrates typed extraction (`number`) feeding a deterministic numeric `condition` node (`greater_than_or_equal`). Kept for backward compatibility; prefer neutral technical triage examples for public demos.",
        "expectedOutputSummary": "Returns `decision` (`shortlisted` or `not_qualified`), extracted `candidate` fields, and `summary` when shortlisted.",
        "sampleInputs": [
            {
                "id": "qualified-sample",
                "label": "Load Conditional Routing Sample (>= 3)",
                "description": "Demonstrates numeric extraction triggering the True branch.",
                "inputs": {
                    "text": "Priya Nair is a Backend Engineer with 5 years of Python, FastAPI, and PostgreSQL experience."
                },
            }
        ],
        "definition": {
            "name": "Candidate Extraction and Conditional Screening Workflow",
            "description": "Extract structured candidate data and branch on minimum experience.",
            "entryNode": "start",
            "nodes": [
                {
                    "id": "start",
                    "type": "input",
                    "label": "Candidate Profile Input",
                    "position": {"x": 80, "y": 200},
                    "config": {
                        "requiredFields": ["text"],
                        "description": "Provide candidate bio or resume text.",
                    },
                },
                {
                    "id": "extract_candidate",
                    "type": "tool",
                    "label": "Extract Candidate Fields",
                    "position": {"x": 320, "y": 200},
                    "config": {
                        "toolName": "extract_structured_data",
                        "arguments": {
                            "text": "{{input.text}}",
                            "fields": ["name", "role", "yearsExperience", "skills"],
                            "fieldTypes": {
                                "name": "string",
                                "role": "string",
                                "yearsExperience": "number",
                            },
                        },
                    },
                    "retry": {"maxRetries": 1},
                },
                {
                    "id": "check_experience",
                    "type": "condition",
                    "label": "Experience >= 3 Years?",
                    "position": {"x": 580, "y": 200},
                    "config": {
                        "left": "{{nodes.extract_candidate.output.data.yearsExperience}}",
                        "operator": "greater_than_or_equal",
                        "right": 3,
                    },
                },
                {
                    "id": "summarize_qualified",
                    "type": "tool",
                    "label": "Summarize Qualified Candidate",
                    "position": {"x": 840, "y": 100},
                    "config": {
                        "toolName": "summarize_text",
                        "arguments": {
                            "text": "Candidate {{nodes.extract_candidate.output.data.name}} applied for {{nodes.extract_candidate.output.data.role}} with {{nodes.extract_candidate.output.data.yearsExperience}} years of experience. Profile: {{input.text}}",
                            "length": "short",
                            "tone": "professional",
                        },
                    },
                },
                {
                    "id": "qualified_output",
                    "type": "output",
                    "label": "Qualified Output",
                    "position": {"x": 1100, "y": 100},
                    "config": {
                        "outputs": {
                            "decision": "shortlisted",
                            "candidate": "{{nodes.extract_candidate.output.data}}",
                            "summary": "{{nodes.summarize_qualified.output.summary}}",
                        }
                    },
                },
                {
                    "id": "rejected_output",
                    "type": "output",
                    "label": "Not Qualified Output",
                    "position": {"x": 840, "y": 300},
                    "config": {
                        "outputs": {
                            "decision": "not_qualified",
                            "candidate": "{{nodes.extract_candidate.output.data}}",
                            "reason": "Candidate does not meet the minimum 3 years of experience.",
                        }
                    },
                },
            ],
            "edges": [
                {"id": "e1", "source": "start", "target": "extract_candidate"},
                {"id": "e2", "source": "extract_candidate", "target": "check_experience"},
                {
                    "id": "e3",
                    "source": "check_experience",
                    "target": "summarize_qualified",
                    "condition": "true",
                },
                {
                    "id": "e4",
                    "source": "summarize_qualified",
                    "target": "qualified_output",
                },
                {
                    "id": "e5",
                    "source": "check_experience",
                    "target": "rejected_output",
                    "condition": "false",
                },
            ],
        },
    },
    {
        "id": "kb-research-summary",
        "title": "Knowledge Base Research and Summarization Workflow",
        "description": "Answers a question grounded in a scoped Knowledge Base using RAG, condenses the verified answer into concise bullets, and preserves cited sources.",
        "requiredInputs": ["question"],
        "requiresKnowledgeBase": True,
        "recommended": True,
        "approachExplanation": "Chains `ask_knowledge_base` RAG Q&A into `summarize_text`, preserving workflow-wide `[Source N]` citation tracking.",
        "expectedOutputSummary": "Returns full grounded `answer`, concise `summary`, and verified `sourceReferences` + `sources`.",
        "sampleInputs": [
            {
                "id": "kb-policy-lookup",
                "label": "Load Document Research Question",
                "description": "Queries your selected Knowledge Base and summarizes cited findings.",
                "inputs": {
                    "question": "What are the key SLA timelines, escalation thresholds, and operating rules described in the uploaded documents?"
                },
            }
        ],
        "definition": {
            "name": "Knowledge Base Research and Summarization Workflow",
            "description": "Research a scoped knowledge base and summarize the cited findings.",
            "entryNode": "start",
            "knowledgeBaseId": "00000000-0000-0000-0000-000000000000",
            "nodes": [
                {
                    "id": "start",
                    "type": "input",
                    "label": "Research Question Input",
                    "position": {"x": 80, "y": 160},
                    "config": {
                        "requiredFields": ["question"],
                        "description": "Provide a question to research in the scoped knowledge base.",
                    },
                },
                {
                    "id": "research_kb",
                    "type": "tool",
                    "label": "Ask Knowledge Base",
                    "position": {"x": 340, "y": 160},
                    "config": {
                        "toolName": "ask_knowledge_base",
                        "arguments": {
                            "question": "{{input.question}}",
                            "topK": 5,
                        },
                    },
                    "retry": {"maxRetries": 1},
                },
                {
                    "id": "summarize_answer",
                    "type": "tool",
                    "label": "Summarize Research",
                    "position": {"x": 600, "y": 160},
                    "config": {
                        "toolName": "summarize_text",
                        "arguments": {
                            "text": "{{nodes.research_kb.output.answer}}",
                            "length": "short",
                            "tone": "concise",
                            "format": "bullets",
                        },
                    },
                },
                {
                    "id": "finish",
                    "type": "output",
                    "label": "Research Output",
                    "position": {"x": 860, "y": 160},
                    "config": {
                        "outputs": {
                            "answer": "{{nodes.research_kb.output.answer}}",
                            "summary": "{{nodes.summarize_answer.output.summary}}",
                            "sourceReferences": "{{nodes.research_kb.output.sourceReferences}}",
                            "sources": "{{nodes.research_kb.output.sources}}",
                        }
                    },
                },
            ],
            "edges": [
                {"id": "e1", "source": "start", "target": "research_kb"},
                {"id": "e2", "source": "research_kb", "target": "summarize_answer"},
                {"id": "e3", "source": "summarize_answer", "target": "finish"},
            ],
        },
    },
]


def list_workflow_templates() -> list[dict[str, Any]]:
    """Returns reusable starter workflow definitions ready for validation or execution."""
    return list(_BUILTIN_WORKFLOW_TEMPLATES)
