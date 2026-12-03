import type { Source, UpworkProposal } from "./domain";
import { discoveryTimestamp, pktDay } from "./upwork-discovery";
import { applicationReportingRows, applicationReportingStart } from "./upwork-performance";
import type { PublicUser } from "./user-roles";

const dayMs = 24 * 60 * 60 * 1000;

function canonicalDay(raw: string | undefined): string | undefined {
  return raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) && pktDay(raw) === raw ? raw : undefined;
}

// discoveryTimestamp knows the sheet's explicit US-order PKT format. Only
// accept ISO clocks after conversion; Date.parse alone repairs invalid clocks.
function recordedTimestamp(raw: string | undefined): number | undefined {
  const value = discoveryTimestamp(raw);
  const match = value?.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d{1,3})?)?(Z|[+-]\d{2}:?\d{2})?$/i);
  if (!match || !canonicalDay(match[1])) return undefined;
  const [, day, hour, minute, second = "00", fraction = "", zone = "+05:00"] = match;
  if (Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) return undefined;
  if (zone !== "Z" && zone !== "z" && (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(-2)) > 59)) return undefined;
  const normalized = `${day}T${hour}:${minute}:${second}${fraction}${zone}`;
  const time = Date.parse(normalized);
  return Number.isFinite(time) && pktDay(normalized) ? time : undefined;
}

function applicationTimestamp(record: UpworkProposal): number | undefined {
  if (!canonicalDay(record.submittedDate)) return undefined;
  // Clock-only cells are PKT. Reject serials, dates, notes and other time zones;
  // rawDate must never override the parser's approved canonical submission day.
  const match = record.rawTime?.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM))?(?:\s+PKT)?$/i);
  if (!match) return undefined;
  const [, hour, minute, second = "00", period] = match;
  if (Number(minute) > 59 || Number(second) > 59) return undefined;
  if (period ? Number(hour) < 1 || Number(hour) > 12 : Number(hour) > 23) return undefined;
  const localHour = period ? Number(hour) % 12 + (/pm/i.test(period) ? 12 : 0) : Number(hour);
  return recordedTimestamp(`${record.submittedDate}T${String(localHour).padStart(2, "0")}:${minute}:${second}+05:00`);
}

export type OverviewActivity = {
  available: boolean;
  total: number;
  timestamped: number;
  last24h: number;
  dateOnlyToday: number;
  unresolvedDates: number;
};

function recentActivity(rows: { day?: string; time?: number }[], available: boolean, now: number, today: string): OverviewActivity {
  const stats: OverviewActivity = { available, total: 0, timestamped: 0, last24h: 0, dateOnlyToday: 0, unresolvedDates: 0 };
  for (const row of rows) {
    if (!row.day) { stats.unresolvedDates++; continue; }
    if (row.day < applicationReportingStart || row.day > today) continue;
    stats.total++;
    if (row.time === undefined) {
      if (row.day === today) stats.dateOnlyToday++;
      continue;
    }
    stats.timestamped++;
    // Rolling window: (now - 24h, now]. Future timestamps are excluded.
    if (row.time > now - dayMs && row.time <= now) stats.last24h++;
  }
  return stats;
}

export function overviewSourceStats(sources: readonly Source[]) {
  const entries = sources.map(source => {
    const published = source.version > 0;
    const hasData = published && !!source.data;
    const issues = [source.error && `Refresh: ${source.error}`, source.inspectionError && `Inspection: ${source.inspectionError}`]
      .filter((issue): issue is string => !!issue);
    const refreshTime = recordedTimestamp(source.lastRefresh);
    return {
      sourceId: source.sourceId, name: source.displayName, tabName: source.tabName,
      published, hasData, issues,
      lastRefresh: refreshTime === undefined ? undefined : new Date(refreshTime).toISOString(),
      status: !published ? "Unpublished" : source.error ? (hasData ? "Last-good cache" : "Refresh failed")
        : !hasData ? "Awaiting data" : "Cached data",
    };
  });
  const refreshed = entries.filter(source => source.hasData && source.lastRefresh).map(source => source.lastRefresh!).sort();
  return {
    entries, total: entries.length,
    published: entries.filter(source => source.published).length,
    cached: entries.filter(source => source.hasData).length,
    alerts: entries.filter(source => source.issues.length > 0).length,
    waiting: entries.filter(source => source.published && !source.hasData).length,
    unpublished: entries.filter(source => !source.published).length,
    oldestRefresh: refreshed.at(0), latestRefresh: refreshed.at(-1),
  };
}

