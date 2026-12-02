import type { ProposalHistory } from "./proposal-history";
import { serializeProposalResult, type ProposalResult } from "./proposal-workflow";
import type { JobMessage, JobThread, WritingInput } from "./writing-config";
import { createHash } from "node:crypto";

export function publicInput(input?: WritingInput) {
  if (!input) return undefined;
  return { configRevision: input.configRevision, profile: input.profile, stage: input.stage, createdAt: input.createdAt, sources: input.sources, skillIds: input.skillIds, writer: input.writer, context: input.context };
}
export function publicThread(thread?: JobThread): JobThread {
  return { ...thread, messages: (thread?.messages || []).map(message => ({ ...message, input: undefined, contentHash: messageHash(message.content) })) };
}
export const messageHash = (content: string) => createHash("sha256").update(content).digest("hex");
export function appendMessage(thread: JobThread, value: Omit<JobMessage, "id" | "createdAt">) {
  if (thread.messages.length >= 200) throw Error("This job has reached the 200-message thread limit. Existing conversation and drafts are intact.");
  if (value.content.length > 160_000 || (value.notes?.length || 0) > 160_000) throw Error("The message exceeds the saved thread limit.");
  const message: JobMessage = { ...value, id: crypto.randomUUID(), createdAt: new Date().toISOString() };
  thread.messages.push(message);
  return message;
}
export function ensureJobThread(history: ProposalHistory, brief: string, result?: ProposalResult) {
  history.thread ||= { messages: [] };
  if (!history.thread.messages.length) {
    appendMessage(history.thread, { role: "user", stage: "proposal", content: brief });
    if (result) appendMessage(history.thread, { role: "assistant", stage: "proposal", content: serializeProposalResult(result) });
  }
  return history.thread;
}
export function parseMessageDraft(output: string) {
  const match = output.replace(/\r\n/g, "\n").match(/^## Message\s*\n([\s\S]*?)(?:\n## Internal notes\s*\n([\s\S]*))?$/im);
  if (!match?.[1]?.trim()) throw Error("The writer returned no separated message draft. Existing proposal and conversation are intact.");
  return { content: match[1].trim(), notes: match[2]?.trim() || "" };
}
