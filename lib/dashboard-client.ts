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
  let loaded = false;
  let automaticRetryAfter = 0;
  const listeners = new Set<() => void>();
  const publish = (change: Partial<DashboardClientState>) => {
    state = { ...state, ...change };
    listeners.forEach(listener => listener());
  };
  async function receive(init?: RequestInit): Promise<DashboardSnapshot> {
    const response = await request("/api/dashboard", { cache: "no-store", ...init });
    if (response.status === 401) {
      loaded = false;
      publish({ data: { sources: [] } });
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
      loaded = false;
      publish({ data: { sources: [] }, loading: false, error: "Your session has expired. Please sign in again." });
      return true;
    }
    return false;
  }

  function refresh(force = true): Promise<void> {
    if (refreshTask) return refreshTask;
    if (state.data.reviewOnly) return load(true);
    publish({ refreshing: true, error: "" });
    refreshTask = (async () => {
      try {
        const data = await receive({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "refreshAll", force }) });
        if (expired(data)) return;
        automaticRetryAfter = 0;
        loaded = true;
        publish({ data, loading: false });
      } catch (error) { automaticRetryAfter = Date.now() + 60_000; failed(error); }
      finally { refreshTask = undefined; publish({ refreshing: false }); }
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
    readTask = (async () => {
      try {
        const data = await receive();
        if (expired(data)) return;
        loaded = true;
        publish({ data, loading: !data.cache?.hasData && !!data.cache?.needsRefresh, error: "" });
        if (data.cache?.needsRefresh && !data.reviewOnly) await refresh(false);
      } catch (error) { failed(error); }
      finally { readTask = undefined; publish({ loading: false }); }
    })();
    return readTask;
  }
  return {
    getSnapshot: () => state,
    getServerSnapshot: () => initialState,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    load, refresh, checkDaily,
  };
}
