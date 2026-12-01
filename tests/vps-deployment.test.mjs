import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { prepareVpsConfiguration } from "../scripts/prepare-vps.mjs";
import nextConfig from "../next.config.mjs";

test("production Next configuration loads natively without a runtime TypeScript compiler", () => {
  assert.equal(nextConfig.experimental.cpus, 1);
});

test("VPS export includes only hashed accounts, a fresh session secret and Google runtime configuration", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "te-vps-export-"));
  try {
    await mkdir(path.join(root, ".data"));
    await writeFile(path.join(root, ".data", "registry-google.json"), JSON.stringify({ sources: [{ sourceId: "synthetic", mapping: { approved: true }, approved: { anchor: "Nov 2026" }, data: { employees: ["private cached record"] }, lastRefresh: "old" }] }));
    const account = { email: "owner@example.com", salt: "a".repeat(32), hash: "b".repeat(128), password: "not-for-export" };
    const env = { DATA_MODE: "GOOGLE", DASHBOARD_USERS_JSON: JSON.stringify([account]), DASHBOARD_SESSION_SECRET: "old-secret", GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ type: "service_account", client_email: "synthetic@example.com", private_key: "synthetic key" }), OPENAI_API_KEY: "must-not-copy", ANTHROPIC_API_KEY: "must-not-copy", BLOB_READ_WRITE_TOKEN: "must-not-copy", CODEX_HOME: "must-not-copy", GITHUB_CLIENT_SECRET: "must-not-copy", VERCEL: "1" };
    const output = path.join(root, ".data", "vps-export");
    assert.deepEqual(await prepareVpsConfiguration(root, output, "https://192.0.2.1", env), { accounts: 1, sources: 1 });
    const runtime = await readFile(path.join(output, "runtime.env"), "utf8");
    assert.doesNotMatch(runtime, /not-for-export|must-not-copy|old-secret|VERCEL|OPENAI_API_KEY|CODEX_HOME|ANTHROPIC/);
    assert.match(runtime, /DASHBOARD_ORIGIN='https:\/\/192\.0\.2\.1'/);
    assert.match(runtime, /\/app\/key\/google-service-account.json/);
    const registry = JSON.parse(await readFile(path.join(output, "registry-google.json"), "utf8"));
    assert.equal(registry.sources[0].data, undefined);
    assert.deepEqual(registry.sources[0].approved, { anchor: "Nov 2026" });
    assert.equal((await stat(path.join(output, "runtime.env"))).mode & 0o777, 0o600);
    assert.equal((await stat(path.join(output, "google-service-account.json"))).mode & 0o777, 0o600);
    await assert.rejects(prepareVpsConfiguration(root, output, "https://192.0.2.1", env), /EEXIST/);
    for (const origin of ["http://192.0.2.1", "https://192.0.2.1/path"]) await assert.rejects(prepareVpsConfiguration(root, path.join(root, ".data", "bad"), origin, env), /HTTPS origin/);
    await assert.rejects(prepareVpsConfiguration(root, path.join(root, "public"), "https://192.0.2.1", env), /private .data/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
