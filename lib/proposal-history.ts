import { createHash } from "node:crypto";
import { readRoutineFile, writeRoutineFiles } from "./proposal-storage";
import type { ProposalEvidence } from "./proposal-knowledge";
import type { ProposalResult } from "./proposal-workflow";
import type { JobThread, WritingInput } from "./writing-config";

export type WriterSession = { model: "chatgpt" | "claude"; conversationId: string; cliSessionId: string | null; knowledgeFingerprint?: string; briefFingerprint?: string; materialPolicy?: "external-catalog"; promptPolicy?: "focused-v1"; lastInputId?: string };
export type ProposalVersion = { id: string; createdAt: string; kind: "original" | "generated" | "manual" | "revision"; instruction?: string; result: ProposalResult; applied: boolean; evidence?: ProposalEvidence; input?: WritingInput };
export type ProposalHistory = { version: 1; entries: ProposalVersion[]; evidence?: ProposalEvidence; session?: WriterSession; lastError?: string; thread?: JobThread };
export function draftFingerprint(result: ProposalResult) { return createHash("sha256").update(JSON.stringify([result.proposal, result.screeningAnswers, result.researchNotes])).digest("hex"); }
function journalName(jobFile: string) { return `history-${createHash("sha256").update(jobFile).digest("hex").slice(0, 32)}.json`; }
export async function readProposalHistory(routine: string, jobFile: string): Promise<ProposalHistory> {
  const content = await readRoutineFile(routine, journalName(jobFile));
  if (!content) return { version: 1, entries: [] };
  const history = JSON.parse(content) as ProposalHistory;
  if (history.version !== 1 || !Array.isArray(history.entries) || history.entries.some(entry => !entry.id || typeof entry.result?.proposal !== "string" || typeof entry.result?.screeningAnswers !== "string" || typeof entry.result?.researchNotes !== "string")) throw Error("The proposal version journal is unreadable. Existing drafts have been preserved.");
  return history;
}
export async function writeProposalHistory(routine: string, jobFile: string, history: ProposalHistory) {
  await writeRoutineFiles(routine, [{ name: journalName(jobFile), content: JSON.stringify(history) }]);
}
export function addVersion(history: ProposalHistory, result: ProposalResult, kind: ProposalVersion["kind"], options: Partial<Pick<ProposalVersion, "instruction" | "applied" | "evidence" | "input">> = {}) {
  const entry: ProposalVersion = { id: crypto.randomUUID(), createdAt: new Date().toISOString(), kind, result, applied: true, ...options };
  history.entries.push(entry);
  return entry;
}
export function preserveCurrentVersion(history: ProposalHistory, result: ProposalResult) {
  const last = [...history.entries].reverse().find(entry => entry.applied);
  if (!last || draftFingerprint(last.result) !== draftFingerprint(result)) addVersion(history, result, last ? "manual" : "original");
}
