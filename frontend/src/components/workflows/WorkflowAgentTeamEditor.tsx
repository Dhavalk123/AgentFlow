import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Database, Plus, Sparkles, Trash2, Users } from 'lucide-react';
import { useOptionalAuth } from '../../context/AuthContext';
import { useAgentTeamTemplates } from '../../hooks/useAgents';
import {
  DEFAULT_TEAM_AGENT_STEPS,
  generateUniqueAgentId,
  getToolPresentation,
  loadSavedTeamsFromStorage,
  MAX_AGENT_ID_LENGTH,
  MAX_AGENT_INSTRUCTIONS_LENGTH,
  MAX_AGENT_NAME_LENGTH,
  MAX_AGENT_ROLE_LENGTH,
  MAX_TEAM_AGENT_STEPS,
  MAX_TEAM_AGENTS,
  MAX_TEAM_DESCRIPTION_LENGTH,
  MAX_TEAM_NAME_LENGTH,
  MAX_TEAM_TASK_LENGTH,
  reorderTeamMembers,
  templateToEditableTeam,
  validateTeamDraftClient,
} from '../../lib/agentUtils';
import type {
  AgentTeamDefinitionSchema,
  AgentTeamMemberSchema,
  ToolSchema,
  WorkflowNodeSchema,
} from '../../types/api';
import { Button, Input, Select, Textarea } from '../ui';
import { ReferencePickerButton } from './DynamicReferenceField';

export interface WorkflowAgentTeamEditorProps {
  task: string;
  team: AgentTeamDefinitionSchema;
  workflowKnowledgeBaseId?: string;
  tools: ToolSchema[];
  predecessorNodes: WorkflowNodeSchema[];
  inputNode?: WorkflowNodeSchema;
  onChange: (nextTask: string, nextTeam: AgentTeamDefinitionSchema) => void;
}

function normalizeTeam(raw?: Partial<AgentTeamDefinitionSchema>): AgentTeamDefinitionSchema {
  return {
    name: typeof raw?.name === 'string' && raw.name.trim() ? raw.name : 'Workflow Team',
    description: typeof raw?.description === 'string' ? raw.description : '',
    agents:
      Array.isArray(raw?.agents) && raw.agents.length > 0
        ? raw.agents.map((m) => ({
            id: m.id ?? 'agent_1',
            name: m.name ?? 'Agent 1',
            role: m.role ?? 'Specialist',
            instructions: m.instructions ?? 'Complete your assigned role carefully.',
            allowedTools: Array.isArray(m.allowedTools) ? [...m.allowedTools] : [],
            maxSteps: m.maxSteps ?? DEFAULT_TEAM_AGENT_STEPS,
          }))
        : [
            {
              id: 'agent_1',
              name: 'Agent 1',
              role: 'Specialist',
              instructions: 'Analyze the input task carefully.',
              allowedTools: [],
              maxSteps: DEFAULT_TEAM_AGENT_STEPS,
            },
          ],
  };
}

