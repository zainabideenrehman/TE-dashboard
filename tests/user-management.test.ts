import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID, scryptSync } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { bootstrapConfiguration } from "../lib/auth-bootstrap";
import { accounts, authConfigured, createSession, sessionEmail, sessionSeconds, verifyPassword } from "../lib/auth";
import {
  changeUserPassword, createUser, loginEligible, publicUser, readUsers, removeUser,
  resetUserPassword, setUserAvatar, updateUser, UserError, userStorageWritable,
  type ManagedUser,
} from "../lib/user-store";

const repository = process.cwd();
const initialPassword = "synthetic owner password";
const permanentPassword = "synthetic permanent password";
const salt = "a".repeat(32);
const bootstrapAccount = { email: "owner@example.test", salt, hash: scryptSync(initialPassword, salt, 64).toString("hex") };
let originalEnvironment: NodeJS.ProcessEnv;
let directory: string;

beforeEach(async () => {
  originalEnvironment = { ...process.env };
  directory = await mkdtemp(path.join(repository, ".user-management-test-"));
  process.chdir(directory);
  process.env.REGISTRY_NAMESPACE = "users-" + randomUUID();
  process.env.DASHBOARD_USERS_JSON = JSON.stringify([bootstrapAccount]);
  process.env.DASHBOARD_SESSION_SECRET = "synthetic-session-secret-".repeat(3);
  Reflect.set(process.env, "NODE_ENV", "production");
  delete process.env.VERCEL;
  delete process.env.K_SERVICE;
});

afterEach(async () => {
  process.chdir(repository);
  for (const key of Object.keys(process.env)) if (!(key in originalEnvironment)) delete process.env[key];
  Object.assign(process.env, originalEnvironment);
  await rm(directory, { recursive: true, force: true });
});

function stateFile() {
  return path.join(directory, ".data", `dashboard-users-${process.env.REGISTRY_NAMESPACE}.json`);
}
function owner() { return readUsers().find(user => user.email === bootstrapAccount.email)!; }
function find(id: string) { return readUsers().find(user => user.id === id)!; }
function failure(status: number, message?: RegExp) {
  return (error: unknown) => error instanceof UserError && error.status === status && (!message || message.test(error.message));
}
function readyUser(role: "admin" | "bd" | "hr" = "hr") {
  const result = createUser({ email: `${randomUUID()}@example.test`, name: "Synthetic colleague", role });
  const user = find(result.user.id);
  return changeUserPassword(user.id, permanentPassword, user.hash);
}
async function writeState(users: ManagedUser[]) {
  await mkdir(path.dirname(stateFile()), { recursive: true });
  await writeFile(stateFile(), JSON.stringify({ schemaVersion: 1, users }), { mode: 0o600 });
}

test("legacy local administrators retain their IDs, passwords and pre-management sessions without importing handoff secrets", async () => {
  delete process.env.DASHBOARD_USERS_JSON;
  delete process.env.DASHBOARD_SESSION_SECRET;
  await mkdir(path.join(directory, ".data"), { mode: 0o700 });
  const secret = "legacy-synthetic-secret-".repeat(3);
  await writeFile(path.join(directory, ".data", "dashboard-accounts.json"), JSON.stringify({
    secret, accounts: [{ ...bootstrapAccount, password: "never-import-this-handoff-value" }],
  }), { mode: 0o600 });
  const configuration = bootstrapConfiguration();
  assert.deepEqual(configuration.accounts, [bootstrapAccount]);
  assert.deepEqual(configuration.profiles[bootstrapAccount.email], { name: "owner", role: "admin" });
  assert.equal(configuration.secret, secret);
  const user = owner();
  assert.match(user.id, /^bootstrap-[a-f0-9]{24}$/);
  assert.equal(user.role, "admin");
  assert.equal(user.requirePasswordChange, false);
  assert.equal(user.sessionVersion, undefined);
  assert.equal(authConfigured(), true);
  assert.deepEqual(verifyPassword(" OWNER@EXAMPLE.TEST ", initialPassword), bootstrapAccount);

  // Reproduce the cookie revision issued before sessionVersion existed.
  const sign = (value: string) => createHmac("sha256", secret).update(value).digest("base64url");
  const body = Buffer.from(JSON.stringify({ email: user.email, revision: sign(user.hash), exp: Date.now() + sessionSeconds * 1000, nonce: "legacy" })).toString("base64url");
  const token = `${body}.${sign(body)}`;
  assert.equal(sessionEmail(token), user.email);
  updateUser(user.id, { version: user.version, name: "Updated legacy owner" }, user.id);
  assert.equal(owner().id, user.id);
  assert.equal(sessionEmail(token), user.email, "a display-name edit does not revoke a legacy cookie");
  assert.doesNotMatch(await readFile(stateFile(), "utf8"), /never-import-this-handoff-value|"password"|"secret"/);
  assert.equal((await stat(stateFile())).mode & 0o777, 0o600);
  assert.equal((await stat(path.dirname(stateFile()))).mode & 0o777, 0o700);
});

