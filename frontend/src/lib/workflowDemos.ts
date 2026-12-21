import type { WorkflowDefinitionSchema } from '../types/api';

export interface WorkflowDemoPreset {
  id: string;
  badgeLabel: 'Example Workflow';
  title: string;
  summary: string;
  useCase: string;
  approachExplanation?: string;
  expectedOutputSummary?: string;
  requiresKnowledgeBase: boolean;
  definition: WorkflowDefinitionSchema;
  sampleInputs: Array<{
    id: string;
    label: string;
    description: string;
    inputs: Record<string, unknown>;
  }>;
}

export const FLAGSHIP_DEMO_WORKFLOWS: WorkflowDemoPreset[] = [
  {
    id: 'demo-customer-escalation',
    badgeLabel: 'Example Workflow',
    title: 'Customer Escalation Triage & Policy Router',
    summary:
      'Extracts typed priorityScore and issueCategory, branches at >= 7 into an urgent escalation AI Agent vs standard Knowledge Base RAG lookup, and preserves source citations.',
    useCase: 'Conditional technical & support request routing (non-personnel)',
    approachExplanation: 'Typed JSON extraction (`number`, `boolean`) feeds a deterministic `condition` node routing between an `agent` step and `ask_knowledge_base`.',
    expectedOutputSummary: 'Returns `routeTaken`, structured `triage` JSON, grounded `response`, and `[Source N]` citations.',
    requiresKnowledgeBase: true,
    definition: {
      name: 'Customer Escalation Triage & Policy Router',
      description:
        'Classifies incoming customer requests, branches on priorityScore >= 7, and generates either an escalation plan or a grounded policy reply.',
      entryNode: 'start',
      nodes: [
        {
          id: 'start',
          type: 'input',
          label: 'Customer Support Request',
          position: { x: 60, y: 220 },
          config: {
            requiredFields: ['customerName', 'request'],
            description: 'Supply customer name and support ticket message.',
          },
        },
        {
          id: 'classify_ticket',
          type: 'tool',
          label: 'Extract Priority & Category',
          position: { x: 350, y: 220 },
          config: {
            toolName: 'extract_structured_data',
            arguments: {
              text: '{{input.request}}',
              fields: ['priorityScore', 'issueCategory', 'needsHumanEscalation'],
              fieldTypes: {
                priorityScore: 'number',
                issueCategory: 'string',
                needsHumanEscalation: 'boolean',
              },
            },
          },
          retry: { maxRetries: 1 },
        },
        {
          id: 'check_high_priority',
          type: 'condition',
          label: 'Priority Score >= 7?',
          position: { x: 650, y: 220 },
          config: {
            left: '{{nodes.classify_ticket.output.data.priorityScore}}',
            operator: 'greater_than_or_equal',
            right: 7,
          },
        },
        {
          id: 'escalation_agent',
          type: 'agent',
          label: 'Urgent Escalation Agent',
          position: { x: 960, y: 90 },
          config: {
            task: 'Draft an urgent escalation action plan for customer {{input.customerName}} covering issue category {{nodes.classify_ticket.output.data.issueCategory}} based on their request: {{input.request}}. Check available policy documents if relevant and cite sources.',
            maxSteps: 4,
          },
          retry: { maxRetries: 1 },
        },
        {
          id: 'escalated_output',
          type: 'output',
          label: 'Escalation Response Output',
          position: { x: 1270, y: 90 },
          config: {
            outputs: {
              routeTaken: 'high_priority_escalation',
              triage: '{{nodes.classify_ticket.output.data}}',
              response: '{{nodes.escalation_agent.output.answer}}',
              sourceReferences: '{{nodes.escalation_agent.output.sourceReferences}}',
              sources: '{{nodes.escalation_agent.output.sources}}',
            },
          },
        },
        {
          id: 'policy_lookup',
          type: 'tool',
          label: 'Ask Policy Knowledge Base',
          position: { x: 960, y: 340 },
          config: {
            toolName: 'ask_knowledge_base',
            arguments: {
              question:
                'Answer customer {{input.customerName}} inquiry about {{nodes.classify_ticket.output.data.issueCategory}}: {{input.request}}',
              topK: 4,
              tone: 'professional',
            },
          },
          retry: { maxRetries: 1 },
        },
        {
          id: 'standard_output',
          type: 'output',
          label: 'Standard Policy Output',
          position: { x: 1270, y: 340 },
          config: {
            outputs: {
              routeTaken: 'standard_policy_response',
              triage: '{{nodes.classify_ticket.output.data}}',
              response: '{{nodes.policy_lookup.output.answer}}',
              sourceReferences: '{{nodes.policy_lookup.output.sourceReferences}}',
              sources: '{{nodes.policy_lookup.output.sources}}',
            },
          },
        },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'classify_ticket' },
        { id: 'e2', source: 'classify_ticket', target: 'check_high_priority' },
        {
          id: 'e3',
          source: 'check_high_priority',
          target: 'escalation_agent',
          condition: 'true',
        },
        {
          id: 'e4',
          source: 'escalation_agent',
          target: 'escalated_output',
        },
        {
          id: 'e5',
          source: 'check_high_priority',
          target: 'policy_lookup',
          condition: 'false',
        },
        {
          id: 'e6',
          source: 'policy_lookup',
          target: 'standard_output',
        },
      ],
    },
    sampleInputs: [
      {
        id: 'high-priority',
        label: 'High Priority Sample (True Branch)',
        description: 'Synthetic severity-9 outage ticket triggering priorityScore >= 7.',
        inputs: {
          customerName: 'Aarav Mehta',
          request:
            'URGENT production outage (priority score 9, category: checkout_outage, needsHumanEscalation: true): Payment webhooks have timed out for 3 hours across all enterprise stores.',
        },
      },
      {
        id: 'standard-priority',
        label: 'Standard Policy Sample (False Branch)',
        description: 'Synthetic severity-2 question triggering the standard KB lookup branch.',
        inputs: {
          customerName: 'Neha Kapoor',
          request:
            'Routine policy inquiry (priority score 2, category: employee_leave_policy, needsHumanEscalation: false): Please confirm how many paid leaves employees receive per year and whether unused paid leaves carry forward.',
        },
      },
    ],
  },
  {
    id: 'demo-business-analysis',
    badgeLabel: 'Example Workflow',
    title: 'Multi-Agent Business Analysis Workflow',
    summary:
      'Passes a quarterly operational or financial report to a 3-agent sequential team that extracts metrics, computes margin/risk analysis, and writes an executive brief.',
    useCase: 'Multi-agent team orchestration embedded inside a workflow DAG',
    approachExplanation: 'Embeds a 3-role `agent_team` (`extract_structured_data` -> Analyst -> `summarize_text`) inside a repeatable workflow wrapper.',
    expectedOutputSummary: 'Returns `executiveSummary`, `agentsExecuted`, `totalStepsExecuted`, and completion status.',
    requiresKnowledgeBase: false,
    definition: {
      name: 'Multi-Agent Business Analysis Workflow',
      description:
        'Accepts a business report and executes a sequential 3-agent analysis team (Extractor -> Analyst -> Executive Summarizer).',
      entryNode: 'start',
      nodes: [
        {
          id: 'start',
          type: 'input',
          label: 'Business Report Input',
          position: { x: 80, y: 180 },
          config: {
            requiredFields: ['report'],
            description: 'Paste quarterly financial or operational business report text.',
          },
        },
        {
          id: 'analysis_team',
          type: 'agent_team',
          label: 'Financial Analysis Team',
          position: { x: 400, y: 180 },
          config: {
            task: 'Analyze the following quarterly business report: extract metrics, compute net profit and profit margin, identify risks, and deliver an executive brief.\n\nReport:\n{{input.report}}',
            team: {
              name: 'Business Analysis Team',
              description: 'Extracts financial metrics, analyzes risks, and writes final summary.',
              agents: [
                {
                  id: 'extractor',
                  name: 'Financial Extractor',
                  role: 'Structured Data Extractor',
                  instructions:
                    'Use extract_structured_data on the report to extract revenue, expenses, customerSatisfaction, and operationalRisks accurately.',
                  allowedTools: ['extract_structured_data'],
                  maxSteps: 3,
                },
                {
                  id: 'analyst',
                  name: 'Business Analyst',
                  role: 'Financial & Risk Analyst',
                  instructions:
                    'Compute exact net profit and profit margin from extracted numbers, highlight operational risks, and do not invent missing figures.',
                  allowedTools: [],
                  maxSteps: 2,
                },
                {
                  id: 'summarizer',
                  name: 'Executive Summarizer',
                  role: 'Executive Writer',
                  instructions:
                    'Use summarize_text to produce a crisp 3-bullet executive summary preserving exact numbers, margin %, and delivery risk.',
                  allowedTools: ['summarize_text'],
                  maxSteps: 3,
                },
              ],
            },
          },
          retry: { maxRetries: 1 },
        },
        {
          id: 'finish',
          type: 'output',
          label: 'Analysis Output',
          position: { x: 740, y: 180 },
          config: {
            outputs: {
              executiveSummary: '{{nodes.analysis_team.output.finalAnswer}}',
              status: '{{nodes.analysis_team.output.status}}',
              agentsExecuted: '{{nodes.analysis_team.output.agentsExecuted}}',
              totalStepsExecuted: '{{nodes.analysis_team.output.totalStepsExecuted}}',
            },
          },
        },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'analysis_team' },
        { id: 'e2', source: 'analysis_team', target: 'finish' },
      ],
    },
    sampleInputs: [
      {
        id: 'novatech-q4',
        label: 'Fill Q4 Financial Report Sample',
        description: 'NovaTech synthetic Q4 metrics (₹10L revenue, ₹7L expenses -> 30% margin).',
        inputs: {
          report:
            'NovaTech Q4 Business Report: Revenue was ₹10 lakh, expenses were ₹7 lakh, customer satisfaction reached 92%, and delivery delays increased during the quarter.',
        },
      },
    ],
  },
];