// Pure snapshot calculations. Callers supply the clock for deterministic
// reporting; neither inspecting sources nor calculating counts performs I/O.
export function overviewStats(sources: readonly Source[], now: number) {
  if (!Number.isFinite(now) || !Number.isFinite(new Date(now).valueOf())) throw Error("Overview requires a valid reporting time.");
  const today = pktDay(new Date(now).toISOString())!;
  const published = sources.filter(source => source.version > 0);
  const employeeRows = published.filter(source => source.dataType === "employees")
    .flatMap(source => source.data?.employees ?? []);
  const byEmployeeId = new Map<string, { departmentId: string; status: string; conflict: boolean }>();
  const withoutId: { departmentId: string; status: string }[] = [];
  for (const employee of employeeRows) {
    const department = employee.departmentId.trim();
    const departmentId = /^unassigned$/i.test(department) ? "" : department;
    const status = employee.employmentStatus.trim().toLowerCase();
    // Stable IDs establish overlap; names and missing IDs never establish a match.
    if (!employee.employeeId.trim()) { withoutId.push({ departmentId, status }); continue; }
    const existing = byEmployeeId.get(employee.employeeId);
    if (!existing) byEmployeeId.set(employee.employeeId, { departmentId, status, conflict: false });
    else if (existing.departmentId !== departmentId || existing.status !== status) existing.conflict = true;
  }
  // Do not pick a source's department or employment status when IDs disagree.
  // Conflicted IDs are excluded and surfaced for review in the overview.
  const employeeConflicts = [...byEmployeeId].filter(([, employee]) => employee.conflict).map(([id]) => id).sort();
  const people = [...withoutId, ...[...byEmployeeId.values()].filter(employee => !employee.conflict)]
    .filter(employee => employee.status === "active");
  const counts = new Map<string, number>();
  for (const employee of people) {
    const id = employee.departmentId;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const departments = [...counts].map(([departmentId, count]) => ({
    departmentId, label: departmentId || "Unassigned", count, share: count / people.length,
  })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "en"));
  const bdSources = published.filter(source => source.dataType === "upwork-bd");
  const jobs = bdSources.flatMap(source => source.data?.upworkKnowledge ?? []).filter(record => record.kind === "relevant-jobs");
  const proposals = bdSources.flatMap(source => source.data?.upwork ?? []);
  // Keep the same reporting boundary as the BD workspace. Undated/ambiguous
  // rows cannot acquire a date from rawDate, rawTime, discovery flags or URLs.
  const applications = applicationReportingRows(proposals);
  const applicationRows = applications.map(record => ({ day: record.submittedDate, time: applicationTimestamp(record) }));
  const unresolvedApplications = proposals.filter(record => !canonicalDay(record.submittedDate)).length;
  const applicationStats = recentActivity(applicationRows, bdSources.some(source => source.data?.upwork !== undefined), now, today);
  applicationStats.unresolvedDates = unresolvedApplications;
  return {
    asOf: new Date(now).toISOString(), today,
    activeEmployees: people.length, employeeConflicts,
    departmentCount: departments.filter(department => !!department.departmentId).length,
    departments,
    jobs: recentActivity(jobs.map(record => {
      const raw = record.fields["Discovered At"];
      const time = recordedTimestamp(raw);
      // A malformed timestamp is not demoted to a date-only discovery.
      return { day: time === undefined ? canonicalDay(raw?.trim()) : pktDay(new Date(time).toISOString()), time };
    }), bdSources.some(source => source.data?.upworkKnowledge !== undefined &&
      (source.mapping.upwork?.knowledge === "relevant-jobs" || source.data.upworkKnowledge.some(record => record.kind === "relevant-jobs"))), now, today),
    applications: applicationStats,
    sources: overviewSourceStats(sources),
  };
}

export function overviewUserStats(users: readonly Pick<PublicUser, "role" | "active">[]) {
  const roles = (["admin", "bd", "hr", "social"] as const).map(role => {
    const members = users.filter(user => user.role === role);
    return { role, label: role === "admin" ? "Admins" : role === "social" ? "Social media" : role.toUpperCase(),
      active: members.filter(user => user.active).length, disabled: members.filter(user => !user.active).length };
  });
  return { total: users.length, active: users.filter(user => user.active).length,
    disabled: users.filter(user => !user.active).length, roles };
}
