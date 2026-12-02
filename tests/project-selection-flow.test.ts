import test from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { POST as CREATE } from "../app/api/integrations/routines/route";
import { POST as RUN } from "../app/api/integrations/routines/run/route";
import { POST as REVISE } from "../app/api/integrations/routines/revisions/route";
import { loadRoutine } from "../lib/proposal-routine";
import { draftFingerprint, readProposalHistory } from "../lib/proposal-history";
import { defaultMapping, type UpworkKnowledgeRecord } from "../lib/domain";
import type { ProjectCatalogEntry, ProjectSelection } from "../lib/project-catalog";

const request = (body: unknown) => new NextRequest("http://127.0.0.1/api/integrations/routines", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const job = (id: string, name: string): UpworkKnowledgeRecord => ({ recordId: id, kind: "relevant-jobs", source: { spreadsheetId: "synthetic", tab: "Relevant Jobs", row: 2 }, fields: { "Job ID": id, "Job Title": name, "Required Skills": "Stripe", "Job Description": "Prevent duplicate payments when Stripe webhooks retry and cover the payment state transitions with tests." }, issues: [] });
const project = (name: string): ProjectCatalogEntry => ({ projectId: `catalog:${name}`, name, summary: `${name} documented capability`, websiteUrls: [], demoUrls: [], caseStudyUrls: [], technicalCaseStudyUrls: [], issues: [], source: { spreadsheetId: "synthetic", tab: "Projects", row: 2 } });
const manual = (id: string): ProjectSelection => ({ mode: "manual", projectIds: [id] });

test("per-job catalog choices survive bulk generation, profile isolation, revisions and invalid requests", async () => {
  const keys = ["DATA_MODE", "REGISTRY_NAMESPACE", "PROPOSAL_KNOWLEDGE_DIR", "CODEX_BIN", "LOCAL_CHAT_WORKSPACES", "VERCEL", "LOCAL_CLI_CHAT_ENABLED", "SOURCE_REGISTRY_JSON"];
  const previous = new Map(keys.map(key => [key, process.env[key]])), originalCwd = process.cwd();
  const root = await mkdtemp(path.join(os.tmpdir(), "te-catalog-flow-"));
  try {
    process.chdir(root); delete process.env.VERCEL; delete process.env.REGISTRY_NAMESPACE;
    process.env.DATA_MODE = "DEMO"; process.env.PROPOSAL_KNOWLEDGE_DIR = path.join(root, "knowledge"); process.env.CODEX_BIN = path.join(root, "cli.mjs"); process.env.LOCAL_CHAT_WORKSPACES = path.join(root, "workspaces"); process.env.LOCAL_CLI_CHAT_ENABLED = "true";
    const entries = [project("Proof A"), project("Proof B"), project("Proof C")];
    await mkdir(path.join(root, ".data")); await mkdir(process.env.PROPOSAL_KNOWLEDGE_DIR);
    await writeFile(path.join(root, ".data", "registry-demo.json"), JSON.stringify({ sources: [{ sourceId: "synthetic-catalog", spreadsheetId: "synthetic-projects", tabId: 1, tabName: "Projects", displayName: "Synthetic projects", dataType: "project-catalog", parser: "headers-v1", version: 1, mapping: { ...defaultMapping, projectCatalog: { version: 1 } }, revisions: [], lastAttempt: new Date().toISOString(), data: { employees: [], attendance: [], warnings: [], projectCatalog: entries } }] }));
    const output = "## Proposal\nGrounded synthetic draft\n\n## Screening answers\nPending verification\n\n## Research notes\nSelected catalog proof.";
    await writeFile(process.env.CODEX_BIN, `#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:${JSON.stringify(output)}}})+'\\n');`); await chmod(process.env.CODEX_BIN, 0o700);
    const a = job("80001", "Synthetic Alpha"), b = job("80002", "Synthetic Beta");
    const invalid = await CREATE(request({ records: [a], profile: "ZAIN", projectSelections: { wrong: manual(entries[0].projectId) } })); assert.equal(invalid.status, 400);
    assert.equal((await CREATE(request({ records: [a], profile: "ZAIN", projectSelections: { [a.recordId]: manual("catalog:missing") } }))).status, 400);
    const created = await CREATE(request({ records: [a, b], profile: "ZAIN", projectSelections: { [a.recordId]: manual(entries[0].projectId), [b.recordId]: manual(entries[1].projectId) } })); assert.equal(created.status, 200);
    const routine = (await created.json()).folder;
    const hassanResponse = await CREATE(request({ records: [a], profile: "HASSAN", projectSelections: { [a.recordId]: manual(entries[2].projectId) } })); assert.equal(hassanResponse.status, 200);
    const hassan = (await hassanResponse.json()).folder;
    assert.equal((await (await RUN(request({ routine, model: "chatgpt" }))).json()).count, 2);
    const loaded = await loadRoutine(routine), first = loaded.summary.jobs[0], second = loaded.summary.jobs[1];
    assert.deepEqual(first.projectSelection, manual(entries[0].projectId)); assert.deepEqual(second.projectSelection, manual(entries[1].projectId));
    const firstHistory = await readProposalHistory(routine, first.jobFile), secondHistory = await readProposalHistory(routine, second.jobFile);
    assert.deepEqual(firstHistory.evidence?.projectIds, [entries[0].projectId]); assert.deepEqual(secondHistory.evidence?.projectIds, [entries[1].projectId]);
    assert.equal((await loadRoutine(hassan)).summary.jobs[0].hasResult, false);
    assert.deepEqual((await loadRoutine(hassan)).summary.jobs[0].projectSelection, manual(entries[2].projectId));
    const revision = await REVISE(request({ routine, jobFile: first.jobFile, model: "chatgpt", instruction: "Use the second approved project", baseHash: draftFingerprint(firstHistory.entries.at(-1)!.result), projectSelection: manual(entries[1].projectId) })); assert.equal(revision.status, 200);
    const history = await readProposalHistory(routine, first.jobFile);
    assert.deepEqual(history.entries[0].evidence?.projectIds, [entries[0].projectId]); assert.deepEqual(history.entries.at(-1)?.evidence?.projectIds, [entries[1].projectId]);
    assert.deepEqual((await loadRoutine(routine)).summary.jobs[0].projectSelection, manual(entries[1].projectId));
  } finally {
    process.chdir(originalCwd); for (const [key, value] of previous) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(root, { recursive: true, force: true });
  }
});
