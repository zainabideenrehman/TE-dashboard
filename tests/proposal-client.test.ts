import test from "node:test";
import assert from "node:assert/strict";
import { runProposalWriter } from "../lib/proposal-client";

test("a status-refresh HTTP 500 cannot prevent or fail a successful proposal run", async () => {
  const calls: string[] = [];
  const result = await runProposalWriter(async () => { calls.push("start"); return { count: 1 }; }, async () => { calls.push("refresh"); throw Error("HTTP 500"); }, error => { calls.push((error as Error).message); });
  assert.deepEqual(result, { count: 1 });
  assert.deepEqual(calls, ["start", "refresh", "HTTP 500"]);
});

test("an unresolved refresh never holds up starting or finishing a writer", async () => {
  assert.equal(await runProposalWriter(async () => "draft saved", () => new Promise(() => undefined), () => undefined), "draft saved");
});

test("writer failures remain visible and are not retried automatically", async () => {
  let starts = 0;
  await assert.rejects(runProposalWriter(async () => { starts++; throw Error("writer failed"); }, async () => undefined, () => undefined), /writer failed/);
  assert.equal(starts, 1);
});
