import { useId, useState } from 'react';
import {
  AlertCircle,
  Braces,
  ChevronDown,
  ChevronRight,
  Link2,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import {
  extractToolParameters,
  getToolPresentation,
  MAX_AGENT_STEPS_LIMIT,
  MAX_AGENT_TASK_LENGTH,
} from '../../lib/agentUtils';
import {
  CONDITION_OPERATORS_META,
  MAX_NODE_RETRIES,
  WORKFLOW_NODE_TYPE_META,
  type EditorFlowEdge,
  type EditorFlowNode,
} from '../../lib/workflowUtils';
import type {
  AgentTeamDefinitionSchema,
  ConditionOperator,
  ToolSchema,
  WorkflowNodeSchema,
} from '../../types/api';
import { Button, InfoHelp, Input, Select, Textarea } from '../ui';
import {
  ReferencePickerButton,
  TypedValueEditor,
} from './DynamicReferenceField';
import { WorkflowAgentTeamEditor } from './WorkflowAgentTeamEditor';

export interface WorkflowNodeInspectorProps {
  selectedNode: EditorFlowNode | null;
  allNodes: EditorFlowNode[];
  edges: EditorFlowEdge[];
  predecessorIds: Set<string>;
  workflowKnowledgeBaseId?: string;
  tools: ToolSchema[];
  nodeValidationErrors?: string[];
  onUpdateNode: (
    nodeId: string,
    patch: {
      label?: string;
      config?: Record<string, unknown>;
      retry?: { maxRetries: number } | undefined;
    },
  ) => void;
  onRenameNodeId: (oldId: string, newId: string) => string | null;
  onSetConnection: (
    sourceId: string,
    targetId: string,
    condition?: 'true' | 'false',
  ) => void;
  onDeleteNode: (nodeId: string) => void;
}

export function WorkflowNodeInspector({
  selectedNode,
  allNodes,
  edges,
  predecessorIds,
  workflowKnowledgeBaseId,
  tools,
  nodeValidationErrors = [],
  onUpdateNode,
  onRenameNodeId,
  onSetConnection,
  onDeleteNode,
}: WorkflowNodeInspectorProps) {
  const [idDraft, setIdDraft] = useState(selectedNode?.id ?? '');
  const [idError, setIdError] = useState<string | null>(null);
  const [newRequiredField, setNewRequiredField] = useState('');
  const [newOutputKey, setNewOutputKey] = useState('');
  const [rawJsonMode, setRawJsonMode] = useState(false);
  const [rawArgsDraft, setRawArgsDraft] = useState('');
  const [rawArgsError, setRawArgsError] = useState<string | null>(null);
  const [showAdvancedStep, setShowAdvancedStep] = useState(false);
  const newRequiredFieldId = useId();
  const newOutputKeyId = useId();

  if (!selectedNode) {
    return (
      <div className="p-5 text-center space-y-2 text-xs text-[#64748B]">
        <p className="font-semibold text-[#1E293B]">No Step Selected</p>
        <p>
          Click any step on the workflow canvas or in the step list to edit its settings,
          connections, and data references.
        </p>
      </div>
    );
  }

  const nodeId = selectedNode.id;
  const nodeType = selectedNode.data.nodeType;
  const meta = WORKFLOW_NODE_TYPE_META[nodeType];
  const cfg = selectedNode.data.config ?? {};

  const backendNodesSnapshot: WorkflowNodeSchema[] = allNodes.map((n) => ({
    id: n.id,
    type: n.data.nodeType,
    label: n.data.label,
    config: n.data.config,
  }));
  const inputNode = backendNodesSnapshot.find((n) => n.type === 'input');
  const predecessorNodes = backendNodesSnapshot.filter(
    (n) => predecessorIds.has(n.id) && n.id !== nodeId,
  );

  const commitRename = () => {
    const trimmed = idDraft.trim();
    if (trimmed === nodeId) {
      setIdError(null);
      return;
    }
    const err = onRenameNodeId(nodeId, trimmed);
    setIdError(err);
  };

  // Outgoing edge helpers (for keyboard & mobile wiring)
  const possibleTargets = allNodes
    .filter((n) => n.id !== nodeId && n.data.nodeType !== 'input')
    .map((n) => ({
      value: n.id,
      label: `${n.data.label || WORKFLOW_NODE_TYPE_META[n.data.nodeType].label} (${n.id})`,
    }));

  const currentNextEdge = edges.find((e) => e.source === nodeId && !e.data?.condition);
  const currentTrueEdge = edges.find((e) => e.source === nodeId && e.data?.condition === 'true');
  const currentFalseEdge = edges.find((e) => e.source === nodeId && e.data?.condition === 'false');

  // Tool config helpers
  const activeToolName = typeof cfg.toolName === 'string' ? cfg.toolName : '';
  const selectedTool = tools.find((t) => t.name === activeToolName);
  const toolArgs =
    typeof cfg.arguments === 'object' && cfg.arguments !== null
      ? (cfg.arguments as Record<string, unknown>)
      : {};
  const toolProps =
    selectedTool?.inputSchema &&
    typeof selectedTool.inputSchema.properties === 'object' &&
    selectedTool.inputSchema.properties !== null
      ? (selectedTool.inputSchema.properties as Record<string, Record<string, unknown>>)
      : {};
  const toolParams = selectedTool ? extractToolParameters(selectedTool) : [];

  const updateToolArg = (argKey: string, val: unknown) => {
    const nextArgs = { ...toolArgs };
    if (val === '' || val === undefined) {
      delete nextArgs[argKey];
    } else {
      nextArgs[argKey] = val;
    }
    onUpdateNode(nodeId, {
      config: { ...cfg, toolName: activeToolName, arguments: nextArgs },
    });
  };

  return (
    <div className="space-y-5">
      {/* Header & Validation Banner */}
      <div className="space-y-2 border-b border-[#E2E8F0] pb-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className={`rounded border px-2 py-0.5 text-[11px] font-medium ${meta.badgeClass}`}>
              {meta.label} ({meta.type})
            </span>
            <InfoHelp
              topicId={
                nodeType === 'input'
                  ? 'nodeInput'
                  : nodeType === 'tool'
                    ? 'nodeTool'
                    : nodeType === 'agent'
                      ? 'nodeAgent'
                      : nodeType === 'agent_team'
                        ? 'nodeAgentTeam'
                        : nodeType === 'condition'
                          ? 'nodeCondition'
                          : 'nodeOutput'
              }
            />
          </div>
          <Button
            type="button"
            variant="danger"
            size="sm"
            onClick={() => onDeleteNode(nodeId)}
            leftIcon={<Trash2 className="h-3.5 w-3.5" />}
          >
            Delete Step
          </Button>
        </div>

        {nodeValidationErrors.length > 0 ? (
          <div
            role="alert"
            className="rounded-lg border border-[#FECDD3] bg-[#FFF1F2] p-2.5 text-[11px] text-[#9F1239] space-y-1"
          >
            {nodeValidationErrors.map((errMsg) => (
              <div key={errMsg} className="flex items-start gap-1.5">
                <AlertCircle className="h-3.5 w-3.5 text-[#E11D48] shrink-0 mt-0.5" />
                <span>{errMsg}</span>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {/* Step Name */}
      <div className="space-y-3">
        <Input
          label="Step Name"
          value={selectedNode.data.label}
          onChange={(e) => onUpdateNode(nodeId, { label: e.target.value })}
        />
      </div>

      {/* Type-Specific Settings */}
      {nodeType === 'input' ? (
        <div className="space-y-3 border-t border-[#E2E8F0] pt-3">
          <div className="text-xs font-semibold text-[#1E293B]">Workflow Input Definition</div>
          <p className="text-[11px] text-[#64748B]">
            Declares required field names checked before execution. Supply actual values in the Run
            dialog when executing.
          </p>

          <div className="space-y-2">
            <label htmlFor={newRequiredFieldId} className="text-xs font-medium text-[#334155]">
              Required Input Fields
            </label>
            <div className="flex flex-wrap gap-1.5">
              {(Array.isArray(cfg.requiredFields) ? cfg.requiredFields : []).map((rawField) => {
                const f = String(rawField);
                return (
                  <span
                    key={f}
                    className="inline-flex items-center gap-1 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 font-mono text-[11px] text-[#1D4ED8]"
                  >
                    <span>{f}</span>
                    <button
                      type="button"
                      aria-label={`Remove required field ${f}`}
                      onClick={() => {
                        const prev = Array.isArray(cfg.requiredFields)
                          ? cfg.requiredFields.map(String)
                          : [];
                        onUpdateNode(nodeId, {
                          config: {
                            ...cfg,
                            requiredFields: prev.filter((item) => item !== f),
                          },
                        });
                      }}
                      className="text-[#3B82F6] hover:text-[#1E3A8A] cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                );
              })}
            </div>

            <div className="flex gap-2">
              <input
                id={newRequiredFieldId}
                name="requiredFieldName"
                type="text"
                placeholder="e.g. text, question, report"
                value={newRequiredField}
                onChange={(e) => setNewRequiredField(e.target.value)}
                className="flex-1 h-8 rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 font-mono text-xs text-[#1E293B] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#635BDB]"
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!newRequiredField.trim()}
                onClick={() => {
                  const candidate = newRequiredField.trim();
                  const prev = Array.isArray(cfg.requiredFields)
                    ? cfg.requiredFields.map(String)
                    : [];
                  if (candidate && !prev.includes(candidate)) {
                    onUpdateNode(nodeId, {
                      config: { ...cfg, requiredFields: [...prev, candidate] },
                    });
                  }
                  setNewRequiredField('');
                }}
                leftIcon={<Plus className="h-3.5 w-3.5" />}
              >
                Add
              </Button>
            </div>
          </div>

          <Textarea
            label="Input Guidance (Optional)"
            rows={2}
            value={typeof cfg.description === 'string' ? cfg.description : ''}
            placeholder="Explain what users should provide when running this workflow."
            onChange={(e) =>
              onUpdateNode(nodeId, {
                config: { ...cfg, description: e.target.value },
              })
            }
          />
        </div>
      ) : null}

      {nodeType === 'tool' ? (
        <div className="space-y-4 border-t border-[#E2E8F0] pt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#1E293B]">AI Tool Configuration</span>
            <button
              type="button"
              onClick={() => {
                if (!rawJsonMode) {
                  setRawArgsDraft(JSON.stringify(toolArgs, null, 2));
                  setRawArgsError(null);
                }
                setRawJsonMode((prev) => !prev);
              }}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#5145CD] hover:text-[#4338CA] cursor-pointer"
            >
              <Braces className="h-3 w-3" aria-hidden="true" />
              <span>{rawJsonMode ? 'Form Mode' : 'JSON Arguments'}</span>
            </button>
          </div>

          <Select
            label="Selected Backend Tool"
            helpTopicId="toolRegistry"
            placeholder="Select a registered tool…"
            value={activeToolName}
            options={tools.map((t) => ({
              value: t.name,
              label: `${getToolPresentation(t.name).friendlyName} (${t.name})${
                t.requiresKnowledgeBase ? ' [Needs KB]' : ''
              }`,
            }))}
            onChange={(e) => {
              const nextName = e.target.value;
              onUpdateNode(nodeId, {
                config: { toolName: nextName, arguments: {} },
              });
            }}
          />

          {selectedTool?.requiresKnowledgeBase && !workflowKnowledgeBaseId ? (
            <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-[11px] text-[#92400E]">
              This tool requires selecting a workflow-level Knowledge Base in the header settings.
            </div>
          ) : null}

          {rawJsonMode ? (
            <div className="space-y-1.5">
              <Textarea
                label="Tool Arguments JSON"
                helpTopicId="toolArguments"
                monospace
                rows={7}
                value={rawArgsDraft}
                error={rawArgsError ?? undefined}
                onChange={(e) => {
                  const text = e.target.value;
                  setRawArgsDraft(text);
                  try {
                    const parsed = JSON.parse(text);
                    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
                      setRawArgsError('Arguments must be a JSON object.');
                    } else {
                      setRawArgsError(null);
                      onUpdateNode(nodeId, {
                        config: { ...cfg, toolName: activeToolName, arguments: parsed },
                      });
                    }
                  } catch {
                    setRawArgsError('Invalid JSON syntax.');
                  }
                }}
              />
            </div>
          ) : selectedTool ? (
            <div className="space-y-3">
              {toolParams.map((param) => {
                const schema = toolProps[param.name] ?? {};
                const currentVal = toolArgs[param.name];
                const labelText = `${param.name}${param.required ? ' *' : ' (optional)'}`;

                // Enum select when parameter allows enumerated choices and not using {{ref}}
                if (Array.isArray(schema.enum) && typeof currentVal !== 'object') {
                  return (
                    <div key={`${nodeId}-${param.name}`} className="space-y-1">
                      <Select
                        label={labelText}
                        placeholder="Default (not set)"
                        value={typeof currentVal === 'string' ? currentVal : ''}
                        options={schema.enum.map((opt) => ({
                          value: String(opt),
                          label: String(opt),
                        }))}
                        hint={param.description}
                        onChange={(e) => updateToolArg(param.name, e.target.value)}
                      />
                    </div>
                  );
                }

                // Number / integer parameter (or dynamic reference!)
                if (param.typeLabel === 'integer' || param.typeLabel === 'number') {
                  return (
                    <TypedValueEditor
                      key={`${nodeId}-${param.name}`}
                      label={labelText}
                      value={currentVal ?? ''}
                      predecessorNodes={predecessorNodes}
                      inputNode={inputNode}
                      hint={param.description}
                      onChange={(nextVal) => updateToolArg(param.name, nextVal)}
                    />
                  );
                }

                // Boolean parameter
                if (param.typeLabel === 'boolean') {
                  return (
                    <Select
                      key={`${nodeId}-${param.name}`}
                      label={labelText}
                      placeholder="Unset"
                      value={
                        typeof currentVal === 'boolean' ? String(currentVal) : ''
                      }
                      options={[
                        { value: 'true', label: 'true' },
                        { value: 'false', label: 'false' },
                      ]}
                      hint={param.description}
                      onChange={(e) => {
                        if (!e.target.value) updateToolArg(param.name, undefined);
                        else updateToolArg(param.name, e.target.value === 'true');
                      }}
                    />
                  );
                }

                // Arrays / objects (e.g., fields, fieldTypes) -> TypedValueEditor supporting JSON + references
                if (param.typeLabel === 'array' || param.typeLabel === 'object') {
                  return (
                    <TypedValueEditor
                      key={`${nodeId}-${param.name}`}
                      label={labelText}
                      value={
                        currentVal !== undefined
                          ? currentVal
                          : param.typeLabel === 'array'
                            ? []
                            : {}
                      }
                      predecessorNodes={predecessorNodes}
                      inputNode={inputNode}
                      hint={param.description}
                      onChange={(nextVal) => updateToolArg(param.name, nextVal)}
                    />
                  );
                }

                // String / text parameter with reference picker
                return (
                  <TypedValueEditor
                    key={`${nodeId}-${param.name}`}
                    label={labelText}
                    value={typeof currentVal === 'string' ? currentVal : ''}
                    predecessorNodes={predecessorNodes}
                    inputNode={inputNode}
                    multiline={param.name === 'text' || param.name === 'question'}
                    hint={param.description}
                    onChange={(nextVal) => updateToolArg(param.name, nextVal)}
                  />
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-[#64748B]">
              Select a registered tool above or switch to JSON Arguments mode to configure custom
              tool arguments.
            </p>
          )}
        </div>
      ) : null}

      {nodeType === 'agent' ? (
        <div className="space-y-3 border-t border-[#E2E8F0] pt-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1E293B]">
            <span>AI Agent Step Settings</span>
            <InfoHelp topicId="nodeAgent" />
          </div>
          <p className="text-[11px] text-[#64748B]">
            {workflowKnowledgeBaseId
              ? 'General tools and Knowledge Base document tools are enabled via the workflow KB scope.'
              : 'General tools only (no Knowledge Base selected at workflow level).'}
          </p>

          <div className="space-y-1.5">
            <Textarea
              label="Agent Task Instruction"
              rows={3}
              maxLength={MAX_AGENT_TASK_LENGTH}
              value={typeof cfg.task === 'string' ? cfg.task : ''}
              placeholder="Instruct the agent and pass context via {{input.*}} or {{nodes.<id>.output.*}}."
              onChange={(e) =>
                onUpdateNode(nodeId, { config: { ...cfg, task: e.target.value } })
              }
            />
            <ReferencePickerButton
              predecessorNodes={predecessorNodes}
              inputNode={inputNode}
              onInsert={(token) => {
                const curr = typeof cfg.task === 'string' ? cfg.task : '';
                onUpdateNode(nodeId, {
                  config: {
                    ...cfg,
                    task: curr ? `${curr}${curr.endsWith(' ') ? '' : ' '}${token}` : token,
                  },
                });
              }}
            />
          </div>

          <Input
            type="number"
            min={1}
            max={MAX_AGENT_STEPS_LIMIT}
            step={1}
            label={`Max Execution Steps (1–${MAX_AGENT_STEPS_LIMIT})`}
            helpTopicId="agentMaxSteps"
            value={String(typeof cfg.maxSteps === 'number' ? cfg.maxSteps : 5)}
            onChange={(e) => {
              const parsed = Number(e.target.value);
              onUpdateNode(nodeId, {
                config: {
                  ...cfg,
                  maxSteps: Number.isNaN(parsed)
                    ? 1
                    : Math.max(1, Math.min(MAX_AGENT_STEPS_LIMIT, Math.trunc(parsed))),
                },
              });
            }}
          />
        </div>
      ) : null}

      {nodeType === 'agent_team' ? (
        <div className="border-t border-[#E2E8F0] pt-3">
          <WorkflowAgentTeamEditor
            task={typeof cfg.task === 'string' ? cfg.task : ''}
            team={(cfg.team ?? {}) as AgentTeamDefinitionSchema}
            workflowKnowledgeBaseId={workflowKnowledgeBaseId}
            tools={tools}
            predecessorNodes={predecessorNodes}
            inputNode={inputNode}
            onChange={(nextTask, nextTeam) =>
              onUpdateNode(nodeId, {
                config: { task: nextTask, team: nextTeam },
              })
            }
          />
        </div>
      ) : null}

      {nodeType === 'condition' ? (
        <div className="space-y-3 border-t border-[#E2E8F0] pt-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1E293B]">
            <span>Decision Rule</span>
            <InfoHelp topicId="conditionalBranching" />
          </div>
          <TypedValueEditor
            key={`${nodeId}-left`}
            label="Left Value or Reference"
            value={cfg.left ?? ''}
            predecessorNodes={predecessorNodes}
            inputNode={inputNode}
            placeholder="{{nodes.step1.output.data.score}}"
            onChange={(nextLeft) =>
              onUpdateNode(nodeId, { config: { ...cfg, left: nextLeft } })
            }
          />

          <Select
            label="Comparison Operator"
            helpTopicId="conditionalBranching"
            value={String(cfg.operator ?? 'exists')}
            options={CONDITION_OPERATORS_META.map((op) => ({
              value: op.operator,
              label: op.label,
            }))}
            hint={
              CONDITION_OPERATORS_META.find((op) => op.operator === cfg.operator)?.description
            }
            onChange={(e) => {
              const nextOp = e.target.value as ConditionOperator;
              const nextMeta = CONDITION_OPERATORS_META.find((o) => o.operator === nextOp);
              const nextCfg: Record<string, unknown> = { ...cfg, operator: nextOp };
              if (nextMeta && !nextMeta.requiresRight) {
                delete nextCfg.right;
              } else if (!('right' in nextCfg)) {
                nextCfg.right = nextMeta?.numericOnly ? 0 : '';
              }
              onUpdateNode(nodeId, { config: nextCfg });
            }}
          />

          {CONDITION_OPERATORS_META.find((op) => op.operator === cfg.operator)?.requiresRight ? (
            <TypedValueEditor
              key={`${nodeId}-right`}
              label="Comparison Value (Right)"
              value={cfg.right ?? ''}
              predecessorNodes={predecessorNodes}
              inputNode={inputNode}
              hint="Numeric comparisons (>, >=, <, <=) require Strict Numbers or numeric references."
              onChange={(nextRight) =>
                onUpdateNode(nodeId, { config: { ...cfg, right: nextRight } })
              }
            />
          ) : null}
        </div>
      ) : null}

      {nodeType === 'output' ? (
        <div className="space-y-3 border-t border-[#E2E8F0] pt-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1E293B]">
            <span>Final Output Fields</span>
            <InfoHelp topicId="nodeOutput" />
          </div>
          <p className="text-[11px] text-[#64748B]">
            Map returned result fields from workflow inputs or predecessor step outputs.
          </p>

          <div className="space-y-3">
            {Object.entries(
              typeof cfg.outputs === 'object' && cfg.outputs !== null
                ? (cfg.outputs as Record<string, unknown>)
                : {},
            ).map(([outKey, outVal]) => (
              <div
                key={`${nodeId}-out-${outKey}`}
                className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <code className="font-mono text-xs font-semibold text-[#047857]">
                    {outKey}
                  </code>
                  <button
                    type="button"
                    aria-label={`Remove output field ${outKey}`}
                    onClick={() => {
                      const prevOut = {
                        ...((cfg.outputs as Record<string, unknown>) ?? {}),
                      };
                      delete prevOut[outKey];
                      onUpdateNode(nodeId, { config: { ...cfg, outputs: prevOut } });
                    }}
                    className="text-xs font-medium text-[#BE123C] hover:text-[#881337] cursor-pointer"
                  >
                    Remove
                  </button>
                </div>

                <TypedValueEditor
                  key={`${nodeId}-out-val-${outKey}`}
                  label="Output Value"
                  value={outVal}
                  predecessorNodes={predecessorNodes}
                  inputNode={inputNode}
                  onChange={(nextVal) => {
                    const prevOut = {
                      ...((cfg.outputs as Record<string, unknown>) ?? {}),
                    };
                    prevOut[outKey] = nextVal;
                    onUpdateNode(nodeId, { config: { ...cfg, outputs: prevOut } });
                  }}
                />
              </div>
            ))}
          </div>

          <div className="flex gap-2">
            <label htmlFor={newOutputKeyId} className="sr-only">
              New output field key
            </label>
            <input
              id={newOutputKeyId}
              name="newOutputKey"
              type="text"
              placeholder="New output key (e.g. summary)"
              value={newOutputKey}
              onChange={(e) => setNewOutputKey(e.target.value)}
              className="flex-1 h-8 rounded-lg border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 font-mono text-xs text-[#1E293B] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#635BDB]"
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!newOutputKey.trim()}
              onClick={() => {
                const key = newOutputKey.trim();
                const prevOut = {
                  ...((cfg.outputs as Record<string, unknown>) ?? {}),
                };
                if (key && !(key in prevOut)) {
                  prevOut[key] = '';
                  onUpdateNode(nodeId, { config: { ...cfg, outputs: prevOut } });
                }
                setNewOutputKey('');
              }}
              leftIcon={<Plus className="h-3.5 w-3.5" />}
            >
              Add Field
            </Button>
          </div>

          {/* Honest Output Configuration Preview */}
          <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-2.5 space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#047857]">
              Configured Output Shape Preview (Resolved at Runtime)
            </div>
            <pre className="overflow-x-auto font-mono text-[11px] text-[#065F46]">
              {JSON.stringify(cfg.outputs ?? {}, null, 2)}
            </pre>
          </div>
        </div>
      ) : null}

      {/* Progressive Disclosure: Step ID & Retry Policy */}
      <div className="border-t border-[#E2E8F0] pt-3 space-y-3">
        <button
          type="button"
          onClick={() => setShowAdvancedStep((prev) => !prev)}
          aria-expanded={showAdvancedStep}
          className="flex w-full items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs font-medium text-[#334155] hover:border-[#CBD5E1] hover:text-[#1E293B] cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5">
            {showAdvancedStep ? (
              <ChevronDown className="h-3.5 w-3.5 text-[#64748B]" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-[#64748B]" aria-hidden="true" />
            )}
            <span>Advanced Settings</span>
          </span>
          <span className="font-mono text-[10px] text-[#64748B]">
            ID: {nodeId}
            {meta.supportsRetry
              ? ` · ${selectedNode.data.retry?.maxRetries ?? 0} retry`
              : ''}
          </span>
        </button>

        {showAdvancedStep ? (
          <div className="space-y-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
            <div className="space-y-1.5">
              <div className="flex items-end gap-2">
                <div className="flex-1 min-w-0">
                  <Input
                    label="Step ID"
                    monospace
                    value={idDraft}
                    error={idError ?? undefined}
                    onChange={(e) => {
                      setIdDraft(e.target.value);
                      setIdError(null);
                    }}
                  />
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={idDraft.trim() === nodeId || !idDraft.trim()}
                  onClick={commitRename}
                >
                  Rename
                </Button>
              </div>
              <p className="flex items-center gap-1.5 text-[11px] text-[#64748B]">
                <span>
                  Referenced via{' '}
                  <code className="font-mono text-[#334155]">
                    &#123;&#123;nodes.{nodeId}.output&#125;&#125;
                  </code>
                </span>
                <InfoHelp topicId="dynamicReferences" />
              </p>
            </div>

            {meta.supportsRetry ? (
              <div className="space-y-1.5 border-t border-[#E2E8F0] pt-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1E293B]">
                  <RotateCcw className="h-3.5 w-3.5 text-[#635BDB]" aria-hidden="true" />
                  <span>Retry Policy (Transient Errors)</span>
                  <InfoHelp topicId="retrySettings" />
                </div>
                <Select
                  label={`Max Automatic Retries (0–${MAX_NODE_RETRIES})`}
                  value={String(selectedNode.data.retry?.maxRetries ?? 0)}
                  options={[
                    { value: '0', label: '0 retries (fail immediately)' },
                    { value: '1', label: '1 retry on transient error' },
                    { value: '2', label: '2 retries on transient error' },
                  ]}
                  onChange={(e) => {
                    const count = Number(e.target.value);
                    onUpdateNode(nodeId, {
                      retry: count > 0 ? { maxRetries: count } : undefined,
                    });
                  }}
                />
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Accessible Outgoing Connections Controls */}
      {nodeType !== 'output' ? (
        <div className="space-y-3 border-t border-[#E2E8F0] pt-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1E293B]">
            <Link2 className="h-3.5 w-3.5 text-[#635BDB]" aria-hidden="true" />
            <span>Step Connections</span>
            <InfoHelp topicId={nodeType === 'condition' ? 'trueFalseBranches' : 'workflowConnections'} />
          </div>
          {nodeType === 'condition' ? (
            <div className="space-y-2.5">
              <Select
                label="True Branch Target"
                placeholder="Not connected"
                value={currentTrueEdge?.target ?? ''}
                options={possibleTargets}
                onChange={(e) => onSetConnection(nodeId, e.target.value, 'true')}
              />
              <Select
                label="False Branch Target"
                placeholder="Not connected"
                value={currentFalseEdge?.target ?? ''}
                options={possibleTargets}
                onChange={(e) => onSetConnection(nodeId, e.target.value, 'false')}
              />
            </div>
          ) : (
            <Select
              label="Next Step"
              placeholder="Not connected"
              value={currentNextEdge?.target ?? ''}
              options={possibleTargets}
              onChange={(e) => onSetConnection(nodeId, e.target.value)}
            />
          )}
        </div>
      ) : null}
    </div>
  );
}
