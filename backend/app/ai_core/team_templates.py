from typing import Any

_BUILTIN_AGENT_TEAM_TEMPLATES: list[dict[str, Any]] = [
    {
        "id": "research-and-review",
        "title": "Research and Review Team",
        "description": (
            "Three-agent sequential research team that gathers KB evidence, synthesizes a grounded answer, "
            "and audits claims against cited sources."
        ),
        "requiresKnowledgeBase": True,
        "definition": {
            "name": "Research and Review Team",
            "description": "Research evidence in the scoped knowledge base, synthesize findings, and verify citations.",
            "knowledgeBaseId": "00000000-0000-0000-0000-000000000000",
            "agents": [
                {
                    "id": "researcher",
                    "name": "Research Agent",
                    "role": "Evidence Researcher",
                    "instructions": (
                        "Search and query the scoped knowledge base to collect relevant facts and policy snippets. "
                        "Always preserve exact [Source N] references for retrieved evidence."
                    ),
                    "allowedTools": ["search_knowledge_base", "ask_knowledge_base"],
                    "maxSteps": 4,
                },
                {
                    "id": "synthesizer",
                    "name": "Answer Synthesis Agent",
                    "role": "Technical Synthesizer",
                    "instructions": (
                        "Synthesize the research findings into a clear, structured response using summarize_text when "
                        "condensing long material. Retain every supporting [Source N] citation."
                    ),
                    "allowedTools": ["summarize_text"],
                    "maxSteps": 3,
                },
                {
                    "id": "reviewer",
                    "name": "Evidence Review Agent",
                    "role": "Verification Reviewer",
                    "instructions": (
                        "Audit the synthesized answer strictly against the handed-off evidence and [Source N] labels. "
                        "Remove or qualify unsupported claims and produce the final verified response with accurate citations."
                    ),
                    "allowedTools": [],
                    "maxSteps": 2,
                },
            ],
        },
    },
    {
        "id": "customer-support",
        "title": "Customer Support Team",
        "description": (
            "Four-agent customer support pipeline covering structured triage, policy lookup, resolution drafting, "
            "and quality review."
        ),
        "requiresKnowledgeBase": True,
        "definition": {
            "name": "Customer Support Team",
            "description": "Classify inquiry, research company support policy, draft resolution, and review final reply.",
            "knowledgeBaseId": "00000000-0000-0000-0000-000000000000",
            "agents": [
                {
                    "id": "classifier",
                    "name": "Classification Agent",
                    "role": "Ticket Classifier",
                    "instructions": (
                        "Use extract_structured_data to extract category, urgency, customerIntent, and issueSummary "
                        "from the support request without inventing facts."
                    ),
                    "allowedTools": ["extract_structured_data"],
                    "maxSteps": 2,
                },
                {
                    "id": "policy_researcher",
                    "name": "Policy Research Agent",
                    "role": "Policy Specialist",
                    "instructions": (
                        "Query the scoped knowledge base for official eligibility rules, SLAs, and refund/leave procedures "
                        "relevant to the classified ticket. Include [Source N] references."
                    ),
                    "allowedTools": ["search_knowledge_base", "ask_knowledge_base"],
                    "maxSteps": 4,
                },
                {
                    "id": "resolver",
                    "name": "Resolution Agent",
                    "role": "Support Resolution Writer",
                    "instructions": (
                        "Draft a clear, actionable customer response grounded in the retrieved policies, using "
                        "summarize_text to tighten multi-step guidance if lengthy while keeping [Source N] citations."
                    ),
                    "allowedTools": ["summarize_text"],
                    "maxSteps": 3,
                },
                {
                    "id": "reviewer",
                    "name": "Review Agent",
                    "role": "Support Quality Reviewer",
                    "instructions": (
                        "Verify tone, clarity, policy compliance, and citation consistency against handed-off research "
                        "before producing the final customer-ready answer."
                    ),
                    "allowedTools": [],
                    "maxSteps": 2,
                },
            ],
        },
    },
    {
        "id": "document-analysis",
        "title": "Document Analysis Team",
        "description": (
            "Three-agent non-KB analysis pipeline combining structured extraction, analytical evaluation, and "
            "executive summarization."
        ),
        "requiresKnowledgeBase": False,
        "definition": {
            "name": "Document Analysis Team",
            "description": "Extract structured facts, analyze implications, and produce an executive summary.",
            "agents": [
                {
                    "id": "extractor",
                    "name": "Information Extraction Agent",
                    "role": "Structured Extractor",
                    "instructions": (
                        "Use extract_structured_data to extract key entities, dates, quantitative figures, and core "
                        "topics from the provided task text."
                    ),
                    "allowedTools": ["extract_structured_data"],
                    "maxSteps": 3,
                },
                {
                    "id": "analyst",
                    "name": "Analysis Agent",
                    "role": "Domain Analyst",
                    "instructions": (
                        "Analyze the extracted fields alongside the original text to identify key risks, gaps, "
                        "dependencies, and actionable recommendations."
                    ),
                    "allowedTools": [],
                    "maxSteps": 3,
                },
                {
                    "id": "summarizer",
                    "name": "Summary Agent",
                    "role": "Executive Summarizer",
                    "instructions": (
                        "Use summarize_text to produce a concise executive brief combining the extracted facts and "
                        "analytical takeaways."
                    ),
                    "allowedTools": ["summarize_text"],
                    "maxSteps": 2,
                },
            ],
        },
    },
]


def list_agent_team_templates() -> list[dict[str, Any]]:
    """Returns reusable specialized agent team templates ready for validation or execution."""
    return list(_BUILTIN_AGENT_TEAM_TEMPLATES)
