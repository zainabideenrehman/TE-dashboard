import type { UpworkKnowledgeRecord } from "./domain";

// Manual work has its own identity even if the same URL later arrives in Sheets.
export const isManualJobId = (value: string) => value.startsWith("manual-job:");
export const isManualJob = (record: UpworkKnowledgeRecord) => isManualJobId(record.recordId);

export function manualRoutinePrefix(recordId: string) {
  const id = recordId.match(/^manual-job:([a-f0-9-]{36})$/)?.[1];
  if (!id) throw Error("Invalid manual job identifier.");
  return `manual-${id}_`;
}
