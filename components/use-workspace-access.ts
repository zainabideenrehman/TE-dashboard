"use client";
import { useEffect, useState } from "react";
import type { WorkspaceAccess } from "@/lib/user-roles";

export function useWorkspaceAccess() {
  const [access, setAccess] = useState<WorkspaceAccess>(), [loading, setLoading] = useState(true), [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    async function check() {
      try {
        const response = await fetch("/api/auth/session", { cache: "no-store", signal: controller.signal });
        const body = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok || !body.access) { setAccess(undefined); setError("Your session has expired. Please sign in again."); return; }
        setAccess(body.access); setError("");
      } catch { if (!controller.signal.aborted) { setAccess(undefined); setError("Could not verify your access. Refresh the page to retry."); } }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }
    void check();
    const visible = () => { if (document.visibilityState === "visible") void check(); };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("workspace-account-changed", check);
    return () => { controller.abort(); document.removeEventListener("visibilitychange", visible); window.removeEventListener("workspace-account-changed", check); };
  }, []);
  return { access, loading, error };
}
