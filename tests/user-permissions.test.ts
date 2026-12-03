import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, scryptSync } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { NextRequest } from "next/server";
import { authorized, createSession, requestAccess, sessionEmail } from "../lib/auth";
import { permittedSourceTypes, scopedDashboard } from "../lib/dashboard-access";
import { refreshDashboardSnapshot } from "../lib/dashboard-cache";
import { defaultMapping, type Registry, type Source } from "../lib/domain";
import type { DashboardSnapshot } from "../lib/dashboard-snapshot";
import type { Dependencies } from "../lib/service";
import { boundedBody, routeUserId, userFailure, userJson, type UserRoute } from "../lib/user-api";
import { hasPermission, isUserRole, passwordChangeRoute, roleHome, rolePermissions, routeAllowed, type UserRole, type WorkspaceAccess } from "../lib/user-roles";
import { createUser, readUsers, updateUser, UserError } from "../lib/user-store";
import { middleware } from "../middleware";
import { GET as getAccount, PATCH as editAccount } from "../app/api/account/route";
import { POST as changePassword } from "../app/api/account/password/route";
import { GET as getSession } from "../app/api/auth/session/route";
import { GET as listUsers, POST as addUser } from "../app/api/users/route";
import { DELETE as deleteUser, PATCH as editUser } from "../app/api/users/[id]/route";
import { POST as resetPassword } from "../app/api/users/[id]/reset-password/route";
import { GET as getDashboard, POST as dashboardAction } from "../app/api/dashboard/route";

const repository = process.cwd();
const initialPassword = "synthetic initial password";
const salt = "b".repeat(32);
const hash = scryptSync(initialPassword, salt, 64).toString("hex");
const origin = "http://127.0.0.1:3000";
const roles = ["admin", "bd", "hr"] as const;
let originalEnvironment: NodeJS.ProcessEnv;
let directory: string;

beforeEach(async () => {
  originalEnvironment = { ...process.env };
  directory = await mkdtemp(path.join(repository, ".user-permissions-test-"));
  process.chdir(directory);
  process.env.REGISTRY_NAMESPACE = "permissions-" + randomUUID();
  process.env.DASHBOARD_USERS_JSON = JSON.stringify(roles.map(role => ({ email: `${role}@example.test`, name: `Synthetic ${role}`, role, salt, hash })));
  process.env.DASHBOARD_SESSION_SECRET = "synthetic-permission-secret-".repeat(3);
  process.env.DATA_MODE = "DEMO";
  Reflect.set(process.env, "NODE_ENV", "production");
  for (const key of ["VERCEL", "K_SERVICE", "CONFIG_STORAGE", "TE_DASHBOARD_DEPLOYMENT_LOCK"]) delete process.env[key];
});

afterEach(async () => {
  process.chdir(repository);
  for (const key of Object.keys(process.env)) if (!(key in originalEnvironment)) delete process.env[key];
  Object.assign(process.env, originalEnvironment);
  await rm(directory, { recursive: true, force: true });
});

function user(role: UserRole) { return readUsers().find(user => user.email === `${role}@example.test`)!; }
function token(role: UserRole) { return createSession(user(role)); }
function context(id: string): UserRoute { return { params: Promise.resolve({ id }) }; }
function request(pathname: string, options: { method?: string; token?: string; body?: unknown; raw?: string; origin?: string | null; type?: string; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { host: "127.0.0.1:3000", "content-type": options.type ?? "application/json", ...options.headers };
  if (options.token) headers.cookie = `agency_session=${options.token}`;
  if (options.origin !== null) headers.origin = options.origin ?? origin;
  const body = options.raw ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined);
  return new NextRequest(origin + pathname, { method: options.method ?? "GET", headers, ...(body !== undefined ? { body } : {}) });
}
function privateResponse(response: Response) {
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
}
function failure(status: number) { return (error: unknown) => error instanceof UserError && error.status === status; }