export function WorkflowAgentTeamEditor({
  task,
  team: rawTeam,
  workflowKnowledgeBaseId,
  tools,
  predecessorNodes,
  inputNode,
  onChange,
}: WorkflowAgentTeamEditorProps) {
  const auth = useOptionalAuth();
  const authUserId = auth?.user?.id;
  const team = normalizeTeam(rawTeam);
  const templatesQuery = useAgentTeamTemplates();
  const [savedPresets, setSavedPresets] = useState(() => loadSavedTeamsFromStorage(authUserId));
  useEffect(() => {
    setSavedPresets(loadSavedTeamsFromStorage(authUserId));
  }, [authUserId]);

  const toolsByName = new Map(tools.map((t) => [t.name, t]));
  const scopedTeamDraft: AgentTeamDefinitionSchema = {
    ...team,
    ...(workflowKnowledgeBaseId ? { knowledgeBaseId: workflowKnowledgeBaseId } : {}),
  };
  const teamValidation = validateTeamDraftClient({
    team: scopedTeamDraft,
    task: task || 'placeholder',
    toolsByName,
  });

  const emitTeam = (nextTeam: AgentTeamDefinitionSchema) => {
    const cleaned: AgentTeamDefinitionSchema = {
      name: nextTeam.name,
      ...(nextTeam.description?.trim() ? { description: nextTeam.description } : {}),
      agents: nextTeam.agents,
    };
    onChange(task, cleaned);
  };

  const updateMember = (idx: number, patch: Partial<AgentTeamMemberSchema>) => {
    emitTeam({
      ...team,
      agents: team.agents.map((m, i) => (i === idx ? { ...m, ...patch } : m)),
    });
  };

  const toggleTool = (idx: number, toolName: string) => {
    const target = team.agents[idx];
    const has = target.allowedTools.includes(toolName);
    updateMember(idx, {
      allowedTools: has
        ? target.allowedTools.filter((t) => t !== toolName)
        : [...target.allowedTools, toolName],
    });
  };

  const handleLoadBackendTemplate = (templateId: string) => {
    const tpl = (templatesQuery.data?.templates ?? []).find((t) => t.id === templateId);
    if (!tpl) return;
    const converted = templateToEditableTeam(tpl);
    delete converted.knowledgeBaseId;
    emitTeam(converted);
  };

  const handleLoadLocalPreset = (presetId: string) => {
    const found = savedPresets.find((p) => p.id === presetId);
    if (!found) return;
    const copy = structuredClone(found.definition);
    delete copy.knowledgeBaseId;
    emitTeam(copy);
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Textarea
          label="Team Task Instruction"
          rows={3}
          value={task}
          placeholder="Describe what the multi-agent team should accomplish, referencing {{input.*}} or {{nodes.<id>.output.*}}."
          hint={`${task.trim().length} / ${MAX_TEAM_TASK_LENGTH.toLocaleString()} characters`}
          onChange={(e) => onChange(e.target.value, team)}
        />
        <ReferencePickerButton
          predecessorNodes={predecessorNodes}
          inputNode={inputNode}
          onInsert={(token) =>
            onChange(task ? `${task}${task.endsWith(' ') ? '' : ' '}${token}` : token, team)
          }
        />
      </div>

      {/* Quick Load Template / Device Preset */}
      <div className="rounded-lg border border-[rgba(148,163,184,0.18)] bg-[#0b1120] p-3 space-y-2.5">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#cbd5e1]">
          <Sparkles className="h-3.5 w-3.5 text-[#818cf8]" aria-hidden="true" />
          <span>Load Starter Team Into Step</span>
        </div>

        <div className="grid gap-2">
          <Select
            label="Backend Team Template"
            placeholder="Choose a built-in team template…"
            value=""
            options={(templatesQuery.data?.templates ?? []).map((t) => ({
              value: t.id,
              label: `${t.title}${t.requiresKnowledgeBase ? ' (Uses KB tools)' : ''}`,
            }))}
            onChange={(e) => {
              if (e.target.value) handleLoadBackendTemplate(e.target.value);
            }}
          />

          {savedPresets.length > 0 ? (
            <Select
              label="Device-Local Team Preset"
              placeholder="Choose a team saved on this device…"
              value=""
              options={savedPresets.map((p) => ({
                value: p.id,
                label: `${p.definition.name} (${p.definition.agents.length} agents)`,
              }))}
              onChange={(e) => {
                if (e.target.value) handleLoadLocalPreset(e.target.value);
              }}
            />
          ) : null}
        </div>
      </div>

      <div className="rounded-md border border-[rgba(148,163,184,0.16)] bg-[#0b1120]/60 px-3 py-2 text-[11px] text-[#94a3b8] flex items-start gap-2">
        <Database className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[#818cf8]" aria-hidden="true" />
        <span>
          {workflowKnowledgeBaseId
            ? 'Embedded team inherits the workflow Knowledge Base scope automatically (team-level overrides are disabled by backend rules).'
            : 'No workflow Knowledge Base selected — KB tools are disabled for team members until you select one at workflow level.'}
        </span>
      </div>

      <div className="space-y-3">
        <Input
          label="Embedded Team Name"
          maxLength={MAX_TEAM_NAME_LENGTH}
          value={team.name}
          error={teamValidation.teamErrors.name}
          onChange={(e) => emitTeam({ ...team, name: e.target.value })}
        />

        <Input
          label="Team Description (Optional)"
          maxLength={MAX_TEAM_DESCRIPTION_LENGTH}
          value={team.description ?? ''}
          onChange={(e) => emitTeam({ ...team, description: e.target.value })}
        />
      </div>

      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#cbd5e1]">
            <Users className="h-3.5 w-3.5 text-[#ec4899]" aria-hidden="true" />
            Team Members ({team.agents.length} / {MAX_TEAM_AGENTS})
          </span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={team.agents.length >= MAX_TEAM_AGENTS}
            onClick={() => {
              const newId = generateUniqueAgentId(team.agents.map((a) => a.id));
              emitTeam({
                ...team,
                agents: [
                  ...team.agents,
                  {
                    id: newId,
                    name: `Agent ${team.agents.length + 1}`,
                    role: 'Specialist',
                    instructions: 'Review earlier outputs and complete your step carefully.',
                    allowedTools: [],
                    maxSteps: DEFAULT_TEAM_AGENT_STEPS,
                  },
                ],
              });
            }}
            leftIcon={<Plus className="h-3.5 w-3.5" />}
          >
            Add Member
          </Button>
        </div>

        <div className="space-y-3">
          {team.agents.map((member, idx) => {
            const mErr = teamValidation.memberErrors[idx];
            return (
              <div
                key={`${member.id}-${idx}`}
                className="rounded-lg border border-[rgba(148,163,184,0.2)] bg-[#0b1120] p-3 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-[rgba(148,163,184,0.12)] pb-2">
                  <span className="text-xs font-semibold text-[#f8fafc]">
                    #{idx + 1} {member.name || member.id}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label={`Move team member ${member.name || member.id} up`}
                      disabled={idx === 0}
                      onClick={() =>
                        emitTeam({ ...team, agents: reorderTeamMembers(team.agents, idx, 'up') })
                      }
                      className="rounded p-1 text-[#94a3b8] hover:text-[#f8fafc] disabled:opacity-40 cursor-pointer"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Move team member ${member.name || member.id} down`}
                      disabled={idx === team.agents.length - 1}
                      onClick={() =>
                        emitTeam({ ...team, agents: reorderTeamMembers(team.agents, idx, 'down') })
                      }
                      className="rounded p-1 text-[#94a3b8] hover:text-[#f8fafc] disabled:opacity-40 cursor-pointer"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove team member ${member.name || member.id}`}
                      disabled={team.agents.length <= 1}
                      onClick={() =>
                        emitTeam({
                          ...team,
                          agents: team.agents.filter((_, i) => i !== idx),
                        })
                      }
                      className="rounded p-1 text-[#f43f5e] hover:bg-[rgba(244,63,94,0.12)] disabled:opacity-40 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  <Input
                    label="Member ID"
                    monospace
                    maxLength={MAX_AGENT_ID_LENGTH}
                    value={member.id}
                    error={mErr?.id}
                    onChange={(e) => updateMember(idx, { id: e.target.value })}
                  />
                  <Input
                    label="Member Name"
                    maxLength={MAX_AGENT_NAME_LENGTH}
                    value={member.name}
                    error={mErr?.name}
                    onChange={(e) => updateMember(idx, { name: e.target.value })}
                  />
                  <Input
                    label="Role"
                    maxLength={MAX_AGENT_ROLE_LENGTH}
                    value={member.role}
                    error={mErr?.role}
                    onChange={(e) => updateMember(idx, { role: e.target.value })}
                  />
                  <Input
                    type="number"
                    min={1}
                    max={MAX_TEAM_AGENT_STEPS}
                    step={1}
                    label={`Max Steps (1–${MAX_TEAM_AGENT_STEPS})`}
                    value={String(member.maxSteps ?? DEFAULT_TEAM_AGENT_STEPS)}
                    error={mErr?.maxSteps}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      updateMember(idx, {
                        maxSteps: Number.isNaN(n) ? 1 : Math.trunc(n),
                      });
                    }}
                  />
                </div>

                <Textarea
                  label="Instructions"
                  rows={2}
                  maxLength={MAX_AGENT_INSTRUCTIONS_LENGTH}
                  value={member.instructions}
                  error={mErr?.instructions}
                  onChange={(e) => updateMember(idx, { instructions: e.target.value })}
                />

                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-[#cbd5e1]">Allowed Tools</div>
                  <div className="flex flex-wrap gap-1.5">
                    {tools.map((tool) => {
                      const checked = member.allowedTools.includes(tool.name);
                      const disabledKb = tool.requiresKnowledgeBase && !workflowKnowledgeBaseId;
                      const meta = getToolPresentation(tool.name);
                      return (
                        <label
                          key={tool.name}
                          className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 text-[11px] ${
                            checked
                              ? 'border-[#818cf8] bg-[rgba(129,140,248,0.16)] text-[#e0e7ff]'
                              : 'border-[rgba(148,163,184,0.2)] bg-[#0f172a] text-[#cbd5e1]'
                          } ${disabledKb && !checked ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={disabledKb && !checked}
                            onChange={() => toggleTool(idx, tool.name)}
                            className="accent-[#818cf8]"
                          />
                          <span>{meta.friendlyName}</span>
                        </label>
                      );
                    })}
                  </div>
                  {mErr?.allowedTools ? (
                    <p className="text-[11px] text-[#fda4af]">{mErr.allowedTools}</p>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