test("bootstrap configuration fails closed for malformed, duplicate and invalid-role accounts", () => {
  for (const value of ["[]", "not-json", "null", "{}", JSON.stringify([bootstrapAccount, bootstrapAccount]),
    JSON.stringify([{ ...bootstrapAccount, role: "superadmin" }]),
    JSON.stringify([{ ...bootstrapAccount, email: "OWNER@example.test" }]),
    JSON.stringify([{ ...bootstrapAccount, salt: "broken" }]),
    JSON.stringify([{ ...bootstrapAccount, hash: "broken" }])]) {
    process.env.DASHBOARD_USERS_JSON = value;
    assert.deepEqual(readUsers(), [], value);
    assert.deepEqual(accounts(), [], value);
    assert.equal(authConfigured(), false, value);
    assert.throws(() => createSession(bootstrapAccount), /not configured/);
  }
  process.env.DASHBOARD_USERS_JSON = JSON.stringify([bootstrapAccount]);
  process.env.DASHBOARD_SESSION_SECRET = "too-short";
  assert.equal(authConfigured(), false);
});

test("creating accounts normalizes email, hashes unique temporary passwords, expires them at exactly 72 hours and exposes only public fields", t => {
  const start = Date.now();
  const first = createUser({ email: " New.HR@Example.Test ", name: "  New HR  ", role: "hr" });
  const second = createUser({ email: "bd@example.test", name: "BD", role: "bd" });
  const end = Date.now();
  const stored = find(first.user.id);
  assert.equal(first.user.email, "new.hr@example.test");
  assert.equal(first.user.name, "New HR");
  assert.equal(first.user.role, "hr");
  assert.equal(first.user.active, true);
  assert.equal(first.user.requirePasswordChange, true);
  assert.equal(first.user.version, 1);
  assert.match(first.temporaryPassword, /^[a-zA-Z0-9_-]{24}$/);
  assert.notEqual(first.temporaryPassword, second.temporaryPassword);
  assert.notEqual(stored.salt, find(second.user.id).salt);
  assert.equal(stored.hash, scryptSync(first.temporaryPassword, stored.salt, 64).toString("hex"));
  assert.equal(stored.sessionVersion, 1);
  assert.ok(Number.isFinite(Date.parse(first.user.createdAt)));
  const expiry = Date.parse(stored.temporaryPasswordExpiresAt!);
  assert.ok(expiry >= start + 72 * 60 * 60_000 && expiry <= end + 72 * 60 * 60_000);
  assert.deepEqual(Object.keys(first.user).sort(), ["id", "email", "name", "role", "active", "requirePasswordChange", "createdAt", "updatedAt", "version"].sort());
  assert.equal(verifyPassword(stored.email, first.temporaryPassword)?.email, stored.email);
  const token = createSession(stored);
  assert.equal(sessionEmail(token), stored.email);
  let now = expiry - 1;
  t.mock.method(Date, "now", () => now);
  assert.equal(loginEligible(stored), true);
  assert.equal(verifyPassword(stored.email, first.temporaryPassword)?.email, stored.email);
  now = expiry;
  assert.equal(loginEligible(stored), false);
  assert.equal(verifyPassword(stored.email, first.temporaryPassword), undefined);
  assert.equal(accounts().some(account => account.email === stored.email), false);
  now++;
  assert.equal(loginEligible(stored), false);
});

