import type { DashboardSnapshot } from "./dashboard-snapshot";

export type DashboardClientState = {
  data: DashboardSnapshot;
  loading: boolean;
  refreshing: boolean;
  error: string;
};
const initialState: DashboardClientState = { data: { sources: [] }, loading: true, refreshing: false, error: "" };
type Request = (input: string, init?: RequestInit) => Promise<Response>;

// Memory only: no localStorage, IndexedDB, browser HTTP cache or service worker
// contains private Sheets data. One instance survives Next.js tab navigation.
export function createDashboardClient(request: Request = fetch) {
  let state = initialState;
  let readTask: Promise<void> | undefined;
  let refreshTask: Promise<void> | undefined;
  let accessTask: Promise<void> | undefined;
  let loaded = false;
  let automaticRetryAfter = 0;
  let generation = 0;
  const listeners = new Set<() => void>();
  const publish = (change: Partial<DashboardClientState>) => {
    state = { ...state, ...change };
    listeners.forEach(listener => listener());
  };
  function invalidate(error: string, access?: DashboardSnapshot["access"]) {
    generation++; loaded = false; readTask = undefined; refreshTask = undefined;
    publish({ data: { sources: [], ...(access ? { access } : {}) }, error, loading: false, refreshing: false });
  }
  async function receive(init?: RequestInit): Promise<DashboardSnapshot> {
    const response = await request("/api/dashboard", { cache: "no-store", ...init });
    if (response.status === 401 || response.status === 403) {
      invalidate("Your session has expired. Please sign in again.");
      throw Error("Your session has expired. Please sign in again.");
    }
    const body = await response.json();
    if (!response.ok) throw Error(body.error || "Could not load source data.");
    if (!Array.isArray(body.sources)) throw Error("The dashboard returned an invalid snapshot.");
    return body;
  }
  const failed = (error: unknown) => publish({ error: error instanceof Error ? error.message : "Could not load source data.", loading: false });
  function expired(data = state.data) {
    if (data.sessionExpiresAt && data.sessionExpiresAt <= Date.now()) {
      invalidate("Your session has expired. Please sign in again.");
      return true;
    }
    return false;
  }

  function refresh(force = true): Promise<void> {
    if (refreshTask) return refreshTask;
    if (state.data.reviewOnly) return load(true);
    const started = generation;
    publish({ refreshing: true, error: "" });
    refreshTask = (async () => {
      try {
        const data = await receive({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "refreshAll", force }) });
        if (started !== generation) return;
        if (expired(data)) return;
        automaticRetryAfter = 0;
        loaded = true;
        publish({ data, loading: false });
      } catch (error) { if (started === generation) { automaticRetryAfter = Date.now() + 60_000; failed(error); } }
      finally { if (started === generation) { refreshTask = undefined; publish({ refreshing: false }); } }
    })();
    return refreshTask;
  }
  function checkDaily(): Promise<void> {
    if (expired()) return Promise.resolve();
    const next = Date.parse(state.data.cache?.nextRefresh || "");
    if (loaded && !state.data.reviewOnly && Number.isFinite(next) && next <= Date.now() && Date.now() >= automaticRetryAfter) return refresh(false);
    return Promise.resolve();
  }
  function load(reload = false): Promise<void> {
    if (readTask) return readTask;
    if (loaded && !reload) return checkDaily();
    const started = generation;
    readTask = (async () => {
      try {
        const data = await receive();
        if (started !== generation) return;
        if (expired(data)) return;
        loaded = true;
        publish({ data, loading: !data.cache?.hasData && !!data.cache?.needsRefresh, error: "" });
        if (data.cache?.needsRefresh && !data.reviewOnly) await refresh(false);
      } catch (error) { if (started === generation) failed(error); }
      finally { if (started === generation) { readTask = undefined; publish({ loading: false }); } }
    })();
    return readTask;
  }
  function checkAccess(): Promise<void> {
    if (!state.data.access) return Promise.resolve();
    if (accessTask) return accessTask;
    accessTask = (async () => {
      try {
        const response = await request("/api/auth/session", { cache: "no-store" });
        if (!response.ok) {
          invalidate("Your session or permissions changed. Please sign in again.");
          return;
        }
        const body = await response.json(), before = state.data.access;
        if (!body.access || !Array.isArray(body.access.permissions)) throw Error("Could not verify workspace access.");
        if (before?.user?.id !== body.access.user?.id || before?.role !== body.access.role || body.access.user?.requirePasswordChange) {
          invalidate("", body.access);
        } else publish({ data: { ...state.data, access: body.access } });
      } catch { invalidate("Could not verify your current access. Retry or sign in again."); }
      finally { accessTask = undefined; }
    })();
    return accessTask;
  }
  return {
    getSnapshot: () => state,
    getServerSnapshot: () => initialState,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    load, refresh, checkDaily, checkAccess,
  };
}
