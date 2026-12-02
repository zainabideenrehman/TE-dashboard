import { NextRequest, NextResponse } from "next/server";
import { authorized, authRequired, dashboardOrigin, validOrigin } from "@/lib/auth";
import { localChatEnabled } from "@/lib/local-chat";
import { activeProposalRun, beginProposalRun, finishProposalRun } from "@/lib/proposal-execution";
import { draftFingerprint, readProposalHistory, writeProposalHistory } from "@/lib/proposal-history";
import { loadRoutine, ProposalWorkflowError, requireRoutineJob, updateRoutineJob, withRoutineLock } from "@/lib/proposal-routine";
import { safeProposalSegment } from "@/lib/proposal-storage";
import { appendMessage, ensureJobThread, messageHash, parseMessageDraft, publicInput, publicThread } from "@/lib/proposal-thread";
import { parseProposalResult } from "@/lib/proposal-workflow";
import { bindJobSession, sessionForJob, clientMessagePrompt, readProposalKnowledge, writeWithCli, writingInput, writerError } from "@/lib/proposal-writer";
import { validateProjectSelection } from "@/lib/project-catalog";
import { jobContext } from "@/lib/proposal-intake-store";
import { assertFullDescription } from "@/lib/proposal-intake";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const fail = (error: unknown) => NextResponse.json({ error: writerError(error) }, { status: error instanceof ProposalWorkflowError ? error.status : 400, headers });
function target(routine: unknown, jobFile: unknown) {
  const r = safeProposalSegment(routine), j = safeProposalSegment(jobFile);
  if (!r || !j) throw new ProposalWorkflowError("Select one valid job and routine.");
  return { routine: r, jobFile: j };
}
async function current(routine: string, jobFile: string) {
  const { files, summary } = await loadRoutine(routine), job = requireRoutineJob(summary, jobFile);
  const saved = files.find(file => file.file === job.resultFile);
  if (!saved) throw new ProposalWorkflowError("Create and save a proposal before using this job's conversation.", 409);
  const result = parseProposalResult(saved.content), brief = files.find(file => file.file === jobFile)!.content;
  const history = await readProposalHistory(routine, jobFile), thread = ensureJobThread(history, brief, result);
  return { files, summary, job, result, brief, history, thread };
}
export async function GET(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: "Please sign in." }, { status: 401, headers });
  try {
    dashboardOrigin(request);
    const { routine, jobFile } = target(request.nextUrl.searchParams.get("routine"), request.nextUrl.searchParams.get("jobFile"));
    const data = await current(routine, jobFile), inputId = request.nextUrl.searchParams.get("input");
    if (inputId) {
      const input = data.thread.messages.find(message => message.id === inputId)?.input;
      if (!input) throw new ProposalWorkflowError("No recorded input exists for this message.", 404);
      return NextResponse.json({ input }, { headers });
    }
    return NextResponse.json({ thread: publicThread(data.thread), active: !!activeProposalRun(routine), localExecution: localChatEnabled() }, { headers });
  } catch (error) { return fail(error); }
}
export async function POST(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: "Please sign in." }, { status: 401, headers });
  if (authRequired() && !validOrigin(request)) return NextResponse.json({ error: "Same-origin request required." }, { status: 403, headers });
  let owned: { routine: string; run: NonNullable<ReturnType<typeof beginProposalRun>> } | undefined;
  let disconnect: (() => void) | undefined;
  let jobTarget: string | undefined;
  try {
    dashboardOrigin(request);
    const raw = await request.text();
    if (raw.length > 40_000) throw Error("Job conversation request is too large.");
    const body = JSON.parse(raw), { routine, jobFile } = target(body.routine, body.jobFile); jobTarget = jobFile;
    if (body.action === "client-message" || body.action === "submitted" || body.action === "edit-draft") {
      return await withRoutineLock(routine, async () => {
        if (activeProposalRun(routine)) throw new ProposalWorkflowError("Wait for the active writer before changing the conversation.", 409);
        const data = await current(routine, jobFile);
        if (body.action === "client-message") {
          if (typeof body.content !== "string" || !body.content.trim() || body.content.length > 20_000) throw Error("Paste a client message between 1 and 20,000 characters.");
          appendMessage(data.thread, { role: "client", stage: "reply", content: body.content.trim() });
        } else if (body.action === "edit-draft") {
          const message = data.thread.messages.find(message => message.id === body.messageId && message.role === "assistant" && ["reply", "followup"].includes(message.stage));
          if (!message) throw new ProposalWorkflowError("Select a message draft in this job's thread.", 404);
          if (body.baseHash !== messageHash(message.content)) throw new ProposalWorkflowError("This message draft changed in another tab. Reload before saving.", 409);
          if (typeof body.content !== "string" || !body.content.trim() || body.content.length > 20_000) throw Error("Message draft must contain 1 to 20,000 characters.");
          if ((message.edits?.length || 0) >= 50) throw Error("This message has reached 50 saved edits. Prior text remains available.");
          message.edits ||= []; message.edits.push({ content: message.content, createdAt: new Date().toISOString() }); message.content = body.content.trim();
        } else {
          if (body.confirmed !== true) throw Error("Explicitly confirm that this proposal was already submitted outside this dashboard.");
          data.thread.submittedAt ||= new Date().toISOString();
          await updateRoutineJob(routine, data.files, jobFile, { submittedAt: data.thread.submittedAt });
        }
        await writeProposalHistory(routine, jobFile, data.history);
        return NextResponse.json({ thread: publicThread(data.thread), message: body.action === "submitted" ? "Recorded as submitted externally. No Upwork action was taken." : body.action === "edit-draft" ? "Message draft saved. Nothing was sent." : "Client message saved to this job/profile only." }, { headers });
      });
    }
    if (body.action !== "generate" || !["reply", "followup"].includes(body.stage) || !["chatgpt", "claude"].includes(body.model)) throw Error("Choose a client reply or follow-up and a valid writer.");
    if (!localChatEnabled()) throw new ProposalWorkflowError("Message generation requires the private CLI runtime. Existing hosted MCP drafts are unchanged.", 404);
    if (body.instruction !== undefined && (typeof body.instruction !== "string" || body.instruction.length > 6000)) throw Error("Message instructions must be at most 6,000 characters.");
    const run = beginProposalRun(routine);
    if (!run) throw new ProposalWorkflowError("A writer is already active for this routine.", 409);
    owned = { routine, run }; run.jobFiles = new Set([jobFile]);
    disconnect = () => run.controller.abort(); request.signal.addEventListener("abort", disconnect, { once: true }); if (request.signal.aborted) disconnect();
    const start = await withRoutineLock(routine, async () => {
      const data = await current(routine, jobFile);
      if (body.stage === "reply" && !data.thread.messages.some(message => message.role === "client")) throw new ProposalWorkflowError("Paste the actual client message first. A response will not be invented.", 409);
      if (data.thread.messages.length > 197) throw Error("This job conversation is full. Existing messages are intact.");
      appendMessage(data.thread, { role: "user", stage: body.stage, content: body.instruction?.trim() || (body.stage === "reply" ? "Draft a reply to the latest client message." : "Draft a follow-up for this job.") });
      data.thread.lastError = undefined;
      await writeProposalHistory(routine, jobFile, data.history);
      return data;
    });
    const selection = validateProjectSelection(body.projectSelection ?? start.job.projectSelection);
    const context = await jobContext(start.brief, start.job.recordId, start.summary.profile, start.job.record?.fields);
    assertFullDescription(context.intake);
    const knowledge = await readProposalKnowledge(`${context.content}\n\n## Additional Notes\n${body.instruction || ""}`, start.summary.profile, selection, body.stage);
    const prompt = clientMessagePrompt(start.summary.profile, context.content, start.result, knowledge, start.thread.messages, body.instruction || "", body.stage);
    const compatible = sessionForJob(start.history.session, context.content, knowledge.evidence.fingerprint);
    const previousSession = compatible?.model === body.model ? compatible : undefined;
    const input = writingInput(start.summary.profile, body.stage, prompt, knowledge, body.model, previousSession);
    const { output, session } = await writeWithCli({ model: body.model, title: start.job.title, prompt, signal: run.controller.signal, session: previousSession });
    session.knowledgeFingerprint = knowledge.evidence.fingerprint;
    bindJobSession(session, context.content);
    const draft = parseMessageDraft(output);
    return await withRoutineLock(routine, async () => {
      const latest = await current(routine, jobFile);
      const changed = draftFingerprint(start.result) !== draftFingerprint(latest.result);
      const message = appendMessage(latest.thread, { role: "assistant", stage: body.stage, ...draft, notes: [draft.notes, changed ? "The proposal changed while this message was being written. Review the draft against the current proposal." : ""].filter(Boolean).join("\n"), input, writing: publicInput(input) });
      session.lastInputId = message.id;
      latest.thread.lastError = undefined; latest.history.session = session;
      await writeProposalHistory(routine, jobFile, latest.history);
      return NextResponse.json({ message: { ...message, input: undefined }, thread: publicThread(latest.thread), draftOnly: true }, { headers });
    });
  } catch (error) {
    if (owned && jobTarget) await withRoutineLock(owned.routine, async () => {
      const data = await current(owned!.routine, jobTarget!); data.thread.lastError = writerError(error); await writeProposalHistory(owned!.routine, jobTarget!, data.history);
    }).catch(() => undefined);
    return fail(error);
  } finally {
    if (disconnect) request.signal.removeEventListener("abort", disconnect);
    if (owned) finishProposalRun(owned.routine, owned.run);
  }
}
