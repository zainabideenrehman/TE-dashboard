import { NextRequest, NextResponse } from "next/server";
import { localChatEnabled } from "@/lib/local-chat";
import { activeProposalRun, beginProposalRun, finishProposalRun } from "@/lib/proposal-execution";
import { addVersion, draftFingerprint, preserveCurrentVersion, readProposalHistory, writeProposalHistory } from "@/lib/proposal-history";
import { proposalChecks } from "@/lib/proposal-quality";
import { loadRoutine, ProposalWorkflowError, requireRoutineJob, updateRoutineJob, withRoutineLock } from "@/lib/proposal-routine";
import { safeProposalSegment, writeRoutineFiles } from "@/lib/proposal-storage";
import { parseProposalResult, serializeProposalResult } from "@/lib/proposal-workflow";
import { bindJobSession, sessionForJob, proposalPrompt, readProposalKnowledge, writeWithCli, writingInput, writerError } from "@/lib/proposal-writer";
import { authRequired, validOrigin } from "@/lib/auth";
import { validateProjectSelection } from "@/lib/project-catalog";
import { appendMessage, ensureJobThread, publicInput, publicThread } from "@/lib/proposal-thread";
import { jobContext } from "@/lib/proposal-intake-store";
import { assertFullDescription } from "@/lib/proposal-intake";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
function fail(error: unknown) { return NextResponse.json({ error: error instanceof ProposalWorkflowError ? error.message : writerError(error) }, { status: error instanceof ProposalWorkflowError ? error.status : 400 }); }
function target(routine: unknown, jobFile: unknown) {
  const r = safeProposalSegment(routine), j = safeProposalSegment(jobFile);
  if (!r || !j) throw new ProposalWorkflowError("A valid routine and job are required.");
  return { routine: r, jobFile: j };
}
async function snapshot(routine: string, jobFile: string) {
  const { files, summary } = await loadRoutine(routine);
  const job = requireRoutineJob(summary, jobFile);
  const file = files.find(file => file.file === job.resultFile);
  if (!file) throw new ProposalWorkflowError("Create a proposal before requesting revisions.", 409);
  return { files, summary, job, result: parseProposalResult(file.content) };
}
export async function GET(request: NextRequest) {
  try {
    const { routine, jobFile } = target(request.nextUrl.searchParams.get("routine"), request.nextUrl.searchParams.get("jobFile"));
    const current = await snapshot(routine, jobFile);
    const history = await readProposalHistory(routine, jobFile);
    // Old drafts get a virtual original; a read must not mutate their files.
    preserveCurrentVersion(history, current.result);
    const requestedInput = request.nextUrl.searchParams.get("input");
    if (requestedInput) {
      const input = history.entries.find(entry => entry.id === requestedInput)?.input;
      if (!input) throw new ProposalWorkflowError("This version has no recorded prompt snapshot. Legacy prompts cannot be reconstructed exactly.", 404);
      return NextResponse.json({ input }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const run = activeProposalRun(routine);
    return NextResponse.json({ history: { entries: history.entries.map(entry => ({ ...entry, input: undefined, writing: publicInput(entry.input) })), evidence: history.evidence, lastError: history.lastError, thread: publicThread(ensureJobThread(history, current.files.find(file => file.file === jobFile)!.content, current.result)) }, result: current.result, baseHash: draftFingerprint(current.result), checks: proposalChecks(current.result, history.evidence), active: !!run && (!run.jobFiles || run.jobFiles.has(jobFile)), localExecution: localChatEnabled() }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return fail(error); }
}
export async function POST(request: NextRequest) {
  if (authRequired() && !validOrigin(request)) return NextResponse.json({ error: "Unrecognized request origin." }, { status: 403 });
  if (!localChatEnabled()) return NextResponse.json({ error: "Revision chat requires the private CLI runtime. Hosted MCP drafts remain available unchanged." }, { status: 404 });
  let owned: { routine: string; run: NonNullable<ReturnType<typeof beginProposalRun>> } | undefined;
  let disconnect: (() => void) | undefined;
  let currentJob: string | undefined;
  try {
    const body = await request.json();
    const { routine, jobFile } = target(body?.routine, body?.jobFile);
    currentJob = jobFile;
    if (typeof body.instruction !== "string" || !body.instruction.trim() || body.instruction.length > 6000) throw new ProposalWorkflowError("Enter revision feedback between 1 and 6,000 characters.");
    if (body.model !== "chatgpt" && body.model !== "claude") throw new ProposalWorkflowError("Choose ChatGPT or Claude for this revision.");
    if (typeof body.baseHash !== "string" || !/^[a-f0-9]{64}$/.test(body.baseHash)) throw new ProposalWorkflowError("Reload this proposal before revising it.", 409);
    const run = beginProposalRun(routine);
    if (!run) throw new ProposalWorkflowError("A writer is already active for this routine. Wait or stop it before requesting a revision.", 409);
    owned = { routine, run }; run.jobFiles = new Set([jobFile]);
    disconnect = () => run.controller.abort(); request.signal.addEventListener("abort", disconnect, { once: true }); if (request.signal.aborted) disconnect();
    const start = await withRoutineLock(routine, async () => {
      const current = await snapshot(routine, jobFile);
      if (draftFingerprint(current.result) !== body.baseHash) throw new ProposalWorkflowError("This draft changed in another tab. Reload it before asking for a revision.", 409);
      const history = await readProposalHistory(routine, jobFile);
      if (history.entries.filter(entry => entry.kind === "revision").length >= 100) throw new ProposalWorkflowError("This job has reached 100 AI revisions. Your saved versions are intact; no new generation was started.");
      preserveCurrentVersion(history, current.result); history.lastError = undefined;
      await writeProposalHistory(routine, jobFile, history);
      return { ...current, history };
    });
    const brief = start.files.find(file => file.file === jobFile)!;
    const context = await jobContext(brief.content, start.job.recordId, start.summary.profile, start.job.record?.fields);
    assertFullDescription(context.intake);
    const projectSelection = validateProjectSelection(body.projectSelection ?? start.job.projectSelection);
    const knowledge = await readProposalKnowledge(`${context.content}\n\n## Additional Notes\n${body.instruction}`, start.summary.profile, projectSelection, "revision");
    const compatible = sessionForJob(start.history.session, context.content, knowledge.evidence.fingerprint);
    const previousSession = compatible?.model === body.model ? compatible : undefined;
    const reuseKnowledge = !!previousSession?.cliSessionId && previousSession.model === body.model && !!knowledge.evidence.fingerprint && previousSession.knowledgeFingerprint === knowledge.evidence.fingerprint;
    const prompt = proposalPrompt(start.summary.profile, context.content, knowledge, { instruction: body.instruction.trim(), current: start.result, reuseKnowledge });
    const input = writingInput(start.summary.profile, "revision", prompt, knowledge, body.model, previousSession);
    const { output, session } = await writeWithCli({ model: body.model, title: start.job.title, prompt, signal: run.controller.signal, session: previousSession });
    session.knowledgeFingerprint = knowledge.evidence.fingerprint;
    bindJobSession(session, context.content);
    const result = parseProposalResult(output);
    if (!result.proposal.trim() && !result.researchNotes.trim()) throw Error("The writer returned no proposal or review notes. The previous draft has been kept.");
    return await withRoutineLock(routine, async () => {
      const current = await snapshot(routine, jobFile);
      const history = await readProposalHistory(routine, jobFile);
      preserveCurrentVersion(history, current.result);
      const applied = draftFingerprint(current.result) === body.baseHash;
      const entry = addVersion(history, result, "revision", { instruction: body.instruction.trim(), applied, evidence: knowledge.evidence, input });
      session.lastInputId = entry.id;
      const thread = ensureJobThread(history, brief.content, start.result);
      appendMessage(thread, { role: "user", stage: "revision", content: body.instruction.trim() });
      appendMessage(thread, { role: "assistant", stage: "revision", content: serializeProposalResult(result), versionId: entry.id, notes: applied ? undefined : "Suggested version only: concurrent human edits were preserved.", writing: publicInput(input) });
      history.session = session; history.lastError = undefined;
      if (applied) history.evidence = knowledge.evidence;
      await writeProposalHistory(routine, jobFile, history);
      if (applied) {
        await writeRoutineFiles(routine, [{ name: current.job.resultFile, content: serializeProposalResult(result) }]);
        await updateRoutineJob(routine, current.files, jobFile, { status: "draft", hasResult: true, error: undefined, updatedAt: new Date().toISOString(), projectSelection });
      }
      return NextResponse.json({ applied, revision: entry, result: applied ? result : current.result, baseHash: draftFingerprint(applied ? result : current.result), message: applied ? "Revision saved. Review it before submitting; previous versions are preserved." : "Your draft changed while AI was writing. The suggested revision is saved in history; your edits were not overwritten." });
    });
  } catch (error) {
    if (owned && currentJob) await withRoutineLock(owned.routine, async () => {
      const current = await snapshot(owned!.routine, currentJob!);
      const history = await readProposalHistory(owned!.routine, current.job.jobFile);
      history.lastError = error instanceof ProposalWorkflowError ? error.message : writerError(error);
      await writeProposalHistory(owned!.routine, current.job.jobFile, history);
    }).catch(() => undefined);
    return fail(error);
  } finally {
    if (disconnect) request.signal.removeEventListener("abort", disconnect);
    if (owned) finishProposalRun(owned.routine, owned.run);
  }
}
