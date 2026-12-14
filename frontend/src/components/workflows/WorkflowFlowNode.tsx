import { memo } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  GitBranch,
  PlayCircle,
  Users,
  Wrench,
} from 'lucide-react';
import {
  WORKFLOW_NODE_TYPE_META,
  type EditorFlowNode,
} from '../../lib/workflowUtils';

function getNodeIcon(type: EditorFlowNode['data']['nodeType']) {
  switch (type) {
    case 'input':
      return PlayCircle;
    case 'tool':
      return Wrench;
    case 'agent':
      return Bot;
    case 'agent_team':
      return Users;
    case 'condition':
      return GitBranch;
    case 'output':
      return CheckCircle2;
  }
}

function summarizeNodeConfig(data: EditorFlowNode['data']): string {
  const cfg = data.config ?? {};
  switch (data.nodeType) {
    case 'input': {
      const fields = Array.isArray(cfg.requiredFields) ? cfg.requiredFields : [];
      return fields.length > 0
        ? `Required: ${fields.slice(0, 3).join(', ')}${fields.length > 3 ? '…' : ''}`
        : 'No required fields';
    }
    case 'tool':
      return cfg.toolName ? `Tool: ${String(cfg.toolName)}` : 'Select a tool';
    case 'agent': {
      const steps = cfg.maxSteps ?? 5;
      return `Autonomous step · maxSteps ${steps}`;
    }
    case 'agent_team': {
      const team = (cfg.team ?? {}) as { name?: string; agents?: unknown[] };
      const count = Array.isArray(team.agents) ? team.agents.length : 0;
      return `${team.name || 'Team'} · ${count} agent${count === 1 ? '' : 's'}`;
    }
    case 'condition': {
      const op = String(cfg.operator ?? 'exists');
      return `${op.replace(/_/g, ' ')}`;
    }
    case 'output': {
      const keys =
        typeof cfg.outputs === 'object' && cfg.outputs !== null
          ? Object.keys(cfg.outputs as Record<string, unknown>)
          : [];
      return keys.length > 0
        ? `Outputs: ${keys.slice(0, 3).join(', ')}${keys.length > 3 ? '…' : ''}`
        : 'Configure output fields';
    }
  }
}

const RUNTIME_BADGE_MAP: Record<
  NonNullable<EditorFlowNode['data']['runtimeStatus']>,
  { label: string; className: string }
> = {
  running: {
    label: 'Running',
    className: 'bg-[rgba(56,189,248,0.16)] text-[#7dd3fc] border-[rgba(56,189,248,0.4)]',
  },
  completed: {
    label: 'Completed',
    className: 'bg-[rgba(16,185,129,0.16)] text-[#6ee7b7] border-[rgba(16,185,129,0.4)]',
  },
  failed: {
    label: 'Failed',
    className: 'bg-[rgba(244,63,94,0.16)] text-[#fda4af] border-[rgba(244,63,94,0.4)]',
  },
  timed_out: {
    label: 'Timed Out',
    className: 'bg-[rgba(245,158,11,0.16)] text-[#fcd34d] border-[rgba(245,158,11,0.4)]',
  },
  cancelled: {
    label: 'Cancelled',
    className: 'bg-[rgba(148,163,184,0.16)] text-[#cbd5e1] border-[rgba(148,163,184,0.4)]',
  },
  unexecuted: {
    label: 'Not Run',
    className: 'bg-[rgba(148,163,184,0.1)] text-[#94a3b8] border-[rgba(148,163,184,0.25)]',
  },
};

