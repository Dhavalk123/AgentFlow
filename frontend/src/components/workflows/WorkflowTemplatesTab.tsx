import { ArrowRight, Bot, Check, Copy, Database, Download, GitBranch, Layers, RefreshCw, Sparkles, Users } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useOptionalAuth } from '../../context/AuthContext';
import { useWorkflowTemplates } from '../../hooks/useWorkflows';
import { SAME_TASK_THREE_APPROACHES } from '../../lib/threeApproachesDemo';
import {
  FLAGSHIP_DEMO_WORKFLOWS,
  type WorkflowDemoPreset,
} from '../../lib/workflowDemos';
import {
  savePendingAgentDemoTransfer,
  savePendingWorkflowTransfer,
} from '../../lib/workflowTransferStore';
import { WORKFLOW_NODE_TYPE_META } from '../../lib/workflowUtils';
import type { WorkflowDefinitionSchema, WorkflowTemplateSchema } from '../../types/api';
import { FriendlyErrorCard } from '../shared/FriendlyErrorCard';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  InfoHelp,
  Skeleton,
  StatusIndicator,
} from '../ui';

export interface WorkflowTemplatesTabProps {
  onUseBackendTemplate: (template: WorkflowTemplateSchema) => void;
  onUseDemoWorkflow: (demo: WorkflowDemoPreset) => void;
}

function summarizeStructure(def: WorkflowDefinitionSchema): {
  nodeTypes: string[];
  teamCount: number;
  agentCount: number;
  hasCondition: boolean;
} {
  const typeSet = new Set(def.nodes.map((n) => n.type));
  return {
    nodeTypes: Array.from(typeSet),
    teamCount: def.nodes.filter((n) => n.type === 'agent_team').length,
    agentCount: def.nodes.filter((n) => n.type === 'agent').length,
    hasCondition: def.nodes.some((n) => n.type === 'condition'),
  };
}