const routeMatrix: [string, string, readonly UserRole[]][] = [
  ["/", "GET", ["admin"]],
  ["/people/employees", "GET", ["admin", "hr"]],
  ["/people/attendance", "GET", ["admin", "hr"]],
  ["/bd/upwork", "GET", ["admin", "bd"]],
  ["/bd/workspace", "GET", ["admin", "bd"]],
  ["/data-sources", "GET", ["admin"]],
  ["/integrations", "GET", ["admin"]],
  ["/chat", "GET", ["admin"]],
  ["/users", "GET", ["admin"]],
  ["/api/users", "GET", ["admin"]],
  ["/api/users", "POST", ["admin"]],
  ["/api/users/synthetic-user", "PATCH", ["admin"]],
  ["/api/users/synthetic-user", "DELETE", ["admin"]],
  ["/api/users/synthetic-user/reset-password", "POST", ["admin"]],
  ["/api/chat/status", "GET", ["admin", "bd"]],
  ["/api/chat/status", "POST", ["admin"]],
  ["/api/chat/config", "GET", ["admin"]],
  ["/api/chat/stream", "POST", ["admin"]],
  ["/api/chat/conversations/synthetic", "DELETE", ["admin"]],
  ["/api/integrations/writing", "GET", ["admin", "bd"]],
  ["/api/integrations/proposals", "POST", ["admin", "bd"]],
  ["/api/integrations/routines/run", "POST", ["admin", "bd"]],
  ["/api/project-catalog", "GET", ["admin", "bd"]],
  ["/api/project-summaries", "POST", ["admin", "bd"]],
  ["/account", "GET", roles],
  ["/api/account", "GET", roles],
  ["/api/account", "PATCH", roles],
  ["/api/account/password", "POST", roles],
  ["/api/auth/session", "GET", roles],
  ["/api/dashboard", "GET", roles],
  ["/api/dashboard", "POST", roles],
  ["/api/users/synthetic-user/avatar", "GET", roles],
  ["/api/users/synthetic-user/avatar", "POST", roles],
  ["/finance", "GET", ["admin"]],
  ["/api/new-sensitive-endpoint", "GET", ["admin"]],
  ["/people/employees/export", "GET", ["admin"]],
  ["/api/chat/status/export", "GET", ["admin"]],
];

test("Admin, BD and HR enforce their explicit page/API matrix through both auth and middleware", () => {
  for (const role of roles) {
    const cookie = token(role);
    for (const [pathname, method, allowed] of routeMatrix) {
      const expected = allowed.includes(role), req = request(pathname, { method, token: cookie });
      const label = `${role}: ${method} ${pathname}`;
      assert.equal(routeAllowed(role, pathname, method), expected, label);
      assert.equal(authorized(req), expected, label);
      const response = middleware(req);
      if (expected) assert.equal(response.headers.get("x-middleware-next"), "1", label);
      else if (pathname.startsWith("/api/")) {
        assert.equal(response.status, 403, label);
        assert.equal(response.headers.get("cache-control"), "no-store");
      } else {
        assert.equal(response.status, 307, label);
        assert.equal(response.headers.get("location"), origin + roleHome(role), label);
      }
    }
  }
  assert.equal(isUserRole("admin"), true);
  for (const value of [undefined, null, "Admin", "superadmin", {}, "__proto__"]) assert.equal(isUserRole(value), false);
  const copy = rolePermissions("bd");
  copy.push("users");
  assert.deepEqual(rolePermissions("bd"), ["upwork"]);
  assert.deepEqual(rolePermissions("hr"), ["people"]);
  assert.equal(hasPermission("bd", "users"), false);
});

