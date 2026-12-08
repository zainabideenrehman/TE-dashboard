import test from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { POST as CREATE } from "../app/api/integrations/manual-job/route";
import { GET as ROUTINES, PATCH as SAVE, POST as PREPARE } from "../app/api/integrations/routines/route";
import { POST as RUN } from "../app/api/integrations/routines/run/route";
import { GET as VERSIONS, POST as REVISE } from "../app/api/integrations/routines/revisions/route";
import { POST as ATTACH } from "../app/api/integrations/routines/attachments/route";
import { POST as CONTEXT } from "../app/api/integrations/proposal-context/route";
import { createProposalRoutine, loadRoutine, withRoutineLock } from "../lib/proposal-routine";
import { listRoutines, readRoutineFiles } from "../lib/proposal-storage";
import { readJobIntake, saveJobIntake } from "../lib/proposal-intake-store";
import { readManualJobState, manualJobStateFile } from "../lib/manual-job-state";
import { activeProposalRun, beginProposalRun, finishProposalRun } from "../lib/proposal-execution";
import { readStateFile, writeStateFile } from "../lib/writing-settings";
import { accounts, cookieName, createSession } from "../lib/auth";
import { collectJobs, draftForJob, sameJob, stageForJob } from "../lib/apply-jobs-view";
import type { UpworkKnowledgeRecord } from "../lib/domain";

const endpoint = "http://127.0.0.1/api/integrations/manual-job";
const req = (body: unknown, method = "POST") => new NextRequest(endpoint, { method, headers: { host: "127.0.0.1", "content-type": "application/json" }, body: JSON.stringify(body) });
const get = (query = "") => new NextRequest(`http://127.0.0.1/api/integrations/routines${query}`, { headers: { host: "127.0.0.1" } });
const input = { description: "Synthetic job: implement a server-validated admin form and regression tests with React and TypeScript.", screeningStatus: "provided", screeningQuestions: "How will you test the form?", ownerNotes: "Use only documented proof." };
const listing = (previousRecordId: string | null = null) => ({ title: "  Synthetic manual opportunity  ", url: "https://www.upwork.com/jobs/~synthetic-manual", previousRecordId, replaceConfirmed: previousRecordId !== null });

async function fixture(action: (root: string) => Promise<void>) {
  const keys = ["PROPOSAL_KNOWLEDGE_DIR", "VERCEL", "CODEX_BIN", "LOCAL_CHAT_WORKSPACES", "LOCAL_CLI_CHAT_ENABLED", "DATA_MODE", "CONFIG_STORAGE", "REGISTRY_NAMESPACE"];
  const previous = new Map(keys.map(key => [key, process.env[key]])), cwd = process.cwd();
  const root = await mkdtemp(path.join(os.tmpdir(), "te-manual-job-"));
  try {
    process.chdir(root); delete process.env.VERCEL; delete process.env.REGISTRY_NAMESPACE;
    Object.assign(process.env, { PROPOSAL_KNOWLEDGE_DIR: root, DATA_MODE: "DEMO", CONFIG_STORAGE: "local", LOCAL_CLI_CHAT_ENABLED: "true", CODEX_BIN: path.join(root, "mock-cli.mjs"), LOCAL_CHAT_WORKSPACES: path.join(root, "workspaces") });
    await writeFile(process.env.CODEX_BIN!, "#!/usr/bin/env node\nconst prompt=process.argv.at(-1);const profile=prompt.includes('Submitting profile: HASSAN')?'HASSAN':'ZAIN';process.stdout.write(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'## Proposal\\nSynthetic proposal for '+profile+'\\n\\n## Screening answers\\nTest server validation and browser errors.\\n\\n## Research notes\\nSynthetic internal notes.'}})+'\\n');\n");
    await chmod(process.env.CODEX_BIN!, 0o700);
    await action(root);
  } finally {
    process.chdir(cwd);
    for (const [key, value] of previous) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(root, { recursive: true, force: true });
  }
}

async function create(previousRecordId: string | null = null) {
  const response = await CREATE(req(listing(previousRecordId)));
  assert.equal(response.status, 200, await response.clone().text());
  return (await response.json()).record as UpworkKnowledgeRecord;
}

