import test from "node:test";
import assert from "node:assert/strict";
import { sourceProblems } from "../scripts/check-source.mjs";

test("source safety blocks runtime files and recognized secrets, not examples or synthetic fixtures", () => {
  for (const file of [".env.production", ".data/history.json", "keys/service-account.json", "workspaces/thread/output.json", "dashboard-accounts.json", "private.pem"]) assert.ok(sourceProblems(file, "").length, file);
  assert.deepEqual(sourceProblems(".env.example", "MODEL_ENABLED=true"), []);
  assert.deepEqual(sourceProblems("tests/auth.test.ts", 'const secret = "synthetic"'), []);
  assert.ok(sourceProblems("leak.ts", "ghp_" + "x".repeat(40)).includes("credential-like token"));
  assert.ok(sourceProblems("leak.json", "-----BEGIN " + "PRIVATE KEY-----" + "x".repeat(40)).includes("private key material"));
});