test("middleware requires the exact origin for every private unsafe API method while preserving role denials and safe reads", async () => {
  const apiPaths = [...new Set(routeMatrix.filter(([pathname]) => pathname.startsWith("/api/")).map(([pathname]) => pathname))];
  for (const role of roles) {
    const cookie = token(role);
    for (const pathname of apiPaths) {
      for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
        if (!routeAllowed(role, pathname, method)) continue;
        const label = `${role}: ${method} ${pathname}`;
        assert.equal(middleware(request(pathname, { method, token: cookie })).headers.get("x-middleware-next"), "1", label);
        for (const badOrigin of [null, "null", "https://evil.example.test", "http://127.0.0.1:3001"]) {
          const response = middleware(request(pathname, { method, token: cookie, origin: badOrigin }));
          assert.equal(response.status, 403, label);
          assert.equal(response.headers.get("cache-control"), "no-store");
          assert.match((await response.json()).error, /Same-origin/, label);
        }
      }
    }
    for (const method of ["GET", "HEAD", "OPTIONS"]) {
      assert.equal(middleware(request("/api/dashboard", { method, token: cookie, origin: null })).headers.get("x-middleware-next"), "1");
      assert.equal(middleware(request("/api/dashboard", { method, token: cookie, origin: "https://evil.example.test" })).headers.get("x-middleware-next"), "1");
    }
  }
  assert.equal(middleware(request("/api/dashboard", { method: "POST", origin: null })).status, 401);
  for (const role of ["bd", "hr"] as const) {
    const response = middleware(request("/api/users", { method: "POST", token: token(role) }));
    assert.equal(response.status, 403);
    assert.match((await response.json()).error, /role/);
  }
  // Protocol endpoints retain their own authentication and origin contracts.
  for (const pathname of ["/api/mcp", "/api/oauth/token", "/api/auth/github/callback"]) assert.equal(middleware(request(pathname, { method: "POST", origin: null })).headers.get("x-middleware-next"), "1");
  Reflect.set(process.env, "NODE_ENV", "development");
  assert.equal(middleware(request("/api/dashboard", { method: "POST", origin: null })).status, 403);
  assert.equal(middleware(request("/api/dashboard", { method: "POST" })).headers.get("x-middleware-next"), "1");
});

test("forced first-login passwords allow account recovery paths and deny workspace reads and avatar writes", async () => {
  const created = createUser({ email: "first-login@example.test", name: "First login", role: "admin" });
  const pending = readUsers().find(user => user.id === created.user.id)!;
  const cookie = createSession(pending);
  for (const [pathname, method] of [["/account", "GET"], ["/api/account", "GET"], ["/api/account", "PATCH"], ["/api/account/password", "POST"], ["/api/auth/session", "GET"], [`/api/users/${pending.id}/avatar`, "GET"]]) {
    assert.equal(passwordChangeRoute(pathname, method), true);
    const req = request(pathname, { method, token: cookie });
    assert.equal(authorized(req), true);
    assert.equal(middleware(req).headers.get("x-middleware-next"), "1");
  }
  for (const [pathname, method] of [["/", "GET"], ["/bd/workspace", "GET"], ["/people/employees", "GET"], ["/users", "GET"], ["/api/dashboard", "GET"], ["/api/users", "POST"], ["/api/chat/status", "GET"], [`/api/users/${pending.id}/avatar`, "POST"], [`/api/users/${pending.id}/avatar`, "DELETE"]]) {
    assert.equal(passwordChangeRoute(pathname, method), false);
    const req = request(pathname, { method, token: cookie });
    assert.equal(authorized(req), false);
    const response = middleware(req);
    if (pathname.startsWith("/api/")) {
      assert.equal(response.status, 403);
      assert.equal((await response.json()).code, "PASSWORD_CHANGE_REQUIRED");
    } else assert.equal(response.headers.get("location"), origin + "/account?required=1");
  }
  assert.equal(listUsers(request("/api/users", { token: cookie })).status, 403, "route handlers also enforce forced setup independently of middleware");
  assert.equal(middleware(request("/api/auth/logout", { method: "POST", token: cookie })).headers.get("x-middleware-next"), "1");
  const changed = await changePassword(request("/api/account/password", { method: "POST", token: cookie, body: { currentPassword: created.temporaryPassword, newPassword: "permanent first-login password" } }));
  assert.equal(changed.status, 200);
  privateResponse(changed);
  assert.equal((await changed.json()).user.requirePasswordChange, false);
  assert.equal(sessionEmail(cookie), undefined);
  const replacement = /agency_session=([^;]+)/.exec(changed.headers.get("set-cookie")!)![1];
  assert.equal(middleware(request("/users", { token: replacement })).headers.get("x-middleware-next"), "1");
});

