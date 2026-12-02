import { NextRequest, NextResponse } from "next/server";
import { ensureChatDirectory, localChatEnabled } from "@/lib/local-chat";
import { safeProposalSegment, writeRoutineFiles } from "@/lib/proposal-storage";
import { loadRoutine, ProposalWorkflowError, requireRoutineJob, updateRoutineJob, withRoutineLock } from "@/lib/proposal-routine";
import { parseProposalResult } from "@/lib/proposal-workflow";
import { activeProposalRun, beginProposalRun, finishProposalRun } from "@/lib/proposal-execution";
import { bindJobSession, proposalPrompt, readProposalKnowledge, writeWithCli, writingInput, writerError as errorText } from "@/lib/proposal-writer";
import { addVersion, readProposalHistory, writeProposalHistory } from "@/lib/proposal-history";
import { validateProjectSelection } from "@/lib/project-catalog";
import { appendMessage, ensureJobThread, publicInput } from "@/lib/proposal-thread";
import { serializeProposalResult } from "@/lib/proposal-workflow";
import { jobContext } from "@/lib/proposal-intake-store";
import { assertFullDescription } from "@/lib/proposal-intake";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!localChatEnabled()) return NextResponse.json({ error: "Local CLI proposal runs are disabled on hosted deployments." }, { status: 404 });
  let owned: { routine: string; run: NonNullable<ReturnType<typeof beginProposalRun>> } | undefined;
  let disconnect: (() => void) | undefined;
  try {
    const body = await request.json(); const routine = safeProposalSegment(body?.routine); const model = body?.model === "claude" ? "claude" : body?.model === "chatgpt" ? "chatgpt" : undefined;
    if (!routine || !model) return NextResponse.json({ error: "A valid routine and local model are required." }, { status: 400 });
    const jobFile = body.jobFile === undefined ? undefined : safeProposalSegment(body.jobFile);
    if (body.jobFile !== undefined && !jobFile) throw new ProposalWorkflowError("A valid job file is required.");
    const run = beginProposalRun(routine);
    if (!run) throw new ProposalWorkflowError("This routine is already running. Review its job statuses before retrying.", 409, routine);
    owned = { routine, run };
    const controller = run.controller;
    disconnect = () => controller.abort();
    request.signal.addEventListener("abort", disconnect, { once: true });
    if (request.signal.aborted) controller.abort();
    const { summary } = await loadRoutine(routine);
    if (jobFile) requireRoutineJob(summary, jobFile);
    if (body.projectSelection !== undefined) {
      if (!jobFile) throw new ProposalWorkflowError("Project choices must identify one job, not an entire routine.");
      const projectSelection = validateProjectSelection(body.projectSelection);
      const target = requireRoutineJob(summary, jobFile);
      if (target.hasResult) throw new ProposalWorkflowError("Use revision chat to change projects for an existing draft.", 409);
      await withRoutineLock(routine, async () => { const current = await loadRoutine(routine); await updateRoutineJob(routine, current.files, jobFile, { projectSelection }); });
      target.projectSelection = projectSelection;
    }
    const selected = summary.jobs.filter(job => !jobFile || job.jobFile === jobFile);
    if (!selected.length) throw new ProposalWorkflowError("The routine has no job briefs.");
    const runId = crypto.randomUUID();
    const pending = selected.filter(job => !job.hasResult && job.status !== "reviewed");
    run.jobFiles = new Set(pending.map(job => job.jobFile));
    for (const job of pending) await withRoutineLock(routine, async () => {
      const latest = await loadRoutine(routine);
      const current = requireRoutineJob(latest.summary, job.jobFile);
      if (!current.hasResult) await updateRoutineJob(routine, latest.files, job.jobFile, { status: "queued", error: undefined, runId, updatedAt: new Date().toISOString() });
    });
    const results: string[] = [];
    let failed = 0;
    for (const job of pending) {
      try {
        const brief = await withRoutineLock(routine, async () => {
          const latest = await loadRoutine(routine);
          const current = requireRoutineJob(latest.summary, job.jobFile);
          if (current.hasResult || current.status === "reviewed") return undefined;
          const now = new Date().toISOString();
          await updateRoutineJob(routine, latest.files, job.jobFile, { status: "running", attempts: (current.attempts || 0) + 1, lastAttemptAt: now, updatedAt: now, error: undefined, runId });
          return latest.files.find(file => file.file === job.jobFile)!;
        });
        if (!brief) continue;
        if (controller.signal.aborted) throw Error("Proposal run cancelled.");
        await ensureChatDirectory();
        const context = await jobContext(brief.content, job.recordId, summary.profile, job.record?.fields);
        assertFullDescription(context.intake);
        const knowledge = await readProposalKnowledge(context.content, summary.profile, job.projectSelection);
        const prompt = proposalPrompt(summary.profile, context.content, knowledge);
        const input = writingInput(summary.profile, "proposal", prompt, knowledge, model);
        const { output, session } = await writeWithCli({ model, title: job.title, prompt, signal: controller.signal });
        session.knowledgeFingerprint = knowledge.evidence.fingerprint;
        bindJobSession(session, context.content);
        const sections = parseProposalResult(output);
        if (!sections.proposal.trim() && !sections.researchNotes.trim()) throw Error("The writer returned neither a cover letter nor review notes. Review the job requirements and evidence before retrying.");
        await withRoutineLock(routine, async () => {
          const latest = await loadRoutine(routine);
          const current = requireRoutineJob(latest.summary, job.jobFile);
          // A person or MCP can save while generation is in flight.
          if (current.hasResult || current.status === "reviewed") return;
          const history = await readProposalHistory(routine, job.jobFile);
          history.evidence = knowledge.evidence; history.session = session;
          const version = addVersion(history, sections, "generated", { evidence: knowledge.evidence, input });
          session.lastInputId = version.id;
          appendMessage(ensureJobThread(history, context.content), { role: "assistant", stage: "proposal", content: serializeProposalResult(sections), versionId: version.id, writing: publicInput(input) });
          await writeProposalHistory(routine, job.jobFile, history);
          await writeRoutineFiles(routine, [{ name: current.resultFile, content: output }]);
          await updateRoutineJob(routine, latest.files, job.jobFile, { status: "draft", hasResult: true, error: undefined, retryable: false, completedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
          results.push(current.resultFile);
        });
      } catch (error) {
        failed++;
        await withRoutineLock(routine, async () => {
          const latest = await loadRoutine(routine);
          const current = requireRoutineJob(latest.summary, job.jobFile);
          if (!current.hasResult) await updateRoutineJob(routine, latest.files, job.jobFile, { status: "failed", error: errorText(error), retryable: true, failedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
        });
      }
    }
    return NextResponse.json({ routine, model, results, count: results.length, failed, status: controller.signal.aborted ? "cancelled" : failed ? (results.length ? "partial" : "failed") : results.length ? "drafted" : "unchanged" });
  } catch (error) {
    // Failures before the per-job loop must not leave a saved brief pretending
    // to be queued forever. Do not change unrelated jobs or existing drafts.
    if (owned?.run.jobFiles) {
      for (const jobFile of owned.run.jobFiles) await markUnfinished(owned.routine, jobFile, errorText(error)).catch(() => undefined);
    }
    return NextResponse.json({ error: errorText(error) }, { status: error instanceof ProposalWorkflowError ? error.status : 400 });
  } finally {
    if (disconnect) request.signal.removeEventListener("abort", disconnect);
    if (owned) finishProposalRun(owned.routine, owned.run);
  }
}

async function markUnfinished(routine: string, jobFile: string | undefined, error: string) {
  return withRoutineLock(routine, async () => {
    const initial = await loadRoutine(routine);
    if (jobFile) requireRoutineJob(initial.summary, jobFile);
    let changed = 0;
    for (const job of initial.summary.jobs.filter(job => !jobFile || job.jobFile === jobFile)) {
      const latest = await loadRoutine(routine);
      const current = requireRoutineJob(latest.summary, job.jobFile);
      if (current.hasResult || !["queued", "running"].includes(current.status)) continue;
      const now = new Date().toISOString();
      await updateRoutineJob(routine, latest.files, job.jobFile, { status: "failed", error, retryable: true, failedAt: now, updatedAt: now });
      changed++;
    }
    return changed;
  });
}

// A failed HTTP response does not prove that the process failed. Reconcile only
// when there is no live writer; a retry must never duplicate an active run.
export async function PATCH(request: NextRequest) {
  if (!localChatEnabled()) return NextResponse.json({ error: "Local CLI proposal runs are disabled on hosted deployments." }, { status: 404 });
  let owned: { routine: string; run: NonNullable<ReturnType<typeof beginProposalRun>> } | undefined;
  try {
    const body = await request.json();
    const routine = safeProposalSegment(body?.routine);
    const jobFile = body?.jobFile === undefined ? undefined : safeProposalSegment(body.jobFile);
    if (!routine || (body.jobFile !== undefined && !jobFile)) throw new ProposalWorkflowError("A valid routine and job file are required.");
    const run = beginProposalRun(routine);
    if (!run) throw new ProposalWorkflowError("A local writer is still active. Its work has not been cancelled or restarted.", 409);
    owned = { routine, run };
    const changed = await markUnfinished(routine, jobFile, "The local writer did not start or was interrupted. No writer is active. Retry this job; saved drafts are kept.");
    return NextResponse.json({ routine, changed, active: false });
  } catch (error) { return NextResponse.json({ error: errorText(error) }, { status: error instanceof ProposalWorkflowError ? error.status : 400 }); }
  finally { if (owned) finishProposalRun(owned.routine, owned.run); }
}

export async function DELETE(request: NextRequest) {
  if (!localChatEnabled()) return NextResponse.json({ error: "Local CLI proposal runs are disabled on hosted deployments." }, { status: 404 });
  let owned: { routine: string; run: NonNullable<ReturnType<typeof beginProposalRun>> } | undefined;
  try {
    const body = await request.json();
    const routine = safeProposalSegment(body?.routine);
    const jobFile = body?.jobFile === undefined ? undefined : safeProposalSegment(body.jobFile);
    if (!routine || (body.jobFile !== undefined && !jobFile)) throw new ProposalWorkflowError("A valid routine and job file are required.");
    const { summary } = await loadRoutine(routine);
    if (jobFile) requireRoutineJob(summary, jobFile);
    const run = activeProposalRun(routine);
    if (run) {
      if (jobFile) throw new ProposalWorkflowError("This routine is active. Use Stop drafting to stop its writer and remaining queued jobs.", 409);
      run.controller.abort();
      return NextResponse.json({ stopped: true, routine });
    }
    const reservation = beginProposalRun(routine);
    if (!reservation) throw new ProposalWorkflowError("A local writer is active. Use Stop drafting instead.", 409);
    owned = { routine, run: reservation };
    const changed = await markUnfinished(routine, jobFile, "Drafting cancelled. No writer is active. You can retry this job; saved drafts are kept.");
    return NextResponse.json({ stopped: false, cancelled: changed, routine });
  } catch (error) { return NextResponse.json({ error: errorText(error) }, { status: error instanceof ProposalWorkflowError ? error.status : 400 }); }
  finally { if (owned) finishProposalRun(owned.routine, owned.run); }
}
