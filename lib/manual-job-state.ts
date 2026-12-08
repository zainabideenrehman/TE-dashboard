import "server-only";
import type { UpworkKnowledgeRecord } from "./domain";
import { isManualJobId, manualRoutinePrefix } from "./manual-job";
import { readStateFile, WritingConflict } from "./writing-settings";

export const manualJobStateFile = "manual-job.json";
export type ManualJobState = { record: UpworkKnowledgeRecord; cleanup?: string };

export async function readManualJobState(): Promise<ManualJobState | undefined> {
  const file = await readStateFile(manualJobStateFile);
  if (!file.value) return;
  const state = JSON.parse(file.value) as ManualJobState;
  manualRoutinePrefix(state.record.recordId);
  if (state.cleanup) manualRoutinePrefix(state.cleanup);
  return state;
}

export async function requireCurrentManualJob(recordId: string) {
  const state = await readManualJobState();
  if (!state || state.record.recordId !== recordId) throw new WritingConflict("This manual job was replaced. Refresh Apply Jobs to open the current manual job.");
  return state.record;
}

export async function assertCurrentManualJob(recordId: string) {
  if (isManualJobId(recordId)) await requireCurrentManualJob(recordId);
}