test("production rejects missing, forged, revoked and unavailable sessions while session responses never reveal credentials", async () => {
  for (const bad of [undefined, "malformed", token("hr") + "tampered"]) {
    assert.equal(requestAccess(request("/api/account", { token: bad })), undefined);
    assert.equal(getSession(request("/api/auth/session", { token: bad })).status, 401);
    assert.equal(getAccount(request("/api/account", { token: bad })).status, 401);
    assert.equal(listUsers(request("/api/users", { token: bad })).status, 401);
    assert.equal(middleware(request("/api/dashboard", { token: bad })).status, 401);
  }
  const cookie = token("bd"), bd = user("bd");
  for (const response of [getSession(request("/api/auth/session", { token: cookie })), getAccount(request("/api/account", { token: cookie })), listUsers(request("/api/users", { token: token("admin") }))]) {
    assert.equal(response.status, 200);
    privateResponse(response);
    const encoded = await response.text();
    assert.doesNotMatch(encoded, /"(?:salt|hash|sessionVersion|temporaryPasswordExpiresAt|temporaryPassword|secret|password)"/);
    assert.equal(encoded.includes(cookie), false);
    assert.equal(encoded.includes(hash), false);
  }
  const access = requestAccess(request("/api/dashboard", { token: cookie }))!;
  assert.equal(access.role, "bd");
  assert.deepEqual(access.permissions, ["upwork"]);
  assert.equal(access.home, "/bd/upwork");
  assert.equal(access.localDevelopment, false);
  updateUser(bd.id, { version: bd.version, active: false }, user("admin").id);
  assert.equal(getAccount(request("/api/account", { token: cookie })).status, 401);
});

test("self-profile updates reject privilege, identity, credential and arbitrary field injection", async () => {
  for (const role of ["bd", "hr"] as const) {
    const current = user(role), cookie = token(role);
    for (const patch of [
      { role: "admin" }, { active: false }, { email: "admin@example.test" }, { id: user("admin").id },
      { hash: "0".repeat(128) }, { salt: "0".repeat(32) }, { sessionVersion: 0 },
      { requirePasswordChange: false }, { avatarVersion: "c".repeat(32) }, { temporaryPasswordExpiresAt: "2099-01-01" },
      { permissions: ["users"] }, { __proto__: null, constructor: "admin" },
    ]) {
      const response = await editAccount(request("/api/account", { method: "PATCH", token: cookie, body: { version: current.version, name: "Attempted escalation", ...patch } }));
      assert.equal(response.status, 400);
      privateResponse(response);
      assert.equal(user(role).version, current.version);
      assert.equal(user(role).role, role);
    }
    const response = await editAccount(request("/api/account", { method: "PATCH", token: cookie, body: { version: current.version, name: `Updated ${role}` } }));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).user.name, `Updated ${role}`);
    assert.equal(sessionEmail(cookie), current.email);
    assert.equal((await editAccount(request("/api/account", { method: "PATCH", token: cookie, body: { version: current.version, name: "Stale overwrite" } }))).status, 409);
    assert.equal(user(role).name, `Updated ${role}`);
  }
});

test("user administration handlers enforce roles even when called without middleware", async () => {
  const target = user("hr"), ctx = context(target.id);
  for (const role of ["bd", "hr"] as const) {
    const cookie = token(role);
    const responses = [
      listUsers(request("/api/users", { token: cookie })),
      await addUser(request("/api/users", { method: "POST", token: cookie, body: { email: "injected@example.test", name: "Injected", role: "admin" } })),
      await editUser(request(`/api/users/${target.id}`, { method: "PATCH", token: cookie, body: { version: target.version, role: "admin" } }), ctx),
      await deleteUser(request(`/api/users/${target.id}`, { method: "DELETE", token: cookie, body: { version: target.version } }), ctx),
      await resetPassword(request(`/api/users/${target.id}/reset-password`, { method: "POST", token: cookie, body: { version: target.version } }), ctx),
    ];
    for (const response of responses) { assert.equal(response.status, 403); privateResponse(response); }
  }
  assert.equal(readUsers().length, 3);
  assert.equal(user("hr").role, "hr");
});

