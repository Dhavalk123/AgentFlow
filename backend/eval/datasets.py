"""Versioned synthetic datasets for offline and controlled live AgentFlow evaluations.

All fixtures are strictly synthetic, non-secret scenarios designed to test
extraction types, document processing, retrieval precision/recall/MRR,
multi-document RAG grounding, agent tool execution, multi-agent handoffs,
and conditional workflow routing without modifying production data.
"""

from typing import Any

DATASET_VERSION = "1.1.0"

EVAL_CAPABILITIES: tuple[str, ...] = (
    "llm",
    "prompts",
    "summarization",
    "extraction",
    "documents",
    "embeddings",
    "retrieval",
    "rag",
    "agent",
    "agent_team",
    "workflows",
    "auth_security",
)


def build_minimal_pdf_bytes(text: str) -> bytes:
    """Builds a minimal valid single-page PDF containing extractable ASCII text."""
    escaped = (
        text.replace("\\", "\\\\")
        .replace("(", "\\(")
        .replace(")", "\\)")
    )
    stream = f"BT\n/F1 12 Tf\n72 720 Td\n({escaped}) Tj\nET\n".encode("latin-1")

    objects = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
        (
            f"4 0 obj\n<< /Length {len(stream)} >>\nstream\n".encode("ascii")
            + stream
            + b"endstream\nendobj\n"
        ),
        b"5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    ]

    buffer = bytearray(b"%PDF-1.4\n")
    offsets: list[int] = [0]
    for obj in objects:
        offsets.append(len(buffer))
        buffer.extend(obj)

    xref_offset = len(buffer)
    buffer.extend(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
    buffer.extend(b"0000000000 65535 f \n")
    for offset in offsets[1:]:
        buffer.extend(f"{offset:010d} 00000 n \n".encode("ascii"))

    buffer.extend(
        (
            f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\n"
            f"startxref\n{xref_offset}\n%%EOF\n"
        ).encode("ascii")
    )
    return bytes(buffer)


NOVATECH_REPORT_TEXT = (
    "NovaTech Systems Q3 Operational Review.\n"
    "During Q3 2026, NovaTech Systems recorded quarterly revenue of 10 INR lakhs "
    "(Rs 10,00,000) against operating expenses of 7 INR lakhs (Rs 7,00,000), "
    "resulting in positive net profit. On-time customer delivery reached 92 percent "
    "across 140 enterprise shipments. Primary cloud hosting spend remained below budget."
)

SUMMARIZATION_CASES: list[dict[str, Any]] = [
    {
        "id": "sum-novatech-exec",
        "text": NOVATECH_REPORT_TEXT,
        "length": "short",
        "format": "bullets",
        "tone": "professional",
        "expectedKeywords": ["NovaTech", "10", "7", "92"],
    },
    {
        "id": "sum-support-policy",
        "text": (
            "AgentFlow enterprise escalation SLA mandates acknowledging severity-4 outage tickets "
            "within 15 minutes and assigning an on-call platform engineer immediately. Standard billing "
            "or configuration requests follow the 24-hour customer operations queue."
        ),
        "length": "short",
        "format": "paragraph",
        "tone": "concise",
        "expectedKeywords": ["15 minutes", "24-hour"],
    },
]

EXTRACTION_CASES: list[dict[str, Any]] = [
    {
        "id": "ext-novatech-typed",
        "text": NOVATECH_REPORT_TEXT,
        "fields": [
            "companyName",
            "revenueInrLakhs",
            "costInrLakhs",
            "onTimeDeliveryPercent",
            "profitable",
        ],
        "fieldTypes": {
            "companyName": "string",
            "revenueInrLakhs": "number",
            "costInrLakhs": "number",
            "onTimeDeliveryPercent": "number",
            "profitable": "boolean",
        },
        "expectedData": {
            "companyName": "NovaTech Systems",
            "revenueInrLakhs": 10,
            "costInrLakhs": 7,
            "onTimeDeliveryPercent": 92,
            "profitable": True,
        },
    },
    {
        "id": "ext-candidate-missing-field",
        "text": "Candidate Priya Nair applied for Senior Backend Engineer with 5 years of Python and PostgreSQL experience.",
        "fields": ["name", "role", "yearsExperience", "securityClearance"],
        "fieldTypes": {
            "name": "string",
            "role": "string",
            "yearsExperience": "number",
            "securityClearance": "string",
        },
        "expectedData": {
            "name": "Priya Nair",
            "role": "Senior Backend Engineer",
            "yearsExperience": 5,
            "securityClearance": None,
        },
    },
    {
        "id": "ext-negative-numeric-coercion-rejected",
        "text": "Candidate Rahul Verma reported 5 years of experience.",
        "fields": ["yearsExperience"],
        "fieldTypes": {"yearsExperience": "number"},
        "invalidMockPayload": {"yearsExperience": "5 years"},
        "expectErrorCode": "INVALID_AI_OUTPUT",
    },
]

RETRIEVAL_CORPUS: list[dict[str, Any]] = [
    {
        "id": "doc-a-leave",
        "filename": "doc_a_leave_policy.txt",
        "title": "Document A — Annual Leave Policy",
        "topic": "leave",
        "text": (
            "Document A: Full-time employees receive 24 days of annual paid leave per calendar year "
            "plus 10 public holidays. Carryover is capped at 8 unused leave days into Q1."
        ),
    },
    {
        "id": "doc-b-security",
        "filename": "doc_b_security_controls.txt",
        "title": "Document B — API Authentication & Security",
        "topic": "security",
        "text": (
            "Document B: All API tokens expire after 15 minutes and use Argon2id hashed passwords "
            "with HttpOnly refresh cookies rotated on every refresh call."
        ),
    },
    {
        "id": "doc-c-incident",
        "filename": "doc_c_incident_sla.txt",
        "title": "Document C — Incident Escalation SLA",
        "topic": "incident",
        "text": (
            "Document C: Production database unavailability and severity-5 outages require paging "
            "the primary SRE within 15 minutes and posting status updates every 30 minutes."
        ),
    },
]

RETRIEVAL_QUERIES: list[dict[str, Any]] = [
    {
        "id": "ret-q-leave",
        "query": "How many days of annual paid leave and carryover do full-time staff get?",
        "relevantIds": {"doc-a-leave"},
        "topic": "leave",
    },
    {
        "id": "ret-q-auth",
        "query": "What password hashing algorithm and access token expiry time are configured?",
        "relevantIds": {"doc-b-security"},
        "topic": "security",
    },
    {
        "id": "ret-q-sla",
        "query": "What is the incident escalation paging SLA for severity-5 production outages?",
        "relevantIds": {"doc-c-incident"},
        "topic": "incident",
    },
]

RAG_CASES: list[dict[str, Any]] = [
    {
        "id": "rag-multi-doc-grounded",
        "question": "How many annual paid leave days do employees receive, and what is the paging window for severity-5 outages?",
        "chunks": RETRIEVAL_CORPUS,
        "expectedGroundable": True,
        "expectedFacts": ["24", "15"],
    },
    {
        "id": "rag-unanswerable-out-of-scope",
        "question": "What is the CEO's personal vehicle license plate number?",
        "chunks": RETRIEVAL_CORPUS,
        "expectedGroundable": False,
        "expectedFacts": [],
    },
]

CUSTOMER_ESCALATION_WORKFLOW: dict[str, Any] = {
    "name": "Customer Escalation Triage",
    "description": "Extracts severity score from escalation ticket and routes urgent incidents vs standard queue.",
    "entryNode": "intake",
    "nodes": [
        {
            "id": "intake",
            "type": "input",
            "label": "Ticket Intake",
            "config": {"requiredFields": ["ticketText"]},
        },
        {
            "id": "triage_extract",
            "type": "tool",
            "label": "Extract Ticket Severity",
            "config": {
                "toolName": "extract_structured_data",
                "arguments": {
                    "text": "{{input.ticketText}}",
                    "fields": ["customerName", "severity", "summary", "productionImpact"],
                    "fieldTypes": {
                        "customerName": "string",
                        "severity": "number",
                        "summary": "string",
                        "productionImpact": "boolean",
                    },
                },
            },
        },
        {
            "id": "severity_gate",
            "type": "condition",
            "label": "Urgent Severity >= 4",
            "config": {
                "left": "{{nodes.triage_extract.output.data.severity}}",
                "operator": "greater_than_or_equal",
                "right": 4,
            },
        },
        {
            "id": "urgent_summary",
            "type": "tool",
            "label": "Escalation Alert Brief",
            "config": {
                "toolName": "summarize_text",
                "arguments": {
                    "text": "URGENT ESCALATION: {{nodes.triage_extract.output.data.summary}}",
                    "length": "short",
                    "format": "bullets",
                },
            },
        },
        {
            "id": "standard_summary",
            "type": "tool",
            "label": "Standard Queue Summary",
            "config": {
                "toolName": "summarize_text",
                "arguments": {
                    "text": "STANDARD QUEUE: {{nodes.triage_extract.output.data.summary}}",
                    "length": "short",
                    "format": "paragraph",
                },
            },
        },
        {
            "id": "urgent_output",
            "type": "output",
            "label": "High-Priority Result",
            "config": {
                "outputs": {
                    "route": "urgent_escalation",
                    "severity": "{{nodes.triage_extract.output.data.severity}}",
                    "brief": "{{nodes.urgent_summary.output.summary}}",
                }
            },
        },
        {
            "id": "standard_output",
            "type": "output",
            "label": "Standard Queue Result",
            "config": {
                "outputs": {
                    "route": "standard_queue",
                    "severity": "{{nodes.triage_extract.output.data.severity}}",
                    "brief": "{{nodes.standard_summary.output.summary}}",
                }
            },
        },
    ],
    "edges": [
        {"source": "intake", "target": "triage_extract"},
        {"source": "triage_extract", "target": "severity_gate"},
        {"source": "severity_gate", "target": "urgent_summary", "condition": "true"},
        {"source": "severity_gate", "target": "standard_summary", "condition": "false"},
        {"source": "urgent_summary", "target": "urgent_output"},
        {"source": "standard_summary", "target": "standard_output"},
    ],
}

MULTI_AGENT_NOVATECH_TEAM: dict[str, Any] = {
    "name": "Multi-Agent Business Analysis Team",
    "description": "Financial extractor, delivery operations reviewer, and executive synthesizer for NovaTech.",
    "agents": [
        {
            "id": "finance_analyst",
            "name": "Financial Analyst",
            "role": "Revenue & Cost Extractor",
            "instructions": "Extract revenue, expenses, and net profit facts concisely from the task.",
            "allowedTools": ["extract_structured_data"],
            "maxSteps": 3,
        },
        {
            "id": "ops_reviewer",
            "name": "Operations Reviewer",
            "role": "Delivery & Risk Auditor",
            "instructions": "Review financial figures and summarize delivery performance and risks concisely.",
            "allowedTools": ["summarize_text"],
            "maxSteps": 3,
        },
        {
            "id": "exec_synthesizer",
            "name": "Executive Synthesizer",
            "role": "Board Brief Writer",
            "instructions": "Synthesize prior findings into a crisp executive conclusion without inventing data.",
            "allowedTools": [],
            "maxSteps": 2,
        },
    ],
}
