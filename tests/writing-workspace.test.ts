import test from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { GET as SETTINGS, PUT as SAVE_SETTINGS } from "../app/api/integrations/writing/route";
import { GET as THREAD, POST as MESSAGE } from "../app/api/integrations/routines/thread/route";
import { GET as VERSIONS, POST as REVISE } from "../app/api/integrations/routines/revisions/route";
import { POST as RUN } from "../app/api/integrations/routines/run/route";
import { createProposalRoutine, loadRoutine } from "../lib/proposal-routine";
import { readProposalHistory } from "../lib/proposal-history";
import { readProposalKnowledge, writeWithCli, writerError } from "../lib/proposal-writer";
import { readWritingSettings, saveWritingSettings } from "../lib/writing-settings";
import { validateWritingConfig } from "../lib/writing-config";
import { stageForJob } from "../lib/apply-jobs-view";
import type { UpworkKnowledgeRecord } from "../lib/domain";
import { accounts, cookieName, createSession } from "../lib/auth";

const req = (body: unknown, method = "POST") => new NextRequest("http://127.0.0.1/api/integrations/writing", { method, headers: { host: "127.0.0.1", "content-type": "application/json" }, body: JSON.stringify(body) });
const get = (routine: string, jobFile: string, extra = "") => new NextRequest(`http://127.0.0.1/api/integrations/routines/revisions?${new URLSearchParams({ routine, jobFile })}${extra}`, { headers: { host: "127.0.0.1" } });
const job = (id: string): UpworkKnowledgeRecord => ({ recordId: id, kind: "relevant-jobs", source: { spreadsheetId: "synthetic", tab: "Relevant Jobs", row: 2 }, fields: { "Job ID": id, "Job Title": "Synthetic Shopify checkout", "Required Skills": "Shopify checkout", "Job Description": "Improve the checkout without changing unrelated services." }, issues: [] });

async function fixture(action: (f: { root: string; logs: () => Promise<{ prompt: string; args: string[] }[]>; failCli: () => Promise<void> }) => Promise<void>) {
  const keys = ["PROPOSAL_KNOWLEDGE_DIR", "CODEX_BIN", "LOCAL_CHAT_WORKSPACES", "DATA_MODE", "CONFIG_STORAGE", "VERCEL", "LOCAL_CLI_CHAT_ENABLED", "REGISTRY_NAMESPACE"];
  const previous = new Map(keys.map(key => [key, process.env[key]])), cwd = process.cwd();
  const root = await mkdtemp(path.join(os.tmpdir(), "te-writing-workspace-"));
  try {
    process.chdir(root); delete process.env.VERCEL; delete process.env.REGISTRY_NAMESPACE;
    process.env.DATA_MODE = "DEMO"; process.env.CONFIG_STORAGE = "local"; process.env.LOCAL_CLI_CHAT_ENABLED = "true";
    process.env.PROPOSAL_KNOWLEDGE_DIR = path.join(root, "knowledge"); process.env.CODEX_BIN = path.join(root, "cli.mjs"); process.env.LOCAL_CHAT_WORKSPACES = path.join(root, "workspaces");
    await mkdir(path.join(root, "knowledge", "_reference", "portfolio"), { recursive: true });
    await writeFile(path.join(root, "knowledge", "AGENTS.md"), "Never invent evidence. SEED_RULE");
    await writeFile(path.join(root, "knowledge", "private-account.md"), "PRIVATE_CONFIG_MUST_NOT_APPEAR");
    await symlink(path.join(root, "knowledge", "private-account.md"), path.join(root, "knowledge", "_reference", "linked.md"));
    await writeFile(path.join(root, "knowledge", "_reference", "portfolio", "case-study-checkout.md"), "# Checkout Proof\n**URL:** https://checkout.test\nShopify checkout testing.");
    const log = path.join(root, "requests.jsonl");
    await writeFile(process.env.CODEX_BIN, `#!/usr/bin/env node\nimport fs from 'node:fs';const prompt=process.argv.at(-1);fs.appendFileSync(${JSON.stringify(log)},JSON.stringify({prompt,args:process.argv.slice(2)})+'\\n');const message=prompt.includes('Return exactly ## Message');process.stdout.write(JSON.stringify({type:'thread.started',thread_id:'synthetic-owner-session'})+'\\n');process.stdout.write(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:message?'## Message\\nA grounded client reply.\\n\\n## Internal notes\\nVerify availability before sending.':'## Proposal\\nA specific synthetic proposal.\\n\\n## Screening answers\\nPending verification\\n\\n## Research notes\\nDocumented checkout proof.'}})+'\\n');`);
    await chmod(process.env.CODEX_BIN, 0o700);
    await action({ root, logs: async () => (await readFile(log, "utf8").catch(() => "")).split("\n").filter(Boolean).map(line => JSON.parse(line)), failCli: () => writeFile(process.env.CODEX_BIN!, "#!/usr/bin/env node\nprocess.stderr.write('Usage limit reached');process.exit(1);") });
  } finally { process.chdir(cwd); for (const [key, value] of previous) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } await rm(root, { recursive: true, force: true }); }
}