test("account and management mutations require an exact same origin, including absent and lookalike origins", async () => {
  const admin = user("admin"), cookie = token("admin"), ctx = context(user("hr").id);
  for (const badOrigin of [null, "null", "https://evil.example.test", origin + ".evil.test", "http://127.0.0.1:3001", "https://127.0.0.1:3000"]) {
    const options = { token: cookie, origin: badOrigin };
    const responses = [
      await editAccount(request("/api/account", { ...options, method: "PATCH", body: { version: admin.version, name: "CSRF" } })),
      await changePassword(request("/api/account/password", { ...options, method: "POST", body: { currentPassword: initialPassword, newPassword: "attacker chosen password" } })),
      await addUser(request("/api/users", { ...options, method: "POST", body: { email: "csrf@example.test", name: "CSRF", role: "admin" } })),
      await editUser(request(`/api/users/${user("hr").id}`, { ...options, method: "PATCH", body: { version: 1, role: "admin" } }), ctx),
      await deleteUser(request(`/api/users/${user("hr").id}`, { ...options, method: "DELETE", body: { version: 1 } }), ctx),
      await resetPassword(request(`/api/users/${user("hr").id}/reset-password`, { ...options, method: "POST", body: { version: 1 } }), ctx),
    ];
    for (const response of responses) { assert.equal(response.status, 403); privateResponse(response); }
  }
  assert.equal(readUsers().length, 3);
  assert.equal(user("admin").hash, hash);
});

test("admin create, edit, reset and delete return one-time passwords only on successful credential operations", async () => {
  const cookie = token("admin");
  const response = await addUser(request("/api/users", { method: "POST", token: cookie, body: { email: "added@example.test", name: "Added", role: "bd" } }));
  assert.equal(response.status, 201);
  privateResponse(response);
  const created = await response.json(), id = created.user.id, ctx = context(id);
  assert.match(created.temporaryPassword, /^[a-zA-Z0-9_-]{24}$/);
  assert.equal(created.user.requirePasswordChange, true);
  assert.equal("hash" in created.user, false);
  const edited = await editUser(request(`/api/users/${id}`, { method: "PATCH", token: cookie, body: { version: created.user.version, role: "hr" } }), ctx);
  assert.equal(edited.status, 200);
  const updated = await edited.json();
  assert.equal(updated.user.role, "hr");
  const reset = await resetPassword(request(`/api/users/${id}/reset-password`, { method: "POST", token: cookie, body: { version: updated.user.version } }), ctx);
  assert.equal(reset.status, 200);
  const next = await reset.json();
  assert.notEqual(next.temporaryPassword, created.temporaryPassword);
  const list = await listUsers(request("/api/users", { token: cookie })).text();
  assert.equal(list.includes(created.temporaryPassword), false);
  assert.equal(list.includes(next.temporaryPassword), false);
  assert.doesNotMatch(list, /"(?:hash|salt|sessionVersion|temporaryPasswordExpiresAt)"/);
  const deleted = await deleteUser(request(`/api/users/${id}`, { method: "DELETE", token: cookie, body: { version: next.user.version } }), ctx);
  assert.equal(deleted.status, 200);
  assert.deepEqual(await deleted.json(), { deleted: true });
  assert.equal((await resetPassword(request(`/api/users/${id}/reset-password`, { method: "POST", token: cookie, body: { version: next.user.version } }), ctx)).status, 404);
});

test("password endpoint requires the current password, enforces length and difference, rotates the cookie and limits guesses", async () => {
  const cookie = token("hr");
  for (const body of [
    { currentPassword: initialPassword, newPassword: initialPassword },
    { currentPassword: initialPassword, newPassword: "short" },
    { currentPassword: initialPassword, newPassword: "x".repeat(129) },
    { currentPassword: 42, newPassword: "valid synthetic password" },
  ]) assert.equal((await changePassword(request("/api/account/password", { method: "POST", token: cookie, body }))).status, 400);
  const response = await changePassword(request("/api/account/password", { method: "POST", token: cookie, body: { currentPassword: initialPassword, newPassword: "new synthetic password" } }));
  assert.equal(response.status, 200);
  privateResponse(response);
  assert.equal(sessionEmail(cookie), undefined);
  const setCookie = response.headers.get("set-cookie")!;
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=strict/i);
  assert.match(setCookie, /Max-Age=28800/i);
  assert.equal(sessionEmail(/agency_session=([^;]+)/.exec(setCookie)![1]), "hr@example.test");
  const payload = await response.text();
  assert.doesNotMatch(payload, /"(?:hash|salt|temporaryPassword|sessionVersion)"/);

  const bdCookie = token("bd");
  for (let index = 0; index < 5; index++) assert.equal((await changePassword(request("/api/account/password", { method: "POST", token: bdCookie, body: { currentPassword: "wrong synthetic password", newPassword: "new synthetic password" } }))).status, 400);
  assert.equal((await changePassword(request("/api/account/password", { method: "POST", token: bdCookie, body: { currentPassword: initialPassword, newPassword: "new synthetic password" } }))).status, 429);
  assert.equal(user("bd").hash, hash);
});

