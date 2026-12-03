import assert from "node:assert/strict";
import test from "node:test";
import { defaultMapping, type Employee, type Source, type UpworkKnowledgeRecord, type UpworkProposal } from "../lib/domain";
import { overviewSourceStats, overviewStats, overviewUserStats } from "../lib/overview";
import { knowledgeMapping } from "../lib/upwork-knowledge";

// All records are synthetic. The reporting clock is fixed, with no I/O or API clients.
const now = Date.parse("2026-12-03T01:00:00Z"); // 06:00 PKT
function source(change: Partial<Source> = {}): Source {
  return {
    sourceId: "synthetic-source", spreadsheetId: "synthetic-sheet", tabId: 1, tabName: "Synthetic tab", displayName: "Synthetic source",
    dataType: "employees", parser: "headers-v1", version: 1, mapping: defaultMapping, revisions: [],
    data: { employees: [], attendance: [], warnings: [] }, ...change,
  };
}
function employee(employeeId: string, employmentStatus: string, departmentId: string): Employee {
  return { employeeId, name: `Synthetic ${employeeId}`, departmentId, employmentStatus, source: "synthetic-sheet" };
}
function job(discoveredAt: string, change: Partial<UpworkKnowledgeRecord> = {}): UpworkKnowledgeRecord {
  return { recordId: `synthetic-job/${discoveredAt}`, kind: "relevant-jobs", fields: { "Discovered At": discoveredAt }, issues: [],
    source: { spreadsheetId: "synthetic-sheet", tab: "Synthetic jobs", row: 2 }, ...change };
}
function application(change: Partial<UpworkProposal> = {}): UpworkProposal {
  return { recordId: "synthetic-application", submittedDate: "2026-12-03", title: "Synthetic application", owner: "Synthetic bidder", profile: "Synthetic profile", rawStage: "",
    source: { spreadsheetId: "synthetic-sheet", tab: "Synthetic applications", row: 2 }, ...change };
}
function bdSource(jobs: UpworkKnowledgeRecord[] = [], applications: UpworkProposal[] = []): Source {
  return source({ dataType: "upwork-bd", mapping: knowledgeMapping("relevant-jobs"),
    data: { employees: [], attendance: [], warnings: [], upworkKnowledge: jobs, upwork: applications } });
}

test("empty overview has deterministic PKT dates, empty states and no invented activity", () => {
  const stats = overviewStats([], Date.parse("2026-12-02T20:15:00Z"));
  assert.equal(stats.today, "2026-12-03");
  assert.equal(stats.asOf, "2026-12-02T20:15:00.000Z");
  assert.equal(stats.activeEmployees, 0);
  assert.deepEqual(stats.employeeConflicts, []);
  assert.equal(stats.departmentCount, 0);
  assert.deepEqual(stats.departments, []);
  assert.deepEqual(stats.jobs, { available: false, total: 0, timestamped: 0, last24h: 0, dateOnlyToday: 0, unresolvedDates: 0 });
  assert.deepEqual(stats.applications, stats.jobs);
  assert.equal(stats.sources.total, 0);
  assert.equal(stats.sources.oldestRefresh, undefined);
  for (const invalid of [NaN, Infinity, 8.65e15]) assert.throws(() => overviewStats([], invalid), /valid reporting time/);
});

test("employee and department totals use only active staff, normalize status case and preserve an unassigned bucket", () => {
  const employees = [employee("A", "Active", "Engineering"), employee("B", " active ", " Engineering "),
    employee("C", "ACTIVE", "Design"), employee("D", "aCtIvE", " "),
    ...["Left", "Inactive", "Permanent", "Unknown", "", "On leave"].map((status, i) => employee(`excluded-${i}`, status, "Former department"))];
  const sources = [source({ data: { employees, attendance: [], warnings: [] } }),
    source({ sourceId: "draft", version: 0, data: { employees: [employee("draft", "Active", "Draft department")], attendance: [], warnings: [] } }),
    source({ sourceId: "attendance", dataType: "attendance", data: { employees: [employee("foreign", "Active", "Other")], attendance: [], warnings: [] } })];
  const before = structuredClone(sources);
  const stats = overviewStats(sources, now);
  assert.equal(stats.activeEmployees, 4);
  assert.equal(stats.departmentCount, 2);
  assert.deepEqual(stats.departments, [
    { departmentId: "Engineering", label: "Engineering", count: 2, share: 0.5 },
    { departmentId: "Design", label: "Design", count: 1, share: 0.25 },
    { departmentId: "", label: "Unassigned", count: 1, share: 0.25 },
  ]);
  assert.deepEqual(sources, before, "Calculations must not alter the source snapshot");
  assert.equal(overviewStats([source({ data: { employees: employees.slice(4), attendance: [], warnings: [] } })], now).departmentCount, 0);
});