test("writing settings seed only approved files once, support scoped profile skills, revision restore and conflict-safe saves", async () => fixture(async ({ root }) => {
  const response = await SETTINGS(new NextRequest("http://127.0.0.1/api/integrations/writing", { headers: { host: "127.0.0.1" } })); assert.equal(response.status, 200);
  const first = await response.json(); assert.equal(first.config.revision, 1); assert.match(first.guardrails, /cannot submit/);
  assert.ok(first.config.documents.some((doc: { sourcePath: string }) => doc.sourcePath === "AGENTS.md"));
  assert.ok(!first.config.documents.some((doc: { name: string }) => /private-account|linked/.test(doc.name)));
  await writeFile(path.join(root, "knowledge", "AGENTS.md"), "REPOSITORY_EDIT_MUST_NOT_REPLACE_SAVED_SETTINGS");
  assert.match((await readWritingSettings()).config.documents.find(doc => doc.sourcePath === "AGENTS.md")!.content, /SEED_RULE/);
  const config = structuredClone(first.config); config.profiles.ZAIN.bio = "Zain approved profile fact"; config.profiles.ZAIN.prompts.proposal = "ZAIN_INITIAL_PROMPT";
  config.documents.push({ id: "zain-skill", name: "Zain hook", content: "ZAIN_ONLY_INITIAL_SKILL", enabled: true, profiles: ["ZAIN"], stages: ["proposal"] });
  assert.equal((await SAVE_SETTINGS(req({ config, baseRevision: 1 }, "PUT"))).status, 200);
  assert.equal((await SAVE_SETTINGS(req({ config, baseRevision: 1 }, "PUT"))).status, 409);
  const zain = await readProposalKnowledge("Shopify checkout", "ZAIN"); assert.match(zain.content, /ZAIN_ONLY_INITIAL_SKILL/); assert.equal(zain.writing?.profilePrompt, "ZAIN_INITIAL_PROMPT");
  assert.doesNotMatch((await readProposalKnowledge("Shopify checkout", "HASSAN")).content, /ZAIN_ONLY_INITIAL_SKILL/);
  assert.doesNotMatch((await readProposalKnowledge("Shopify checkout", "ZAIN", undefined, "reply")).content, /ZAIN_ONLY_INITIAL_SKILL/);
  const old = await readWritingSettings(1); assert.equal(old.config.profiles.ZAIN.bio, "");
  const restored = await saveWritingSettings(old.config, 2); assert.equal(restored.config.revision, 3); assert.equal(restored.config.profiles.ZAIN.bio, "");
  assert.equal((await readWritingSettings(2)).config.profiles.ZAIN.bio, "Zain approved profile fact");
  assert.throws(() => validateWritingConfig({ ...config, documents: [{ ...config.documents[0], sourcePath: "../../key/secret.md" }] }), /identifier/);
  const invalid = structuredClone(config); invalid.profiles.ZAIN.wordLimit = 0; assert.throws(() => validateWritingConfig(invalid), /Word limits/);
}));