test("JSON/body and identifier boundaries reject oversized, malformed, smuggled and non-JSON input", async () => {
  const cookie = token("admin");
  for (const [raw, type, status] of [
    ["{", "application/json", 400], ["null", "application/json", 400], ["[]", "application/json", 400],
    ['{"name":"x","role":"admin"}', "application/json", 400],
    ['{"__proto__":{"role":"admin"}}', "application/json", 400],
    ['{"name":"x"}', "text/plain", 400],
    [JSON.stringify({ name: "x".repeat(4096) }), "application/json", 413],
  ] as const) {
    const response = await editAccount(request("/api/account", { method: "PATCH", token: cookie, raw, type }));
    assert.equal(response.status, status);
    privateResponse(response);
  }
  await assert.rejects(userJson(request("/api/account", { method: "PATCH", token: cookie }), ["name"]), failure(400));
  await assert.rejects(boundedBody(request("/api/account", { method: "PATCH", raw: "{}", headers: { "content-length": "4097" } }), 4096), failure(413));
  assert.equal((await boundedBody(request("/api/account", { method: "PATCH", raw: "x".repeat(4096) }), 4096)).length, 4096);
  for (const id of ["../outside", "a/b", "a\\b", "", "x".repeat(81), "%2e%2e", "a.b"]) {
    await assert.rejects(routeUserId(context(id)), failure(404));
    assert.equal((await editUser(request("/api/users/invalid", { method: "PATCH", token: cookie, body: { version: 1, name: "Invalid" } }), context(id))).status, 404);
  }
  const response = userFailure(new Error("SYNTHETIC_SECRET_SHOULD_NOT_LEAK"));
  assert.equal(response.status, 503);
  privateResponse(response);
  assert.equal((await response.text()).includes("SYNTHETIC_SECRET_SHOULD_NOT_LEAK"), false);
});

function sources(): Source[] {
  return (["employees", "attendance", "upwork-bd", "project-catalog"] as const).map((dataType, index) => ({
    sourceId: `source-${dataType}`, spreadsheetId: `SYNTHETIC-${dataType}-PRIVATE`, tabId: index + 1,
    tabName: dataType, displayName: dataType, dataType, parser: "headers-v1", version: 1,
    mapping: structuredClone(defaultMapping), revisions: [{ version: 1, mapping: structuredClone(defaultMapping) }],
    inspection: { at: "2026-12-01T00:00:00Z", headers: [], months: [], warnings: [], preview: [[`INSPECTION-${dataType}`]] },
    approved: { at: "2026-12-01T00:00:00Z", headers: [], months: [], warnings: [], preview: [[`APPROVED-${dataType}`]] },
    error: `ERROR-${dataType}`, inspectionError: `INSPECTION-ERROR-${dataType}`,
    data: { employees: [], attendance: [], warnings: [`RECORD-${dataType}`] },
  }));
}

