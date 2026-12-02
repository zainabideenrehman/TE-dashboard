import test from "node:test";
import assert from "node:assert/strict";
import { dashboardCacheInfo, dashboardRefreshMs } from "../lib/dashboard-snapshot";
import { readDashboardSnapshot, refreshDashboardSnapshot } from "../lib/dashboard-cache";
import type { Dependencies } from "../lib/service";
import { defaultMapping, type Registry, type Source } from "../lib/domain";
import { employees, attendance } from "../lib/demo";

function fixture() {
  let registry: Registry = { sources: [
    { sourceId: "attendance", tabId: 2, tabName: "Attendance", dataType: "attendance" },
    { sourceId: "people", tabId: 1, tabName: "Employees", dataType: "employees" },
  ].map(source => ({ ...source, spreadsheetId: "synthetic", displayName: source.tabName, parser: "headers-v1", version: 1, mapping: defaultMapping, revisions: [] } as Source)) };
  const reads: string[] = [];
  let fail = false;
  const deps: Dependencies = {
    store: {
      async read() { return structuredClone(registry); },
      async update(change) { const next = structuredClone(registry); await change(next); registry = next; return structuredClone(next); },
    },
    client: {
      async tabs() { return [{ id: 1, name: "Employees" }, { id: 2, name: "Attendance" }]; },
      async grid(_id, tab) { reads.push(tab); if (fail) throw Error("Synthetic Google outage"); return tab === "Employees" ? employees : attendance; },
    },
  };
  return { deps, reads, registry: () => registry, fail: () => { fail = true; } };
}

test("cached snapshot reads never fetch Sheets, write state, or discard historical attendance", async () => {
  const f = fixture();
  await refreshDashboardSnapshot(false, f.deps);
  assert.deepEqual(f.reads, ["Employees", "Attendance"]);
  const before = f.registry();
  for (let i = 0; i < 10; i++) {
    const result = await readDashboardSnapshot(f.deps.store);
    assert.deepEqual(result.sources, before.sources);
    assert.equal(result.cache?.needsRefresh, false);
    assert.ok(result.sources[0].data!.attendance.some(record => record.date.startsWith("2026-09")));
    assert.ok(result.sources[0].data!.attendance.some(record => record.date.startsWith("2026-10")));
  }
  assert.equal(f.reads.length, 2);
  assert.equal(f.registry(), before);
});

test("automatic refresh is daily, manual refresh is forced, concurrent initial/manual requests are deduplicated", async () => {
  const f = fixture();
  const first = refreshDashboardSnapshot(false, f.deps);
  assert.equal(refreshDashboardSnapshot(false, f.deps), first);
  assert.equal(refreshDashboardSnapshot(true, f.deps), first);
  await first;
  await refreshDashboardSnapshot(false, f.deps);
  assert.equal(f.reads.length, 2);
  const before = structuredClone(f.registry().sources);
  for (const source of f.registry().sources) source.lastAttempt = new Date(Date.now() - 120_000).toISOString();
  await refreshDashboardSnapshot(false, f.deps); // No 60-second navigation expiry.
  assert.equal(f.reads.length, 2);
  for (const source of f.registry().sources) source.lastAttempt = new Date(Date.now() - dashboardRefreshMs - 1).toISOString();
  await refreshDashboardSnapshot(false, f.deps);
  assert.equal(f.reads.length, 4);
  await refreshDashboardSnapshot(true, f.deps);
  assert.equal(f.reads.length, 6);
  assert.deepEqual(f.registry().sources.map(source => source.data), before.map(source => source.data));
});

test("a failed refresh preserves all records and successful dates, exposes errors and never loops on tab navigation", async () => {
  const f = fixture();
  await refreshDashboardSnapshot(false, f.deps);
  const good = structuredClone(f.registry());
  f.fail();
  await refreshDashboardSnapshot(true, f.deps);
  const result = await readDashboardSnapshot(f.deps.store);
  assert.equal(result.cache?.sourceErrors, 2);
  assert.equal(result.cache?.hasData, true);
  assert.equal(result.cache?.needsRefresh, false);
  for (const [index, source] of result.sources.entries()) {
    assert.match(source.error!, /outage/);
    assert.deepEqual(source.data, good.sources[index].data);
    assert.equal(source.lastRefresh, good.sources[index].lastRefresh);
  }
  await refreshDashboardSnapshot(false, f.deps);
  assert.equal(f.reads.length, 4);
});

test("snapshot timestamps distinguish last-good data from due/failed/unpublished sources", () => {
  const f = fixture(), now = Date.parse("2026-12-02T12:00:00Z");
  assert.equal(dashboardCacheInfo(f.registry(), now).needsRefresh, true);
  for (const source of f.registry().sources) { source.version = 0; }
  assert.equal(dashboardCacheInfo(f.registry(), now).needsRefresh, false);
  const source = f.registry().sources[0]; source.version = 1;
  source.lastAttempt = new Date(now).toISOString();
  source.lastRefresh = new Date(now - dashboardRefreshMs * 2).toISOString();
  source.data = { employees: [], attendance: [], warnings: [] };
  source.error = "Synthetic failure";
  const info = dashboardCacheInfo(f.registry(), now);
  assert.equal(info.needsRefresh, false);
  assert.equal(info.oldestRefresh, source.lastRefresh);
  assert.equal(info.nextRefresh, new Date(now + dashboardRefreshMs).toISOString());
  assert.equal(dashboardCacheInfo(f.registry(), now + dashboardRefreshMs).needsRefresh, true);
});