test("every proposal/revision uses dashboard instructions and stores immutable actual prompts without exposing CLI session metadata", async () => fixture(async ({ logs }) => {
  const settings = await readWritingSettings(); settings.config.profiles.ZAIN.prompts.proposal = "FIRST_VERSION_PROMPT";
  await saveWritingSettings(settings.config, 1);
  const created = await createProposalRoutine([job("81001")], "ZAIN"), routine = created.folder, jobFile = (await loadRoutine(routine)).summary.jobs[0].jobFile;
  assert.equal((await (await RUN(req({ routine, model: "chatgpt" }))).json()).count, 1);
  let data = await (await VERSIONS(get(routine, jobFile))).json();
  assert.equal(data.history.entries[0].input, undefined); assert.equal(data.history.session, undefined);
  const firstId = data.history.entries[0].id;
  const firstInput = await (await VERSIONS(get(routine, jobFile, `&input=${firstId}`))).json();
  assert.equal(firstInput.input.prompt, (await logs())[0].prompt); assert.match(firstInput.input.prompt, /FIRST_VERSION_PROMPT/); assert.equal(firstInput.input.configRevision, 2);
  const next = await readWritingSettings(); next.config.profiles.ZAIN.prompts.revision = "NEW_REVISION_RULE"; await saveWritingSettings(next.config, 2);
  assert.equal((await REVISE(req({ routine, jobFile, model: "chatgpt", instruction: "Make the opening more specific", baseHash: data.baseHash }))).status, 200);
  data = await (await VERSIONS(get(routine, jobFile))).json(); assert.equal(data.history.entries.length, 2); assert.equal(data.history.thread.messages.length, 4);
  const second = await (await VERSIONS(get(routine, jobFile, `&input=${data.history.entries[1].id}`))).json();
  assert.match(second.input.prompt, /NEW_REVISION_RULE/); assert.equal(second.input.configRevision, 3); assert.ok((await logs())[1].args.includes("resume"));
  assert.deepEqual((await (await VERSIONS(get(routine, jobFile, `&input=${firstId}`))).json()).input, firstInput.input);
  assert.equal((await VERSIONS(get(routine, "foreign.md", `&input=${firstId}`))).status, 404);
}));

test("job thread preserves research and profile identity, drafts replies/followups without sending or replacing proposals, and saves edits safely", async () => fixture(async ({ logs, failCli }) => {
  const settings = await readWritingSettings(); settings.config.profiles.ZAIN.prompts.reply = "ZAIN_REPLY_SKILL"; await saveWritingSettings(settings.config, 1);
  const created = await createProposalRoutine([job("82001")], "ZAIN"), routine = created.folder, jobFile = (await loadRoutine(routine)).summary.jobs[0].jobFile;
  await RUN(req({ routine, model: "chatgpt" }));
  const before = await (await VERSIONS(get(routine, jobFile))).json();
  assert.equal((await MESSAGE(req({ routine, jobFile, action: "generate", stage: "reply", model: "chatgpt" }))).status, 409);
  const client = "Can you explain the checkout test coverage?";
  assert.equal((await MESSAGE(req({ routine, jobFile, action: "client-message", content: client }))).status, 200); assert.equal((await logs()).length, 1);
  const reply = await MESSAGE(req({ routine, jobFile, action: "generate", stage: "reply", model: "chatgpt", instruction: "Answer directly without a timeline" })); assert.equal(reply.status, 200);
  const drafted = await reply.json(); assert.equal(drafted.draftOnly, true); assert.equal(drafted.message.input, undefined); assert.equal(drafted.message.content, "A grounded client reply.");
  const current = await (await THREAD(get(routine, jobFile))).json(), message = current.thread.messages.at(-1);
  assert.equal(message.role, "assistant"); assert.equal(message.stage, "reply"); assert.ok(message.contentHash);
  const input = await (await THREAD(get(routine, jobFile, `&input=${message.id}`))).json();
  assert.match(input.input.prompt, /ZAIN_REPLY_SKILL/); assert.match(input.input.prompt, /checkout test coverage/); assert.match(input.input.prompt, /Documented checkout proof/); assert.match(input.input.prompt, /A specific synthetic proposal/);
  assert.equal((await (await VERSIONS(get(routine, jobFile))).json()).baseHash, before.baseHash);
  const edit = { routine, jobFile, action: "edit-draft", messageId: message.id, content: "Human-reviewed reply draft.", baseHash: message.contentHash };
  assert.equal((await MESSAGE(req(edit))).status, 200); assert.equal((await MESSAGE(req(edit))).status, 409);
  const updated = await (await THREAD(get(routine, jobFile))).json(); assert.equal(updated.thread.messages.at(-1).edits[0].content, "A grounded client reply.");
  assert.equal((await MESSAGE(req({ routine, jobFile, action: "submitted" }))).status, 400);
  assert.equal((await MESSAGE(req({ routine, jobFile, action: "submitted", confirmed: true }))).status, 200);
  const summary = (await loadRoutine(routine)).summary, saved = summary.jobs[0]; assert.ok(saved.submittedAt);
  assert.equal(stageForJob(job("82001"), { ...saved, routine, profile: "ZAIN" }, new Set()), "applied");
  assert.equal((await MESSAGE(req({ routine, jobFile, action: "generate", stage: "followup", model: "chatgpt" }))).status, 200);
  const hassan = await createProposalRoutine([job("82001")], "HASSAN"), hassanFile = (await loadRoutine(hassan.folder)).summary.jobs[0].jobFile; await RUN(req({ routine: hassan.folder, model: "chatgpt" }));
  assert.equal((await THREAD(get(hassan.folder, hassanFile, `&input=${message.id}`))).status, 404);
  assert.ok(!(await (await THREAD(get(hassan.folder, hassanFile))).json()).thread.messages.some((item: { content: string }) => item.content === client));
  await failCli(); assert.equal((await MESSAGE(req({ routine, jobFile, action: "generate", stage: "reply", model: "chatgpt" }))).status, 400);
  assert.match((await readProposalHistory(routine, jobFile)).thread!.lastError!, /usage limit/i);
  assert.equal((await (await VERSIONS(get(routine, jobFile))).json()).baseHash, before.baseHash);
}));

