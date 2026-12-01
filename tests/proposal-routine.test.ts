import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createProposalRoutine } from "../lib/proposal-routine";
import type { UpworkKnowledgeRecord } from "../lib/domain";

function record(recordId: string, title: string): UpworkKnowledgeRecord {
  return {
    recordId,
    kind: "relevant-jobs",
    source: { spreadsheetId: "sheet", tab: "Relevant Jobs", row: Number(recordId.slice(-1)) || 2 },
    fields: {
      "Job ID": `job-${recordId}`,
      "Job Title": title,
      "Job URL": `https://www.upwork.com/jobs/~${recordId}`,
      "Required Skills": "React, TypeScript",
      "Client Hire Rate": "80%",
    },
    issues: [],
  };
}

test("proposal routine keeps one profile-bound brief per selected job", async () => {
  const original = process.env.PROPOSAL_KNOWLEDGE_DIR;
  const root = await mkdtemp(path.join(os.tmpdir(), "te-proposal-routine-"));
  process.env.PROPOSAL_KNOWLEDGE_DIR = root;
  try {
    const result = await createProposalRoutine([record("a1", "Admin panel repair"), record("b2", "React dashboard build")], "ZAIN");
    assert.equal(result.count, 2);
    assert.equal(result.profile, "ZAIN");
    assert.match(result.folder, /^\d{4}-\d{2}-\d{2}T/);
    assert.ok(!result.folder.includes("/"));

    const routinePath = path.join(root, "proposals", result.folder);
    const files = await readdir(routinePath);
    assert.equal(files.filter(file => file.endsWith(".md")).length, 2);
    const metadata = JSON.parse(await readFile(path.join(routinePath, "routine.json"), "utf8")) as { profile: string; jobs: Array<{ recordId: string; jobId: string; source: { row: number } }> };
    assert.equal(metadata.profile, "ZAIN");
    assert.deepEqual(metadata.jobs.map(job => job.recordId), ["a1", "b2"]);
    assert.deepEqual(metadata.jobs.map(job => job.jobId), ["job-a1", "job-b2"]);
    assert.deepEqual(metadata.jobs.map(job => job.source.row), [1, 2]);

    const brief = await readFile(path.join(routinePath, files.find(file => file.startsWith("01_"))!), "utf8");
    assert.match(brief, /Admin panel repair/);
    assert.match(brief, /Profile: ZAIN/);
    assert.match(brief, /Job URL/);
    assert.match(brief, /Source row: 1/);
  } finally {
    if (original === undefined) delete process.env.PROPOSAL_KNOWLEDGE_DIR;
    else process.env.PROPOSAL_KNOWLEDGE_DIR = original;
    await rm(root, { recursive: true, force: true });
  }
});
