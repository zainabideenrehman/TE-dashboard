import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { buildCli, cliEnvironment, readJsonLines } from "../lib/local-cli";
import type { Conversation } from "../lib/local-chat";

const conversation: Conversation = { id: "synthetic-thread", model: "chatgpt", title: "Synthetic", cliSessionId: null, createdAt: "2026-11-30", updatedAt: "2026-11-30" };
test("CLI children inherit their own login location, not dashboard secrets or model API keys", () => {
  assert.deepEqual(cliEnvironment({ PATH: "/usr/bin", HOME: "/home/node", DASHBOARD_SESSION_SECRET: "private", DASHBOARD_USERS_JSON: "private", GOOGLE_APPLICATION_CREDENTIALS: "/private/key.json", OPENAI_API_KEY: "private", ANTHROPIC_API_KEY: "private", BLOB_READ_WRITE_TOKEN: "private" }), { NODE_ENV: process.env.NODE_ENV || "production", PATH: "/usr/bin", HOME: "/home/node" });
});
test("Codex may run in an empty workspace without granting filesystem writes", () => {
  const spec = buildCli("chatgpt", conversation, []);
  assert.ok(spec.args.includes("--skip-git-repo-check"));
  assert.deepEqual(spec.args.slice(0, 4), ["exec", "--json", "--sandbox", "read-only"]);
  assert.ok(!spec.args.includes("--yolo"));
  const resumed = buildCli("chatgpt", { ...conversation, cliSessionId: "saved-thread" }, []);
  assert.ok(resumed.args.indexOf("--sandbox") < resumed.args.indexOf("resume"));
  assert.equal(resumed.args[resumed.args.indexOf("resume") + 1], "saved-thread");
});

test("Codex JSONL thread IDs are persisted as CLI session IDs, separate from response text", async () => {
  const stdout = Readable.from([JSON.stringify({ type: "thread.started", thread_id: "synthetic-codex-thread" }) + "\n", JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "Synthetic response" } }) + "\n"]);
  const sessions: string[] = [], messages: string[] = [];
  await readJsonLines({ stdout }, text => messages.push(text), session => sessions.push(session), () => assert.fail("valid JSONL"));
  assert.deepEqual(sessions, ["synthetic-codex-thread"]);
  assert.deepEqual(messages, ["Synthetic response"]);
});

test("job writing overrides model and reasoning on fresh and resumed Codex calls only", () => {
  const options = { codex: { model: "gpt-6.2-sol", reasoningEffort: "ultra" as const } };
  for (const cliSessionId of [null, "saved-thread"]) {
    const session = { ...conversation, cliSessionId };
    const spec = buildCli("chatgpt", session, [], options);
    assert.equal(spec.args[spec.args.indexOf("--model") + 1], "gpt-6.2-sol");
    assert.equal(spec.args[spec.args.indexOf("--config") + 1], 'model_reasoning_effort="ultra"');
    assert.equal(spec.args[spec.args.indexOf("--sandbox") + 1], "read-only");
    if (cliSessionId) assert.ok(spec.args.indexOf("--model") > spec.args.indexOf("resume"));
    const chat = buildCli("chatgpt", session, []);
    assert.ok(!chat.args.includes("--model") && !chat.args.includes("--config"));
    assert.deepEqual(buildCli("claude", session, [], options), buildCli("claude", session, []));
  }
});
