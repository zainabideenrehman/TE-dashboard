import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { dashboardSessionCookie } from "../scripts/dashboard-session.mjs";

const repository = process.cwd();
const secret = "synthetic-dashboard-session-secret-".repeat(2);
const initial = { email: "owner@example.test", salt: "a".repeat(32), hash: "b".repeat(128) };
let environment, directory;

beforeEach(() => {
  environment = { ...process.env };
  mkdirSync(path.join(repository, ".data"), { recursive: true });
  directory = mkdtempSync(path.join(repository, ".data", "dashboard-session-test-"));
  process.chdir(directory);
  mkdirSync(".data", { mode: 0o700 });
  process.env.DASHBOARD_USERS_JSON = JSON.stringify([initial]);
  process.env.DASHBOARD_SESSION_SECRET = secret;
  process.env.REGISTRY_NAMESPACE = "Session-Test-09";
  delete process.env.VERCEL;
  delete process.env.K_SERVICE;
});

afterEach(() => {
  process.chdir(repository);
  for (const key of Object.keys(process.env)) if (!(key in environment)) delete process.env[key];
  Object.assign(process.env, environment);
  rmSync(directory, { recursive: true, force: true });
});

function managed(patch = {}) {
  return { ...initial, id: "managed-owner", name: "Synthetic owner", role: "admin", active: true, requirePasswordChange: false, createdAt: "", updatedAt: "", version: 1, ...patch };
}
function stateFile() {
  const namespace = process.env.REGISTRY_NAMESPACE || "";
  return path.join(directory, ".data", `dashboard-users${namespace ? "-" + namespace : ""}.json`);
}
function writeState(users) { writeFileSync(stateFile(), JSON.stringify({ schemaVersion: 1, users }), { mode: 0o600 }); }
function legacy() {
  writeFileSync(path.join(directory, ".data", "dashboard-accounts.json"), JSON.stringify({ secret, accounts: [{ ...initial, password: "synthetic-handoff-never-import" }] }), { mode: 0o600 });
}
function sign(value) { return createHmac("sha256", secret).update(value).digest("base64url"); }
function session(options) {
  const cookie = dashboardSessionCookie(options);
  // Assertions deliberately avoid including a cookie in failure diagnostics.
  assert.ok(typeof cookie === "string" && cookie.startsWith("agency_session="), "return only a cookie header value");
  const parts = cookie.slice("agency_session=".length).split(".");
  assert.ok(parts.length === 2 && parts[1] === sign(parts[0]), "session signature must match the bootstrap signing secret");
  const body = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  assert.deepEqual(Object.keys(body).sort(), ["email", "exp", "nonce", "revision"]);
  assert.match(body.nonce, /^[a-f0-9]{32}$/);
  return body;
}

test("bootstrap sessions select an admin rather than the first restricted account and expire after five minutes", () => {
  process.env.DASHBOARD_USERS_JSON = JSON.stringify([{ ...initial, email: "hr@example.test", role: "hr" }, initial]);
  const start = Date.now(), body = session(), end = Date.now();
  assert.equal(body.email, initial.email);
  assert.ok(body.revision === sign(initial.hash), "legacy revision must use the current hash alone");
  assert.ok(body.exp >= start + 300_000 && body.exp <= end + 300_000);
  assert.deepEqual(readdirSync(path.join(directory, ".data")), [], "reading bootstrap must not seed a managed file");
});

test("the current managed hash and sessionVersion replace stale environment hashes", () => {
  for (const sessionVersion of [undefined, 0, 1, 7]) {
    const current = managed({ hash: "c".repeat(128), sessionVersion });
    writeState([current]);
    const body = session({ ttlSeconds: 60 });
    assert.equal(body.email, current.email);
    assert.ok(body.revision === sign(sessionVersion ? `${current.hash}:${sessionVersion}` : current.hash), "use the server's zero/nonzero sessionVersion revision contract");
    assert.ok(body.revision !== sign(initial.hash), "never sign with an obsolete bootstrap hash");
  }
});

test("only active ready unexpired admins can be selected from managed state", () => {
  const users = [
    managed({ id: "disabled", email: "disabled@example.test", active: false }),
    managed({ id: "hr", email: "hr@example.test", role: "hr" }),
    managed({ id: "bd", email: "bd@example.test", role: "bd" }),
    managed({ id: "pending", email: "pending@example.test", requirePasswordChange: true, temporaryPasswordExpiresAt: new Date(Date.now() + 60_000).toISOString() }),
    managed({ id: "expired", email: "expired@example.test", temporaryPasswordExpiresAt: "2000-01-01T00:00:00.000Z" }),
    managed({ id: "ready", email: "ready@example.test", hash: "d".repeat(128), sessionVersion: 4 }),
  ];
  writeState(users);
  const body = session();
  assert.equal(body.email, "ready@example.test");
  assert.ok(body.revision === sign(`${"d".repeat(128)}:4`));
  for (const user of users.slice(0, -1)) {
    writeState([user]);
    assert.throws(() => dashboardSessionCookie(), /No active administrator/);
  }
});

