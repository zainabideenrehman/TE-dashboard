import "server-only";
import { store as configuredStore, type RegistryStore } from "./store";
import { client as configuredClient } from "./sheets";
import { refresh, type Dependencies } from "./service";
import { dashboardCacheInfo, type DashboardSnapshot } from "./dashboard-snapshot";
import type { Source } from "./domain";

function snapshot(registry: Awaited<ReturnType<RegistryStore["read"]>>): DashboardSnapshot {
  return {
    ...registry,
    mode: process.env.DATA_MODE === "GOOGLE" ? "GOOGLE" : "DEMO",
    configurationReadOnly: !!process.env.VERCEL,
    cache: dashboardCacheInfo(registry),
  };
}

// A read never performs a Google request, writes the registry, or discards
// historical records. The browser explicitly requests first/daily/manual sync.
export async function readDashboardSnapshot(store = configuredStore()) {
  return snapshot(await store.read());
}

// Shared within this single-process deployment, including separate route bundles.
// It is intentionally not a distributed lock or a Vercel shared cache.
const shared = globalThis as typeof globalThis & {
  dashboardRefreshTasks?: Map<string, Promise<DashboardSnapshot>>;
};
const tasks = shared.dashboardRefreshTasks ||= new Map();
const injectedTasks = new WeakMap<RegistryStore, Map<string, Promise<DashboardSnapshot>>>();

export function refreshDashboardSnapshot(force: boolean, injected?: Dependencies, sourceTypes?: Source["dataType"][]): Promise<DashboardSnapshot> {
  const key = JSON.stringify([process.cwd(), process.env.DATA_MODE, process.env.REGISTRY_NAMESPACE, !!process.env.VERCEL, sourceTypes]);
  const active = injected ? injectedTasks.get(injected.store)?.get(key) : tasks.get(key);
  if (active) return active;
  const deps = injected || { store: configuredStore(), client: configuredClient() };
  const task = (async () => {
    const registry = await deps.store.read();
    const visibleSources = registry.sources.filter(source => !sourceTypes || sourceTypes.includes(source.dataType));
    if (!force && !dashboardCacheInfo({ sources: visibleSources }).needsRefresh) return snapshot(registry);
    // Preserve employee identity dependencies and mapping validation. Full
    // history is reconciled daily/manual so older edited outcomes are not lost.
    const ordered = [...visibleSources].sort((a, b) =>
      Number(a.dataType === "attendance") - Number(b.dataType === "attendance"));
    for (const source of ordered) if (source.version) await refresh(source.sourceId, true, deps);
    return snapshot(await deps.store.read());
  })().finally(() => {
    if (injected) injectedTasks.get(injected.store)?.delete(key);
    else tasks.delete(key);
  });
  if (injected) {
    const scoped = injectedTasks.get(injected.store) || new Map();
    scoped.set(key, task); injectedTasks.set(injected.store, scoped);
  }
  else tasks.set(key, task);
  return task;
}
