import test from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { POST as CREATE, PATCH as SAVE } from "../app/api/integrations/routines/route";
import { POST as RUN, DELETE as STOP } from "../app/api/integrations/routines/run/route";
import { GET, POST } from "../app/api/integrations/routines/revisions/route";
import { activeProposalRun } from "../lib/proposal-execution";
import { draftFingerprint, readProposalHistory } from "../lib/proposal-history";
import { loadRoutine } from "../lib/proposal-routine";
import { proposalPrompt, readProposalKnowledge } from "../lib/proposal-writer";
import { proposalChecks } from "../lib/proposal-quality";
import { readWritingSettings, saveWritingSettings } from "../lib/writing-settings";

const result = (proposal: string) => `## Proposal\n${proposal}\n\n## Screening answers\nPending verification: questions not supplied\n\n## Research notes\nSynthetic review notes`;
const success = (proposal: string, delay = 0) => `setTimeout(()=>{process.stdout.write(JSON.stringify({type:'thread.started',thread_id:'saved-synthetic-thread'})+'\\n');process.stdout.write(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:${JSON.stringify(result(proposal))}}})+'\\n')},${delay});`;
const req = (body: unknown, method = "POST") => new NextRequest("http://127.0.0.1/api/integrations/routines/revisions", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

async function fixture(action: (f: { routine: string; jobFile: string; root: string; cli: (code: string) => Promise<void>; current: () => Promise<Awaited<ReturnType<typeof state>>>; revise: (instruction?: string) => Promise<Response> }) => Promise<void>) {
  const keys = ["PROPOSAL_KNOWLEDGE_DIR", "CODEX_BIN", "LOCAL_CHAT_WORKSPACES", "VERCEL", "LOCAL_CLI_CHAT_ENABLED", "PROPOSAL_RUN_TIMEOUT_MS"];
  const original = new Map(keys.map(key => [key, process.env[key]]));
  const root = await mkdtemp(path.join(os.tmpdir(), "te-proposal-revision-"));
  process.env.PROPOSAL_KNOWLEDGE_DIR = root; process.env.CODEX_BIN = path.join(root, "cli.mjs"); process.env.LOCAL_CHAT_WORKSPACES = path.join(root, "workspaces"); process.env.LOCAL_CLI_CHAT_ENABLED = "true";
  delete process.env.VERCEL; delete process.env.PROPOSAL_RUN_TIMEOUT_MS;
  const cli = async (code: string) => {
    const checkSettings = `const args=process.argv.slice(2);if(args[args.indexOf('--model')+1]!=='gpt-6.2-sol'||args[args.indexOf('--config')+1]!=='model_reasoning_effort="ultra"')throw Error('Proposal calls must use the approved model and Ultra reasoning');`;
    await writeFile(process.env.CODEX_BIN!, `#!/usr/bin/env node\n${checkSettings}\n${code}`);
    await chmod(process.env.CODEX_BIN!, 0o700);
  };
  try {
    await cli(success("Original synthetic proposal"));
    const created = await CREATE(req({ profile: "ZAIN", records: [{ recordId: "synthetic-revision", kind: "relevant-jobs", source: { spreadsheetId: "synthetic", tab: "Relevant Jobs", row: 2 }, fields: { "Job ID": "123456789", "Job Title": "Synthetic Shopify checkout", "Required Skills": "Shopify checkout", "Job Type": "Fixed", "Budget Max": "500", "Job Description": "Fix Shopify checkout retries and duplicate orders with idempotent Stripe webhook processing and focused tests." }, issues: [] }] }));
    const { folder: routine } = await created.json();
    const jobFile = (await loadRoutine(routine)).summary.jobs[0].jobFile;
    assert.equal((await (await RUN(req({ routine, model: "chatgpt" }))).json()).count, 1);
    const current = () => state(routine, jobFile);
    const revise = async (instruction = "Make this more concrete") => POST(req({ routine, jobFile, model: "chatgpt", instruction, baseHash: (await current()).baseHash }));
    await action({ routine, jobFile, root, cli, current, revise });
  } finally { for (const [key, value] of original) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } await rm(root, { recursive: true, force: true }); }
}
async function state(routine: string, jobFile: string) {
  const response = await GET(new NextRequest(`http://127.0.0.1/api/integrations/routines/revisions?${new URLSearchParams({ routine, jobFile })}`));
  assert.equal(response.status, 200);
  return response.json();
}