test("scoped dashboard responses and cache metadata contain only permitted sources and omit inspection history", async () => {
  const snapshot: DashboardSnapshot = { sources: sources(), mode: "DEMO", cache: { sourceErrors: 4, needsRefresh: true, hasData: true } };
  const before = structuredClone(snapshot);
  for (const role of roles) {
    const access = requestAccess(request("/api/dashboard", { token: token(role) }))!;
    const result = scopedDashboard(snapshot, access);
    const allowed = role === "admin" ? snapshot.sources.map(source => source.dataType) : role === "hr" ? ["employees", "attendance"] : ["upwork-bd", "project-catalog"];
    assert.deepEqual(result.sources.map(source => source.dataType), allowed);
    assert.deepEqual(permittedSourceTypes(access), role === "admin" ? undefined : allowed);
    if (role !== "admin") {
      assert.equal(result.configurationReadOnly, true);
      assert.equal(result.cache?.sourceErrors, 2);
      assert.equal(result.sources.every(source => source.revisions.length === 0 && !("inspection" in source) && !("approved" in source) && !("inspectionError" in source)), true);
      for (const source of snapshot.sources.filter(source => !allowed.includes(source.dataType))) {
        assert.equal(JSON.stringify(result).includes(source.spreadsheetId), false);
        assert.equal(JSON.stringify(result).includes(`RECORD-${source.dataType}`), false);
        assert.equal(JSON.stringify(result).includes(`ERROR-${source.dataType}`), false);
      }
    }
  }
  assert.deepEqual(snapshot, before, "scoping must not mutate the shared last-good cache");
  const registryFile = path.join(directory, ".data", `registry-demo-${process.env.REGISTRY_NAMESPACE}.json`);
  await mkdir(path.dirname(registryFile), { recursive: true });
  await writeFile(registryFile, JSON.stringify({ sources: snapshot.sources }));
  for (const role of ["bd", "hr"] as const) {
    const response = await getDashboard(request("/api/dashboard", { token: token(role) }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const payload = await response.json();
    assert.deepEqual(payload.sources.map((source: Source) => source.dataType), role === "hr" ? ["employees", "attendance"] : ["upwork-bd", "project-catalog"]);
    assert.ok(payload.sessionExpiresAt > Date.now());
    for (const action of ["add", "inspect", "publish", "remove", "preview"]) assert.equal((await dashboardAction(request("/api/dashboard", { method: "POST", token: token(role), body: { action, sourceId: "source-employees" } }))).status, 403);
    const forbiddenSource = role === "hr" ? "source-upwork-bd" : "source-employees";
    assert.equal((await dashboardAction(request("/api/dashboard", { method: "POST", token: token(role), body: { action: "refresh", sourceId: forbiddenSource } }))).status, 403);
  }
  assert.deepEqual(JSON.parse(await readFile(registryFile, "utf8")), { sources: snapshot.sources });
});

test("scoped refreshes never fetch disallowed sources even when their cache is due", async () => {
  for (const role of ["bd", "hr"] as const) {
    let registry: Registry = { sources: sources() };
    registry.sources.find(source => source.dataType === "project-catalog")!.mapping.projectCatalog = { version: 1 };
    const reads: string[] = [];
    const metadataReads: string[] = [];
    const deps: Dependencies = {
      store: {
        async read() { return structuredClone(registry); },
        async update(change) { const next = structuredClone(registry); await change(next); registry = next; return structuredClone(next); },
      },
      client: {
        async tabs(id) { metadataReads.push(id); return registry.sources.filter(source => source.spreadsheetId === id).map(source => ({ id: source.tabId, name: source.tabName })); },
        async grid(_id, tab) { reads.push(tab); return [["Employee ID", "Name", "Department", "Status"], ["synthetic-1", "Synthetic employee", "HR", "Active"]]; },
        async projectCatalogGrid(_id, tab) { reads.push(tab); return []; },
      },
    };
    const access: WorkspaceAccess = { user: null, role, permissions: rolePermissions(role), home: roleHome(role), localDevelopment: false };
    const allowed = permittedSourceTypes(access)!;
    const disallowedBefore = registry.sources.filter(source => !allowed.includes(source.dataType));
    await refreshDashboardSnapshot(true, deps, allowed);
    assert.deepEqual(reads.sort(), [...allowed].sort());
    assert.deepEqual(metadataReads.sort(), registry.sources.filter(source => allowed.includes(source.dataType)).map(source => source.spreadsheetId).sort());
    assert.deepEqual(registry.sources.filter(source => !allowed.includes(source.dataType)), disallowedBefore);
  }
});

test("concurrent injected refreshes deduplicate within a source scope and keep HR, BD and admin tasks separate", async () => {
  let releaseReads!: () => void;
  const readGate = new Promise<void>(resolve => { releaseReads = resolve; });
  const registry: Registry = { sources: sources().map(source => ({ ...source, version: 0 })) };
  let readCount = 0;
  const deps: Dependencies = {
    store: {
      async read() { readCount++; await readGate; return structuredClone(registry); },
      async update() { throw Error("Unpublished sources must not be refreshed"); },
    },
    client: {
      async tabs() { throw Error("Unexpected source metadata read"); },
      async grid() { throw Error("Unexpected source data read"); },
    },
  };
  const hrScope: Source["dataType"][] = ["employees", "attendance"];
  const bdScope: Source["dataType"][] = ["upwork-bd", "project-catalog"];
  const hr = refreshDashboardSnapshot(false, deps, hrScope);
  const bd = refreshDashboardSnapshot(false, deps, bdScope);
  const admin = refreshDashboardSnapshot(false, deps);
  const empty = refreshDashboardSnapshot(false, deps, []);
  try {
    assert.equal(refreshDashboardSnapshot(true, deps, [...hrScope]), hr, "equivalent HR scopes share the pending task");
    assert.equal(refreshDashboardSnapshot(true, deps, [...bdScope]), bd, "equivalent BD scopes share the pending task");
    assert.equal(refreshDashboardSnapshot(true, deps), admin);
    assert.equal(refreshDashboardSnapshot(true, deps, []), empty);
    assert.equal(new Set([hr, bd, admin, empty]).size, 4, "sharing a store must not share pending tasks across access scopes");
    assert.equal(readCount, 4);
  } finally {
    releaseReads();
    await Promise.allSettled([hr, bd, admin, empty]);
  }
  const [hrSnapshot, bdSnapshot] = await Promise.all([hr, bd]);
  const access = (role: UserRole): WorkspaceAccess => ({ user: null, role, permissions: rolePermissions(role), home: roleHome(role), localDevelopment: false });
  assert.deepEqual(scopedDashboard(hrSnapshot, access("hr")).sources.map(source => source.dataType), hrScope);
  assert.deepEqual(scopedDashboard(bdSnapshot, access("bd")).sources.map(source => source.dataType), bdScope);
  const retry = refreshDashboardSnapshot(false, deps, hrScope);
  assert.notEqual(retry, hr, "a completed scope releases its pending task");
  await retry;
});

test("a failed injected refresh releases only its scope and cannot evict another role's pending refresh", async () => {
  let releaseBd!: () => void;
  const bdGate = new Promise<void>(resolve => { releaseBd = resolve; });
  const registry: Registry = { sources: sources().map(source => ({ ...source, version: 0 })) };
  let readCount = 0;
  const deps: Dependencies = {
    store: {
      async read() {
        const attempt = ++readCount;
        if (attempt === 1) throw Error("Synthetic HR cache read failure");
        if (attempt === 2) await bdGate;
        return structuredClone(registry);
      },
      async update() { throw Error("Unpublished sources must not be refreshed"); },
    },
    client: {
      async tabs() { throw Error("Unexpected source metadata read"); },
      async grid() { throw Error("Unexpected source data read"); },
    },
  };
  const hrScope: Source["dataType"][] = ["employees", "attendance"];
  const bdScope: Source["dataType"][] = ["upwork-bd", "project-catalog"];
  const hr = refreshDashboardSnapshot(false, deps, hrScope);
  const bd = refreshDashboardSnapshot(false, deps, bdScope);
  try {
    await assert.rejects(hr, /Synthetic HR cache read failure/);
    assert.notEqual(hr, bd);
    assert.equal(refreshDashboardSnapshot(true, deps, bdScope), bd, "HR failure leaves the BD task registered");
    const retry = refreshDashboardSnapshot(false, deps, hrScope);
    assert.notEqual(retry, hr);
    await retry;
    assert.equal(refreshDashboardSnapshot(true, deps, bdScope), bd, "HR success also leaves the BD task registered");
  } finally {
    releaseBd();
    await Promise.allSettled([hr, bd]);
  }
  const nextBd = refreshDashboardSnapshot(false, deps, bdScope);
  assert.notEqual(nextBd, bd);
  await nextBd;
  assert.equal(readCount, 4);
});