export function WorkflowTemplatesTab({
  onUseBackendTemplate,
  onUseDemoWorkflow,
}: WorkflowTemplatesTabProps) {
  const navigate = useNavigate();
  const auth = useOptionalAuth();
  const templatesQuery = useWorkflowTemplates();
  const templates = templatesQuery.data?.templates ?? [];
  const [copiedSampleDoc, setCopiedSampleDoc] = useState(false);

  const handleDownloadSampleDoc = () => {
    const { filename, content } = SAME_TASK_THREE_APPROACHES.sampleDocument;
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopySampleDoc = async () => {
    try {
      await navigator.clipboard.writeText(SAME_TASK_THREE_APPROACHES.sampleDocument.content);
      setCopiedSampleDoc(true);
      window.setTimeout(() => setCopiedSampleDoc(false), 2000);
    } catch {
      // Clipboard unavailable cleanly ignored.
    }
  };

  const handleLaunchSingleAgentDemo = () => {
    savePendingAgentDemoTransfer(
      {
        kind: 'single-agent',
        task: SAME_TASK_THREE_APPROACHES.singleAgent.task,
        maxSteps: SAME_TASK_THREE_APPROACHES.singleAgent.suggestedMaxSteps,
        sourceLabel: SAME_TASK_THREE_APPROACHES.title,
      },
      auth?.user?.id,
    );
    navigate('/agents?from=showcase');
  };

  const handleLaunchTeamDemo = () => {
    savePendingAgentDemoTransfer(
      {
        kind: 'agent-team',
        task: SAME_TASK_THREE_APPROACHES.multiAgentTeam.task,
        team: structuredClone(SAME_TASK_THREE_APPROACHES.multiAgentTeam.team),
        sourceLabel: SAME_TASK_THREE_APPROACHES.title,
      },
      auth?.user?.id,
    );
    navigate('/agents?tab=multi-agent&from=showcase');
  };

  const handleLoadThreeApproachWorkflow = () => {
    savePendingWorkflowTransfer(
      structuredClone(SAME_TASK_THREE_APPROACHES.workflow.definition),
      SAME_TASK_THREE_APPROACHES.title,
      auth?.user?.id,
    );
    navigate('/workflows?from=showcase');
  };

  return (
    <div className="space-y-6">
      {/* Same Task, Three Approaches Guided Comparison */}
      <Card variant="elevated">
        <CardHeader>
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#EDE9FE] text-[#635BDB]">
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <span>{SAME_TASK_THREE_APPROACHES.title}</span>
            </CardTitle>
            <CardDescription>{SAME_TASK_THREE_APPROACHES.subtitle}</CardDescription>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-xs space-y-2">
            <div className="font-semibold text-[#1E293B]">Shared Task Scenario</div>
            <p className="text-[#475569] leading-relaxed">{SAME_TASK_THREE_APPROACHES.taskPrompt}</p>
            <p className="text-[11px] text-[#64748B]">{SAME_TASK_THREE_APPROACHES.disclaimer}</p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-[11px] text-[#64748B]">
                Optional synthetic runbook ({SAME_TASK_THREE_APPROACHES.sampleDocument.filename} — upload manually to a KB if testing citations):
              </span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleDownloadSampleDoc}
                leftIcon={<Download className="h-3 w-3" />}
              >
                Download Sample Runbook (.txt)
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => void handleCopySampleDoc()}
                leftIcon={copiedSampleDoc ? <Check className="h-3 w-3 text-[#059669]" /> : <Copy className="h-3 w-3" />}
              >
                {copiedSampleDoc ? 'Copied Runbook' : 'Copy Runbook Text'}
              </Button>
            </div>
          </div>

          <div className="grid gap-3.5 md:grid-cols-3">
            <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 flex flex-col justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#1E293B]">
                  <Bot className="h-3.5 w-3.5 text-[#D97706]" aria-hidden="true" />
                  <span>{SAME_TASK_THREE_APPROACHES.singleAgent.title}</span>
                </div>
                <p className="text-xs text-[#475569] leading-relaxed">
                  {SAME_TASK_THREE_APPROACHES.singleAgent.summary}
                </p>
                <p className="text-[11px] text-[#64748B]">
                  <strong>Trade-off:</strong> {SAME_TASK_THREE_APPROACHES.singleAgent.tradeoff}
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleLaunchSingleAgentDemo}
                rightIcon={<ArrowRight className="h-3 w-3" />}
              >
                Try in Single Agent
              </Button>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 flex flex-col justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#1E293B]">
                  <Users className="h-3.5 w-3.5 text-[#DB2777]" aria-hidden="true" />
                  <span>{SAME_TASK_THREE_APPROACHES.multiAgentTeam.title}</span>
                </div>
                <p className="text-xs text-[#475569] leading-relaxed">
                  {SAME_TASK_THREE_APPROACHES.multiAgentTeam.summary}
                </p>
                <p className="text-[11px] text-[#64748B]">
                  <strong>Trade-off:</strong> {SAME_TASK_THREE_APPROACHES.multiAgentTeam.tradeoff}
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleLaunchTeamDemo}
                rightIcon={<ArrowRight className="h-3 w-3" />}
              >
                Try in Multi-Agent Team
              </Button>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-4 flex flex-col justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#1E293B]">
                  <GitBranch className="h-3.5 w-3.5 text-[#635BDB]" aria-hidden="true" />
                  <span>{SAME_TASK_THREE_APPROACHES.workflow.title}</span>
                </div>
                <p className="text-xs text-[#475569] leading-relaxed">
                  {SAME_TASK_THREE_APPROACHES.workflow.summary}
                </p>
                <p className="text-[11px] text-[#64748B]">
                  <strong>Trade-off:</strong> {SAME_TASK_THREE_APPROACHES.workflow.tradeoff}
                </p>
              </div>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={handleLoadThreeApproachWorkflow}
                rightIcon={<ArrowRight className="h-3 w-3" />}
              >
                Load Into Workflow Studio
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Backend-Provided Workflow Templates */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#EDE9FE] text-[#635BDB]">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <span>Workflow Templates</span>
              <InfoHelp topicId="workflowTemplates" />
              {templatesQuery.data ? (
                <StatusIndicator
                  status="accent"
                  label={`${templatesQuery.data.totalTemplates} built-in`}
                  showDot={false}
                />
              ) : null}
            </CardTitle>
            <CardDescription>
              Ready-to-use starter workflows loaded from the server. Loading a template populates
              the visual canvas without running it.
            </CardDescription>
          </div>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={templatesQuery.isFetching}
            onClick={() => {
              void templatesQuery.refetch();
            }}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh
          </Button>
        </CardHeader>

        <CardContent>
          {templatesQuery.isPending && templates.length === 0 ? (
            <div className="grid gap-4 md:grid-cols-3">
              {Array.from({ length: 3 }).map((_, idx) => (
                <Skeleton key={idx} className="h-56 w-full" />
              ))}
            </div>
          ) : null}

          {templatesQuery.isError && templates.length === 0 ? (
            <FriendlyErrorCard
              error={templatesQuery.error}
              resourceLabel="Workflow templates"
              onRetry={() => {
                void templatesQuery.refetch();
              }}
            />
          ) : null}

          {!templatesQuery.isPending && !templatesQuery.isError && templates.length === 0 ? (
            <EmptyState
              icon={<Sparkles className="h-5 w-5" aria-hidden="true" />}
              title="No workflow templates available"
              description="The backend returned zero starter workflow templates."
            />
          ) : null}

          {templates.length > 0 ? (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {templates.map((tpl) => {
                const summary = summarizeStructure(tpl.definition);
                return (
                  <Card key={tpl.id} variant="elevated" className="flex flex-col justify-between">
                    <CardContent className="p-4 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <h3 className="text-sm font-semibold text-[#1E293B]">{tpl.title}</h3>
                        <div className="flex flex-wrap items-center gap-1">
                          {tpl.recommended === false ? (
                            <StatusIndicator status="neutral" label="Legacy" showDot={false} />
                          ) : null}
                          {tpl.requiresKnowledgeBase ? (
                            <StatusIndicator status="accent" label="Needs KB" showDot={false} />
                          ) : (
                            <StatusIndicator status="completed" label="General" showDot={false} />
                          )}
                        </div>
                      </div>

                      <p className="text-xs text-[#64748B] leading-relaxed">{tpl.description}</p>
                      {tpl.approachExplanation ? (
                        <p className="text-[11px] text-[#475569] leading-relaxed">
                          <span className="font-medium text-[#1E293B]">How it runs:</span>{' '}
                          {tpl.approachExplanation}
                        </p>
                      ) : null}
                      {tpl.expectedOutputSummary ? (
                        <p className="text-[11px] text-[#64748B] leading-relaxed">
                          <span className="font-medium text-[#334155]">Typical output:</span>{' '}
                          {tpl.expectedOutputSummary}
                        </p>
                      ) : null}

                      <div className="flex flex-wrap gap-1.5 text-[11px]">
                        <span className="rounded-md bg-[#F0F2F8] border border-[#E2E8F0] px-2 py-0.5 font-mono text-[#334155]">
                          {tpl.definition.nodes.length} steps
                        </span>
                        <span className="rounded-md bg-[#F0F2F8] border border-[#E2E8F0] px-2 py-0.5 font-mono text-[#334155]">
                          {tpl.definition.edges.length} links
                        </span>
                        {summary.hasCondition ? (
                          <span className="inline-flex items-center gap-1 rounded-md bg-[#EDE9FE] border border-[#DDD6FE] px-2 py-0.5 font-medium text-[#5145CD]">
                            <GitBranch className="h-3 w-3" />
                            Branching
                          </span>
                        ) : null}
                      </div>

                      <div className="space-y-1">
                        <div className="text-[11px] font-medium text-[#334155]">
                          Required Inputs:{' '}
                          <code className="font-mono text-[#0284C7]">
                            {tpl.requiredInputs.length > 0 ? tpl.requiredInputs.join(', ') : 'None'}
                          </code>
                        </div>
                        <div className="flex flex-wrap items-center gap-1 text-[10px]">
                          {tpl.definition.nodes.map((node, i) => (
                            <span key={node.id} className="inline-flex items-center gap-1">
                              <span
                                className={`rounded border px-1.5 py-0.5 ${
                                  WORKFLOW_NODE_TYPE_META[node.type].badgeClass
                                }`}
                              >
                                {node.label || node.id}
                              </span>
                              {i < tpl.definition.nodes.length - 1 ? (
                                <ArrowRight className="h-3 w-3 text-[#64748B]" />
                              ) : null}
                            </span>
                          ))}
                        </div>
                      </div>
                    </CardContent>

                    <div className="px-4 pb-4 pt-1">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="w-full"
                        onClick={() => onUseBackendTemplate(tpl)}
                      >
                        Use Template
                      </Button>
                    </div>
                  </Card>
                );
              })}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Flagship Frontend Example Workflows */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#FFEDD5] text-[#D97706]">
                <Bot className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <span>Example AI Workflows</span>
            </CardTitle>
            <CardDescription>
              Multi-pattern starter demonstrations showing conditional routing and embedded
              multi-agent teams. Validated on the server before running and never auto-executed.
            </CardDescription>
          </div>
        </CardHeader>

        <CardContent>
          <div className="grid gap-4 md:grid-cols-2">
            {FLAGSHIP_DEMO_WORKFLOWS.map((demo) => {
              const summary = summarizeStructure(demo.definition);
              return (
                <Card key={demo.id} variant="elevated" className="flex flex-col justify-between">
                  <CardContent className="p-4 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1">
                        <span className="inline-block rounded-md bg-[#FFEDD5] border border-[#FED7AA] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#9A3412]">
                          {demo.badgeLabel}
                        </span>
                        <h3 className="text-sm font-semibold text-[#1E293B]">{demo.title}</h3>
                      </div>

                      {demo.requiresKnowledgeBase ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#C7D2FE] bg-[#EDE9FE] px-2.5 py-0.5 text-[11px] font-medium text-[#5145CD]">
                          <Database className="h-3 w-3" aria-hidden="true" />
                          Needs KB
                        </span>
                      ) : (
                        <StatusIndicator status="completed" label="General" showDot={false} />
                      )}
                    </div>

                    <p className="text-xs text-[#64748B] leading-relaxed">{demo.summary}</p>

                    <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[11px] text-[#334155]">
                      <span className="font-medium text-[#64748B]">Use case: </span>
                      {demo.useCase}
                    </div>

                    <div className="flex flex-wrap gap-1.5 text-[11px]">
                      <span className="rounded-md bg-[#F0F2F8] border border-[#E2E8F0] px-2 py-0.5 font-mono text-[#334155]">
                        {demo.definition.nodes.length} steps · {demo.definition.edges.length} links
                      </span>
                      {summary.agentCount > 0 ? (
                        <span className="rounded-md bg-[#FFEDD5] border border-[#FED7AA] px-2 py-0.5 font-medium text-[#9A3412]">
                          {summary.agentCount} AI agent
                        </span>
                      ) : null}
                      {summary.teamCount > 0 ? (
                        <span className="rounded-md bg-[#FFE4E6] border border-[#FECDD3] px-2 py-0.5 font-medium text-[#BE123C]">
                          {summary.teamCount} multi-agent team
                        </span>
                      ) : null}
                    </div>
                  </CardContent>

                  <div className="px-4 pb-4 pt-1">
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      className="w-full"
                      onClick={() => onUseDemoWorkflow(demo)}
                    >
                      Load Example Into Studio
                    </Button>
                  </div>
                </Card>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
