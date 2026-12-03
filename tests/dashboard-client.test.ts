import test from "node:test";
import assert from "node:assert/strict";
import { createDashboardClient } from "../lib/dashboard-client";
import { dashboardRefreshMs, type DashboardSnapshot } from "../lib/dashboard-snapshot";
import { defaultMapping } from "../lib/domain";
import { rolePermissions, type UserRole, type WorkspaceAccess } from "../lib/user-roles";

function snapshot(stale = false): DashboardSnapshot {
  return {
    mode: "GOOGLE", sources: [{ sourceId: "history", spreadsheetId: "synthetic", tabName: "Attendance", tabId: 1, dataType: "attendance", displayName: "Synthetic history", parser: "headers-v1", version: 1, mapping: defaultMapping, revisions: [], data: { employees: [], attendance: [], warnings: [] } }],
    cache: { hasData: true, needsRefresh: stale, sourceErrors: 0, oldestRefresh: new Date(Date.now() - dashboardRefreshMs * 2).toISOString(), nextRefresh: new Date(Date.now() + (stale ? -1 : dashboardRefreshMs)).toISOString() },
  };
}
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

test("browser cache survives repeated page mounts without a GET or source refresh; manual refresh is explicit", async () => {
  const requests: RequestInit[] = [];
  const cache = createDashboardClient(async (_url, init) => { requests.push(init!); return response(snapshot()); });
  await Promise.all([cache.load(), cache.load(), cache.load()]);
  for (let i = 0; i < 20; i++) await cache.load();
  assert.equal(requests.length, 1);
  assert.equal(cache.getSnapshot().loading, false);
  const first = cache.getSnapshot().data;
  await cache.refresh();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].method, "POST");
  assert.deepEqual(JSON.parse(requests[1].body as string), { action: "refreshAll", force: true });
  assert.deepEqual(cache.getSnapshot().data.sources, first.sources);
  await cache.load(true); // Configuration actions re-read the snapshot, not Sheets.
  assert.equal(requests.length, 3);
  assert.equal(requests[2].method, undefined);
});

test("stale real data is usable while exactly one daily refresh runs across navigation", async () => {
  let finish!: (value: Response) => void;
  let calls = 0;
  const cache = createDashboardClient(async (_url, init) => {
    calls++;
    return init?.method === "POST" ? new Promise<Response>(resolve => { finish = resolve; }) : response(snapshot(true));
  });
  const load = cache.load();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(cache.getSnapshot().loading, false);
  assert.equal(cache.getSnapshot().refreshing, true);
  assert.equal(cache.getSnapshot().data.sources.length, 1);
  const otherPage = cache.load();
  const manual = cache.refresh();
  assert.equal(calls, 2);
  finish(response(snapshot()));
  await Promise.all([load, otherPage, manual]);
  assert.equal(cache.getSnapshot().refreshing, false);
  await cache.checkDaily();
  assert.equal(calls, 2);
});

test("cold start waits for real data and never substitutes a demo; refresh failures retain saved data", async () => {
  let calls = 0;
  const cold = snapshot(true); cold.sources = []; cold.cache!.hasData = false;
  const cache = createDashboardClient(async (_url, init) => {
    calls++;
    return response(init?.method === "POST" ? snapshot() : cold);
  });
  await cache.load();
  assert.equal(calls, 2);
  assert.equal(cache.getSnapshot().data.mode, "GOOGLE");
  assert.equal(cache.getSnapshot().data.sources.length, 1);
  assert.equal(cache.getSnapshot().loading, false);
  const before = cache.getSnapshot().data;
  let fail = false;
  const failing = createDashboardClient(async () => fail ? response({ error: "Synthetic offline" }, 503) : response(before));
  await failing.load(); fail = true;
  await failing.refresh();
  assert.deepEqual(failing.getSnapshot().data, before);
  assert.match(failing.getSnapshot().error, /offline/);
  assert.equal(failing.getSnapshot().refreshing, false);
});

