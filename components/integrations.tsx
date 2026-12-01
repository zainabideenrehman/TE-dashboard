"use client";

import { useEffect, useState } from "react";
import { Copy, Plug, Sparkles } from "lucide-react";
import type { Source } from "@/lib/domain";
import { ApplyJobs } from "./apply-jobs";

export function Integrations({ sources, mode = "settings", onUnsavedChange }: { sources: Source[]; mode?: "settings" | "apply"; onUnsavedChange?: (dirty: boolean) => void }) {
  return mode === "apply" ? <ApplyJobs sources={sources} onUnsavedChange={onUnsavedChange} /> : <IntegrationSettings />;
}

function IntegrationSettings() {
  const [mcpUrl, setMcpUrl] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => { setMcpUrl(`${window.location.origin}/api/mcp`); }, []);

  async function copyEndpoint() {
    try {
      await navigator.clipboard.writeText(mcpUrl);
      setMessage("MCP endpoint copied.");
    } catch {
      setMessage("Clipboard unavailable. Select and copy the endpoint below.");
    }
  }

  return <div className="space-y-5">
    <section className="overflow-hidden rounded-2xl bg-slate-950 p-7 text-white shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-5">
        <div>
          <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.2em] text-teal-300"><Plug size={15} />Integrations</p>
          <h2 className="mt-3 text-3xl font-semibold tracking-tight">Your AI connections</h2>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-300">Use your connected AI workspace in production or your locally authenticated Claude/Codex CLI on this machine. Find your jobs and proposals in the Apply Jobs workspace.</p>
        </div>
        <button className="flex items-center gap-2 rounded-xl bg-teal-300 px-4 py-2.5 text-sm font-semibold text-slate-950" disabled={!mcpUrl} onClick={() => void copyEndpoint()}><Copy size={14} />Copy MCP endpoint</button>
      </div>
      <div className="mt-7 rounded-xl border border-white/10 bg-white/5 p-4">
        <p className="text-xs uppercase tracking-wide text-slate-400">Dashboard MCP endpoint</p>
        <code className="mt-2 block break-all text-sm text-teal-200">{mcpUrl || "Loading endpoint…"}</code>
      </div>
      {message && <p role="status" className="mt-3 text-sm text-teal-200">{message}</p>}
    </section>
    <section className="grid gap-4 md:grid-cols-3">
      {[["Choose a job", "Open Apply Jobs to inspect the brief, client history, budget and fit."], ["Create a proposal", "Draft for ZAIN or HASSAN using the knowledge base and relevant case studies."], ["Review in place", "Your proposal, screening answers, research and attachments stay with that job."]].map(([title, text], index) => <div className="rounded-2xl border border-slate-200 bg-white p-5" key={title}><p className="text-xs font-semibold uppercase tracking-widest text-teal-700">0{index + 1}</p><h3 className="mt-3 font-semibold">{title}</h3><p className="mt-2 text-sm leading-6 text-slate-500">{text}</p></div>)}
    </section>
    <a className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white" href="/bd/upwork?view=apply"><Sparkles size={15} />Open Apply Jobs</a>
  </div>;
}
