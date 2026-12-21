import type {
  AgentTeamDefinitionSchema,
  WorkflowDefinitionSchema,
} from '../types/api';

export interface ThreeApproachesScenario {
  id: string;
  title: string;
  subtitle: string;
  disclaimer: string;
  taskPrompt: string;
  sampleDocument: {
    filename: string;
    description: string;
    content: string;
  };
  singleAgent: {
    title: string;
    summary: string;
    tradeoff: string;
    suggestedMaxSteps: number;
    task: string;
  };
  multiAgentTeam: {
    title: string;
    summary: string;
    tradeoff: string;
    task: string;
    team: AgentTeamDefinitionSchema;
  };
  workflow: {
    title: string;
    summary: string;
    tradeoff: string;
    definition: WorkflowDefinitionSchema;
    sampleInputs: Record<string, unknown>;
  };
}

/**
 * Shared neutral technical incident/operations analysis scenario demonstrating the same task
 * across Single Agent, Multi-Agent Team, and Visual Workflow without inventing a separate engine.
 */
export const SAME_TASK_THREE_APPROACHES: ThreeApproachesScenario = {
  id: 'incident-operations-analysis',
  title: 'Same Task, Three Approaches: Production Incident & SLA Analysis',
  subtitle:
    'Compare dynamic Single Agent tool selection, sequential Multi-Agent Team specialization, and deterministic Workflow routing on the exact same problem.',
  disclaimer:
    'AI model outputs are non-deterministic and will vary across runs. Compare traces, tool calls, execution durations, and citations using real runs in Activity History.',
  taskPrompt:
    'Analyze Incident #INC-402: Payment webhook deliveries delayed by 45 minutes in ap-south-1 for 18% of requests (errorCode 504, estimated severity 8/10). Extract structured facts, assess operational impact, and draft an escalation action summary.',
  sampleDocument: {
    filename: 'incident_sla_runbook_sample.txt',
    description:
      'Optional synthetic TXT file you can download or copy and manually upload into a Knowledge Base to test grounded citations across all three approaches.',
    content: [
      'Service Operations & Escalation Runbook (Synthetic Sample)',
      '',
      '1. Severity Classification',
      '- Severity 1-3 (Low): Minor latency spikes below 2% request impact. Handled in standard queue within 24 hours.',
      '- Severity 4-6 (Moderate): Partial non-critical degradation affecting <10% of requests. Target response: 2 hours.',
      '- Severity 7-10 (Critical): Payment, authentication, or webhook outage >=10% impact or >15 minutes duration. Immediate escalation to On-Call Incident Commander within 15 minutes.',
      '',
      '2. Required Escalation Actions (Severity >= 7)',
      '- Extract affected region, error code, percentage impact, and duration.',
      '- Pause automated retries if downstream timeout rate exceeds 10% to prevent retry storms.',
      '- Publish status update every 30 minutes until median webhook delivery drops under 2 seconds.',
      '',
      '3. Standard Post-Incident Documentation',
      '- Summarize root trigger, customer impact percentage, and remediation steps in 3 concise bullet points.',
    ].join('\n'),
  },
  singleAgent: {
    title: '1. Single AI Agent (Dynamic Tool Choice)',
    summary:
      'Gemini receives the task and uses AUTO function calling to decide on the fly whether to extract JSON, summarize, or search a linked Knowledge Base (60s cap).',
    tradeoff:
      'Fastest to set up for exploratory tasks; step count and tool choice vary dynamically at runtime.',
    suggestedMaxSteps: 5,
    task:
      'Analyze Incident #INC-402: Payment webhook deliveries delayed by 45 minutes in ap-south-1 for 18% of requests (errorCode 504, severity 8). Extract key incident fields (incidentId, severityScore, affectedRegion, impactPercent), check any linked runbook Knowledge Base if attached, and write a concise escalation action plan.',
  },
  multiAgentTeam: {
    title: '2. Multi-Agent Team (Specialist Collaboration)',
    summary:
      'Chains 3 distinct roles sequentially — Triage Extractor -> Operations Analyst -> Escalation Writer — each restricted server-side by allowedTools (180s cap).',
    tradeoff:
      'Enforces role separation and strict per-agent tool permissions; passes bounded 900/3,000-character context handoffs.',
    task:
      'Analyze Incident #INC-402: Payment webhook deliveries delayed by 45 minutes in ap-south-1 for 18% of requests (errorCode 504, severity 8). Extract metrics, evaluate operational SLA risk (check linked KB if attached), and produce an actionable 3-bullet escalation plan.',
    team: {
      name: 'Incident Response Team',
      description:
        'Sequential 3-agent team extracting incident telemetry, evaluating SLA risks, and writing the final escalation brief.',
      agents: [
        {
          id: 'triage_extractor',
          name: 'Incident Extractor',
          role: 'Telemetry Extraction Specialist',
          instructions:
            'Use extract_structured_data to pull incidentId, severityScore, affectedRegion, impactPercent, and durationMinutes from the task without inventing missing fields.',
          allowedTools: ['extract_structured_data'],
          maxSteps: 3,
        },
        {
          id: 'ops_analyst',
          name: 'Operations SLA Analyst',
          role: 'Reliability & Impact Analyst',
          instructions:
            'Evaluate operational severity, retry-storm exposure, and remediation priority based on the extracted incident telemetry and task details.',
          allowedTools: [],
          maxSteps: 2,
        },
        {
          id: 'escalation_writer',
          name: 'Escalation Brief Writer',
          role: 'Executive Incident Communicator',
          instructions:
            'Use summarize_text to produce a crisp 3-bullet escalation summary preserving exact metrics, severity score, and immediate next actions.',
          allowedTools: ['summarize_text'],
          maxSteps: 3,
        },
      ],
    },
  },
  workflow: {
    title: '3. Visual Workflow (Explicit Conditional DAG)',
    summary:
      'Executes a deterministic graph: Typed JSON Extraction -> Numeric Condition (severityScore >= 7?) -> Urgent Escalation Agent OR Standard Summary Output (180s cap, cancellable).',
    tradeoff:
      'Most predictable structure and guaranteed output keys; requires explicit wiring, typed schema fields, and DAG validation before execution.',
    sampleInputs: {
      incidentReport:
        'Incident #INC-402: Payment webhook deliveries delayed by 45 minutes in ap-south-1 for 18% of requests (errorCode 504, severity score 8).',
    },
    definition: {
      name: 'Incident Triage & Severity Router Workflow',
      description:
        'Extracts typed severityScore, deterministically branches >= 7 vs < 7, and outputs structured escalation guidance.',
      entryNode: 'start',
      nodes: [
        {
          id: 'start',
          type: 'input',
          label: 'Incident Report Input',
          position: { x: 60, y: 200 },
          config: {
            requiredFields: ['incidentReport'],
            description: 'Paste an incident summary containing severity score and impact details.',
          },
        },
        {
          id: 'extract_incident',
          type: 'tool',
          label: 'Extract Incident Fields',
          position: { x: 330, y: 200 },
          config: {
            toolName: 'extract_structured_data',
            arguments: {
              text: '{{input.incidentReport}}',
              fields: ['incidentId', 'severityScore', 'affectedRegion', 'impactPercent'],
              fieldTypes: {
                incidentId: 'string',
                severityScore: 'number',
                affectedRegion: 'string',
                impactPercent: 'number',
              },
            },
          },
          retry: { maxRetries: 1 },
        },
        {
          id: 'check_critical',
          type: 'condition',
          label: 'Severity >= 7?',
          position: { x: 610, y: 200 },
          config: {
            left: '{{nodes.extract_incident.output.data.severityScore}}',
            operator: 'greater_than_or_equal',
            right: 7,
          },
        },
        {
          id: 'escalation_agent',
          type: 'agent',
          label: 'Critical Escalation Agent',
          position: { x: 900, y: 90 },
          config: {
            task: 'Draft an immediate escalation plan for incident {{nodes.extract_incident.output.data.incidentId}} (severity {{nodes.extract_incident.output.data.severityScore}}, impact {{nodes.extract_incident.output.data.impactPercent}}%) from: {{input.incidentReport}}. Check linked runbooks if available.',
            maxSteps: 4,
          },
          retry: { maxRetries: 1 },
        },
        {
          id: 'critical_output',
          type: 'output',
          label: 'Critical Escalation Output',
          position: { x: 1180, y: 90 },
          config: {
            outputs: {
              routeTaken: 'critical_escalation',
              extracted: '{{nodes.extract_incident.output.data}}',
              escalationPlan: '{{nodes.escalation_agent.output.answer}}',
              sourceReferences: '{{nodes.escalation_agent.output.sourceReferences}}',
            },
          },
        },
        {
          id: 'summarize_standard',
          type: 'tool',
          label: 'Summarize Routine Incident',
          position: { x: 900, y: 310 },
          config: {
            toolName: 'summarize_text',
            arguments: {
              text: '{{input.incidentReport}}',
              length: 'short',
              tone: 'concise',
              format: 'bullets',
            },
          },
        },
        {
          id: 'standard_output',
          type: 'output',
          label: 'Standard Summary Output',
          position: { x: 1180, y: 310 },
          config: {
            outputs: {
              routeTaken: 'standard_monitoring',
              extracted: '{{nodes.extract_incident.output.data}}',
              summary: '{{nodes.summarize_standard.output.summary}}',
            },
          },
        },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'extract_incident' },
        { id: 'e2', source: 'extract_incident', target: 'check_critical' },
        { id: 'e3', source: 'check_critical', target: 'escalation_agent', condition: 'true' },
        { id: 'e4', source: 'escalation_agent', target: 'critical_output' },
        { id: 'e5', source: 'check_critical', target: 'summarize_standard', condition: 'false' },
        { id: 'e6', source: 'summarize_standard', target: 'standard_output' },
      ],
    },
  },
};