test("manual job validates title/URL, persists without a queue or AI call, and requires explicit current-slot confirmation", async () => fixture(async () => {
  for (const body of [null, [], {}, { ...listing(), title: "" }, { ...listing(), title: "bad\nheading" }, { ...listing(), title: "x".repeat(201) }, { ...listing(), url: "http://www.upwork.com/jobs/~invalid" }, { ...listing(), url: "https://evil.test/jobs/~invalid" }, { ...listing(), url: "https://www.upwork.com/" }]) {
    assert.equal((await CREATE(req(body))).status, 400);
  }
  const record = await create();
  assert.equal(record.fields["Job Title"], "Synthetic manual opportunity");
  assert.equal(record.source.spreadsheetId, "");
  assert.equal((await readManualJobState())?.record.recordId, record.recordId);
  assert.deepEqual(await listRoutines(), [], "Creation never starts or queues the writer");
  const response = await ROUTINES(get());
  assert.equal((await response.json()).manualJob.recordId, record.recordId);
  assert.match(response.headers.get("cache-control")!, /private, no-store/);
  assert.equal((await CREATE(req({ ...listing(record.recordId), replaceConfirmed: false }))).status, 400);
  assert.equal((await CREATE(req(listing()))).status, 409, "A stale empty-slot tab cannot overwrite current work");
  assert.equal((await readManualJobState())?.record.recordId, record.recordId);
}));

test("manual jobs use normal setup, proposals, revisions and files; replacement wipes both profiles and preserves Sheet work with the same URL", async () => fixture(async root => {
  const record = await create();
  const sheet: UpworkKnowledgeRecord = { ...record, recordId: "synthetic-sheet/job:1", source: { spreadsheetId: "synthetic-sheet", tab: "Relevant Jobs", row: 2 } };
  const sourceRoutine = await createProposalRoutine([sheet], "ZAIN");
  await saveJobIntake(sheet.recordId, "ZAIN", input, 0);
  await writeStateFile("unrelated-project-summary.json", JSON.stringify({ content: "Retain shared project knowledge" }));
  const manualRoutines: string[] = [];
  for (const profile of ["ZAIN", "HASSAN"] as const) {
    assert.equal((await CONTEXT(req({ action: "save", profile, recordId: record.recordId, intake: input, baseRevision: 0 }))).status, 200);
    const prepared = await PREPARE(req({ records: [record], profile }));
    assert.equal(prepared.status, 200, await prepared.clone().text());
    const { folder: routine } = await prepared.json(); manualRoutines.push(routine);
    assert.equal((await RUN(req({ routine, model: "chatgpt" }))).status, 200);
    const job = (await loadRoutine(routine)).summary.jobs[0];
    const query = `?${new URLSearchParams({ routine, jobFile: job.jobFile })}`;
    const first = await (await VERSIONS(get(query))).json();
    assert.match(first.result.proposal, new RegExp(profile));
    assert.match(first.result.screeningAnswers, /server validation/);
    assert.match(first.result.researchNotes, /internal notes/);
    assert.equal((await REVISE(req({ routine, jobFile: job.jobFile, model: "chatgpt", instruction: "Keep the opening specific.", baseHash: first.baseHash }))).status, 200);
    const revised = await (await VERSIONS(get(query))).json();
    assert.equal(revised.history.entries.length, 2); assert.equal(revised.history.thread.messages.length, 4);
    const form = new FormData(); form.set("routine", routine); form.set("jobFile", job.jobFile); form.set("file", new File(["Synthetic supporting file"], "proof.txt"));
    assert.equal((await ATTACH(new NextRequest(endpoint, { method: "POST", body: form }))).status, 200);
  }
  const summaries = (await (await ROUTINES(get())).json()).summaries;
  assert.equal(collectJobs([record, sheet], summaries, "ZAIN").length, 2);
  assert.equal(sameJob(record, (await loadRoutine(sourceRoutine.folder)).summary.jobs[0]), false);
  assert.equal(draftForJob(sheet, summaries, "ZAIN")?.routine, sourceRoutine.folder);
  assert.equal(draftForJob(record, summaries, "ZAIN")?.routine, manualRoutines[0]);
  assert.equal(stageForJob(record, undefined, new Set([record.fields["Job ID"]])), "new");

  const next = await create(record.recordId);
  assert.notEqual(next.recordId, record.recordId, "Reusing even the same URL starts a fresh identity");
  assert.deepEqual(await listRoutines(), [sourceRoutine.folder]);
  for (const routine of manualRoutines) {
    await assert.rejects(readRoutineFiles(routine), /ENOENT/);
    assert.equal((await SAVE(req({ routine, jobFile: "01_synthetic-manual-opportunity.md", proposal: "Stale save" }, "PATCH"))).status, 404);
  }
  await assert.rejects(saveJobIntake(record.recordId, "ZAIN", input, 0), /replaced/);
  assert.equal((await CONTEXT(req({ action: "save", profile: "HASSAN", recordId: record.recordId, intake: input, baseRevision: 1 }))).status, 409);
  assert.equal((await PREPARE(req({ profile: "ZAIN", records: [record] }))).status, 409);
  const remaining = await readdir(path.join(root, "proposals"), { recursive: true });
  assert.ok(!remaining.some(name => manualRoutines.some(routine => name === routine || name.startsWith(routine + path.sep))), "Attachments and version journals are physically removed");
  assert.equal(remaining.filter(name => name.startsWith("job-input-")).length, 1, "Only the Sheet job intake remains");
  assert.equal((await readJobIntake(next.recordId, "ZAIN")), undefined);
  assert.equal((await readJobIntake(sheet.recordId, "ZAIN"))?.intake.description, input.description);
  assert.match((await readStateFile("unrelated-project-summary.json")).value!, /Retain shared/);
  assert.equal((await readManualJobState())?.cleanup, undefined);
  assert.ok(!(await readFile(path.join(root, "proposals", manualJobStateFile), "utf8")).includes(record.recordId));
}));