test("invalid and duplicate creates leave the last-good account store unchanged", async () => {
  readyUser();
  const before = await readFile(stateFile(), "utf8");
  for (const value of [
    { email: "bad", name: "Name", role: "hr" },
    { email: "x".repeat(250) + "@example.test", name: "Name", role: "hr" },
    { email: "new@example.test", name: " ", role: "hr" },
    { email: "new@example.test", name: "x".repeat(121), role: "hr" },
    { email: "new@example.test", name: "Control\u0000Name", role: "hr" },
    { email: "new@example.test", name: "Name", role: "Admin" },
    { email: "new@example.test", name: "Name", role: "owner" },
  ]) assert.throws(() => createUser(value), failure(400));
  assert.throws(() => createUser({ email: " OWNER@EXAMPLE.TEST ", name: "Duplicate", role: "admin" }), failure(409, /already uses/));
  assert.equal(await readFile(stateFile(), "utf8"), before);
  assert.deepEqual((await readdir(path.dirname(stateFile()))).filter(name => /lock|pending/.test(name)), []);
});

test("temporary-password reset rotates salt and sessionVersion, revokes cookies, and grants a fresh 72-hour first-login period", () => {
  const user = readyUser();
  const token = createSession(user);
  const start = Date.now();
  const result = resetUserPassword(user.id, user.version, owner().id);
  const reset = find(user.id);
  assert.equal(result.user.requirePasswordChange, true);
  assert.equal(reset.sessionVersion, user.sessionVersion! + 1);
  assert.equal(reset.version, user.version + 1);
  assert.notEqual(reset.hash, user.hash);
  assert.notEqual(reset.salt, user.salt);
  assert.ok(Date.parse(reset.temporaryPasswordExpiresAt!) >= start + 72 * 60 * 60_000);
  assert.ok(Date.parse(reset.temporaryPasswordExpiresAt!) <= Date.now() + 72 * 60 * 60_000);
  assert.equal(sessionEmail(token), undefined);
  assert.equal(verifyPassword(user.email, permanentPassword), undefined);
  assert.equal(verifyPassword(user.email, result.temporaryPassword)?.email, user.email);
  assert.equal(sessionEmail(createSession(reset)), user.email);
  assert.deepEqual(result.user, publicUser(reset));
  assert.equal("temporaryPasswordExpiresAt" in result.user, false);
  assert.throws(() => resetUserPassword(owner().id, owner().version, owner().id), failure(400, /own password/));
});

test("permanent password changes clear forced setup and expiry, revoke all old sessions and reject stale password proofs", () => {
  const created = createUser({ email: "new@example.test", name: "New user", role: "bd" });
  const user = find(created.user.id), firstToken = createSession(user), otherToken = createSession(user);
  for (const password of ["short", "x".repeat(129)]) assert.throws(() => changeUserPassword(user.id, password, user.hash), failure(400));
  assert.throws(() => changeUserPassword(user.id, permanentPassword, "0".repeat(128)), failure(409));
  const changed = changeUserPassword(user.id, permanentPassword, user.hash);
  assert.equal(changed.requirePasswordChange, false);
  assert.equal(changed.temporaryPasswordExpiresAt, undefined);
  assert.equal(changed.sessionVersion, user.sessionVersion! + 1);
  assert.notEqual(changed.salt, user.salt);
  assert.equal(sessionEmail(firstToken), undefined);
  assert.equal(sessionEmail(otherToken), undefined);
  assert.equal(verifyPassword(user.email, created.temporaryPassword), undefined);
  assert.equal(verifyPassword(user.email, permanentPassword)?.email, user.email);
  assert.equal(sessionEmail(createSession(changed)), user.email);
  assert.throws(() => changeUserPassword(user.id, "another permanent password", user.hash), failure(409, /changed during/));
  updateUser(user.id, { version: changed.version, active: false }, owner().id);
  assert.throws(() => changeUserPassword(user.id, "another permanent password", changed.hash), failure(403));
  assert.throws(() => changeUserPassword("missing-user", permanentPassword, user.hash), failure(403));
});

