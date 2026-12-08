import "server-only";
import { activeProposalRun, beginProposalRun, finishProposalRun } from "./proposal-execution";
import { deleteJobIntake } from "./proposal-intake-store";
import { deleteRoutineData, listRoutines, readRoutineFiles } from "./proposal-storage";
import { ProposalWorkflowError, summarizeRoutine, withRoutineLock } from "./proposal-routine";
import { manualRoutinePrefix } from "./manual-job";
import { manualJobStateFile, readManualJobState, type ManualJobState } from "./manual-job-state";
import { writeStateFile, WritingConflict } from "./writing-settings";
import { upworkJobKey } from "./upwork-knowledge";

async function withRetiringRoutines<T>(recordId: string, action: (routines: string[]) => Promise<T>) {
  const prefix = manualRoutinePrefix(recordId);
  const routines = (await listRoutines()).filter(routine => routine.startsWith(prefix)).sort();
  async function locked(index: number): Promise<T> {
    if (index < routines.length) return withRoutineLock(routines[index], () => locked(index + 1));
    // Reserve the writer gate as well as the file locks: a new generation or
    // revision cannot start between the active check and asynchronous deletion.
    const reserved: Array<{ routine: string; run: NonNullable<ReturnType<typeof beginProposalRun>> }> = [];
    try {
      for (const routine of routines) {
        if (activeProposalRun(routine)) throw new ProposalWorkflowError("The manual job has an active writer. Wait for it to finish or stop it before replacing this job.", 409);
        const summary = summarizeRoutine(routine, await readRoutineFiles(routine));
        if (!summary.jobs.length || summary.jobs.some(job => job.recordId !== recordId)) throw Error("Manual job cleanup found unrelated work. No unrelated routine was removed.");
        const run = beginProposalRun(routine);
        if (!run) throw new ProposalWorkflowError("The manual job has an active writer. Try again after it finishes.", 409);
        reserved.push({ routine, run });
      }
      return await action(routines);
    } finally { for (const { routine, run } of reserved) finishProposalRun(routine, run); }
  }
  return locked(0);
}

async function removeRetiredData(recordId: string, routines: string[]) {
  for (const routine of routines) await deleteRoutineData(routine);
  for (const profile of ["ZAIN", "HASSAN"] as const) await deleteJobIntake(recordId, profile);
}

export async function createManualJob(body: { title?: unknown; url?: unknown; previousRecordId?: unknown; replaceConfirmed?: unknown }) {
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const url = typeof body.url === "string" ? body.url.trim() : "";
  if (!title || title.length > 200 || /[\r\n\x00-\x1f]/.test(title)) throw new ProposalWorkflowError("Enter a job title of 1–200 characters on one line.");
  if (url.length > 2000 || !upworkJobKey(url)) throw new ProposalWorkflowError("Paste a valid HTTPS Upwork job URL.");
  return withRoutineLock("__create", async () => {
    let previous = await readManualJobState();
    // A persisted cleanup marker lets the next authorized creation finish a
    // replacement interrupted by a restart/storage failure, without a backlog.
    if (previous?.cleanup) {
      const pending = previous;
      await withRetiringRoutines(pending.cleanup!, async routines => {
        await removeRetiredData(pending.cleanup!, routines);
        await writeStateFile(manualJobStateFile, JSON.stringify({ record: pending.record }));
      });
      previous = { record: pending.record };
    }
    if (body.previousRecordId !== (previous?.record.recordId || null)) throw new WritingConflict("The manual job changed in another tab. Refresh and review the current job before replacing it.");
    if (previous && body.replaceConfirmed !== true) throw new ProposalWorkflowError("Confirm replacement of the current manual job and all of its saved work.");
    const next: ManualJobState = { record: {
      recordId: `manual-job:${crypto.randomUUID()}`, kind: "relevant-jobs",
      source: { spreadsheetId: "", tab: "Manual job", row: 1 }, issues: [],
      fields: { "Job Title": title, "Job URL": url, "Job ID": upworkJobKey(url)!, "Discovered At": new Date().toISOString(), "Record Origin": "Manual job · reusable" },
    } };
    if (previous) {
      await withRetiringRoutines(previous.record.recordId, async routines => {
        await writeStateFile(manualJobStateFile, JSON.stringify({ ...next, cleanup: previous!.record.recordId }));
        await removeRetiredData(previous!.record.recordId, routines);
        await writeStateFile(manualJobStateFile, JSON.stringify(next));
      });
    } else await writeStateFile(manualJobStateFile, JSON.stringify(next));
    return { record: next.record, replaced: !!previous };
  });
}