test("new writing and conversation endpoints retain production authentication and origin guards", async () => {
  const previous = process.env.NODE_ENV; Object.assign(process.env, { NODE_ENV: "production" });
  try {
    assert.equal((await SETTINGS(new NextRequest("http://127.0.0.1/api/integrations/writing"))).status, 401);
    assert.equal((await SAVE_SETTINGS(req({}, "PUT"))).status, 401);
    assert.equal((await THREAD(new NextRequest("http://127.0.0.1/api/integrations/routines/thread"))).status, 401);
    assert.equal((await MESSAGE(req({}))).status, 401);
  } finally { if (previous === undefined) Reflect.deleteProperty(process.env, "NODE_ENV"); else Object.assign(process.env, { NODE_ENV: previous }); }
});

test("authenticated settings and thread changes still reject cross-origin requests", async () => {
  const keys = ["NODE_ENV", "DASHBOARD_USERS_JSON", "DASHBOARD_SESSION_SECRET", "DASHBOARD_ORIGIN"];
  const previous = new Map(keys.map(key => [key, process.env[key]]));
  try {
    Object.assign(process.env, { NODE_ENV: "production", DASHBOARD_USERS_JSON: JSON.stringify([{ email: "owner@synthetic.test", salt: "a".repeat(32), hash: "b".repeat(128) }]), DASHBOARD_SESSION_SECRET: "synthetic-writing-test-".repeat(3), DASHBOARD_ORIGIN: "https://dashboard.synthetic.test" });
    const cookie = `${cookieName}=${createSession(accounts()[0])}`;
    const foreign = (method: string) => new NextRequest("https://dashboard.synthetic.test/api/integrations/writing", { method, headers: { host: "dashboard.synthetic.test", origin: "https://untrusted.test", cookie, "content-type": "application/json" }, body: "{}" });
    assert.equal((await SAVE_SETTINGS(foreign("PUT"))).status, 403);
    assert.equal((await MESSAGE(foreign("POST"))).status, 403);
  } finally { for (const [key, value] of previous) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } }
});

test("oversized input never spawns a CLI and validation errors are not misreported as subscription limits", async () => fixture(async ({ logs }) => {
  const config = (await readWritingSettings()).config;
  config.commonPrompt = "SYNTHETIC_TEST_".repeat(2400);
  await assert.rejects(saveWritingSettings(config, 1), /Shared prompt must be text/);
  const prompt = "あ".repeat(40_001);
  await assert.rejects(writeWithCli({ model: "chatgpt", title: "Synthetic", prompt, signal: new AbortController().signal }), /safe input size/);
  assert.equal((await logs()).length, 0);
  assert.equal(writerError(Error("This job conversation exceeds the safe context limit.")), "This job conversation exceeds the safe context limit.");
  assert.match(writerError(Error("Usage limit reached")), /no automatic retry/);
}));
