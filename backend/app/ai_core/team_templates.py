from typing import Any

_BUILTIN_AGENT_TEAM_TEMPLATES: list[dict[str, Any]] = [
    {
        "id": "research-and-review",
        "title": "Research and Review Team",
        "description": (
            "Three-agent research and verification pipeline for documentation, papers, or handbooks: "
            "gathers KB evidence, synthesizes findings, and audits every claim against [Source N] citations."
        ),
        "requiresKnowledgeBase": True,
        "recommended": True,
        "approachExplanation": "Separates retrieval (Researcher), technical synthesis (Synthesizer), and strict verification with zero tools (Reviewer).",
        "expectedOutputSummary": "Produces a verified multi-step synthesis keeping only citations corroborated by handed-off evidence.",
        "sampleTask": (
            "Research all documented retry limits, execution deadlines, and recovery guarantees in our technical notes, "
            "synthesize a developer checklist, and verify every claim cites a supporting source."
        ),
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
        "title": "Technical Support & Policy Resolution Team",
        "description": (
            "Four-agent pipeline covering structured request classification, runbook/policy lookup, "
            "actionable resolution drafting, and final quality verification."
        ),
        "requiresKnowledgeBase": True,
        "recommended": True,
        "approachExplanation": "Demonstrates 4 specialized roles chaining extraction, KB retrieval, summarization, and zero-tool review within team limits.",
        "expectedOutputSummary": "Delivers a customer/developer resolution grounded in KB runbooks with consistent citations.",
        "sampleTask": (
            "Classify this urgent request (production webhook delivery delayed 3 hours, severity 9), look up official "
            "incident response SLAs and escalation rules in our Knowledge Base, draft a remediation reply, and verify policy alignment."
        ),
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
        "title": "Technical & Operational Brief Team",
        "description": (
            "Three-agent standalone analysis team (no KB required): extracts key metrics and entities, "
            "evaluates risks/gaps, and writes an executive summary."
        ),
        "requiresKnowledgeBase": False,
        "recommended": True,
        "approachExplanation": "Combines tool-backed JSON extraction, zero-tool domain reasoning, and final executive summarization.",
        "expectedOutputSummary": "Returns extracted metrics, calculated risk takeaways, and a 3-bullet executive brief.",
        "sampleTask": (
            "Analyze this Q4 platform release note: API latency averaged 145 ms across 18,400 requests, "
            "error rate dropped to 0.4%, vector indexing consumed 62% of database storage, and 2 retry storms occurred during traffic spikes. "
            "Extract metrics, identify architectural risks, and draft a concise brief."
        ),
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