test("active writers block replacement; concurrent creations and stale inputs cannot revive removed work", async () => fixture(async () => {
  const record = await create();
  const { folder } = await createProposalRoutine([record], "ZAIN");
  const run = beginProposalRun(folder)!;
  try {
    assert.equal((await CREATE(req(listing(record.recordId)))).status, 409);
    assert.equal((await readManualJobState())?.record.recordId, record.recordId);
    assert.equal(activeProposalRun(folder), run);
    assert.ok((await listRoutines()).includes(folder));
  } finally { finishProposalRun(folder, run); }
  const responses = await Promise.all([CREATE(req(listing(record.recordId))), CREATE(req(listing(record.recordId)))]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
  const current = (await readManualJobState())!.record;
  const racing = await Promise.all([CREATE(req(listing(current.recordId))), CONTEXT(req({ action: "save", recordId: current.recordId, profile: "ZAIN", intake: input, baseRevision: 0 }))]);
  assert.equal(racing[0].status, 200); assert.ok([200, 409].includes(racing[1].status));
  assert.deepEqual(await listRoutines(), []);
  assert.equal(await readJobIntake((await readManualJobState())!.record.recordId, "ZAIN"), undefined);
  await assert.rejects(saveJobIntake(current.recordId, "HASSAN", input, 0), /replaced/);
}));

test("replacement waits for attachment writes under the routine lock and clears their completed files", async () => fixture(async root => {
  const record = await create(), { folder } = await createProposalRoutine([record], "ZAIN");
  let release!: () => void, entered!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const ready = new Promise<void>(resolve => { entered = resolve; });
  const writing = withRoutineLock(folder, async () => { entered(); await gate; await writeFile(path.join(root, "proposals", folder, "finished-upload.txt"), "Synthetic uploaded content"); });
  await ready;
  const replacing = CREATE(req(listing(record.recordId)));
  release(); await writing;
  assert.equal((await replacing).status, 200);
  assert.deepEqual(await listRoutines(), []);
}));

test("an interrupted cleanup resumes on the next authorized create without retaining old job folders", async () => fixture(async () => {
  const record = await create(), { folder } = await createProposalRoutine([record], "ZAIN");
  await saveJobIntake(record.recordId, "ZAIN", input, 0);
  const next = { ...record, recordId: `manual-job:${crypto.randomUUID()}` };
  await writeStateFile(manualJobStateFile, JSON.stringify({ record: next, cleanup: record.recordId }));
  await assert.rejects(loadRoutine(folder), /replaced/);
  const third = await create(next.recordId);
  assert.equal((await readManualJobState())?.record.recordId, third.recordId);
  assert.equal((await readManualJobState())?.cleanup, undefined);
  assert.deepEqual(await listRoutines(), []);
}));

test("manual job API retains production authentication and rejects cross-origin authenticated writes", async () => fixture(async () => {
  const keys = ["NODE_ENV", "DASHBOARD_USERS_JSON", "DASHBOARD_SESSION_SECRET", "DASHBOARD_ORIGIN"];
  const previous = new Map(keys.map(key => [key, process.env[key]]));
  try {
    Object.assign(process.env, { NODE_ENV: "production", DASHBOARD_USERS_JSON: JSON.stringify([{ email: "owner@synthetic.test", salt: "a".repeat(32), hash: "b".repeat(128) }]), DASHBOARD_SESSION_SECRET: "synthetic-manual-test-".repeat(3), DASHBOARD_ORIGIN: "https://dashboard.synthetic.test" });
    assert.equal((await CREATE(req(listing()))).status, 401);
    const cookie = `${cookieName}=${createSession(accounts()[0])}`;
    const response = await CREATE(new NextRequest("https://dashboard.synthetic.test/api/integrations/manual-job", { method: "POST", headers: { host: "dashboard.synthetic.test", origin: "https://untrusted.test", cookie, "content-type": "application/json" }, body: JSON.stringify(listing()) }));
    assert.equal(response.status, 403);
    assert.equal(await readManualJobState(), undefined);
  } finally { for (const [key, value] of previous) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } }
}));