export const WorkflowFlowNode = memo(function WorkflowFlowNode({
  data,
  selected,
}: NodeProps<EditorFlowNode>) {
  const meta = WORKFLOW_NODE_TYPE_META[data.nodeType];
  const Icon = getNodeIcon(data.nodeType);
  const errorCount = data.validationErrors?.length ?? 0;
  const summary = summarizeNodeConfig(data);
  const runtimeInfo = data.runtimeStatus ? RUNTIME_BADGE_MAP[data.runtimeStatus] : null;

  return (
    <div
      className={`relative w-[240px] rounded-xl border bg-[#0f172a] shadow-lg transition-all ${
        errorCount > 0
          ? 'border-[#f43f5e] ring-1 ring-[#f43f5e]/40'
          : selected
            ? 'border-[#818cf8] ring-2 ring-[#818cf8]/35'
            : 'border-[rgba(148,163,184,0.28)] hover:border-[rgba(148,163,184,0.48)]'
      }`}
    >
      {/* Top Color Accent Strip */}
      <div
        className="h-1 w-full rounded-t-xl"
        style={{ backgroundColor: meta.accentColor }}
      />

      {/* Incoming Handle (all except input) */}
      {data.nodeType !== 'input' ? (
        <Handle
          id="in"
          type="target"
          position={Position.Left}
          aria-label={`Connect into ${data.label}`}
          className="!h-3 !w-3 !border-2 !border-[#0b1120] !bg-[#94a3b8]"
        />
      ) : null}

      <div className="p-3 space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border"
              style={{
                borderColor: `${meta.accentColor}55`,
                backgroundColor: `${meta.accentColor}1a`,
                color: meta.accentColor,
              }}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-[#f8fafc]">
                {data.label || meta.label}
              </div>
              <div className="truncate font-mono text-[10px] text-[#94a3b8]">
                {data.nodeId}
              </div>
            </div>
          </div>

          <span
            className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium ${meta.badgeClass}`}
          >
            {meta.shortLabel}
          </span>
        </div>

        <p className="truncate text-[11px] text-[#cbd5e1]" title={summary}>
          {summary}
        </p>

        {data.retry && data.retry.maxRetries > 0 ? (
          <div className="text-[10px] text-[#94a3b8]">
            Retries: <span className="font-mono text-[#e2e8f0]">{data.retry.maxRetries}</span>
          </div>
        ) : null}

        {runtimeInfo ? (
          <div className="pt-0.5 flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold ${runtimeInfo.className}`}
            >
              {runtimeInfo.label}
            </span>
            {data.selectedBranch ? (
              <span className="rounded bg-[#131c31] border border-[rgba(148,163,184,0.25)] px-1.5 py-0.5 text-[10px] font-mono text-[#e2e8f0]">
                branch: {data.selectedBranch}
              </span>
            ) : null}
          </div>
        ) : null}

        {errorCount > 0 ? (
          <div
            className="flex items-center gap-1 text-[10px] font-medium text-[#fda4af]"
            title={data.validationErrors?.join(' • ')}
          >
            <AlertCircle className="h-3 w-3 shrink-0 text-[#f43f5e]" aria-hidden="true" />
            <span>
              {errorCount} validation {errorCount === 1 ? 'issue' : 'issues'}
            </span>
          </div>
        ) : null}
      </div>

      {/* Outgoing Handles */}
      {data.nodeType === 'condition' ? (
        <>
          <div className="flex items-center justify-end pr-3 pb-1 text-[10px] font-semibold text-[#6ee7b7]">
            True
          </div>
          <Handle
            id="true"
            type="source"
            position={Position.Right}
            style={{ top: '36%' }}
            aria-label={`True branch from ${data.label}`}
            className="!h-3 !w-3 !border-2 !border-[#0b1120] !bg-[#10b981]"
          />
          <div className="flex items-center justify-end pr-3 pb-2 text-[10px] font-semibold text-[#fcd34d]">
            False
          </div>
          <Handle
            id="false"
            type="source"
            position={Position.Right}
            style={{ top: '76%' }}
            aria-label={`False branch from ${data.label}`}
            className="!h-3 !w-3 !border-2 !border-[#0b1120] !bg-[#f59e0b]"
          />
        </>
      ) : data.nodeType !== 'output' ? (
        <Handle
          id="next"
          type="source"
          position={Position.Right}
          aria-label={`Connect out from ${data.label}`}
          className="!h-3 !w-3 !border-2 !border-[#0b1120] !bg-[#818cf8]"
        />
      ) : null}
    </div>
  );
});
