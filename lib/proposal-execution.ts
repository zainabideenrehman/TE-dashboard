import { proposalKnowledgeRoot } from "./proposal-storage";
import type { RoutineSummary } from "./proposal-workflow";

type ActiveRun = { controller: AbortController; startedAt: string; jobFiles?: Set<string> };
// Next development reloads and separately bundled route handlers must see the
// same writer. This is deliberately single-process, local-only execution.
const state = globalThis as typeof globalThis & { teProposalRuns?: Map<string, ActiveRun> };
const runs = state.teProposalRuns ??= new Map<string, ActiveRun>();
const keyFor = (routine: string) => `${proposalKnowledgeRoot()}/${routine}`;
export function activeProposalRuns() { return runs.size; }

export function activeProposalRun(routine: string) { return runs.get(keyFor(routine)); }
export function beginProposalRun(routine: string) {
  if (activeProposalRun(routine)) return undefined;
  const run: ActiveRun = { controller: new AbortController(), startedAt: new Date().toISOString() };
  runs.set(keyFor(routine), run);
  return run;
}
export function finishProposalRun(routine: string, run: ActiveRun) {
  if (activeProposalRun(routine) === run) runs.delete(keyFor(routine));
}

export function localExecutionSummary(summary: RoutineSummary): RoutineSummary {
  const run = activeProposalRun(summary.routine);
  return { ...summary, jobs: summary.jobs.map(job => {
    if (job.hasResult || !["queued", "running"].includes(job.status)) return job;
    const belongsToRun = !!run && (!run.jobFiles || run.jobFiles.has(job.jobFile));
    const interrupted = job.status === "running" && !belongsToRun;
    return { ...job,
      ...(interrupted ? { status: "failed" as const, error: "The local writer was interrupted and is no longer running. Retry this job; any saved drafts are kept." } : {}),
      execution: { state: interrupted ? "interrupted" : belongsToRun ? (job.status === "running" ? "running" : "waiting") : "not-started", routineActive: !!run, startedAt: belongsToRun ? run.startedAt : undefined },
    };
  }) };
}