test("role changes, disable/reenable and deletion revoke prior sessions permanently; profile edits preserve sessions", () => {
  const user = readyUser();
  const token = createSession(user);
  updateUser(user.id, { version: user.version, name: "New display name" }, owner().id);
  setUserAvatar(user.id, find(user.id).version, "b".repeat(32));
  assert.equal(sessionEmail(token), user.email);
  assert.equal(find(user.id).sessionVersion, user.sessionVersion);

  for (const role of ["bd", "hr"] as const) {
    const current = find(user.id), previous = createSession(current);
    updateUser(user.id, { version: current.version, role }, owner().id);
    assert.equal(find(user.id).sessionVersion, current.sessionVersion! + 1);
    assert.equal(sessionEmail(previous), undefined);
    assert.equal(sessionEmail(token), undefined, "returning to the original role must not revive its old cookie");
  }
  const current = find(user.id), beforeDisable = createSession(current);
  updateUser(user.id, { version: current.version, active: false }, owner().id);
  const disabled = find(user.id);
  assert.equal(sessionEmail(beforeDisable), undefined);
  assert.equal(verifyPassword(user.email, permanentPassword), undefined);
  updateUser(user.id, { version: disabled.version, active: true }, owner().id);
  assert.equal(find(user.id).sessionVersion, current.sessionVersion! + 2);
  assert.equal(sessionEmail(beforeDisable), undefined);
  const fresh = find(user.id), beforeDelete = createSession(fresh);
  assert.equal(sessionEmail(beforeDelete), user.email);
  assert.deepEqual(removeUser(user.id, fresh.version, owner().id), { deleted: true });
  assert.equal(sessionEmail(beforeDelete), undefined);
  assert.equal(verifyPassword(user.email, permanentPassword), undefined);
  const replacement = createUser({ email: user.email, name: "Replacement", role: "hr" });
  assert.notEqual(replacement.user.id, user.id);
  assert.equal(sessionEmail(beforeDelete), undefined);
});

test("self disable/delete and removal of the last ready administrator are rejected atomically", async () => {
  const primary = owner();
  createUser({ email: "pending-admin@example.test", name: "Pending admin", role: "admin" });
  const before = await readFile(stateFile(), "utf8");
  assert.throws(() => updateUser(primary.id, { version: primary.version, active: false }, primary.id), failure(400, /own account/));
  assert.throws(() => removeUser(primary.id, primary.version, primary.id), failure(400, /own account/));
  assert.throws(() => updateUser(primary.id, { version: primary.version, role: "hr" }, primary.id), failure(409, /permanent password/));
  assert.throws(() => updateUser(primary.id, { version: primary.version, active: false }, "other-admin"), failure(409, /permanent password/));
  assert.throws(() => removeUser(primary.id, primary.version, "other-admin"), failure(409, /last active admin/));
  assert.throws(() => resetUserPassword(primary.id, primary.version, "other-admin"), failure(409, /permanent password/));
  assert.equal(await readFile(stateFile(), "utf8"), before);
  const pending = readUsers().find(user => user.email === "pending-admin@example.test")!;
  changeUserPassword(pending.id, permanentPassword, pending.hash);
  updateUser(primary.id, { version: primary.version, role: "hr" }, primary.id);
  assert.equal(find(primary.id).role, "hr", "the original admin can transfer responsibility once another admin is ready");
});

test("disabled admins do not satisfy the last-ready-admin guard", () => {
  const secondary = readyUser("admin");
  updateUser(secondary.id, { version: secondary.version, active: false }, owner().id);
  const primary = owner();
  assert.throws(() => updateUser(primary.id, { version: primary.version, role: "bd" }, primary.id), failure(409));
  assert.throws(() => removeUser(primary.id, primary.version, "other-admin"), failure(409));
  assert.throws(() => resetUserPassword(primary.id, primary.version, "other-admin"), failure(409));
});

