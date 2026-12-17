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
    className: 'bg-[#DBEAFE] text-[#1E40AF] border-[#BFDBFE]',
  },
  completed: {
    label: 'Completed',
    className: 'bg-[#D1FAE5] text-[#065F46] border-[#A7F3D0]',
  },
  failed: {
    label: 'Failed',
    className: 'bg-[#FFE4E6] text-[#BE123C] border-[#FECDD3]',
  },
  timed_out: {
    label: 'Timed Out',
    className: 'bg-[#FFEDD5] text-[#9A3412] border-[#FED7AA]',
  },
  cancelled: {
    label: 'Cancelled',
    className: 'bg-[#F0F2F8] text-[#475569] border-[#E2E8F0]',
  },
  unexecuted: {
    label: 'Not Run',
    className: 'bg-[#F8FAFC] text-[#64748B] border-[#E2E8F0]',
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
      className={`relative w-[240px] rounded-2xl border bg-[#FFFFFF] shadow-[0_6px_18px_-6px_rgba(15,23,42,0.12)] transition-all ${
        errorCount > 0
          ? 'border-[#E11D48] ring-2 ring-[#FFE4E6]'
          : selected
            ? 'border-[#635BDB] ring-2 ring-[#EDE9FE]'
            : 'border-[#CBD5E1] hover:border-[#94A3B8]'
      }`}
    >
      {/* Top Color Accent Strip */}
      <div
        className="h-1.5 w-full rounded-t-2xl"
        style={{ backgroundColor: meta.accentColor }}
      />

      {/* Incoming Handle (all except input) */}
      {data.nodeType !== 'input' ? (
        <Handle
          id="in"
          type="target"
          position={Position.Left}
          aria-label={`Connect into ${data.label}`}
          className="!h-3 !w-3 !border-2 !border-[#FFFFFF] !bg-[#64748B]"
        />
      ) : null}

      <div className="p-3 space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border"
              style={{
                borderColor: `${meta.accentColor}40`,
                backgroundColor: `${meta.accentColor}16`,
                color: meta.accentColor,
              }}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-[#1E293B]">
                {data.label || meta.label}
              </div>
              <div className="truncate font-mono text-[10px] text-[#64748B]">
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

        <p className="truncate text-[11px] text-[#475569]" title={summary}>
          {summary}
        </p>

        {data.retry && data.retry.maxRetries > 0 ? (
          <div className="text-[10px] text-[#64748B]">
            Retries: <span className="font-mono text-[#1E293B]">{data.retry.maxRetries}</span>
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
              <span className="rounded bg-[#F0F2F8] border border-[#E2E8F0] px-1.5 py-0.5 text-[10px] font-mono text-[#334155]">
                branch: {data.selectedBranch}
              </span>
            ) : null}
          </div>
        ) : null}

        {errorCount > 0 ? (
          <div
            className="flex items-center gap-1 text-[10px] font-medium text-[#BE123C]"
            title={data.validationErrors?.join(' • ')}
          >
            <AlertCircle className="h-3 w-3 shrink-0 text-[#E11D48]" aria-hidden="true" />
            <span>
              {errorCount} validation {errorCount === 1 ? 'issue' : 'issues'}
            </span>
          </div>
        ) : null}
      </div>

      {/* Outgoing Handles */}
      {data.nodeType === 'condition' ? (
        <>
          <div className="flex items-center justify-end pr-3 pb-1 text-[10px] font-semibold text-[#065F46]">
            True
          </div>
          <Handle
            id="true"
            type="source"
            position={Position.Right}
            style={{ top: '36%' }}
            aria-label={`True branch from ${data.label}`}
            className="!h-3 !w-3 !border-2 !border-[#FFFFFF] !bg-[#059669]"
          />
          <div className="flex items-center justify-end pr-3 pb-2 text-[10px] font-semibold text-[#9A3412]">
            False
          </div>
          <Handle
            id="false"
            type="source"
            position={Position.Right}
            style={{ top: '76%' }}
            aria-label={`False branch from ${data.label}`}
            className="!h-3 !w-3 !border-2 !border-[#FFFFFF] !bg-[#D97706]"
          />
        </>
      ) : data.nodeType !== 'output' ? (
        <Handle
          id="next"
          type="source"
          position={Position.Right}
          aria-label={`Connect out from ${data.label}`}
          className="!h-3 !w-3 !border-2 !border-[#FFFFFF] !bg-[#635BDB]"
        />
      ) : null}
    </div>
  );
});