test("generation and multiple revisions retain job evidence, exact CLI session, and all draft versions", async () => fixture(async ({ routine, jobFile, cli, current, revise }) => {
  let snapshot = await current();
  assert.equal(snapshot.history.entries.length, 1); assert.equal(snapshot.history.entries[0].kind, "generated");
  assert.equal(snapshot.history.evidence.wordLimit, 250);
  assert.equal(snapshot.history.session, undefined, "Internal CLI session metadata is not sent to the browser");
  await cli(`if(!process.argv.includes('resume')||!process.argv.includes('saved-synthetic-thread'))process.exit(7);${success("Second synthetic proposal")}`);
  assert.equal((await revise()).status, 200);
  snapshot = await current(); assert.equal(snapshot.history.entries.length, 2); assert.equal(snapshot.result.proposal, "Second synthetic proposal");
  await cli(success("Third synthetic proposal"));
  assert.equal((await revise("Shorten the opening")).status, 200);
  snapshot = await current(); assert.equal(snapshot.history.entries.length, 3); assert.equal(snapshot.history.entries[2].instruction, "Shorten the opening");
  assert.equal(snapshot.history.entries[0].result.proposal, "Original synthetic proposal");
  assert.equal((await loadRoutine(routine)).summary.jobs.length, 1, "Journals are not parsed as job briefs");
  assert.equal((await readProposalHistory(routine, jobFile)).session?.cliSessionId, "saved-synthetic-thread");
}));

test("human edits are preserved and stale editor hashes cannot overwrite them", async () => fixture(async ({ routine, jobFile, current, revise }) => {
  const original = await current();
  assert.equal((await SAVE(req({ routine, jobFile, proposal: "Human edit", status: "reviewed", baseHash: original.baseHash }, "PATCH"))).status, 200);
  assert.equal((await POST(req({ routine, jobFile, model: "chatgpt", instruction: "Revise", baseHash: original.baseHash }))).status, 409);
  assert.equal((await SAVE(req({ routine, jobFile, proposal: "Stale copy", baseHash: original.baseHash }, "PATCH"))).status, 409);
  const snapshot = await current(); assert.equal(snapshot.result.proposal, "Human edit"); assert.ok(snapshot.history.entries.some((entry: { kind: string }) => entry.kind === "manual"));
  assert.equal((await revise()).status, 200);
}));

test("concurrent human save wins over an in-flight AI revision and candidate remains recoverable", async () => fixture(async ({ routine, jobFile, current, cli, revise }) => {
  await cli(success("Candidate revision", 400));
  const base = await current();
  const running = revise();
  for (let i = 0; i < 100 && !activeProposalRun(routine); i++) await new Promise(resolve => setTimeout(resolve, 5));
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal((await SAVE(req({ routine, jobFile, proposal: "Concurrent human edit", status: "reviewed", baseHash: base.baseHash }, "PATCH"))).status, 200);
  const response = await running; assert.equal(response.status, 200); assert.equal((await response.json()).applied, false);
  const snapshot = await current(); assert.equal(snapshot.result.proposal, "Concurrent human edit");
  assert.equal(snapshot.history.entries.at(-1).result.proposal, "Candidate revision"); assert.equal(snapshot.history.entries.at(-1).applied, false);
  assert.equal((await loadRoutine(routine)).summary.jobs[0].status, "reviewed");
}));