test("a deleted bootstrap owner is never resurrected and another ready managed admin can take over", () => {
  writeState([managed({ id: "hr", email: "hr@example.test", role: "hr" })]);
  assert.throws(() => dashboardSessionCookie(), /No active administrator/);
  writeState([managed({ id: "successor", email: "successor@example.test", hash: "e".repeat(128), sessionVersion: 2 })]);
  assert.equal(session().email, "successor@example.test");
});

test("explicit empty, malformed or invalid bootstrap arrays cannot be bypassed by valid managed or legacy files", () => {
  legacy();
  writeState([managed()]);
  for (const value of ["[]", "not-json", "null", "{}", "[null]", JSON.stringify([initial, initial]),
    JSON.stringify([{ ...initial, role: "owner" }]), JSON.stringify([{ ...initial, email: "OWNER@example.test" }]),
    JSON.stringify([{ ...initial, salt: "broken" }]), JSON.stringify([{ ...initial, hash: "broken" }]),
    JSON.stringify(Array.from({ length: 201 }, (_, index) => ({ ...initial, email: `person${index}@example.test` })))]) {
    process.env.DASHBOARD_USERS_JSON = value;
    assert.throws(() => dashboardSessionCookie(), /not configured/);
  }
});

test("absent or blank local bootstrap uses only legacy account fields and its permitted signing secret", () => {
  legacy();
  delete process.env.DASHBOARD_SESSION_SECRET;
  for (const value of [undefined, "", "  \n  "]) {
    if (value === undefined) delete process.env.DASHBOARD_USERS_JSON;
    else process.env.DASHBOARD_USERS_JSON = value;
    assert.equal(session().email, initial.email);
  }
  process.env.DASHBOARD_USERS_JSON = JSON.stringify([{ ...initial, email: "explicit@example.test" }]);
  // A valid explicit bootstrap never borrows the local file's secret.
  assert.throws(() => dashboardSessionCookie(), /not configured/);
});

test("invalid session secrets stay fail closed even with a valid managed file", () => {
  writeState([managed()]);
  for (const value of [undefined, "", "short"]) {
    if (value === undefined) delete process.env.DASHBOARD_SESSION_SECRET;
    else process.env.DASHBOARD_SESSION_SECRET = value;
    assert.throws(() => dashboardSessionCookie(), /not configured/);
  }
});

test("all managed rows are validated, including accounts that would not be selected", () => {
  const invalid = [
    { id: "../escape" }, { email: "HR@example.test" }, { email: "bad" }, { name: null }, { name: "x".repeat(121) },
    { role: "owner" }, { active: "true" }, { requirePasswordChange: 0 }, { version: 0 }, { version: 1.5 },
    { salt: "broken" }, { hash: "broken" }, { createdAt: null }, { updatedAt: 0 }, { avatarVersion: "../escape" },
    { sessionVersion: -1 }, { sessionVersion: 0.5 }, { sessionVersion: "1" }, { temporaryPasswordExpiresAt: "not-a-date" },
  ];
  for (const patch of invalid) {
    writeState([managed(), managed({ id: "other", email: "other@example.test", role: "hr", ...patch })]);
    assert.throws(() => dashboardSessionCookie(), /Managed account storage is invalid/);
  }
  for (const user of [managed(), managed({ id: "other" }), managed({ email: "other@example.test" })]) {
    writeState([managed(), user]);
    assert.throws(() => dashboardSessionCookie(), /Managed account storage is invalid/);
  }
});

test("invalid state envelopes, empty users and oversized account counts never fall back to bootstrap", () => {
  for (const value of [null, [], {}, { schemaVersion: 2, users: [managed()] }, { schemaVersion: 1, users: [] },
    { schemaVersion: 1, users: Array.from({ length: 201 }, (_, index) => managed({ id: `user-${index}`, email: `person${index}@example.test` })) }]) {
    writeFileSync(stateFile(), JSON.stringify(value));
    assert.throws(() => dashboardSessionCookie(), /Managed account storage is invalid/);
  }
});