test("resetting an administrator preserves another ready admin and cannot reset the last permanent admin", async () => {
  const primary = owner(), secondary = readyUser("admin");
  const primaryToken = createSession(primary), secondaryToken = createSession(secondary);
  const reset = resetUserPassword(primary.id, primary.version, secondary.id);
  assert.equal(reset.user.requirePasswordChange, true);
  assert.equal(sessionEmail(primaryToken), undefined);
  assert.equal(sessionEmail(secondaryToken), secondary.email);
  const before = await readFile(stateFile(), "utf8");
  assert.throws(() => resetUserPassword(secondary.id, secondary.version, primary.id), failure(409, /permanent password/));
  assert.equal(await readFile(stateFile(), "utf8"), before, "a rejected reset cannot rotate the last ready admin's password or sessions");
  assert.equal(sessionEmail(secondaryToken), secondary.email);
});

test("optimistic revisions protect updates, resets, deletes and avatar changes and release locks on failure", async () => {
  const user = readyUser();
  updateUser(user.id, { version: user.version, name: "First edit" }, owner().id);
  const before = await readFile(stateFile(), "utf8");
  for (const stale of [user.version, String(user.version + 1), undefined, null]) {
    assert.throws(() => updateUser(user.id, { version: stale, role: "admin" }, owner().id), failure(409));
    assert.throws(() => removeUser(user.id, stale, owner().id), failure(409));
    assert.throws(() => resetUserPassword(user.id, stale, owner().id), failure(409));
  }
  assert.throws(() => setUserAvatar(user.id, user.version, "c".repeat(32)), failure(409));
  assert.throws(() => updateUser("unknown", { version: 1, name: "Missing" }, owner().id), failure(404));
  assert.throws(() => updateUser(user.id, { version: find(user.id).version, active: "false" }, owner().id), failure(400));
  assert.throws(() => updateUser(user.id, { version: find(user.id).version, role: "owner" }, owner().id), failure(400));
  assert.equal(await readFile(stateFile(), "utf8"), before);
  const lock = stateFile() + ".lock";
  await writeFile(lock, "synthetic contention");
  assert.throws(() => updateUser(user.id, { version: find(user.id).version, name: "Blocked" }, owner().id), failure(409, /in progress/));
  assert.equal(await readFile(stateFile(), "utf8"), before);
  await rm(lock);
  updateUser(user.id, { version: find(user.id).version, name: "Retry succeeds" }, owner().id);
  assert.equal(find(user.id).name, "Retry succeeds");
  assert.deepEqual((await readdir(path.dirname(stateFile()))).filter(name => /lock|pending/.test(name)), []);
});

test("Vercel and Cloud Run accounts remain read-only and never load persistent managed accounts", async () => {
  const user = readyUser(), primary = owner();
  const before = await readFile(stateFile(), "utf8");
  for (const runtime of ["VERCEL", "K_SERVICE"]) {
    process.env[runtime] = "synthetic-runtime";
    assert.equal(userStorageWritable(), false);
    assert.deepEqual(readUsers().map(user => user.email), [primary.email]);
    assert.throws(() => createUser({ email: "new@example.test", name: "New", role: "bd" }), failure(409));
    assert.throws(() => updateUser(primary.id, { version: primary.version, name: "Read only" }, primary.id), failure(409));
    assert.throws(() => removeUser(user.id, user.version, primary.id), failure(409));
    assert.throws(() => resetUserPassword(user.id, user.version, primary.id), failure(409));
    assert.throws(() => changeUserPassword(primary.id, permanentPassword, primary.hash), failure(409));
    assert.throws(() => setUserAvatar(primary.id, primary.version, "d".repeat(32)), failure(409));
    assert.equal(await readFile(stateFile(), "utf8"), before);
    delete process.env[runtime];
  }
});

