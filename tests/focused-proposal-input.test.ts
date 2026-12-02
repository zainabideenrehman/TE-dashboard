import test from "node:test";
import assert from "node:assert/strict";
import { focusedJobContext, proposalPrompt, sessionForJob, bindJobSession, writingInput } from "../lib/proposal-writer";
import { effectiveJobBrief } from "../lib/proposal-intake";
import { focusedCommonPrompt } from "../lib/writing-config";
import type { KnowledgePack } from "../lib/proposal-knowledge";
import type { WriterSession } from "../lib/proposal-history";

const intake = {
  description: ("Broad full-stack hiring role.\n## Responsibilities\nBuild React interfaces and maintain Python services.\n" + "Complete listing detail remains important. ".repeat(400)).trim(),
  screeningQuestions: "Which delivered project is relevant?", screeningStatus: "provided" as const,
  ownerNotes: "Do not promise a timeline.",
};
const brief = effectiveJobBrief("# Full-stack role\n## Job URL\nhttps://www.upwork.com/jobs/~synthetic\n## Budget Max\n25\n## Sync Status\nSYNC_BOOKKEEPING_SENTINEL\n## Total Fit Score (100)\n51\n## Job Description\nOLD_DESCRIPTION_SENTINEL", intake);
function pack(): KnowledgePack {
  return { content: "SELECTED_PUBLIC_SUMMARY", files: ["project-summary/catalog:synthetic@2"], evidence: { catalogCount: 44, characters: 23, files: [], studies: [], warnings: [], omittedFiles: [], wordLimit: 350, fingerprint: "current-proof-fingerprint" }, writing: { configRevision: 3, stage: "proposal", commonPrompt: focusedCommonPrompt, profilePrompt: "ZAIN_SPECIFIC_NOTE", profileBio: "ZAIN_APPROVED_FACT", voice: "direct", skillIds: [] } };
}

test("focused input preserves the full canonical description and puts the job before instructions and proof", () => {
  assert.deepEqual(focusedJobContext(brief).description, intake.description);
  const input = proposalPrompt("ZAIN", brief, pack());
  assert.ok(input.indexOf("Broad full-stack hiring role") < input.indexOf("1. Proposal writing guidance"));
  assert.ok(input.indexOf("Broad full-stack hiring role") < input.indexOf("SELECTED_PUBLIC_SUMMARY"));
  assert.ok(input.includes(JSON.stringify(intake.description)));
  assert.match(input, /Which delivered project is relevant/);
  assert.match(input, /ZAIN_APPROVED_FACT/); assert.match(input, /ZAIN_SPECIFIC_NOTE/);
  assert.doesNotMatch(input, /SYNC_BOOKKEEPING_SENTINEL|OLD_DESCRIPTION_SENTINEL|Total Fit Score|\.claude\/commands|_reference\//);
  assert.doesNotMatch(input, /Selection manifest|catalogCount/);
  assert.match(input, /No browsing or external tools/);
});

test("initial requests include only the current action and empty profile facts do not invite fabricated claims", () => {
  const knowledge = pack(); knowledge.writing!.profileBio = ""; knowledge.writing!.profilePrompt = "";
  const input = proposalPrompt("HASSAN", brief, knowledge);
  assert.match(input, /Submitting profile: HASSAN/);
  assert.match(input, /No personal facts supplied/);
  assert.doesNotMatch(input, /ZAIN_APPROVED_FACT|ZAIN_SPECIFIC_NOTE|Client reply prompt|Follow-up prompt|Loom|lead magnet/);
  assert.equal((input.match(/1\. Proposal writing guidance/g) || []).length, 1);
  assert.equal((input.match(/2\. Selected profile/g) || []).length, 1);
  assert.equal((input.match(/3\. Selected project summaries/g) || []).length, 1);
});

test("current prompt snapshots record the writer and whether earlier CLI context was retained", () => {
  const knowledge = pack();
  const first = writingInput("ZAIN", "proposal", "EXACT_SENT_CONTENT", knowledge, "chatgpt");
  assert.equal(first.prompt, "User: EXACT_SENT_CONTENT\n\nAssistant:");
  assert.equal(first.context?.mode, "fresh"); assert.equal(first.writer, "chatgpt");
  assert.deepEqual(first.skillIds, []);
  const session: WriterSession = { model: "chatgpt", conversationId: "synthetic", cliSessionId: "private-cli-id", knowledgeFingerprint: knowledge.evidence.fingerprint, lastInputId: "previous-version" };
  bindJobSession(session, brief);
  assert.equal(sessionForJob(session, brief, knowledge.evidence.fingerprint), session);
  const next = writingInput("ZAIN", "revision", "REVISION", knowledge, "chatgpt", session);
  assert.deepEqual(next.context, { mode: "resumed", cliContextRetained: true, previousInputId: "previous-version" });
  assert.equal(sessionForJob(session, brief, "changed-proof"), undefined);
  assert.equal(sessionForJob(session, brief + "changed", knowledge.evidence.fingerprint), undefined);
  assert.equal(sessionForJob({ ...session, promptPolicy: undefined }, brief, knowledge.evidence.fingerprint), undefined, "Legacy large-context sessions are not resumed");
});
