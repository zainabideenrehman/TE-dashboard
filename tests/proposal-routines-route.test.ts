import test from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import { NextRequest } from "next/server";
import type { UpworkKnowledgeRecord } from "../lib/domain";
import { GET, PATCH, POST } from "../app/api/integrations/routines/route";
import { POST as RUN } from "../app/api/integrations/routines/run/route";

const job: UpworkKnowledgeRecord = {
  recordId: "route-job-1",
  kind: "relevant-jobs",
  source: { spreadsheetId: "sheet", tab: "Relevant Jobs", row: 7 },
  fields: { "Job ID": "upwork-1", "Job Title": "Route test proposal", "Job URL": "https://www.upwork.com/jobs/~upwork-1", "Job Description": "Implement a synthetic admin form with server validation and regression tests without changing unrelated workflows." },
  issues: [],
};

test("routine API keeps local folder IDs safe and persists a job-attached review", async () => {
  const originalRoot = process.env.PROPOSAL_KNOWLEDGE_DIR;
  const originalVercel = process.env.VERCEL;
  const root = await mkdtemp(os.tmpdir() + "/te-routine-api-");
  delete process.env.VERCEL;
  delete process.env.BLOB_READ_WRITE_TOKEN;
  process.env.PROPOSAL_KNOWLEDGE_DIR = root;
  try {
    const createdResponse = await POST(new NextRequest("http://127.0.0.1/api/integrations/routines", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ profile: "ZAIN", records: [job] }) }));
    assert.equal(createdResponse.status, 200);
    const created = await createdResponse.json() as { folder: string; count: number };
    assert.equal(created.count, 1);
    assert.match(created.folder, /^\d{4}-\d{2}-\d{2}T/);
    assert.ok(!created.folder.includes("/"));

    const listResponse = await GET(new NextRequest("http://127.0.0.1/api/integrations/routines"));
    const listed = await listResponse.json() as { routines: string[]; summaries: Array<{ jobs: Array<{ recordId: string; hasResult: boolean }> }> };
    assert.deepEqual(listed.routines, [created.folder]);
    assert.deepEqual(listed.summaries[0].jobs.map(item => [item.recordId, item.hasResult]), [["route-job-1", false]]);

    const briefFile = `${"01"}_route-test-proposal.md`;
    const savedResponse = await PATCH(new NextRequest("http://127.0.0.1/api/integrations/routines", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ routine: created.folder, jobFile: briefFile, proposal: "Draft body", screeningAnswers: "Pending verification", researchNotes: "Reviewed locally" }) }));
    assert.equal(savedResponse.status, 200);

    const selectedResponse = await GET(new NextRequest(`http://127.0.0.1/api/integrations/routines?routine=${encodeURIComponent(created.folder)}`));
    const selected = await selectedResponse.json() as { files: Array<{ file: string; content: string }> };
    const result = selected.files.find(file => file.file.endsWith(".result.md"));
    assert.ok(result);
    assert.match(result.content, /Draft body/);
    assert.match(await readFile(`${root}/proposals/${created.folder}/${result.file}`, "utf8"), /Pending verification/);
  } finally {
    if (originalRoot === undefined) delete process.env.PROPOSAL_KNOWLEDGE_DIR;
    else process.env.PROPOSAL_KNOWLEDGE_DIR = originalRoot;
    if (originalVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = originalVercel;
    await rm(root, { recursive: true, force: true });
  }
});

test("local run route executes one job and writes a draft result", async () => {
  const original = { root: process.env.PROPOSAL_KNOWLEDGE_DIR, codex: process.env.CODEX_BIN, db: process.env.CHAT_DB_PATH, workspaces: process.env.LOCAL_CHAT_WORKSPACES, vercel: process.env.VERCEL };
  const root = await mkdtemp(os.tmpdir() + "/te-routine-run-");
  const fakeCli = `${root}/fake-codex.mjs`;
  await writeFile(fakeCli, "#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'## Proposal\\nGenerated locally\\n\\n## Screening answers\\nPending verification\\n\\n## Research notes\\nKnowledge selected: none'}})+'\\n');\n");
  await chmod(fakeCli, 0o755);
  delete process.env.VERCEL;
  delete process.env.BLOB_READ_WRITE_TOKEN;
  process.env.PROPOSAL_KNOWLEDGE_DIR = root;
  process.env.CODEX_BIN = fakeCli;
  process.env.CHAT_DB_PATH = `${root}/chat.sqlite`;
  process.env.LOCAL_CHAT_WORKSPACES = `${root}/workspaces`;
  try {
    const created = await (await POST(new NextRequest("http://127.0.0.1/api/integrations/routines", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ profile: "HASSAN", records: [job] }) }))).json() as { folder: string };
    const runResponse = await RUN(new NextRequest("http://127.0.0.1/api/integrations/routines/run", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ routine: created.folder, model: "chatgpt" }) }));
    assert.equal(runResponse.status, 200);
    assert.deepEqual((await runResponse.json()).count, 1);
    const selected = await (await GET(new NextRequest(`http://127.0.0.1/api/integrations/routines?routine=${encodeURIComponent(created.folder)}`))).json() as { files: Array<{ file: string; content: string }> };
    const result = selected.files.find(file => file.file.endsWith(".result.md"));
    assert.ok(result);
    assert.match(result.content, /Generated locally/);
  } finally {
    if (original.root === undefined) delete process.env.PROPOSAL_KNOWLEDGE_DIR; else process.env.PROPOSAL_KNOWLEDGE_DIR = original.root;
    if (original.codex === undefined) delete process.env.CODEX_BIN; else process.env.CODEX_BIN = original.codex;
    if (original.db === undefined) delete process.env.CHAT_DB_PATH; else process.env.CHAT_DB_PATH = original.db;
    if (original.workspaces === undefined) delete process.env.LOCAL_CHAT_WORKSPACES; else process.env.LOCAL_CHAT_WORKSPACES = original.workspaces;
    if (original.vercel === undefined) delete process.env.VERCEL; else process.env.VERCEL = original.vercel;
    await rm(root, { recursive: true, force: true });
  }
});