test("invalid persistent account data disables authentication without reviving bootstrap credentials or overwriting evidence", async () => {
  const user = readyUser(), validUsers = readUsers();
  const token = createSession(user);
  const invalid: unknown[] = [
    null, { schemaVersion: 2, users: validUsers }, { schemaVersion: 1, users: [] },
    { schemaVersion: 1, users: [...validUsers, validUsers[0]] },
    ...[
      { role: "root" }, { email: "OWNER@example.test" }, { hash: "x" }, { salt: "x" },
      { version: 0 }, { version: 1.5 }, { active: "true" }, { requirePasswordChange: 0 },
      { id: "../escape" }, { avatarVersion: "../escape" }, { sessionVersion: -1 },
      { sessionVersion: 0.5 }, { temporaryPasswordExpiresAt: "not-a-date" },
    ].map(patch => ({ schemaVersion: 1, users: [{ ...validUsers[0], ...patch }, validUsers[1]] })),
    { schemaVersion: 1, users: validUsers.map(user => ({ ...user, role: "hr" })) },
    { schemaVersion: 1, users: validUsers.map(user => ({ ...user, active: false })) },
  ];
  for (const value of invalid) {
    const raw = JSON.stringify(value);
    await writeFile(stateFile(), raw);
    assert.throws(readUsers, failure(503));
    assert.equal(authConfigured(), false);
    assert.deepEqual(accounts(), []);
    assert.equal(sessionEmail(token), undefined);
    assert.throws(() => createUser({ email: "repair@example.test", name: "Repair", role: "admin" }), failure(503));
    assert.equal(await readFile(stateFile(), "utf8"), raw);
  }
  for (const raw of ["{truncated", "x".repeat(2_000_001)]) {
    await writeFile(stateFile(), raw);
    assert.throws(readUsers, failure(503));
    assert.equal(authConfigured(), false);
  }
  await writeState(validUsers);
  assert.equal(sessionEmail(token), user.email, "repairing the identical state restores its valid sessions");
  for (const configuration of ["[]", "invalid", JSON.stringify([{ ...bootstrapAccount, role: "unknown" }])]) {
    process.env.DASHBOARD_USERS_JSON = configuration;
    assert.deepEqual(readUsers(), []);
    assert.equal(sessionEmail(token), undefined, "an existing store cannot override the operator's fail-closed bootstrap switch");
  }
});

test("storage namespaces cannot escape isolation and separate namespaces never share managed records", async () => {
  readyUser();
  const namespace = process.env.REGISTRY_NAMESPACE!;
  const before = await readFile(stateFile(), "utf8");
  process.env.REGISTRY_NAMESPACE = "other-" + randomUUID();
  assert.deepEqual(readUsers().map(user => user.email), [bootstrapAccount.email]);
  createUser({ email: "isolated@example.test", name: "Isolated", role: "bd" });
  process.env.REGISTRY_NAMESPACE = namespace;
  assert.equal(await readFile(stateFile(), "utf8"), before);
  assert.equal(readUsers().some(user => user.email === "isolated@example.test"), false);
  for (const namespace of ["../live", "/absolute", "a/b", "a\\b", "x".repeat(65)]) {
    process.env.REGISTRY_NAMESPACE = namespace;
    assert.throws(readUsers, failure(400, /namespace/));
    assert.throws(() => createUser({ email: "escape@example.test", name: "Escape", role: "hr" }), failure(400, /namespace/));
  }
});

test("the 200-account limit rejects additional creates without truncating existing accounts", async () => {
  const primary = owner();
  const users = Array.from({ length: 199 }, (_, index) => ({ ...primary, id: `synthetic-${index}`, email: `synthetic-${index}@example.test` }));
  await writeState(users);
  createUser({ email: "last@example.test", name: "Last available", role: "hr" });
  assert.equal(readUsers().length, 200);
  const before = await readFile(stateFile(), "utf8");
  assert.throws(() => createUser({ email: "overflow@example.test", name: "Overflow", role: "hr" }), failure(400, /200/));
  assert.equal(await readFile(stateFile(), "utf8"), before);
  await writeState([...readUsers(), { ...primary, id: "overflow", email: "overflow@example.test" }]);
  assert.throws(readUsers, failure(503));
});
