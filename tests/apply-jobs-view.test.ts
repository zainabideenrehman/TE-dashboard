import test from "node:test";
import assert from "node:assert/strict";
import { budgetLabel, collectJobs, discoveryTime, draftForJob, proposalSections, sameJob, stageForJob } from "../lib/apply-jobs-view";
import type { UpworkKnowledgeRecord } from "../lib/domain";
import type { RoutineJob, RoutineSummary } from "../lib/proposal-workflow";

const record = (id: string): UpworkKnowledgeRecord => ({ recordId: `sheet/Jobs/id:${id}`, kind: "relevant-jobs", source: { spreadsheetId: "sheet", tab: "Jobs", row: 2 }, fields: { "Job ID": id, "Job Title": "Same title", "Job URL": `https://www.upwork.com/jobs/~${id}`, "Discovered At": "11/26/2026 8:14 PM PKT", "Applied?": "No" }, issues: [] });
const job = (id: string): RoutineJob => ({ recordId: record(id).recordId, jobId: id, title: "Same title", jobUrl: record(id).fields["Job URL"], jobFile: `${id}.md`, resultFile: `${id}.result.md`, hasResult: true, status: "draft", record: record(id) });

test("proposals link by exact identity and profile, never a shared title or first bulk result", () => {
  const summaries: RoutineSummary[] = [
    { routine: "bulk-zain", profile: "ZAIN", jobs: [job("first"), { ...job("second"), status: "reviewed" }] },
    { routine: "hassan", profile: "HASSAN", jobs: [{ ...job("second"), resultFile: "hassan-only.result.md" }] },
  ];
  assert.equal(draftForJob(record("second"), summaries, "ZAIN")?.resultFile, "second.result.md");
  assert.equal(draftForJob(record("second"), summaries, "HASSAN")?.resultFile, "hassan-only.result.md");
  assert.equal(draftForJob(record("different"), summaries, "ZAIN"), undefined);
  assert.equal(sameJob({ ...record("second"), recordId: "moved-source", fields: { "Job URL": "https://www.upwork.com/jobs/title_~second/?source=search" } }, job("second")), true);
});

test("saved drafts beat stale queued duplicates and applied jobs are not treated as available", () => {
  const summaries: RoutineSummary[] = [
    { routine: "z-new-queue", profile: "ZAIN", jobs: [{ ...job("first"), status: "queued", hasResult: false }] },
    { routine: "a-saved-draft", profile: "ZAIN", jobs: [job("first")] },
  ];
  const draft = draftForJob(record("first"), summaries, "ZAIN");
  assert.equal(draft?.routine, "a-saved-draft");
  assert.equal(stageForJob(record("first"), draft, new Set(["~first"])), "applied");
  assert.equal(stageForJob(record("second"), undefined, new Set()), "new");
});

test("saved work survives source removal, deduplicates source jobs, and excludes the other profile", () => {
  const summaries: RoutineSummary[] = [
    { routine: "saved-zain", profile: "ZAIN", jobs: [job("old"), job("live")] },
    { routine: "saved-hassan", profile: "HASSAN", jobs: [job("hassan-only")] },
  ];
  const jobs = collectJobs([record("live"), { ...record("live"), recordId: "other-sheet/same-job" }], summaries, "ZAIN");
  assert.deepEqual(jobs.map(item => item.fields["Job ID"]), ["live", "old"]);
  assert.equal(jobs[1].fields["Discovered At"], "11/26/2026 8:14 PM PKT");
});

test("review sections preserve per-job answers and internal notes without bleeding them into client copy", () => {
  assert.deepEqual(proposalSections("# Proposal result\r\n\r\n## Proposal\r\nHello client.\r\n\r\n## Screening answers\r\n## Question one\r\nA specific answer.\r\n\r\n## Research notes\r\nInternal only.\r\n\r\n## Human review\r\nReview before submission."), { proposal: "Hello client.", screeningAnswers: "## Question one\nA specific answer.", researchNotes: "Internal only." });
  assert.equal(proposalSections("Legacy cover letter without sections.").proposal, "Legacy cover letter without sections.");
});

test("commercial and discovery displays retain missing values without inventing ranges or timezones", () => {
  assert.equal(budgetLabel({}), "Budget not listed");
  assert.equal(budgetLabel({ "Budget Min": "50", "Budget Max": "50", "Budget Currency": "USD", "Job Type": "Fixed" }), "$50 fixed");
  assert.equal(budgetLabel({ "Budget Min": "20", "Budget Max": "40", "Budget Currency": "USD", "Job Type": "Hourly" }), "$20–40 / hr");
  assert.equal(discoveryTime({ ...record("a"), fields: { "Discovered At": "2026-11-26" } }), undefined);
  assert.equal(discoveryTime(record("a")), Date.parse("2026-11-26T20:14:00+05:00"));
});
