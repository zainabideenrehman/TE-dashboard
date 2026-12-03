import type { Source } from "./domain";
import { dashboardCacheInfo, type DashboardSnapshot } from "./dashboard-snapshot";
import type { WorkspaceAccess } from "./user-roles";

export function permittedSourceTypes(access: WorkspaceAccess): Source["dataType"][] | undefined {
  return access.role === "admin" ? undefined : access.role === "hr" ? ["employees", "attendance"] : access.role === "bd" ? ["upwork-bd", "project-catalog"] : [];
}
export function scopedDashboard(snapshot: DashboardSnapshot, access: WorkspaceAccess): DashboardSnapshot {
  const allowed = permittedSourceTypes(access);
  if (!allowed) return { ...snapshot, access };
  const sources = snapshot.sources.filter(source => allowed.includes(source.dataType)).map(source => ({
    sourceId: source.sourceId, spreadsheetId: source.spreadsheetId, tabId: source.tabId,
    tabName: source.tabName, displayName: source.displayName, dataType: source.dataType,
    parser: source.parser, version: source.version, mapping: source.mapping, revisions: [],
    lastRefresh: source.lastRefresh, lastAttempt: source.lastAttempt, error: source.error, data: source.data,
  }));
  return { ...snapshot, sources, configurationReadOnly: true, cache: dashboardCacheInfo({ sources }), access };
}
