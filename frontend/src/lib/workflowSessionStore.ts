import type { WorkflowDefinitionSchema } from '../types/api';

export interface WorkflowSessionSnapshot {
  runId: string;
  submittedAt: string;
  definition: WorkflowDefinitionSchema;
  inputSummary: {
    keys: string[];
    totalCharacters: number;
    values: Record<string, unknown>;
  };
}

const MAX_SESSION_SNAPSHOTS = 40;
const snapshotMap = new Map<string, WorkflowSessionSnapshot>();

export function saveWorkflowSessionSnapshot(
  runId: string,
  definition: WorkflowDefinitionSchema,
  inputs: Record<string, unknown>,
): void {
  if (!runId) return;
  let serializedLen = 0;
  try {
    serializedLen = JSON.stringify(inputs).length;
  } catch {
    serializedLen = 0;
  }

  // Delete first so insertion order moves key to the end (bounded LRU cap)
  snapshotMap.delete(runId);
  snapshotMap.set(runId, {
    runId,
    submittedAt: new Date().toISOString(),
    definition: structuredClone(definition),
    inputSummary: {
      keys: Object.keys(inputs),
      totalCharacters: serializedLen,
      values: structuredClone(inputs),
    },
  });

  while (snapshotMap.size > MAX_SESSION_SNAPSHOTS) {
    const oldestKey = snapshotMap.keys().next().value;
    if (oldestKey) {
      snapshotMap.delete(oldestKey);
    } else {
      break;
    }
  }
}

export function getWorkflowSessionSnapshot(
  runId: string | undefined,
): WorkflowSessionSnapshot | null {
  if (!runId) return null;
  return snapshotMap.get(runId) ?? null;
}

export function clearWorkflowSessionSnapshots(): void {
  snapshotMap.clear();
}
