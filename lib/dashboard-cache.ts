import "server-only";
import { store as configuredStore, type RegistryStore } from "./store";
import { client as configuredClient } from "./sheets";
import { refresh, type Dependencies } from "./service";
import { dashboardCacheInfo, type DashboardSnapshot } from "./dashboard-snapshot";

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
const injectedTasks = new WeakMap<RegistryStore, Promise<DashboardSnapshot>>();

export function refreshDashboardSnapshot(force: boolean, injected?: Dependencies): Promise<DashboardSnapshot> {
  const key = JSON.stringify([process.cwd(), process.env.DATA_MODE, process.env.REGISTRY_NAMESPACE, !!process.env.VERCEL]);
  const active = injected ? injectedTasks.get(injected.store) : tasks.get(key);
  if (active) return active;
  const deps = injected || { store: configuredStore(), client: configuredClient() };
  const task = (async () => {
    const registry = await deps.store.read();
    if (!force && !dashboardCacheInfo(registry).needsRefresh) return snapshot(registry);
    // Preserve employee identity dependencies and mapping validation. Full
    // history is reconciled daily/manual so older edited outcomes are not lost.
    const ordered = [...registry.sources].sort((a, b) =>
      Number(a.dataType === "attendance") - Number(b.dataType === "attendance"));
    for (const source of ordered) if (source.version) await refresh(source.sourceId, true, deps);
    return snapshot(await deps.store.read());
  })().finally(() => {
    if (injected) injectedTasks.delete(injected.store);
    else tasks.delete(key);
  });
  if (injected) injectedTasks.set(injected.store, task);
  else tasks.set(key, task);
  return task;
}