test("empty and literal Unassigned departments share a case-insensitive bucket excluded from departmentCount", () => {
  const employees = ["", " ", "Unassigned", "unassigned", "  uNaSsIgNeD  "]
    .map((department, i) => employee(`unassigned-${i}`, "Active", department));
  employees.push(employee("assigned", "Active", "Engineering"), employee("left", "Left", "Unassigned"));
  const stats = overviewStats([source({ data: { employees, attendance: [], warnings: [] } })], now);
  assert.equal(stats.activeEmployees, 6);
  assert.equal(stats.departmentCount, 1);
  assert.deepEqual(stats.departments, [
    { departmentId: "", label: "Unassigned", count: 5, share: 5 / 6 },
    { departmentId: "Engineering", label: "Engineering", count: 1, share: 1 / 6 },
  ]);
});

test("overlapping stable employee IDs count once when normalized department and status agree, without name matching", () => {
  const first = [employee("overlap", "Active", "Engineering"), employee("unassigned", "Active", "Unassigned"),
    { ...employee("distinct-1", "Active", "Design"), name: "Synthetic shared name" }];
  const second = [employee("overlap", " active ", " Engineering "), employee("unassigned", "ACTIVE", " "),
    { ...employee("distinct-2", "Active", "Design"), name: "Synthetic shared name" }];
  const sources = [source({ data: { employees: first, attendance: [], warnings: [] } }),
    source({ sourceId: "overlapping-source", data: { employees: second, attendance: [], warnings: [] } })];
  const before = structuredClone(sources);
  const stats = overviewStats(sources, now);
  assert.equal(stats.activeEmployees, 4);
  assert.equal(stats.departmentCount, 2);
  assert.deepEqual(stats.employeeConflicts, []);
  assert.equal(stats.departments.find(department => department.departmentId === "Design")?.count, 2);
  assert.equal(stats.departments.find(department => !department.departmentId)?.count, 1);
  assert.equal(stats.departments.find(department => department.departmentId === "Engineering")?.count, 1);
  assert.deepEqual(sources, before);
});

test("conflicting departments or statuses on the same employee ID are excluded for review regardless of row order", () => {
  const groups = [[employee("dept-conflict", "Active", "Design"), employee("status-conflict", "Active", "Design"), employee("known", "Active", "Operations")],
    [employee("dept-conflict", "Active", "Engineering"), employee("status-conflict", "Left", "Design")],
    [employee("dept-conflict", "ACTIVE", "Design")]];
  const sources = groups.map((employees, i) => source({ sourceId: `conflict-source-${i}`, data: { employees, attendance: [], warnings: [] } }));
  for (const ordered of [sources, [...sources].reverse()]) {
    const stats = overviewStats(ordered, now);
    assert.deepEqual(stats.employeeConflicts, ["dept-conflict", "status-conflict"]);
    assert.equal(stats.activeEmployees, 1);
    assert.equal(stats.departmentCount, 1);
    assert.deepEqual(stats.departments, [{ departmentId: "Operations", label: "Operations", count: 1, share: 1 }]);
  }
});

test("rows without stable employee IDs are not silently deduplicated by their names", () => {
  const employees = [employee("", "Active", "Design"), employee("", "Active", "Design")];
  const stats = overviewStats([source({ data: { employees, attendance: [], warnings: [] } })], now);
  assert.equal(stats.activeEmployees, 2);
  assert.deepEqual(stats.employeeConflicts, []);
});

test("job rolling window excludes the exact lower boundary and future instants; date-only counts are PKT today only", () => {
  const jobs = [job("2026-12-02T01:00:00Z"), job("2026-12-02T01:00:00.001Z"),
    job("2026-12-03T01:00:00Z"), job("2026-12-03T01:00:00.001Z"),
    job("2026-12-03"), job("2026-12-02"), job("2026-12-04"),
    job("2026-09-30T12:00:00Z"), job("2026-12-03T00:00:00Z", { kind: "keywords" })];
  const stats = overviewStats([bdSource(jobs)], now).jobs;
  assert.deepEqual(stats, { available: true, total: 6, timestamped: 4, last24h: 2, dateOnlyToday: 1, unresolvedDates: 0 });
});