test("truncated, oversized, non-file and symlink storage fails safely without leaking raw input", () => {
  for (const raw of ['{"private-sentinel":', "x".repeat(2_000_001)]) {
    writeFileSync(stateFile(), raw);
    assert.throws(() => dashboardSessionCookie(), error => /Managed account storage/.test(error.message) && !error.message.includes("private-sentinel") && !error.message.includes(directory));
    assert.equal(readFileSync(stateFile(), "utf8"), raw, "failed reads must preserve damaged evidence");
  }
  rmSync(stateFile());
  mkdirSync(stateFile());
  assert.throws(() => dashboardSessionCookie(), /Managed account storage/);
  rmSync(stateFile(), { recursive: true });
  const target = path.join(directory, "synthetic-state.json");
  writeFileSync(target, JSON.stringify({ schemaVersion: 1, users: [managed()] }));
  symlinkSync(target, stateFile());
  assert.throws(() => dashboardSessionCookie(), /Managed account storage/);
  rmSync(target);
  assert.throws(() => dashboardSessionCookie(), /Managed account storage/, "a dangling symlink is corruption, not a missing file");
});

test("namespaces preserve case/hyphens, remain isolated, and reject traversal without sanitizing it", () => {
  writeState([managed({ email: "namespaced@example.test" })]);
  delete process.env.REGISTRY_NAMESPACE;
  writeState([managed({ email: "default@example.test" })]);
  assert.equal(session().email, "default@example.test");
  process.env.REGISTRY_NAMESPACE = "Session-Test-09";
  assert.equal(session().email, "namespaced@example.test");
  process.env.REGISTRY_NAMESPACE = "Other";
  assert.equal(session().email, initial.email, "an absent namespace uses bootstrap, never another namespace's managed users");
  for (const value of ["../escape", "/absolute", "a/b", "a\\b", "not_allowed", "x".repeat(65)]) {
    process.env.REGISTRY_NAMESPACE = value;
    assert.throws(() => dashboardSessionCookie(), /namespace/);
  }
});

test("Vercel and Cloud Run ignore managed disk, including corrupt files and invalid namespaces", () => {
  writeState([managed({ hash: "f".repeat(128), sessionVersion: 9 })]);
  for (const runtime of ["VERCEL", "K_SERVICE"]) {
    process.env[runtime] = "synthetic-runtime";
    assert.ok(session().revision === sign(initial.hash), "read-only hosts must use bootstrap accounts");
    writeFileSync(stateFile(), "{corrupt");
    process.env.REGISTRY_NAMESPACE = "../ignored";
    assert.ok(session().revision === sign(initial.hash));
    process.env.DASHBOARD_USERS_JSON = "[]";
    assert.throws(() => dashboardSessionCookie(), /not configured/);
    process.env.DASHBOARD_USERS_JSON = JSON.stringify([initial]);
    process.env.REGISTRY_NAMESPACE = "Session-Test-09";
    delete process.env[runtime];
  }
});

test("Vercel never uses legacy local bootstrap while Cloud Run retains the server's local fallback contract", () => {
  legacy();
  delete process.env.DASHBOARD_USERS_JSON;
  delete process.env.DASHBOARD_SESSION_SECRET;
  process.env.VERCEL = "1";
  assert.throws(() => dashboardSessionCookie(), /not configured/);
  delete process.env.VERCEL;
  process.env.K_SERVICE = "synthetic-service";
  assert.equal(session().email, initial.email);
});

test("session lifetimes are bounded by the server's eight-hour maximum", () => {
  for (const ttlSeconds of [0, -1, 1.5, NaN, Infinity, "60", 8 * 60 * 60 + 1]) {
    assert.throws(() => dashboardSessionCookie({ ttlSeconds }), /lifetime/);
  }
  for (const ttlSeconds of [60, 600, 900, 8 * 60 * 60]) {
    const start = Date.now(), body = session({ ttlSeconds }), end = Date.now();
    assert.ok(body.exp >= start + ttlSeconds * 1000 && body.exp <= end + ttlSeconds * 1000);
  }
});

test("the helper neither logs account material/cookies nor writes sessions or managed state", t => {
  legacy();
  writeState([managed({ hash: "c".repeat(128), sessionVersion: 5 })]);
  const files = readdirSync(path.join(directory, ".data")).sort();
  const before = files.map(file => readFileSync(path.join(directory, ".data", file), "utf8"));
  for (const method of ["log", "error", "warn", "info", "debug"]) t.mock.method(console, method, () => { throw Error("The helper must never log."); });
  session();
  assert.deepEqual(readdirSync(path.join(directory, ".data")).sort(), files);
  assert.deepEqual(files.map(file => readFileSync(path.join(directory, ".data", file), "utf8")), before);
});
