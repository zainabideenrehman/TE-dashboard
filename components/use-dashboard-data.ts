"use client";
import { useEffect, useSyncExternalStore } from "react";
import { createDashboardClient } from "@/lib/dashboard-client";

const client = createDashboardClient();

export function useDashboardData(enabled = true) {
  const state = useSyncExternalStore(client.subscribe, client.getSnapshot, client.getServerSnapshot);
  useEffect(() => { void client.checkAccess().then(() => { if (enabled) return client.load(); }); }, [enabled]);
  useEffect(() => {
    if (!enabled) return;
    const check = () => { if (document.visibilityState === "visible") void client.checkAccess().then(() => client.checkDaily()); };
    const deadlines = [Date.parse(state.data.cache?.nextRefresh || ""), state.data.sessionExpiresAt]
      .filter((time): time is number => typeof time === "number" && Number.isFinite(time) && time > Date.now());
    const next = Math.min(...deadlines);
    // This is a one-shot daily expiry, not a minute-by-minute Sheets poll.
    const timer = Number.isFinite(next) && next > Date.now()
      ? window.setTimeout(check, Math.min(next - Date.now() + 100, 2_147_483_647)) : undefined;
    document.addEventListener("visibilitychange", check);
    window.addEventListener("workspace-account-changed", check);
    return () => { if (timer !== undefined) window.clearTimeout(timer); document.removeEventListener("visibilitychange", check); window.removeEventListener("workspace-account-changed", check); };
  }, [enabled, state.data.cache?.nextRefresh, state.data.sessionExpiresAt]);
  return { ...state, reload: () => client.load(true), refresh: () => client.refresh(true) };
}