test("discovery formats use existing PKT semantics and reject ambiguous or rolled-over dates and times", () => {
  for (const raw of ["12/3/2026 5:30 AM PKT", "12/2/2026 11:30:00 PM PKT", "2026-12-03 05:30", "2026-12-03T05:30:00+05:00", "2026-12-03T05:30:00+0500", "2026-12-02T20:00:00Z"]) {
    const stats = overviewStats([bdSource([job(raw)])], now).jobs;
    assert.equal(stats.last24h, 1, raw);
    assert.equal(stats.dateOnlyToday, 0, raw);
  }
  for (const raw of ["", "12/03/2026", "03/12/2026 05:30", "Dec 3, 2026", "2026-02-30T01:00:00Z", "2026-11-31T01:00:00Z",
    "2026-12-03T24:00:00Z", "2026-12-03T05:60:00+05:00", "2026-12-03T05:30:60+05:00", "2026-12-03T05:30:00+05:60",
    "12/3/2026 13:30 AM PKT", "12/3/2026 0:30 PM PKT", "2026-12-03 evening"]) {
    const stats = overviewStats([bdSource([job(raw)])], now).jobs;
    assert.equal(stats.last24h, 0, raw);
    assert.equal(stats.dateOnlyToday, 0, `Malformed timestamp must not become a date-only count: ${raw}`);
    assert.equal(stats.unresolvedDates, 1, raw);
  }
});

test("applications use valid clock-only rawTime with a canonical submittedDate, independent of rawDate", () => {
  for (const rawTime of ["05:30", "5:30 am", "05:30:00 AM PKT", "5:30AM", " 05:30 PKT ", "12:00 AM"]) {
    const stats = overviewStats([bdSource([], [application({ rawTime, rawDate: "12/03/2025" })])], now).applications;
    assert.equal(stats.last24h, 1, rawTime);
    assert.equal(stats.dateOnlyToday, 0, rawTime);
  }
  for (const rawTime of ["", "24:00", "13:30 PM", "00:30 AM", "05:60", "05:30:60", "0.25", "5 PM", "around 5:30 AM", "5:30 AM UTC", "2026-12-03T00:30:00Z"]) {
    const stats = overviewStats([bdSource([], [application({ rawTime })])], now).applications;
    assert.equal(stats.last24h, 0, rawTime);
    assert.equal(stats.dateOnlyToday, 1, "A valid canonical day remains usable only as a calendar count");
  }
  const unresolved = ["", "12/03/2026", "2026-11-31", "2026-12-03T00:00:00Z"].map(submittedDate => application({ submittedDate, rawDate: "3 December 2026", rawTime: "05:30 AM" }));
  const stats = overviewStats([bdSource([], unresolved)], now).applications;
  assert.equal(stats.last24h, 0);
  assert.equal(stats.dateOnlyToday, 0);
  assert.equal(stats.total, 0);
  assert.equal(stats.unresolvedDates, 4);
});

test("application clock conversion respects midnight, noon, rolling boundaries and future submissions", () => {
  const applications = [application({ submittedDate: "2026-12-02", rawTime: "06:00" }), // Exactly 24 hours ago.
    application({ submittedDate: "2026-12-02", rawTime: "06:00:01" }),
    application({ submittedDate: "2026-12-02", rawTime: "11:30 PM" }),
    application({ rawTime: "12:00 AM" }), application({ rawTime: "06:00 AM" }),
    application({ rawTime: "06:00:01 AM" }), application({ rawTime: "12:00 PM" }),
    application({ submittedDate: "2026-12-04", rawTime: "00:00" }),
    application({ rawTime: undefined }), application({ submittedDate: "2026-12-02", rawTime: undefined })];
  const stats = overviewStats([bdSource([], applications)], now).applications;
  assert.equal(stats.last24h, 4);
  assert.equal(stats.dateOnlyToday, 1);
  assert.equal(stats.timestamped, 7);
  assert.equal(stats.total, 9);
});

test("October reporting cutoff is a PKT calendar boundary even when the rolling window overlaps September", () => {
  const cutoffNow = Date.parse("2026-09-30T21:00:00Z"); // Oct 1, 02:00 PKT.
  const applications = [application({ submittedDate: "2025-12-03", rawTime: "23:59" }),
    application({ submittedDate: "2026-09-30", rawTime: "11:59 PM" }),
    application({ submittedDate: "2026-10-01", rawTime: "12:00 AM" })];
  const jobs = [job("2026-09-30T23:59:00+05:00"), job("2026-09-30T20:00:00Z")];
  const sources = [bdSource(jobs, applications)];
  const before = structuredClone(sources);
  const stats = overviewStats(sources, cutoffNow);
  assert.equal(stats.today, "2026-10-01");
  assert.equal(stats.applications.total, 1);
  assert.equal(stats.applications.last24h, 1);
  assert.equal(stats.jobs.total, 1);
  assert.equal(stats.jobs.last24h, 1);
  assert.deepEqual(sources, before, "The reporting boundary must not remove historical source data");
  const beforeCutoff = overviewStats(sources, Date.parse("2026-09-30T18:00:00Z"));
  assert.equal(beforeCutoff.applications.last24h, 0);
  assert.equal(beforeCutoff.jobs.last24h, 0);
});

