"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, BookOpen, CheckCircle2, History, LoaderCircle, MessageSquare, Send, ShieldCheck, Square, TriangleAlert } from "lucide-react";
import type { JobDraft } from "@/lib/apply-jobs-view";
import type { ProposalHistory } from "@/lib/proposal-history";
import type { ProposalResult } from "@/lib/proposal-workflow";
import { proposalChecks } from "@/lib/proposal-quality";
import type { ProjectSelection } from "@/lib/project-catalog";
import styles from "./proposal-studio.module.css";

type Snapshot = { history: Pick<ProposalHistory, "entries" | "evidence" | "lastError">; baseHash: string; result: ProposalResult; active: boolean; localExecution: boolean };
type Props = { link: JobDraft; fields: ProposalResult; dirty: boolean; saving: boolean; savedAt?: string; baseHash?: string; projectSelection?: ProjectSelection; onUse: (result: ProposalResult, saved: boolean, hash?: string) => void; onReload: () => void; onBusy: (busy: boolean) => void; onSaved: () => Promise<void>; onNotice: (message: string) => void };
async function json(url: string, init?: RequestInit) {
  const response = await fetch(url, { cache: "no-store", ...init });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) throw Error(body?.error || `Could not update proposal (${response.status}).`);
  return body;
}
export function ProposalStudio({ link, fields, dirty, saving, savedAt, baseHash, projectSelection, onUse, onReload, onBusy, onSaved, onNotice }: Props) {
  const [data, setData] = useState<Snapshot>();
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [model, setModel] = useState<"chatgpt" | "claude">("chatgpt");
  const [busy, setBusy] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [retry, setRetry] = useState(0);
  const request = useRef<AbortController | undefined>(undefined);
  const locked = useRef(false);
  const mounted = useRef(true);
  const params = new URLSearchParams({ routine: link.routine, jobFile: link.jobFile }).toString();
  const load = useCallback(async (signal?: AbortSignal) => {
    const result: Snapshot = await json(`/api/integrations/routines/revisions?${params}`, { signal });
    if (!mounted.current) return result;
    setData(result);
    return result;
  }, [params]);
  useEffect(() => {
    mounted.current = true; const controller = new AbortController();
    void load(controller.signal).catch(error => { if (!controller.signal.aborted) setError(error.message); });
    return () => { mounted.current = false; controller.abort(); };
  }, [load, savedAt, retry]);
  useEffect(() => {
    if (!data?.active && !busy) return;
    const timer = setInterval(() => { void load().catch(() => undefined); }, 4000);
    return () => clearInterval(timer);
  }, [data?.active, busy, load]);
  useEffect(() => { onBusy(busy); return () => onBusy(false); }, [busy, onBusy]);

  async function revise() {
    if (locked.current || dirty || saving || !data || data.active || !feedback.trim()) return;
    locked.current = true; setBusy(true); setError("");
    request.current = new AbortController();
    try {
      const result = await json("/api/integrations/routines/revisions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ routine: link.routine, jobFile: link.jobFile, model, instruction: feedback.trim(), baseHash, projectSelection }), signal: request.current.signal });
      if (!mounted.current) return;
      if (result.applied) onUse(result.result, true, result.baseHash);
      else setHistoryOpen(true);
      setFeedback(""); onNotice(result.message); await load(); await onSaved().catch(() => undefined);
    } catch (error) {
      if (mounted.current) { setError(error instanceof Error && error.name === "AbortError" ? "Revision stopped. Your saved draft is unchanged; refresh history if a response was already saved." : error instanceof Error ? error.message : "Could not revise this proposal. Your draft is unchanged."); await load().catch(() => undefined); }
    } finally { locked.current = false; if (mounted.current) setBusy(false); request.current = undefined; }
  }
  async function stop() {
    try { await json("/api/integrations/routines/run", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ routine: link.routine }) }); request.current?.abort(); await load(); }
    catch (error) { setError(error instanceof Error ? error.message : "Could not stop the writer."); }
  }
  const evidence = data?.history.evidence;
  const checks = proposalChecks(fields, evidence);
  const revisions = data?.history.entries.filter(entry => entry.kind === "revision") || [];
  return <section className={styles.studio} aria-label="Proposal evidence and revision chat">
    <details className={styles.evidence} open>
      <summary><BookOpen size={16} /><strong>Proof behind this proposal</strong><span>{evidence ? `${evidence.studies.length} selected / ${evidence.catalogCount} available` : "Legacy draft"}</span></summary>
      {evidence ? <div className={styles.evidenceBody}>
        <p>{evidence.selectionMode === "manual" ? "You chose these projects for this job and profile." : "Available evidence is ranked for this job."} Only selected evidence, relevant document excerpts and writing rules are sent to the CLI—not the whole folder.</p>
        {evidence.studies.map(study => <article key={study.file} className={styles.project}><div><strong>{study.project}</strong><span>{study.confidential ? "Confidential" : study.source === "catalog" ? "Project catalog" : "Repository evidence"}</span></div><p>{study.reasons.join(" · ")}</p>{study.links.length ? study.links.map(url => <a key={url} href={url} target="_blank" rel="noopener noreferrer">{study.demoLinks?.includes(url) ? "Demo · " : ""}{url}<ArrowUpRight size={12} /></a>) : <p>No shareable public URL recorded.</p>}{study.documents?.map(doc => <p key={doc.url}>{doc.name} · {doc.characters.toLocaleString()} characters supplied{doc.truncated ? " · relevant excerpt" : " · full extracted text"}</p>)}</article>)}
        <p className={styles.disclaimer}>Links are documented in your materials, not checked live. Confirm relevance and permission before sending.</p>
        {!!evidence.warnings.length && <ul className={styles.checks}>{evidence.warnings.map(warning => <li key={warning}><TriangleAlert size={13} />{warning}</li>)}</ul>}
        <details className={styles.files}><summary>Exact prompt sources · {evidence.characters.toLocaleString()} characters</summary><ul>{evidence.files.map(file => <li key={file}>{file}</li>)}</ul><p>Plus the saved job brief, chosen profile and, for a revision, your current draft and feedback. No account configuration, keys or source-sheet credentials.</p></details>
      </div> : <p className={styles.empty}>The original writer did not save a proof manifest for this draft. Ask for a revision below to build one from the current case studies.</p>}
    </details>
    <div className={styles.reviewChecks}><h4><ShieldCheck size={15} />Draft checks <span>Human review still required</span></h4>{checks.length ? <ul className={styles.checks}>{checks.map(check => <li key={check.id} data-level={check.level}>{check.level === "warning" ? <TriangleAlert size={13} /> : <CheckCircle2 size={13} />}{check.message}</li>)}</ul> : <p>No basic text warnings detected. Facts, confidentiality, pricing and fit still need your review.</p>}</div>
    <div className={styles.chat}>
      <header><div><MessageSquare size={17} /><h4>Refine with AI</h4></div><span>{link.profile} · this job only</span></header>
      <p>Ask for a sharper opening, a specific project, a shorter draft or revised screening answers. Each revision keeps the previous version.</p>
      {!!revisions.length && <div className={styles.messages} role="log" aria-label="Revision conversation">{revisions.map((entry, index) => <div key={entry.id} className={styles.exchange}><div className={styles.userMessage}><span>You · round {index + 1}</span><p>{entry.instruction}</p></div><div className={styles.assistantMessage}><span><Sparkle /> Proposal writer</span><p>{entry.applied ? "Revised proposal, answers and notes saved for review." : "Suggested revision saved separately to protect concurrent edits."}</p><button type="button" disabled={busy || saving || !!data?.active} onClick={() => { if (!dirty || window.confirm("Replace your unsaved editor text with this version? Nothing is saved until you click Save draft.")) onUse(entry.result, false); }}>Load this version into editor</button></div></div>)}</div>}
      {(busy || data?.active) && <div className={styles.progress} role="status"><LoaderCircle size={15} className={styles.spin} /><span>Revising this proposal. Your previous draft is safe.</span><button onClick={() => void stop()}><Square size={11} />Stop</button></div>}
      {(error || data?.history.lastError) && <div className={styles.error} role="alert">{error || data?.history.lastError}<button onClick={() => { setError(""); setRetry(value => value + 1); }}>Refresh history</button></div>}
      {data && baseHash && data.baseHash !== baseHash && !busy && <div className={styles.error}>The saved draft changed in another tab. <button onClick={onReload}>Reload saved draft</button></div>}
      {data?.localExecution === false ? <p className={styles.empty}>AI revision chat runs on your private CLI dashboard. This hosted version keeps its existing MCP workflow and saved drafts.</p> : <>
        <label htmlFor="proposal-feedback" className={styles.label}>Your feedback</label><textarea id="proposal-feedback" value={feedback} maxLength={6000} disabled={busy || !!data?.active} placeholder="For example: Use FunnelStudio as the proof anchor, include its documented link, and make the first paragraph more specific to the client." onChange={event => setFeedback(event.target.value)} />
        {dirty && <p className={styles.saveFirst}>Save your edits first so AI revises your latest version.</p>}
        <div className={styles.composerFooter}><select aria-label="Revision writer" value={model} disabled={busy || !!data?.active} onChange={event => setModel(event.target.value as "chatgpt" | "claude")}><option value="chatgpt">ChatGPT / Codex</option><option value="claude">Claude</option></select><button className={styles.send} disabled={!data || !baseHash || dirty || saving || busy || data.active || data.baseHash !== baseHash || !feedback.trim()} onClick={() => void revise()}>{busy ? <LoaderCircle size={14} className={styles.spin} /> : <Send size={14} />}Revise proposal</button></div>
      </>}
    </div>
    <div className={styles.history}><button className={styles.historyToggle} aria-expanded={historyOpen} onClick={() => setHistoryOpen(value => !value)}><History size={15} />Version history <span>{data?.history.entries.length || 0}</span></button>{historyOpen && <div>{data?.history.entries.map((entry, index) => <article key={entry.id}><div><strong>Version {index + 1}</strong><span>{entry.kind} · {new Date(entry.createdAt).toLocaleString()}</span></div><button disabled={busy || saving || !!data.active} onClick={() => { if (!dirty || window.confirm("Replace your unsaved editor text with this version?")) { onUse(entry.result, false); onNotice("Previous version loaded into the editor. Review and Save draft to restore it."); } }}>Restore to editor</button></article>)}<p>Restoring loads a version into the editor. It never overwrites a saved draft until you explicitly save.</p></div>}</div>
  </section>;
}
function Sparkle() { return <CheckCircle2 size={12} aria-hidden="true" />; }
