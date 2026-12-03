import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, scryptSync } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { NextRequest } from "next/server";
import { createSession, requestAccess, sessionEmail } from "../lib/auth";
import { createUser, readUsers, changeUserPassword, updateUser } from "../lib/user-store";
import { routeAllowed, roleHome, rolePermissions, type UserRole } from "../lib/user-roles";
import { scopedDashboard } from "../lib/dashboard-access";
import { calendarId, calendarMode, calendarStore, connectCalendar, LocalCalendarStore } from "../lib/calendar-store";
import { demoCalendars } from "../lib/social-calendar";
import { GET, POST } from "../app/api/calendar/route";
import { POST as connect, DELETE as disconnect } from "../app/api/calendar/sources/route";
import { dashboardSessionCookie } from "../scripts/dashboard-session.mjs";

const repository = process.cwd(), origin = "http://127.0.0.1:3000";
let directory: string, environment: NodeJS.ProcessEnv;
beforeEach(async () => {
  environment = { ...process.env }; directory = await mkdtemp(path.join(repository, ".calendar-test-")); process.chdir(directory);
  const salt = "a".repeat(32), hash = scryptSync("synthetic starting password", salt, 64).toString("hex");
  process.env.DASHBOARD_USERS_JSON = JSON.stringify(["admin", "bd", "hr", "social"].map(role => ({ email: `${role}@example.test`, role, salt, hash })));
  process.env.DASHBOARD_SESSION_SECRET = "synthetic-calendar-secret-".repeat(3); process.env.CALENDAR_MODE = "DEMO"; process.env.REGISTRY_NAMESPACE = randomUUID();
  Reflect.set(process.env, "NODE_ENV", "production"); for (const key of ["VERCEL", "K_SERVICE"]) delete process.env[key];
});
afterEach(async () => { process.chdir(repository); for (const key of Object.keys(process.env)) if (!(key in environment)) delete process.env[key]; Object.assign(process.env, environment); await rm(directory, { recursive: true, force: true }); });
function request(role?: UserRole, method = "GET", body?: unknown, sources = false) {
  const user = readUsers().find(user => user.role === role);
  return new NextRequest(`${origin}/api/calendar${sources ? "/sources" : "?month=2026-12&timeZone=Asia%2FKarachi"}`, { method, headers: { host: "127.0.0.1:3000", origin, "content-type": "application/json", ...(user ? { cookie: `agency_session=${createSession(user)}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
}
test("Social media can read/refresh Calendar and use its own account, but cannot read Sheets or manage calendars/users", async () => {
  assert.equal(roleHome("social"), "/calendar"); assert.deepEqual(rolePermissions("social"), ["calendar"]);
  for (const route of ["/calendar", "/api/calendar", "/account", "/api/account", "/api/account/password", "/api/auth/session"]) assert.equal(routeAllowed("social", route, "GET"), true, route);
  for (const route of ["/", "/api/dashboard", "/people/employees", "/bd/upwork", "/bd/workspace", "/users", "/api/users", "/integrations", "/api/calendar/sources"]) assert.equal(routeAllowed("social", route, "GET"), false, route);
  for (const role of ["admin", "social"] as const) {
    const response = await GET(request(role)); assert.equal(response.status, 200); assert.equal(response.headers.get("cache-control"), "private, no-store");
    const data = await response.json(); assert.equal(data.events.length, 15); assert.equal(data.mode, "DEMO");
    assert.equal((await POST(request(role, "POST", { action: "refresh" }))).status, 200);
  }
  for (const role of ["bd", "hr"] as const) { assert.equal((await GET(request(role))).status, 403); assert.equal((await connect(request(role, "POST", { action: "inspect", calendarId: "demo-agency" }, true))).status, 403); }
  assert.equal((await GET(request())).status, 401);
  assert.equal((await connect(request("social", "POST", { action: "inspect", calendarId: "demo-agency" }, true))).status, 403);
  assert.equal(scopedDashboard({ sources: [] }, requestAccess(request("social"))!).sources.length, 0);
});
test("a new Social media account persists, forces password setup and revokes sessions when disabled", async () => {
  const created = createUser({ email: "new-social@example.test", name: "Social manager", role: "social" });
  const user = readUsers().find(user => user.id === created.user.id)!;
  assert.equal(user.requirePasswordChange, true);
  const cookie = createSession(user), req = request("social"); req.cookies.set("agency_session", cookie);
  assert.equal((await GET(req)).status, 403);
  const ready = changeUserPassword(user.id, "synthetic permanent password", user.hash);
  assert.equal(sessionEmail(cookie), undefined); assert.equal(readUsers().find(user => user.id === ready.id)?.role, "social");
  const token = createSession(ready); req.cookies.set("agency_session", token); assert.equal((await GET(req)).status, 200);
  updateUser(ready.id, { version: ready.version, active: false }, readUsers()[0].id); assert.equal(sessionEmail(token), undefined);
  assert.ok(dashboardSessionCookie().startsWith("agency_session="), "smoke helper accepts managed state containing the new role");
});
test("admin connection changes require inspect/explicit connect, optimistic revision and same origin", async () => {
  const inspected = await connect(request("admin", "POST", { action: "inspect", calendarId: "demo-agency" }, true));
  assert.equal(inspected.status, 200); assert.equal(calendarStore().read().revision, 0);
  const sourceId = demoCalendars[0].sourceId;
  assert.equal((await disconnect(request("admin", "DELETE", { sourceId, revision: 0 }, true))).status, 200);
  const body = { action: "connect", calendarId: "demo-agency", displayName: "Agency", color: "rose", revision: 1 };
  const bad = request("admin", "POST", body, true); bad.headers.set("origin", "https://evil.example.test"); assert.equal((await connect(bad)).status, 403);
  assert.equal((await connect(request("admin", "POST", body, true))).status, 201);
  assert.equal(calendarStore().read().revision, 2);
  assert.equal((await disconnect(request("admin", "DELETE", { sourceId, revision: 0 }, true))).status, 409);
  assert.equal((await connect(request("admin", "POST", { ...body, revision: 2 }, true))).status, 409);
});
test("persistent calendar configuration stores metadata only, rejects corrupt state and blocks ephemeral writes", async () => {
  const file = path.join(directory, "calendars.json"), store = new LocalCalendarStore(file);
  store.update(0, state => { state.sources = []; connectCalendar(state, { calendarId: "synthetic@example.test", displayName: "Agency", color: "blue", timeZone: "UTC" }); });
  assert.equal(new LocalCalendarStore(file).read().sources[0].displayName, "Agency");
  const raw = await readFile(file, "utf8"); assert.doesNotMatch(raw, /events|description|token|password|secret/);
  assert.throws(() => store.update(0, () => {}), /changed/);
  process.env.VERCEL = "1"; assert.throws(() => store.update(1, () => {}), /read-only/); delete process.env.VERCEL;
  await writeFile(file, "{broken"); assert.throws(() => store.read(), /could not be read/);
  for (const id of ["primary", "https://calendar.google.com/a", "../../secret", "a/b", " a@example.test", "a".repeat(255)]) assert.throws(() => calendarId(id));
  process.env.REGISTRY_NAMESPACE = "../escape"; assert.throws(() => calendarStore(), /namespace/);
});

test("saved Google connections opt into live mode without env edits and never resurrect demo posts when disconnected", () => {
  delete process.env.CALENDAR_MODE;
  assert.equal(calendarMode(), "DEMO");
  process.env.CALENDAR_MODE = "GOOGLE";
  const store = calendarStore();
  store.update(0, state => connectCalendar(state, { calendarId: "agency@example.test", displayName: "Agency", color: "violet", timeZone: "Asia/Karachi" }));
  delete process.env.CALENDAR_MODE;
  assert.equal(calendarMode(), "GOOGLE");
  assert.equal(calendarStore().read().sources[0].displayName, "Agency");
  calendarStore().update(1, state => { state.sources = []; });
  assert.equal(calendarMode(), "GOOGLE");
  assert.deepEqual(calendarStore().read().sources, []);
  process.env.CALENDAR_MODE = "DEMO";
  assert.equal(calendarMode(), "DEMO");
  assert.equal(calendarStore().read().sources.length, 3);
});
