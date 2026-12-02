import test from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { GET, PATCH, POST } from "../app/api/integrations/routines/route";
import { DELETE as STOP, PATCH as RECOVER, POST as RUN } from "../app/api/integrations/routines/run/route";
import { GET as DOWNLOAD, POST as UPLOAD } from "../app/api/integrations/routines/attachments/route";
import { loadRoutine, summarizeRoutine, updateRoutineJob, withRoutineLock } from "../lib/proposal-routine";
import { localExecutionSummary } from "../lib/proposal-execution";
import { parseProposalResult } from "../lib/proposal-workflow";
import type { UpworkKnowledgeRecord } from "../lib/domain";
import { POST as MCP } from "../app/api/mcp/route";

const job = (id: string, title: string): UpworkKnowledgeRecord => ({ recordId: id, kind: "relevant-jobs", source: { spreadsheetId: "synthetic", tab: "Relevant Jobs", row: 2 }, fields: { "Job ID": id, "Job Title": title, "Job URL": `https://www.upwork.com/jobs/~${id}`, "Required Skills": "React", "Job Description": "Synthetic client requests a React admin workflow with accessible form validation and focused regression tests. Preserve existing functionality." }, issues: [] });
const request = (body?: unknown, method = "POST") => new NextRequest("http://127.0.0.1/api/integrations/routines", body === undefined ? undefined : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const create = async (records: UpworkKnowledgeRecord[], profile = "ZAIN") => {
  const response = await POST(request({ records, profile }));
  assert.equal(response.status, 200);
  return (await response.json()).folder as string;
};
const output = "## Proposal\nSynthetic cover letter\n\n## Screening answers\n### Question one\nSynthetic answer\n\n## Research notes\nSynthetic internal notes";
const success = `process.stdout.write(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:${JSON.stringify(output)}}})+${JSON.stringify("\n")});`;

async function fixture(action: (root: string, cli: (code: string) => Promise<void>) => Promise<void>) {
  const keys = ["PROPOSAL_KNOWLEDGE_DIR", "CODEX_BIN", "LOCAL_CHAT_WORKSPACES", "VERCEL", "BLOB_READ_WRITE_TOKEN", "LOCAL_CLI_CHAT_ENABLED", "PROPOSAL_RUN_TIMEOUT_MS", "MCP_BEARER_TOKEN"];
  const original = new Map(keys.map(key => [key, process.env[key]]));
  const root = await mkdtemp(path.join(os.tmpdir(), "te-proposal-flow-"));
  process.env.PROPOSAL_KNOWLEDGE_DIR = root;
  process.env.CODEX_BIN = path.join(root, "synthetic-cli.mjs");
  process.env.LOCAL_CHAT_WORKSPACES = path.join(root, "workspaces");
  process.env.LOCAL_CLI_CHAT_ENABLED = "true";
  delete process.env.VERCEL; delete process.env.BLOB_READ_WRITE_TOKEN;
  delete process.env.MCP_BEARER_TOKEN;
  const cli = async (code: string) => { await writeFile(process.env.CODEX_BIN!, `#!/usr/bin/env node\n${code}\n`); await chmod(process.env.CODEX_BIN!, 0o700); };
  try { await action(root, cli); }
  finally {
    for (const [key, value] of original) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(root, { recursive: true, force: true });
  }
}

async function attach(routine: string, jobFile: string, text: string) {
  const form = new FormData();
  form.set("routine", routine); form.set("jobFile", jobFile); form.set("file", new File([text], "proof.txt", { type: "text/plain" }));
  return UPLOAD(new NextRequest("http://127.0.0.1/api/integrations/routines/attachments", { method: "POST", body: form }));
}

test("bulk second-job editing, review and attachments remain isolated by job and profile", async () => fixture(async () => {
  const a = job("10001", "Synthetic Alpha"), b = job("10002", "Synthetic Beta");
  const routine = await create([a, b]);
  const hassan = await create([b], "HASSAN");
  assert.equal((await POST(request({ records: [a], profile: "ZAIN" }))).status, 409);
  assert.equal((await POST(request({ records: [a, a], profile: "ZAIN" }))).status, 400);
  assert.equal((await POST(request({ records: [a], profile: "OTHER" }))).status, 400);
  assert.equal((await POST(request({ records: [{ ...a, kind: "keywords" }], profile: "ZAIN" }))).status, 400);
  const [first, second] = (await loadRoutine(routine)).summary.jobs;
  const hassanJob = (await loadRoutine(hassan)).summary.jobs[0];
  const saved = await PATCH(request({ routine, jobFile: second.jobFile, proposal: "Beta cover letter", screeningAnswers: "Beta answers", researchNotes: "Beta internal notes", status: "reviewed" }, "PATCH"));
  assert.equal(saved.status, 200);
  const loaded = await loadRoutine(routine);
  assert.equal(loaded.summary.jobs[0].hasResult, false);
  assert.equal(loaded.summary.jobs[1].status, "reviewed");
  assert.deepEqual(parseProposalResult(loaded.files.find(file => file.file === second.resultFile)!.content), { proposal: "Beta cover letter", screeningAnswers: "Beta answers", researchNotes: "Beta internal notes" });
  assert.equal((await loadRoutine(hassan)).summary.jobs[0].hasResult, false);
  assert.equal((await PATCH(request({ routine, jobFile: "not-a-member.md", proposal: "Wrong" }, "PATCH"))).status, 404);
  assert.equal((await PATCH(request({ routine, jobFile: second.jobFile, proposal: "", status: "reviewed" }, "PATCH"))).status, 400);

  for (const [r, f, content] of [[routine, first.jobFile, "Alpha proof"], [routine, second.jobFile, "Beta proof"], [hassan, hassanJob.jobFile, "Hassan proof"]]) assert.equal((await attach(r, f, content)).status, 200);
  for (const [r, f, content] of [[routine, first.jobFile, "Alpha proof"], [routine, second.jobFile, "Beta proof"], [hassan, hassanJob.jobFile, "Hassan proof"]]) {
    const downloaded = await DOWNLOAD(new NextRequest(`http://127.0.0.1/api/integrations/routines/attachments?${new URLSearchParams({ routine: r, jobFile: f, file: "proof.txt" })}`));
    assert.equal(downloaded.status, 200); assert.equal(await downloaded.text(), content);
    assert.equal(downloaded.headers.get("x-content-type-options"), "nosniff");
  }
  const selected = await (await GET(new NextRequest(`http://127.0.0.1/api/integrations/routines?${new URLSearchParams({ routine, jobFile: second.jobFile })}`))).json();
  assert.deepEqual(selected.attachments, [`${second.jobFile}/proof.txt`]);
  assert.equal((await attach(routine, "not-a-member.md", "No")).status, 404);
  assert.equal((await DOWNLOAD(new NextRequest(`http://127.0.0.1/api/integrations/routines/attachments?${new URLSearchParams({ routine, jobFile: first.jobFile, file: `${second.jobFile}/proof.txt` })}`))).status, 400);
}));

test("local bulk runs preserve reviewed drafts and retry only failed jobs", async () => fixture(async (_root, cli) => {
  await cli(`if(process.argv.join(' ').includes('Failure injection')){process.stderr.write('Usage limit reached');process.exit(1)}\n${success}`);
  const routine = await create([job("20001", "Synthetic success"), job("20002", "Failure injection")]);
  const result = await (await RUN(request({ routine, model: "chatgpt" }))).json();
  assert.equal(result.count, 1, JSON.stringify({ result, jobs: (await loadRoutine(routine)).summary.jobs.map(job => ({ status: job.status, error: job.error })) })); assert.equal(result.failed, 1); assert.equal(result.status, "partial");
  const [first, second] = (await loadRoutine(routine)).summary.jobs;
  assert.equal(first.status, "draft"); assert.equal(second.status, "failed"); assert.match(second.error!, /usage limit/i);
  await PATCH(request({ routine, jobFile: first.jobFile, proposal: "Human reviewed copy", status: "reviewed" }, "PATCH"));
  await cli(success);
  const retried = await (await RUN(request({ routine, model: "chatgpt", jobFile: second.jobFile }))).json();
  assert.equal(retried.count, 1); assert.equal(retried.failed, 0);
  const loaded = await loadRoutine(routine);
  assert.equal(loaded.summary.jobs[0].status, "reviewed"); assert.equal(loaded.summary.jobs[1].status, "draft");
  assert.match(loaded.files.find(file => file.file === first.resultFile)!.content, /Human reviewed copy/);
  assert.equal((await (await RUN(request({ routine, model: "chatgpt" }))).json()).count, 0);
  assert.equal((await RUN(request({ routine, model: "chatgpt", jobFile: "wrong.md" }))).status, 404);
  process.env.VERCEL = "1";
  assert.equal((await RUN(request({ routine, model: "chatgpt" }))).status, 404);
  assert.equal((await STOP(request({ routine }, "DELETE"))).status, 404);
}));

test("missing and timed-out CLI processes fail promptly with a retryable job status", async () => fixture(async (root, cli) => {
  process.env.CODEX_BIN = path.join(root, "not-installed");
  const routine = await create([job("30001", "Missing CLI")]);
  const started = Date.now();
  const result = await (await RUN(request({ routine, model: "chatgpt" }))).json();
  assert.equal(result.failed, 1); assert.ok(Date.now() - started < 5000);
  assert.match((await loadRoutine(routine)).summary.jobs[0].error!, /CLI was not found/);
  process.env.CODEX_BIN = path.join(root, "synthetic-cli.mjs");
  await cli("setInterval(()=>{},1000);");
  process.env.PROPOSAL_RUN_TIMEOUT_MS = "100";
  const timed = await (await RUN(request({ routine, model: "chatgpt" }))).json();
  assert.equal(timed.failed, 1);
  assert.match((await loadRoutine(routine)).summary.jobs[0].error!, /timed out/);
}));

test("stop cancels a live process and duplicate execution never launches another writer", async () => fixture(async (_root, cli) => {
  await cli("setInterval(()=>{},1000);");
  const routine = await create([job("40001", "Stop synthetic CLI"), job("40002", "Queued synthetic job")]);
  const running = RUN(request({ routine, model: "chatgpt" }));
  for (let attempt = 0; attempt < 100; attempt++) {
    if ((await loadRoutine(routine)).summary.jobs[0].status === "running") break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal((await RUN(request({ routine, model: "chatgpt" }))).status, 409);
  assert.equal((await RECOVER(request({ routine }, "PATCH"))).status, 409);
  const live = await (await GET(request())).json();
  assert.deepEqual(live.summaries[0].jobs.map((item: { execution: { state: string } }) => item.execution.state), ["running", "waiting"]);
  assert.equal((await STOP(request({ routine }, "DELETE"))).status, 200);
  const result = await (await running).json();
  assert.equal(result.status, "cancelled"); assert.equal(result.count, 0); assert.equal(result.failed, 2);
  assert.deepEqual((await loadRoutine(routine)).summary.jobs.map(item => item.status), ["failed", "failed"]);
  assert.equal((await (await STOP(request({ routine }, "DELETE"))).json()).cancelled, 0);
}));

test("a saved but unstarted brief is actionable and cancelled independently of other jobs", async () => fixture(async (_root, cli) => {
  await cli(success);
  const routine = await create([job("41001", "Never started"), job("41002", "Keep waiting"), job("41003", "Saved review")]);
  const [first, second, third] = (await loadRoutine(routine)).summary.jobs;
  await PATCH(request({ routine, jobFile: third.jobFile, proposal: "Keep this review", status: "reviewed" }, "PATCH"));
  const listing = await (await GET(request())).json();
  assert.equal(listing.summaries[0].jobs[0].execution.state, "not-started");
  assert.equal(listing.summaries[0].jobs[0].attempts, 0);
  assert.equal((await STOP(request({ routine, jobFile: "wrong.md" }, "DELETE"))).status, 404);
  const cancelled = await (await STOP(request({ routine, jobFile: first.jobFile }, "DELETE"))).json();
  assert.equal(cancelled.cancelled, 1); assert.equal(cancelled.stopped, false);
  let loaded = await loadRoutine(routine);
  assert.deepEqual(loaded.summary.jobs.map(item => item.status), ["failed", "queued", "reviewed"]);
  assert.match(loaded.summary.jobs[0].error!, /cancelled/i);
  assert.equal((await RECOVER(request({ routine, jobFile: second.jobFile }, "PATCH"))).status, 200);
  loaded = await loadRoutine(routine);
  assert.match(loaded.summary.jobs[1].error!, /did not start or was interrupted/);
  const retried = await (await RUN(request({ routine, jobFile: first.jobFile, model: "chatgpt" }))).json();
  assert.equal(retried.count, 1);
  loaded = await loadRoutine(routine);
  assert.deepEqual(loaded.summary.jobs.map(item => item.status), ["draft", "failed", "reviewed"]);
  assert.match(loaded.files.find(file => file.file === third.resultFile)!.content, /Keep this review/);
}));

test("orphaned running metadata is reported as interrupted without starting another writer", async () => fixture(async (_root, cli) => {
  const routine = await create([job("42001", "Interrupted writer")]);
  const jobFile = (await loadRoutine(routine)).summary.jobs[0].jobFile;
  await withRoutineLock(routine, async () => {
    const loaded = await loadRoutine(routine);
    await updateRoutineJob(routine, loaded.files, jobFile, { status: "running", attempts: 1, lastAttemptAt: "2026-11-30T10:00:00.000Z" });
  });
  const summary = localExecutionSummary((await loadRoutine(routine)).summary);
  assert.equal(summary.jobs[0].status, "failed");
  assert.equal(summary.jobs[0].execution?.state, "interrupted");
  assert.equal(summary.jobs[0].execution?.routineActive, false);
  assert.match(summary.jobs[0].error!, /no longer running/);
  // Exercise hosted-style status handling without switching this fixture's
  // local storage to Vercel Blob (there are intentionally no test credentials).
  process.env.LOCAL_CLI_CHAT_ENABLED = "false";
  assert.equal((await RECOVER(request({ routine }, "PATCH"))).status, 404);
  const hosted = await (await GET(request())).json();
  assert.equal(hosted.summaries[0].jobs[0].status, "running");
  assert.equal(hosted.summaries[0].jobs[0].execution, undefined);
  process.env.LOCAL_CLI_CHAT_ENABLED = "true";
  await cli(success);
  const retried = await (await RUN(request({ routine, jobFile, model: "chatgpt" }))).json();
  assert.equal(retried.count, 1);
  assert.equal((await loadRoutine(routine)).summary.jobs[0].attempts, 2);
}));

test("workspace setup failures become durable per-job errors instead of stranded queue entries", async () => fixture(async (root, cli) => {
  await cli(success);
  const routine = await create([job("43001", "Bad workspace configuration")]);
  const blockedPath = path.join(root, "not-a-directory");
  await writeFile(blockedPath, "synthetic workspace blocker");
  process.env.LOCAL_CHAT_WORKSPACES = blockedPath;
  const result = await (await RUN(request({ routine, model: "chatgpt" }))).json();
  assert.equal(result.failed, 1);
  const failed = (await loadRoutine(routine)).summary.jobs[0];
  assert.equal(failed.status, "failed"); assert.ok(failed.error);
  assert.equal(localExecutionSummary((await loadRoutine(routine)).summary).jobs[0].execution, undefined);
  process.env.LOCAL_CHAT_WORKSPACES = path.join(root, "workspaces");
  assert.equal((await (await RUN(request({ routine, model: "chatgpt" }))).json()).count, 1);
}));

test("legacy bulk metadata maps explicit source/result files and saved drafts outrank stale queue status", () => {
  const summary = summarizeRoutine("legacy_zain", [
    { file: "routine.json", content: JSON.stringify({ profile: "ZAIN", jobs: [{ recordId: "first", jobFile: "01_alpha.md", status: "queued" }, { recordId: "second", jobFile: "02_beta.md", resultFile: "beta-output.md", status: "queued" }] }) },
    { file: "01_alpha.md", content: "# Alpha\n- Job ID: 1" },
    { file: "02_beta.md", content: "# Beta\n- Job ID: 2" },
    { file: "beta-output.md", content: output },
  ]);
  assert.equal(summary.jobs.length, 2);
  assert.equal(summary.jobs[0].hasResult, false);
  assert.equal(summary.jobs[1].resultFile, "beta-output.md");
  assert.equal(summary.jobs[1].status, "draft");
});

test("MCP writes the exact member job, updates its status and never overwrites a saved draft", async () => fixture(async () => {
  const routine = await create([job("50001", "MCP first"), job("50002", "MCP second")]);
  const [, second] = (await loadRoutine(routine)).summary.jobs;
  const call = (name: string, args: Record<string, unknown>) => MCP(new NextRequest("http://127.0.0.1/api/mcp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }));
  const args = { routine, jobFile: second.jobFile, proposal: "MCP second draft", screeningAnswers: "Pending verification", researchNotes: "Synthetic evidence" };
  assert.equal((await call("write_proposal_result", { ...args, jobFile: "wrong.md" })).status, 400);
  assert.equal((await call("write_proposal_result", args)).status, 200);
  const loaded = await loadRoutine(routine);
  assert.deepEqual(loaded.summary.jobs.map(j => j.status), ["queued", "draft"]);
  assert.equal((await call("write_proposal_result", { ...args, proposal: "Do not overwrite" })).status, 400);
  assert.match((await loadRoutine(routine)).files.find(f => f.file === second.resultFile)!.content, /MCP second draft/);
  await PATCH(request({ routine, jobFile: loaded.summary.jobs[0].jobFile, proposal: "Human first draft", status: "reviewed" }, "PATCH"));
  const pending = await (await call("list_proposal_routines", {})).json();
  assert.deepEqual(pending.result.structuredContent.routines, []);
}));