test("discovery applied flags and old applications cannot inflate recent application totals", () => {
  const jobs = [job("2026-12-03T05:00:00+05:00", { fields: { "Discovered At": "2026-12-03T05:00:00+05:00", "Applied?": "Yes", "Applied At": "2026-12-03T05:30:00+05:00" } })];
  const old = application({ submittedDate: "2025-12-03", rawTime: "05:30" });
  const draft = { ...bdSource([job("2026-12-03T05:00:00+05:00")], [application({ rawTime: "05:30" })]), sourceId: "draft", version: 0 };
  const stats = overviewStats([bdSource(jobs, [old]), draft], now);
  assert.equal(stats.jobs.last24h, 1);
  assert.equal(stats.applications.last24h, 0);
  assert.equal(stats.applications.total, 0);
  const noData = overviewStats([source({ dataType: "upwork-bd", mapping: knowledgeMapping("relevant-jobs"), data: undefined })], now);
  assert.equal(noData.jobs.available, false);
  const empty = overviewStats([bdSource()], now);
  assert.equal(empty.jobs.available, true);
  assert.equal(empty.applications.available, true);
});

test("source health includes refresh and inspection errors, keeps last-good times and excludes draft previews from cache counts", () => {
  const sources = [source({ sourceId: "good", lastRefresh: "2026-12-02T00:00:00Z" }),
    source({ sourceId: "stale", lastRefresh: "2026-12-01T00:00:00Z", lastAttempt: "2026-12-03T00:00:00Z", error: "Synthetic refresh failure" }),
    source({ sourceId: "inspection", lastRefresh: "2026-12-03T00:00:00Z", inspectionError: "Synthetic structure mismatch" }),
    source({ sourceId: "pending", data: undefined }),
    source({ sourceId: "failed", data: undefined, error: "Synthetic read failure" }),
    source({ sourceId: "draft", version: 0, lastRefresh: "2001-01-01T00:00:00Z" }),
    source({ sourceId: "invalid-time", lastRefresh: "2026-12-02T24:00:00Z" })];
  const before = structuredClone(sources);
  const stats = overviewSourceStats(sources);
  assert.deepEqual([stats.total, stats.published, stats.cached, stats.alerts, stats.waiting, stats.unpublished], [7, 6, 4, 3, 2, 1]);
  assert.equal(stats.oldestRefresh, "2026-12-01T00:00:00.000Z");
  assert.equal(stats.latestRefresh, "2026-12-03T00:00:00.000Z");
  assert.equal(stats.entries.find(row => row.sourceId === "stale")?.status, "Last-good cache");
  assert.equal(stats.entries.find(row => row.sourceId === "failed")?.status, "Refresh failed");
  assert.equal(stats.entries.find(row => row.sourceId === "draft")?.hasData, false);
  assert.equal(stats.entries.find(row => row.sourceId === "invalid-time")?.lastRefresh, undefined);
  assert.deepEqual(stats.entries.find(row => row.sourceId === "inspection")?.issues, ["Inspection: Synthetic structure mismatch"]);
  assert.deepEqual(sources, before);
});

test("user summary counts active and disabled accounts independently for admins, BD and HR", () => {
  const users = [{ role: "admin", active: true }, { role: "admin", active: false }, { role: "bd", active: true },
    { role: "bd", active: true }, { role: "bd", active: false }, { role: "hr", active: false }] as const;
  assert.deepEqual(overviewUserStats(users), { total: 6, active: 3, disabled: 3, roles: [
    { role: "admin", label: "Admins", active: 1, disabled: 1 }, { role: "bd", label: "BD", active: 2, disabled: 1 },
    { role: "hr", label: "HR", active: 0, disabled: 1 }, { role: "social", label: "Social media", active: 0, disabled: 0 },
  ] });
  const empty = overviewUserStats([]);
  assert.equal(empty.total, 0);
  assert.ok(empty.roles.every(role => role.active === 0 && role.disabled === 0));
});