test("an expired session clears private browser data instead of displaying it as a usable cache", async () => {
  let expired = false;
  const cache = createDashboardClient(async () => expired ? response({ error: "Please sign in." }, 401) : response(snapshot()));
  await cache.load(); expired = true;
  await cache.load(true);
  assert.deepEqual(cache.getSnapshot().data.sources, []);
  assert.match(cache.getSnapshot().error, /session has expired/);
});

test("cached navigation does not keep data after the signed login deadline", async () => {
  const data = snapshot(); data.sessionExpiresAt = Date.now() + 60_000;
  let calls = 0;
  const cache = createDashboardClient(async () => { calls++; return response(data); });
  await cache.load();
  cache.getSnapshot().data.sessionExpiresAt = Date.now() - 1;
  await cache.checkDaily();
  assert.deepEqual(cache.getSnapshot().data.sources, []);
  assert.match(cache.getSnapshot().error, /session has expired/);
  assert.equal(calls, 1);
});

test("transport failures cannot trigger a refresh storm on repeated tab navigation", async () => {
  let calls = 0;
  const cache = createDashboardClient(async (_url, init) => {
    calls++;
    if (init?.method === "POST") throw Error("Synthetic disconnected network");
    return response(snapshot(true));
  });
  await cache.load();
  for (let i = 0; i < 10; i++) await cache.load();
  assert.equal(calls, 2);
  assert.equal(cache.getSnapshot().data.sources.length, 1);
  await cache.refresh(); // Owner retry is never blocked by automatic backoff.
  assert.equal(calls, 3);
});

test("HR review mode only reads the filtered snapshot and never sends write requests", async () => {
  const calls: RequestInit[] = [];
  const data = snapshot(true); data.reviewOnly = true;
  const cache = createDashboardClient(async (_url, init) => { calls.push(init!); return response(data); });
  await cache.load(); await cache.checkDaily(); await cache.refresh();
  assert.equal(calls.length, 2);
  assert.ok(calls.every(init => !init.method));
});

function access(role: UserRole, id = "owner"): WorkspaceAccess {
  return { role, permissions: rolePermissions(role), home: "/", localDevelopment: false, user: { id, name: "Test user", email: `${id}@example.com`, role, active: true, requirePasswordChange: false, createdAt: "", updatedAt: "", version: 1 } };
}

test("permission checks clear previous source data on role/account changes and fail closed on denied access", async () => {
  let current = access("admin"), denied = false;
  const cache = createDashboardClient(async url => url === "/api/auth/session"
    ? response({ access: current }, denied ? 401 : 200)
    : response({ ...snapshot(), access: current }));
  await cache.load();
  current = access("bd", "bd-user");
  await cache.checkAccess();
  assert.deepEqual(cache.getSnapshot().data.sources, []);
  assert.equal(cache.getSnapshot().data.access?.role, "bd");
  await cache.load();
  assert.equal(cache.getSnapshot().data.sources.length, 1);
  denied = true;
  await cache.checkAccess();
  assert.deepEqual(cache.getSnapshot().data.sources, []);
  assert.match(cache.getSnapshot().error, /session or permissions changed/);
});

test("a late source response cannot restore a previous account's private cache after access changes", async () => {
  let current = access("admin");
  let finish!: (response: Response) => void, delay = false;
  const cache = createDashboardClient(async url => {
    if (url === "/api/auth/session") return response({ access: current });
    if (delay) return new Promise<Response>(resolve => { finish = resolve; });
    return response({ ...snapshot(), access: current });
  });
  await cache.load();
  delay = true;
  const oldRequest = cache.load(true);
  current = access("hr", "hr-user");
  await cache.checkAccess();
  finish(response({ ...snapshot(), access: access("admin") }));
  await oldRequest;
  assert.deepEqual(cache.getSnapshot().data.sources, []);
  assert.equal(cache.getSnapshot().data.access?.role, "hr");
});