test("usage failure, cancellation and duplicate requests preserve the saved proposal and release the writer", async () => fixture(async ({ routine, jobFile, cli, current, revise }) => {
  await cli("process.stderr.write('Usage limit reached');process.exit(1)");
  assert.equal((await revise()).status, 400);
  assert.equal((await current()).result.proposal, "Original synthetic proposal");
  assert.match((await current()).history.lastError, /usage limit/i);
  assert.equal(activeProposalRun(routine), undefined);
  await cli("setInterval(()=>{},1000)");
  const running = revise();
  for (let i = 0; i < 100 && !activeProposalRun(routine); i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal((await revise("Duplicate")).status, 409);
  assert.equal((await STOP(req({ routine }, "DELETE"))).status, 200);
  assert.equal((await running).status, 400); assert.equal(activeProposalRun(routine), undefined);
  assert.equal((await current()).result.proposal, "Original synthetic proposal");
  assert.equal((await loadRoutine(routine)).summary.jobs[0].status, "draft");
  assert.equal((await POST(req({ routine, jobFile: "wrong.md", model: "chatgpt", instruction: "Test", baseHash: (await current()).baseHash }))).status, 404);
  assert.equal((await POST(req({ routine, jobFile, model: "other", instruction: "Test", baseHash: (await current()).baseHash }))).status, 400);
  process.env.LOCAL_CLI_CHAT_ENABLED = "false";
  assert.equal((await revise()).status, 404);
}));

test("retrieval reads only approved files, records short-budget rules, and can reuse unchanged knowledge", async () => fixture(async ({ root }) => {
  await mkdir(path.join(root, "_reference", "portfolio"), { recursive: true });
  await writeFile(path.join(root, "_reference", "portfolio", "case-study-checkout-plus.md"), "# Checkout Plus\n**URL:** checkout.test\nShopify checkout protection");
  await writeFile(path.join(root, "AGENTS.md"), "Never invent proof.");
  await writeFile(path.join(root, "account-private.md"), "MUST NOT ENTER PROMPT");
  // Once seeded, writing inputs are dashboard state; repo edits no longer
  // silently change the prompt used by a subsequent generation.
  const settings = await readWritingSettings();
  settings.config.profiles.ZAIN.smallBudgetWordLimit = 100;
  settings.config.documents.push(
    { id: "checkout", name: "Checkout proof", sourcePath: "_reference/portfolio/case-study-checkout-plus.md", content: "# Checkout Plus\n**URL:** checkout.test\nShopify checkout protection", enabled: true, profiles: ["ZAIN", "HASSAN"], stages: ["proposal", "revision", "reply", "followup"] },
    { id: "rules", name: "Writing rules", sourcePath: "AGENTS.md", content: "Never invent proof.", enabled: true, profiles: ["ZAIN", "HASSAN"], stages: ["proposal", "revision", "reply", "followup"] },
  );
  await saveWritingSettings(settings.config, settings.config.revision);
  const brief = "# Shopify checkout\n\n## Required Skills\nShopify\n\n## Job Type\nFixed\n\n## Budget Max\n500";
  const pack = await readProposalKnowledge(brief, "ZAIN");
  assert.equal(pack.evidence.catalogCount, 0, "Bundled case studies are no longer fallback project evidence"); assert.equal(pack.evidence.wordLimit, 100);
  assert.ok(pack.evidence.fingerprint); assert.doesNotMatch(pack.content, /MUST NOT ENTER PROMPT/);
  const current = { proposal: "Previous draft", screeningAnswers: "", researchNotes: "" };
  const full = proposalPrompt("ZAIN", brief, pack, { instruction: "Revise", current });
  assert.doesNotMatch(full, /Never invent proof\./, "Archived file instructions are not sent");
  assert.match(full, /Name a relevant public project/); assert.match(full, /Previous draft/);
  const reused = proposalPrompt("ZAIN", brief, pack, { instruction: "Revise", current, reuseKnowledge: true });
  assert.doesNotMatch(reused, /Never invent proof\./); assert.equal(reused, full, "Compact instructions and summaries remain explicit even on resumed runs");
  const checks = proposalChecks({ ...current, proposal: "word ".repeat(101) }, pack.evidence);
  assert.ok(checks.some(check => check.id === "length"));
  assert.notEqual(draftFingerprint(current), draftFingerprint({ ...current, proposal: "Changed" }));
  assert.ok((await readdir(root)).includes("account-private.md"));
}));

test("production revision writes reject cross-origin requests without weakening same-origin validation", async () => {
  const previous = process.env.NODE_ENV;
  Object.assign(process.env, { NODE_ENV: "production" });
  try {
    const originRequest = (origin: string) => new NextRequest("http://127.0.0.1/api/integrations/routines/revisions", { method: "POST", headers: { host: "127.0.0.1", origin, "content-type": "application/json" }, body: "{}" });
    assert.equal((await POST(originRequest("https://untrusted.example"))).status, 403);
    assert.equal((await POST(originRequest("http://127.0.0.1"))).status, 400, "Same-origin input passes the origin gate, then receives normal body validation");
  } finally { if (previous === undefined) Reflect.deleteProperty(process.env, "NODE_ENV"); else Object.assign(process.env, { NODE_ENV: previous }); }
});
