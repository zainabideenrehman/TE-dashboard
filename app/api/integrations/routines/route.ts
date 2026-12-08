import { NextRequest, NextResponse } from "next/server";
import { createProposalRoutine, loadRoutine, ProposalWorkflowError, requireRoutineJob, summarizeRoutine, updateRoutineJob, withRoutineLock } from "@/lib/proposal-routine";
import { importHostedRoutines, listRoutines, readRoutineFiles, routineAttachments, safeProposalSegment, usesBlobStorage, writeRoutineFiles } from "@/lib/proposal-storage";
import { localChatEnabled } from "@/lib/local-chat";
import { serializeProposalResult } from "@/lib/proposal-workflow";
import { localExecutionSummary } from "@/lib/proposal-execution";
import { addVersion, draftFingerprint, preserveCurrentVersion, readProposalHistory, writeProposalHistory } from "@/lib/proposal-history";
import { parseProposalResult } from "@/lib/proposal-workflow";
import { validateProjectSelection, type ProjectSelection } from "@/lib/project-catalog";
import { readProjectCatalog } from "@/lib/project-catalog-service";
import { readManualJobState } from "@/lib/manual-job-state";
import { isManualJobId, manualRoutinePrefix } from "@/lib/manual-job";
import { WritingConflict } from "@/lib/writing-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function failure(error: unknown) {
  return NextResponse.json({ error: error instanceof Error ? error.message : "Could not update proposal routines.", ...(error instanceof ProposalWorkflowError && error.routine ? { routine: error.routine } : {}) }, { status: error instanceof WritingConflict ? 409 : error instanceof ProposalWorkflowError ? error.status : 400 });
}

export async function GET(request: NextRequest) {
  try {
    const requested = request.nextUrl.searchParams.get("routine");
    if (requested === null) {
      const manual = await readManualJobState();
      const routines = (await listRoutines()).filter(routine => !routine.startsWith("manual-") || (manual && routine.startsWith(manualRoutinePrefix(manual.record.recordId))));
      const summaries = await Promise.all(routines.map(async routine => summarizeRoutine(routine, await readRoutineFiles(routine))));
      return NextResponse.json({ routines, summaries: localChatEnabled() ? summaries.map(localExecutionSummary) : summaries, manualJob: manual?.record || null, localExecution: localChatEnabled(), canImportHosted: !usesBlobStorage() && !!process.env.BLOB_READ_WRITE_TOKEN }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const routine = safeProposalSegment(requested);
    if (!routine) throw new ProposalWorkflowError("A valid routine is required.");
    const { files, summary } = await loadRoutine(routine);
    const selected = request.nextUrl.searchParams.get("jobFile");
    if (selected !== null) requireRoutineJob(summary, selected);
    const members = new Set(summary.jobs.map(job => job.jobFile));
    const attachments = (await routineAttachments(routine)).filter(file => members.has(file.split("/")[0]) && (selected === null || file.startsWith(`${selected}/`)));
    const selectedJob = selected === null ? undefined : requireRoutineJob(summary, selected);
    const selectedResult = files.find(file => file.file === selectedJob?.resultFile);
    return NextResponse.json({ routine, files, attachments, ...(selectedResult ? { baseHash: draftFingerprint(parseProposalResult(selectedResult.content)) } : {}), summary: localChatEnabled() ? localExecutionSummary(summary) : summary });
  } catch (error) { return failure(error); }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    if (body?.action === "import-hosted") return NextResponse.json(await withRoutineLock("__create", importHostedRoutines));
    const records = Array.isArray(body?.records) ? body.records : [];
    if (records.some((record: { recordId?: unknown }) => typeof record?.recordId === "string" && isManualJobId(record.recordId)) && records.length !== 1) throw new ProposalWorkflowError("Create a proposal for the manual job separately from Sheet jobs.");
    const selections: Record<string, ProjectSelection> = Object.create(null);
    if (body.projectSelections !== undefined) {
      if (!body.projectSelections || typeof body.projectSelections !== "object" || Array.isArray(body.projectSelections) || Object.keys(body.projectSelections).length > 25) throw new ProposalWorkflowError("Invalid per-job project choices.");
      for (const [id, choice] of Object.entries(body.projectSelections)) {
        if (!records.some((record: { recordId?: unknown } | null) => record?.recordId === id)) throw new ProposalWorkflowError("Project choices must belong to a selected job.");
        selections[id] = validateProjectSelection(choice);
      }
      const manualIds = Object.values(selections).flatMap(choice => choice.projectIds);
      if (manualIds.length) {
        const catalog = await readProjectCatalog();
        if (manualIds.some(id => !catalog.projects.some(project => project.projectId === id))) throw new ProposalWorkflowError("A selected project is not in the approved catalog. Refresh project choices.");
      }
    }
    return NextResponse.json(await createProposalRoutine(records, body?.profile, selections));
  } catch (error) { return failure(error); }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = await request.json();
    const routine = safeProposalSegment(body?.routine), jobFile = safeProposalSegment(body?.jobFile);
    if (!routine || !jobFile || !jobFile.endsWith(".md")) return NextResponse.json({ error: "A valid routine and job Markdown file are required." }, { status: 400 });
    const status = body?.status ?? "draft";
    if (status !== "draft" && status !== "reviewed") throw new ProposalWorkflowError("Saved proposals must have draft or reviewed status.");
    for (const field of ["proposal", "screeningAnswers", "researchNotes"]) {
      if (body[field] !== undefined && (typeof body[field] !== "string" || body[field].length > 160_000)) throw new ProposalWorkflowError("Proposal sections must be text of at most 160,000 characters.");
    }
    if (![body.proposal, body.screeningAnswers, body.researchNotes].some(value => typeof value === "string" && value.trim())) throw new ProposalWorkflowError("Add a proposal, screening answer, or research note before saving.");
    if (status === "reviewed" && !body.proposal?.trim()) throw new ProposalWorkflowError("A cover letter is required before marking a proposal reviewed.");
    return await withRoutineLock(routine, async () => {
      const { files, summary } = await loadRoutine(routine);
      const job = requireRoutineJob(summary, jobFile);
      const output = serializeProposalResult({ proposal: body.proposal || "", screeningAnswers: body.screeningAnswers || "", researchNotes: body.researchNotes || "" });
      const existing = files.find(file => file.file === job.resultFile);
      if (body.baseHash !== undefined && (!existing || draftFingerprint(parseProposalResult(existing.content)) !== body.baseHash)) throw new ProposalWorkflowError("This draft changed in another tab. Reload before saving; your edits have not been written over it.", 409);
      const history = await readProposalHistory(routine, jobFile);
      if (existing) preserveCurrentVersion(history, parseProposalResult(existing.content));
      const result = parseProposalResult(output);
      if (!history.entries.length || draftFingerprint(history.entries.at(-1)!.result) !== draftFingerprint(result)) addVersion(history, result, "manual");
      await writeProposalHistory(routine, jobFile, history);
      await writeRoutineFiles(routine, [{ name: job.resultFile, content: output }]);
      await updateRoutineJob(routine, files, jobFile, { status, hasResult: true, error: undefined, updatedAt: new Date().toISOString() });
      return NextResponse.json({ routine, jobFile, file: job.resultFile, saved: true, status, baseHash: draftFingerprint(result) });
    });
  } catch (error) { return failure(error); }
}
