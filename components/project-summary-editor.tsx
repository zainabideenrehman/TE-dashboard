"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, LoaderCircle, RefreshCw, Save } from "lucide-react";
import type { ProjectCatalogEntry } from "@/lib/project-catalog";
import type { ProjectSummary, ProjectSummaryResult } from "@/lib/project-summaries";
import styles from "./project-summary-editor.module.css";

type Summary = ProjectSummary;
type SummaryResponse = ProjectSummaryResult;
type Catalog = { projects: ProjectCatalogEntry[]; warnings: string[] };
async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) throw Error(body?.error || `Could not load project summaries (${response.status}).`);
  return body;
}
function date(value?: string) {
  if (!value) return "Not supplied";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString();
}
export function ProjectSummaryEditor({ onUnsavedChange }: { onUnsavedChange: (dirty: boolean) => void }) {
  const [catalog, setCatalog] = useState<Catalog>({ projects: [], warnings: [] });
  const [summaries, setSummaries] = useState<Summary[]>([]);
  const [projectId, setProjectId] = useState("");
  const [snapshot, setSnapshot] = useState<SummaryResponse>();
  const [content, setContent] = useState("");
  const [loading, setLoading] = useState(true), [loadingSummary, setLoadingSummary] = useState(false), [busy, setBusy] = useState(false);
  const [libraryError, setLibraryError] = useState(""), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [retry, setRetry] = useState(0);
  const [progress, setProgress] = useState<{ done: number; total: number; failures: string[] }>();
  const [preparing, setPreparing] = useState(false);
  const stopPreparing = useRef(false);
  const locked = useRef(false);
  const selected = useRef(projectId); selected.current = projectId;
  const summary = snapshot?.summary;
  const dirty = !!snapshot && content !== (summary?.content || "");
  useEffect(() => { onUnsavedChange(dirty || busy); return () => onUnsavedChange(false); }, [dirty, busy, onUnsavedChange]);
  useEffect(() => () => { stopPreparing.current = true; }, []);
  const apply = useCallback((value: SummaryResponse) => {
    setSnapshot(value); setContent(value.summary?.content || "");
    if (value.summary) setSummaries(current => [...current.filter(item => item.projectId !== value.summary!.projectId), value.summary!]);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setLibraryError("");
    void Promise.allSettled([
      request<Catalog>("/api/project-catalog", { signal: controller.signal }),
      request<{ summaries: Summary[] }>("/api/project-summaries", { signal: controller.signal }),
    ]).then(results => {
      if (controller.signal.aborted) return;
      const [catalogResult, summaryResult] = results;
      const projects = catalogResult.status === "fulfilled" ? catalogResult.value.projects : [];
      const saved = summaryResult.status === "fulfilled" ? summaryResult.value.summaries : [];
      if (catalogResult.status === "fulfilled") setCatalog(catalogResult.value);
      if (summaryResult.status === "fulfilled") setSummaries(saved);
      const failures = results.flatMap(result => result.status === "rejected" ? [result.reason instanceof Error ? result.reason.message : "Could not load project library."] : []);
      setLibraryError(failures.join(" "));
      setProjectId(current => current || projects[0]?.projectId || saved[0]?.projectId || "");
      setLoading(false);
    });
    return () => controller.abort();
  }, [retry]);
  useEffect(() => {
    if (!projectId) return;
    const controller = new AbortController();
    setLoadingSummary(true); setSnapshot(undefined); setContent(""); setError(""); setNotice("");
    void request<SummaryResponse>(`/api/project-summaries?${new URLSearchParams({ projectId })}`, { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) apply(value);
    }).catch(error => { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Could not load this summary."); }).finally(() => { if (!controller.signal.aborted) setLoadingSummary(false); });
    return () => controller.abort();
  }, [projectId, apply]);
  async function reload() {
    if (dirty && !window.confirm("Discard unsaved summary edits and reload the saved revision?")) return;
    const id = projectId;
    setBusy(true); setError(""); setNotice("");
    try { const value = await request<SummaryResponse>(`/api/project-summaries?${new URLSearchParams({ projectId: id })}`); if (selected.current === id) apply(value); }
    catch (error) { setError(error instanceof Error ? error.message : "Could not reload summary."); }
    finally { setBusy(false); }
  }
  async function write(action: "prepare" | "save", status?: "draft" | "reviewed") {
    if (!snapshot || locked.current || busy || loadingSummary || !projectId) return;
    if (action === "prepare" && (dirty || summary) && !window.confirm("Refresh from source documents and replace this summary with a new extracted draft? Review it again before using it as approved evidence. Unsaved summary edits will be discarded.")) return;
    locked.current = true; setBusy(true); setError(""); setNotice("");
    try {
      const result = await request<SummaryResponse>("/api/project-summaries", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, projectId, baseRevision: summary?.revision || 0, ...(action === "save" ? { content, status } : {}) }) });
      apply(result);
      setNotice(action === "prepare" ? result.stale && result.summary?.revision === summary?.revision ? "Source refresh was incomplete. The previous summary and its source date were retained. See the source warnings below." : "Extracted draft saved from current sources. Review its claims and limitations before marking it reviewed." : status === "reviewed" ? "Reviewed summary saved. It is available for proposal project selection." : "Draft summary saved. It still needs review.");
    } catch (error) { setError(error instanceof Error ? error.message : "Could not save summary. Your edits are kept in the editor."); }
    finally { locked.current = false; setBusy(false); }
  }
  async function prepareMissing() {
    if (locked.current || busy || dirty) return;
    const missing = catalog.projects.filter(project => !summaries.some(item => item.projectId === project.projectId));
    if (!missing.length) { setNotice("Every catalog project already has a saved summary. Existing summaries were not refreshed or changed."); return; }
    locked.current = true; stopPreparing.current = false; setBusy(true); setPreparing(true); setError(""); setNotice("");
    const current = { done: 0, total: missing.length, failures: [] as string[] };
    setProgress({ ...current });
    try {
      for (const project of missing) {
        if (stopPreparing.current) break;
        try {
          // Recheck before preparing: never replace another tab's new card.
          let value = await request<SummaryResponse>(`/api/project-summaries?${new URLSearchParams({ projectId: project.projectId })}`);
          if (!value.summary) value = await request<SummaryResponse>("/api/project-summaries", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "prepare", projectId: project.projectId, baseRevision: 0 }) });
          if (value.summary) setSummaries(items => [...items.filter(item => item.projectId !== project.projectId), value.summary!]);
          if (selected.current === project.projectId) apply(value);
        } catch (error) { current.failures.push(`${project.name}: ${error instanceof Error ? error.message : "Preparation failed"}`); }
        current.done++; setProgress({ ...current, failures: [...current.failures] });
      }
      setNotice(`${stopPreparing.current ? "Stopped" : "Finished"}: ${current.done - current.failures.length} summaries available from ${current.done} checked projects. Extracted drafts need review; existing cards were preserved.`);
    } finally { locked.current = false; setBusy(false); setPreparing(false); }
  }
  const projects = [...catalog.projects.map(project => ({ projectId: project.projectId, name: `${project.name}${project.issues.some(issue => /duplicate project name/i.test(issue)) ? ` · ${project.source.tab}, row ${project.source.row}` : ""}` })), ...summaries.filter(item => !catalog.projects.some(project => project.projectId === item.projectId)).map(item => ({ projectId: item.projectId, name: `${item.name} · saved summary` }))];
  const currentProject = catalog.projects.find(project => project.projectId === projectId);
  const disabled = busy || loadingSummary;
  return <div className={styles.editor}>
    {libraryError && <div role="alert" className={styles.error}>{libraryError}<button disabled={loading || busy} onClick={() => setRetry(value => value + 1)}>Retry library</button></div>}
    {!!catalog.warnings.length && <div className={styles.warning}>{catalog.warnings.map(warning => <p key={warning}>{warning}</p>)}</div>}
    {loading ? <p role="status"><LoaderCircle size={14} />Loading project library…</p> : !projects.length ? <p className={styles.empty}>No projects available. Add and publish a project catalog in Data Sources, then return here to prepare summaries.</p> : <>
      <div className={styles.toolbar}><label>Project<select value={projectId} disabled={disabled} onChange={event => { if (!dirty || window.confirm("Discard unsaved summary edits and open another project?")) setProjectId(event.target.value); }}>{projects.map(project => <option key={project.projectId} value={project.projectId}>{project.name}</option>)}</select></label><button disabled={disabled || !snapshot || !currentProject} onClick={() => void write("prepare")}><RefreshCw size={14} />{summary ? "Refresh from sources" : "Prepare draft from sources"}</button><button disabled={disabled || dirty || !catalog.projects.length} onClick={() => void prepareMissing()}>Prepare missing summaries</button></div>
      {progress && <div role="status" className={styles.hint}>Prepared/checked {progress.done} of {progress.total} · {progress.failures.length} errors{preparing && <button onClick={() => { stopPreparing.current = true; }}>Stop after current project</button>}{!!progress.failures.length && <details><summary>Preparation errors · existing summaries kept</summary>{progress.failures.map(message => <p key={message}>{message}</p>)}</details>}</div>}
      <p className={styles.hint}>Source refresh explicitly reads the project’s allowed catalog fields and case-study documents. Extraction is deterministic and does not call an AI model. Review factual accuracy and confidentiality before approval.</p>
      {loadingSummary && <p role="status"><LoaderCircle size={14} />Opening saved summary…</p>}
      {error && <div role="alert" className={styles.error}>{error}<span>Your unsaved edits are kept. If another user saved a newer revision, copy your changes before reloading.</span><button disabled={disabled} onClick={() => void reload()}>Reload saved summary</button></div>}
      {notice && <p role="status" className={styles.notice}><Check size={14} />{notice}</p>}
      {snapshot && <>
        <div className={styles.metadata}><span className={styles.badge} data-reviewed={summary?.status === "reviewed"}>{summary ? summary.status === "reviewed" ? "Reviewed summary" : summary.origin === "deterministic-extraction" ? "Extracted draft · needs review" : "Edited draft · needs review" : "No saved summary"}</span>{summary && <span>Revision {summary.revision} · saved {date(summary.updatedAt)}</span>}<span>Catalog source date: {date(summary?.sourceUpdatedAt || currentProject?.updatedAt)}</span>{dirty && <strong>Unsaved summary edits</strong>}</div>
        {snapshot.stale && <div className={styles.warning}>Sources changed or their freshness could not be established. This saved summary may be out of date. Refresh from sources explicitly, then review the new draft.</div>}
        {summary?.confidential && <div className={styles.warning}>Confidential project · do not expose its identity or links in client-facing copy without permission.</div>}
        <label className={styles.contentLabel}>Project evidence summary<textarea value={content} maxLength={4000} disabled={disabled || !summary} onChange={event => setContent(event.target.value)} placeholder="Prepare a draft from sources first, then review and edit the project's confirmed capabilities and limitations." /></label>
        <div className={styles.footer}><span>{content.length.toLocaleString()} / 4,000 characters · saves separately</span><div><button disabled={disabled || !summary || !content.trim() || content.length > 4000 || (!dirty && summary.status === "draft")} onClick={() => void write("save", "draft")}><Save size={14} />Save draft</button><button className={styles.primary} disabled={disabled || !summary || !content.trim() || content.length > 4000 || (!dirty && summary.status === "reviewed")} onClick={() => void write("save", "reviewed")}>{busy ? <LoaderCircle size={14} /> : <Check size={14} />}Save as reviewed</button></div></div>
        <p className={styles.hint}>“Reviewed” records your review of this summary. It does not verify a website live or grant permission to share confidential evidence.</p>
        <details className={styles.sources}><summary>Source dates, links and extraction warnings</summary><p>Catalog source updated: {date(summary?.sourceUpdatedAt || currentProject?.updatedAt)}</p>{summary && <><p>Last source extraction: {date(summary.generatedAt)} · Drive document modification dates are not supplied. Refresh explicitly to check document content.</p><p>Source fingerprint: <code>{summary.sourceFingerprint}</code></p></>}{summary?.websiteUrls.map(url => <p key={url}>Website: <a href={url} target="_blank" rel="noopener noreferrer">{url}</a></p>)}{summary?.demoUrls.map(url => <p key={url}>Demo: <a href={url} target="_blank" rel="noopener noreferrer">{url}</a></p>)}{!!summary?.documents.length && <ul>{summary.documents.map(document => <li key={document.fileId}>{document.name} · {document.characters.toLocaleString()} characters{document.truncated ? " · excerpt" : ""}</li>)}</ul>}{summary?.warnings.length ? <ul className={styles.warning}>{summary.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul> : <p>{summary ? "No extraction warnings recorded. Human review is still required." : "Prepare a source draft to record its documents and warnings."}</p>}</details>
      </>}
    </>}
  </div>;
}
