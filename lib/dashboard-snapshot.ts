import type { Registry } from "./domain";
import type { WorkspaceAccess } from "./user-roles";

export const dashboardRefreshMs = 24 * 60 * 60 * 1000;

export type DashboardCacheInfo = {
  hasData: boolean;
  needsRefresh: boolean;
  oldestRefresh?: string;
  nextRefresh?: string;
  sourceErrors: number;
};
export type DashboardSnapshot = Registry & {
  mode?: string;
  reviewOnly?: boolean;
  configurationReadOnly?: boolean;
  sessionExpiresAt?: number;
  access?: WorkspaceAccess;
  cache?: DashboardCacheInfo;
};

// This describes the full last-good snapshot, not a reduced recent-date view.
// Failed attempts delay automatic retries, but never advance last-good dates.
export function dashboardCacheInfo(registry: Registry, now = Date.now()): DashboardCacheInfo {
  const published = registry.sources.filter(source => source.version > 0);
  const successful = published.filter(source => source.data && source.lastRefresh)
    .map(source => Date.parse(source.lastRefresh!)).filter(Number.isFinite);
  const due = published.map(source => {
    const last = Date.parse(source.lastAttempt || source.lastRefresh || "");
    return Number.isFinite(last) && last <= now ? last + dashboardRefreshMs : now;
  });
  return {
    hasData: published.some(source => !!source.data),
    needsRefresh: due.some(time => time <= now),
    oldestRefresh: successful.length ? new Date(Math.min(...successful)).toISOString() : undefined,
    nextRefresh: due.length ? new Date(Math.min(...due)).toISOString() : undefined,
    sourceErrors: published.filter(source => !!source.error).length,
  };
}
