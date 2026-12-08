"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { ArrowDownToLine, ArrowLeft, ArrowUpRight, Check, CheckCheck, CheckCircle2, ChevronRight, Clock3, Copy, FileText, Inbox, LoaderCircle, Paperclip, Plus, RefreshCw, Search, Sparkles, X } from "lucide-react";
import type { Source, UpworkKnowledgeRecord } from "@/lib/domain";
import type { ProposalProfile, RoutineSummary } from "@/lib/proposal-workflow";
import { budgetLabel, collectJobs, discoveryTime, draftForJob, proposalSections, stageForJob, type JobDraft, type JobStage } from "@/lib/apply-jobs-view";
import { fitScore, upworkJobKey } from "@/lib/upwork-knowledge";
import { runProposalWriter } from "@/lib/proposal-client";
import styles from "./apply-jobs.module.css";
import { ProposalStudio } from "./proposal-studio";
import { ProjectPicker } from "./project-picker";
import { validateProjectSelection, type ProjectSelection } from "@/lib/project-catalog";
import { ProposalInput } from "./proposal-input";
import { jobPanes as panes, jobPane, showsDraftEditor, type JobPane as Pane } from "@/lib/apply-workspace";
import { isManualJob, isManualJobId } from "@/lib/manual-job";

type Bucket = "opportunities" | "progress" | "drafts" | "applied";
type Model = "chatgpt" | "claude";
type Entry = { record: UpworkKnowledgeRecord; draft?: JobDraft; stage: JobStage; discovered?: number };
const statusLabels: Record<JobStage, string> = { new: "Not drafted", queued: "Queued", running: "Drafting", draft: "Needs review", reviewed: "Reviewed", failed: "Needs attention", applied: "Applied" };
const buckets: Array<{ id: Bucket; label: string }> = [{ id: "opportunities", label: "Opportunities" }, { id: "progress", label: "Drafting & issues" }, { id: "drafts", label: "Proposals" }, { id: "applied", label: "Applied" }];
const fieldValue = (record: UpworkKnowledgeRecord, key: string) => record.fields[key]?.trim() || "Not recorded";

async function requestJson(url: string, init?: RequestInit) {
  const response = await fetch(url, { cache: "no-store", ...init });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(result?.error || `Request failed (${response.status}). Please try again.`);
  if (!result) throw new Error("The server returned an unreadable response. Please try again.");
  return result;
}

function age(time?: number) {
  if (!time) return "Discovery time unknown";
  const hours = Math.max(0, Math.floor((Date.now() - time) / 3_600_000));
  return hours === 0 ? "Less than an hour ago" : hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
}

function Status({ stage, draft }: { stage: JobStage; draft?: JobDraft }) {
  const label = stage === "queued" && draft?.execution?.state === "not-started" ? "Not started" : stage === "failed" && draft?.execution?.state === "interrupted" ? "Interrupted" : statusLabels[stage];
  return <span className={styles.badge} data-stage={stage}>{stage === "running" ? <LoaderCircle className={styles.spin} size={12} aria-hidden="true" /> : stage === "reviewed" || stage === "applied" ? <Check size={12} aria-hidden="true" /> : <span className={styles.statusDot} />}{label}</span>;
}

function JobFacts({ record, title, fields }: { record: UpworkKnowledgeRecord; title: string; fields: string[] }) {
  const available = fields.filter(key => record.fields[key]?.trim());
  if (!available.length) return null;
  return <section className={styles.factSection}><h4>{title}</h4><dl className={styles.facts}>{available.map(key => <div key={key}><dt>{key}</dt><dd>{fieldValue(record, key)}</dd></div>)}</dl></section>;
}

function updateLocation(profile: ProposalProfile, job?: string, pane?: Pane) {
  const url = new URL(window.location.href);
  url.searchParams.set("view", "apply");
  url.searchParams.set("profile", profile);
  if (job) url.searchParams.set("job", job); else url.searchParams.delete("job");
  if (pane) url.searchParams.set("pane", pane); else url.searchParams.delete("pane");
  window.history.replaceState(window.history.state, "", url);
}

export function ApplyJobs({ sources, onUnsavedChange }: { sources: Source[]; onUnsavedChange?: (dirty: boolean) => void }) {
  const [profile, setProfile] = useState<ProposalProfile>("ZAIN");
  const [model, setModel] = useState<Model>("chatgpt");
  const [summaries, setSummaries] = useState<RoutineSummary[]>([]);
  const [manualJob, setManualJob] = useState<UpworkKnowledgeRecord | null>(null);
  const [manualForm, setManualForm] = useState<{ previous: UpworkKnowledgeRecord | null }>();
  const [loaded, setLoaded] = useState(false);
  const [localExecution, setLocalExecution] = useState<boolean>();
  const [canImportHosted, setCanImportHosted] = useState(false);
  const [importing, setImporting] = useState(false);
  const [queueError, setQueueError] = useState("");
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const [bucket, setBucket] = useState<Bucket>("opportunities");
  const [windowHours, setWindowHours] = useState("24");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("newest");
  const [limit, setLimit] = useState(25);
  const [selected, setSelected] = useState<string>();
  const [pane, setPane] = useState<Pane>("brief");
  const [checked, setChecked] = useState<string[]>([]);
  const [batch, setBatch] = useState(false);
  const [activeRoutine, setActiveRoutine] = useState<string>();
  const [stopping, setStopping] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [inputDirty, setInputDirty] = useState(false);
  const [inputReady, setInputReady] = useState(false);
  const updateInputReady = useCallback((ready: boolean) => setInputReady(ready), []);
  const unsaved = dirty || inputDirty;
  const [mobileDetail, setMobileDetail] = useState(false);
  const [editorVersion, setEditorVersion] = useState(0);
  const [projectSelections, setProjectSelections] = useState<Record<string, ProjectSelection>>({});
  const runLock = useRef(false);
  const refreshTask = useRef<Promise<void> | undefined>(undefined);
  const initialJobOpened = useRef(false);
  const listRef = useRef<HTMLElement>(null);
  const workspaceRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!mobileDetail || !window.matchMedia("(max-width: 900px)").matches) return;
    const frame = window.requestAnimationFrame(() => {
      workspaceRef.current?.focus({ preventScroll: true });
      workspaceRef.current?.scrollIntoView({ block: "start" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [mobileDetail, selected]);

  function backToJobs() {
    setMobileDetail(false);
    window.requestAnimationFrame(() => {
      listRef.current?.focus({ preventScroll: true });
      listRef.current?.scrollIntoView({ block: "start" });
    });
  }

  const refresh = useCallback(() => {
    if (refreshTask.current) return refreshTask.current;
    refreshTask.current = (async () => {
      const result = await requestJson("/api/integrations/routines", { signal: AbortSignal.timeout(15_000) });
      setSummaries(current => JSON.stringify(current) === JSON.stringify(result.summaries || []) ? current : result.summaries || []);
      setManualJob(current => JSON.stringify(current) === JSON.stringify(result.manualJob || null) ? current : result.manualJob || null);
      if (typeof result.localExecution === "boolean") setLocalExecution(result.localExecution);
      setCanImportHosted(result.canImportHosted === true);
      setQueueError("");
      setLoaded(true);
    })().finally(() => { refreshTask.current = undefined; });
    return refreshTask.current;
  }, []);

  useEffect(() => {
    onUnsavedChange?.(unsaved);
    return () => onUnsavedChange?.(false);
  }, [unsaved, onUnsavedChange]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("profile") === "HASSAN") setProfile("HASSAN");
    if (params.get("job")) { setSelected(params.get("job")!); setMobileDetail(true); }
    setPane(jobPane(params.get("pane")));
    let alive = true;
    const load = () => { void refresh().catch(error => { if (alive) setQueueError(error.message); }); };
    const visibleLoad = () => { if (document.visibilityState === "visible") load(); };
    load();
    const interval = setInterval(visibleLoad, 4_000);
    document.addEventListener("visibilitychange", visibleLoad);
    return () => { alive = false; clearInterval(interval); document.removeEventListener("visibilitychange", visibleLoad); };
  }, [refresh]);

  useEffect(() => {
    const leave = (event: BeforeUnloadEvent) => { if (unsaved) { event.preventDefault(); event.returnValue = ""; } };
    const navigate = (event: MouseEvent) => {
      if (!unsaved || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor || anchor.target === "_blank" || anchor.hasAttribute("download") || new URL(anchor.href).origin !== window.location.origin) return;
      if (!window.confirm("This proposal has unsaved changes. Discard them and leave this page?")) { event.preventDefault(); event.stopPropagation(); }
    };
    window.addEventListener("beforeunload", leave);
    document.addEventListener("click", navigate, true);
    return () => { window.removeEventListener("beforeunload", leave); document.removeEventListener("click", navigate, true); };
  }, [unsaved]);

  const records = useMemo(() => [...(manualJob ? [manualJob] : []), ...sources.flatMap(source => source.data?.upworkKnowledge || []).filter(record => record.kind === "relevant-jobs")], [sources, manualJob]);
  const appliedKeys = useMemo(() => new Set(sources.flatMap(source => source.data?.upwork || []).map(proposal => upworkJobKey(proposal.jobUrl)).filter((key): key is string => Boolean(key))), [sources]);
  const jobs = useMemo(() => collectJobs(records, summaries, profile), [records, summaries, profile]);
  const entries = useMemo<Entry[]>(() => jobs.map(record => { const draft = draftForJob(record, summaries, profile); return { record, draft, stage: stageForJob(record, draft, appliedKeys), discovered: discoveryTime(record) }; }), [jobs, summaries, profile, appliedKeys]);
  const withinWindow = (entry: Entry) => isManualJob(entry.record) || windowHours === "all" || Boolean(entry.discovered && entry.discovered <= Date.now() && entry.discovered >= Date.now() - Number(windowHours) * 3_600_000);
  const counts: Record<Bucket, number> = {
    opportunities: entries.filter(withinWindow).length,
    progress: entries.filter(entry => entry.draft && ["queued", "running", "failed"].includes(entry.draft.status)).length,
    drafts: entries.filter(entry => entry.draft?.hasResult).length,
    applied: entries.filter(entry => entry.stage === "applied" && withinWindow(entry)).length,
  };
  const filtered = entries.filter(entry => {
    const inBucket = bucket === "opportunities" ? withinWindow(entry) : bucket === "drafts" ? entry.draft?.hasResult : bucket === "progress" ? entry.draft && ["queued", "running", "failed"].includes(entry.draft.status) : entry.stage === "applied" && withinWindow(entry);
    const text = `${entry.record.fields["Job Title"] || ""} ${entry.record.fields["Job ID"] || ""} ${entry.record.fields["Required Skills"] || ""} ${entry.record.fields["Client Country"] || ""}`.toLowerCase();
    return inBucket && (!search.trim() || text.includes(search.trim().toLowerCase()));
  }).sort((a, b) => Number(isManualJob(b.record)) - Number(isManualJob(a.record)) || (sort === "fit" ? (fitScore(b.record.fields["Total Fit Score (100)"]) ?? -1) - (fitScore(a.record.fields["Total Fit Score (100)"]) ?? -1) : (b.discovered || Date.parse(b.draft?.createdAt || "") || 0) - (a.discovered || Date.parse(a.draft?.createdAt || "") || 0)));
  const visible = filtered.slice(0, limit);
  const active = entries.find(entry => entry.record.recordId === selected) || (!selected ? filtered[0] : undefined);
  const eligible = (entry: Entry) => !isManualJob(entry.record) && !entry.draft && entry.stage !== "applied";
  const eligibleVisible = visible.filter(eligible);
  const selectedEntries = entries.filter(entry => checked.includes(entry.record.recordId) && eligible(entry));
  const relevantSources = sources.filter(source => source.mapping.upwork?.knowledge === "relevant-jobs");
  const catalogSources = sources.filter(source => source.dataType === "project-catalog");
  const catalogEntries = catalogSources.filter(source => source.version).flatMap(source => source.data?.projectCatalog || []);
  const catalogError = catalogSources.flatMap(source => source.error ? [`${source.displayName}: ${source.error}`] : !source.version ? [`${source.displayName}: publish its mapping before selecting projects.`] : []).join(" ");
  const choiceFor = (entry: Entry): ProjectSelection => {
    const choice = projectSelections[`${profile}/${entry.record.recordId}`] || entry.draft?.projectSelection;
    return choice?.mode === "manual" ? choice : { mode: "manual", projectIds: [] };
  };

  useEffect(() => {
    if (initialJobOpened.current || !loaded || !selected) return;
    const entry = entries.find(item => item.record.recordId === selected);
    if (!entry) return;
    initialJobOpened.current = true;
    if (entry.draft) setBucket(entry.draft.hasResult ? "drafts" : "progress");
  }, [entries, loaded, selected]);

  function allowSwitch() { return !unsaved || window.confirm("This job has unsaved proposal, conversation or full-listing changes. Discard them and switch jobs?"); }
  async function manualCreated(record: UpworkKnowledgeRecord, replaced: boolean) {
    // Let any earlier poll settle before installing the just-created slot.
    await refreshTask.current?.catch(() => undefined);
    setManualJob(record);
    setSummaries(current => current.filter(summary => !summary.jobs.some(job => isManualJobId(job.recordId))));
    setProjectSelections(current => Object.fromEntries(Object.entries(current).filter(([key]) => !key.includes("/manual-job:"))));
    setManualForm(undefined); setBucket("opportunities"); setSearch(""); setLimit(25); setChecked([]);
    setSelected(record.recordId); setPane("inputs"); setMobileDetail(true); setDirty(false); setInputDirty(false); setInputReady(false);
    setEditorVersion(value => value + 1); setActionError("");
    updateLocation(profile, record.recordId, "inputs");
    setNotice(replaced ? "Manual job replaced. The previous manual job’s listing, proposals, answers, notes, files, conversation and versions were deleted for both profiles." : "Manual job created. Paste the full listing and choose your projects in AI setup.");
    await refresh().catch(error => setQueueError(error instanceof Error ? error.message : "Could not refresh the workspace."));
  }
  function selectJob(entry: Entry, nextPane: Pane = "brief") {
    if (active?.record.recordId !== entry.record.recordId && !allowSwitch()) return false;
    if (active?.record.recordId !== entry.record.recordId) { setDirty(false); setInputReady(false); }
    setSelected(entry.record.recordId); setPane(nextPane); setMobileDetail(true);
    updateLocation(profile, entry.record.recordId, nextPane);
    return true;
  }
  function changeProfile(next: ProposalProfile) {
    if (next === profile || !allowSwitch()) return;
    setProfile(next); setSelected(active?.record.recordId); setDirty(false); setChecked([]); setNotice(""); setActionError("");
    updateLocation(next, active?.record.recordId, pane);
  }
  function changeBucket(next: Bucket) {
    if (bucket === next || !allowSwitch()) return;
    if (unsaved) setEditorVersion(value => value + 1);
    setBucket(next); setSelected(undefined); setPane("brief"); setDirty(false); setChecked([]); setLimit(25); setMobileDetail(false);
    updateLocation(profile);
  }
  async function generate(targets: Entry[], existing?: JobDraft) {
    if (!targets.length || runLock.current || !loaded || localExecution === undefined) return;
    if (targets.length > 25) { setActionError("Select up to 25 jobs per batch."); return; }
    if (inputDirty) { setActionError("Save the full listing before creating a proposal."); setPane("inputs"); return; }
    try { for (const entry of targets) {
      const choice = validateProjectSelection(choiceFor(entry));
      if (catalogEntries.length && !choice.projectIds.length) throw Error(`Choose 1–3 projects in AI setup for “${entry.record.fields["Job Title"]}” before creating its proposal.`);
    } }
    catch (error) { setActionError(error instanceof Error ? error.message : "Choose one to three relevant projects."); setPane("inputs"); return; }
    if (!selectJob(targets[0], "proposal")) return;
    initialJobOpened.current = true;
    runLock.current = true; setBatch(true); setNotice("Preparing the selected job briefs…"); setActionError("");
    let preparedRoutine: string | undefined;
    let writerCompleted = false;
    const refreshSafely = () => refresh().catch(error => setQueueError(error instanceof Error ? error.message : "Could not refresh proposal status."));
    try {
      if (localExecution) {
        const readiness = await Promise.all(targets.map(async entry => ({ entry, result: await requestJson("/api/integrations/proposal-context", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "check", profile, record: entry.record }) }) })));
        const missing = readiness.filter(item => !item.result.ready);
        if (missing.length) { selectJob(missing[0].entry, "inputs"); throw Error(`${missing.length} selected job(s) need the full description. Paste it in AI setup and save. No AI call or queue was started.`); }
      }
      const result = existing ? { folder: existing.routine, count: 1 } : await requestJson("/api/integrations/routines", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ profile, records: targets.map(entry => entry.record), projectSelections: Object.fromEntries(targets.map(entry => [entry.record.recordId, choiceFor(entry)])) }) });
      preparedRoutine = result.folder;
      setChecked([]);
      if (localExecution && !result.reused) {
        setActiveRoutine(result.folder);
        setNotice(`Creating ${targets.length === 1 ? "a proposal" : `${targets.length} proposals`} for ${profile}. You can keep reviewing jobs while this runs.`);
        const run = await runProposalWriter(() => requestJson("/api/integrations/routines/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ routine: result.folder, model, ...(existing ? { jobFile: existing.jobFile, projectSelection: choiceFor(targets[0]) } : {}) }) }), refresh, error => setQueueError(error instanceof Error ? error.message : "Could not refresh proposal status."));
        writerCompleted = true;
        if (run.failed) setActionError(`${run.count || 0} draft${run.count === 1 ? "" : "s"} saved; ${run.failed} job${run.failed === 1 ? " needs" : "s need"} attention. Open Drafting & issues to retry only the failed jobs.`);
        setNotice(run.status === "cancelled" ? "Drafting stopped. Completed drafts were kept; unfinished jobs can be retried individually." : run.count ? `${run.count} proposal${run.count === 1 ? " is" : "s are"} ready to review. Each draft is attached to its own job.` : run.failed ? "Drafting did not complete. Open the job’s issue to see the cause and retry." : "No new drafts were generated. Existing saved drafts were kept.");
      } else setNotice(result.reused ? "This job already has a proposal. Open its saved work below." : `Queued for ${profile}. Your connected AI can process the job${targets.length === 1 ? "" : "s"}; saved drafts will appear here automatically.`);
      await refreshSafely();
    } catch (error) {
      setNotice(""); setActionError(error instanceof Error ? error.message : "Could not create proposals.");
      if (localExecution && preparedRoutine && !writerCompleted) {
        // The server rejects reconciliation if a writer actually survived the
        // HTTP error. Never automatically retry a possibly active generation.
        await requestJson("/api/integrations/routines/run", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ routine: preparedRoutine, ...(existing ? { jobFile: existing.jobFile } : {}) }) }).catch(() => undefined);
      }
      await refreshSafely();
    } finally { runLock.current = false; setBatch(false); setActiveRoutine(undefined); setStopping(false); }
  }

  async function stopDrafting(routine = activeRoutine, jobFile?: string) {
    if (!routine || stopping) return;
    setStopping(true);
    try { const result = await requestJson("/api/integrations/routines/run", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ routine, ...(jobFile ? { jobFile } : {}) }) }); if (!batch) setNotice(result.stopped ? "Stopping this writer. Completed drafts will be kept." : "Waiting job cancelled. No writer is active. You can retry later; saved drafts were kept."); }
    catch (error) { setActionError(error instanceof Error ? error.message : "Could not stop drafting."); }
    finally { setStopping(false); await refresh().catch(() => undefined); }
  }

  async function importHosted() {
    setImporting(true); setActionError("");
    try {
      const result = await requestJson("/api/integrations/routines", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "import-hosted" }) });
      await refresh();
      setNotice(`Imported ${result.imported} hosted routine${result.imported === 1 ? "" : "s"}. Existing local and hosted drafts were left unchanged.`);
    } catch { setActionError("Hosted drafts could not be imported. Vercel storage denied access; check the Blob read/write token or store permissions. Your hosted drafts have not been changed. You can still create and review local drafts."); }
    finally { setImporting(false); }
  }

  function jobAction(entry: Entry) {
    if (entry.draft?.hasResult) return <button className={styles.smallPrimary} onClick={() => selectJob(entry, "proposal")}>View proposal<ChevronRight size={13} /></button>;
    if (entry.stage === "applied") return <button className={styles.textButton} onClick={() => selectJob(entry)}>View job<ChevronRight size={13} /></button>;
    if (entry.draft) return <button className={styles.textButton} onClick={() => selectJob(entry, "proposal")}>{entry.draft.status === "failed" ? "View issue" : entry.draft.execution?.state === "not-started" ? "Start / cancel" : "View progress"}<ChevronRight size={13} /></button>;
    return <button className={styles.textButton} disabled={batch || !loaded || localExecution === undefined} onClick={() => void generate([entry])}>Create proposal<Sparkles size={13} /></button>;
  }

  return <section className={styles.workspace} aria-label="Apply Jobs workspace">
    <header className={styles.header}>
      <div><span className={styles.eyebrow}>UPWORK WORKSPACE</span><h1>Apply Jobs<span className={styles.headingDot}>.</span></h1><p>Find the right work. Keep every proposal connected to its job.</p></div>
      <div className={styles.headerControls}><button className={styles.primaryButton} disabled={!loaded || batch} onClick={() => { if (allowSwitch()) setManualForm({ previous: manualJob }); }}><Plus size={15} />Create manual job</button><div className={styles.profileGroup} aria-label="Proposal profile">{(["ZAIN", "HASSAN"] as const).map(name => <button key={name} aria-pressed={profile === name} disabled={batch} onClick={() => changeProfile(name)}><span>{name.slice(0, 1)}</span>{name}</button>)}</div>{localExecution ? <label className={styles.engineLabel}>Writer<select aria-label="Proposal engine" value={model} disabled={batch} onChange={event => setModel(event.target.value as Model)}><option value="chatgpt">ChatGPT / Codex</option><option value="claude">Claude</option></select></label> : <span className={styles.modeLabel}>{localExecution === false ? "Connected AI workspace" : "Checking workspace…"}</span>}<button className={styles.iconButton} aria-label="Refresh job proposals" onClick={() => void refresh().catch(error => setQueueError(error.message))}><RefreshCw size={16} /></button></div>
    </header>
    {(queueError || actionError) && <div role="alert" className={styles.error}><span>{actionError || `Could not load proposal updates. ${queueError}`}</span><button aria-label="Dismiss error" onClick={() => { setActionError(""); setQueueError(""); }}><X size={15} /></button></div>}
    {notice && <div role="status" className={styles.notice}>{batch ? <LoaderCircle className={styles.spin} size={16} /> : <CheckCircle2 size={16} />}<span>{notice}</span>{activeRoutine && <button className={styles.stopButton} disabled={stopping} onClick={() => void stopDrafting()}>{stopping ? "Stopping…" : "Stop drafting"}</button>}{!batch && <button aria-label="Dismiss notification" onClick={() => setNotice("")}><X size={15} /></button>}</div>}
    {canImportHosted && <details className={styles.hostedImport}><summary>Looking for an earlier hosted draft?</summary><p>Import older Vercel drafts into this workspace. Existing local and hosted copies stay unchanged.</p><button className={styles.textButton} disabled={importing || batch} onClick={() => void importHosted()}>{importing ? "Importing…" : "Import hosted drafts"}</button></details>}
    {relevantSources.some(source => source.error) && <div className={styles.sourceNotice}>Showing last available Sheet data. A Relevant Jobs source needs attention. <a href="/data-sources">Check source</a></div>}

    <nav className={styles.stageTabs} aria-label="Application workflow">{buckets.map(item => <button key={item.id} aria-pressed={bucket === item.id} onClick={() => changeBucket(item.id)}>{item.label}<span>{counts[item.id]}</span></button>)}</nav>

    <div className={styles.workbench} data-mobile-detail={mobileDetail}>
      <aside ref={listRef} tabIndex={-1} className={styles.jobList} aria-label="Job opportunities">
        <div className={styles.listToolbar}><div className={styles.search}><Search size={16} aria-hidden="true" /><input aria-label="Search opportunities" value={search} placeholder="Search jobs, skills, country…" onChange={event => { setSearch(event.target.value); setLimit(25); setChecked([]); }} />{search && <button aria-label="Clear job search" onClick={() => setSearch("")}><X size={14} /></button>}</div><div className={styles.listFilters}>{bucket === "opportunities" || bucket === "applied" ? <select aria-label="Job discovery window" value={windowHours} onChange={event => { setWindowHours(event.target.value); setLimit(25); setChecked([]); }}><option value="24">Last 24 hours</option><option value="168">Last 7 days</option><option value="720">Last 30 days</option><option value="all">All available jobs</option></select> : <span>Saved work · all dates</span>}<select aria-label="Sort opportunities" value={sort} onChange={event => setSort(event.target.value)}><option value="newest">Newest first</option><option value="fit">Highest fit</option></select></div></div>
        <div className={styles.selectionBar}><label><input type="checkbox" aria-label="Select all eligible visible jobs" disabled={!loaded || !eligibleVisible.length || batch} checked={eligibleVisible.length > 0 && eligibleVisible.every(entry => checked.includes(entry.record.recordId))} onChange={event => setChecked(event.target.checked ? [...new Set([...checked, ...eligibleVisible.map(entry => entry.record.recordId)])] : checked.filter(id => !eligibleVisible.some(entry => entry.record.recordId === id)))} /><span>{selectedEntries.length ? `${selectedEntries.length} selected` : `${filtered.length} job${filtered.length === 1 ? "" : "s"}`}</span></label>{selectedEntries.length > 0 ? <button className={styles.textButton} disabled={batch || localExecution === undefined} onClick={() => void generate(selectedEntries)}>Create {selectedEntries.length} drafts<Sparkles size={13} /></button> : <span className={styles.selectionHint}>Select jobs to draft together</span>}</div>
        <div className={styles.cards}>{visible.map(entry => {
          const { record, stage } = entry; const score = fitScore(record.fields["Total Fit Score (100)"]);
          return <article key={record.recordId} className={styles.jobCard} data-active={active?.record.recordId === record.recordId}>{isManualJob(record) && <p className={styles.manualLabel}>Manual job · reusable</p>}<div className={styles.cardTop}>{isManualJob(record) ? <Plus size={15} aria-hidden="true" /> : <input type="checkbox" aria-label={`Select ${record.fields["Job Title"] || "job"}`} checked={checked.includes(record.recordId)} disabled={!eligible(entry) || !loaded || batch} onChange={event => setChecked(current => event.target.checked ? [...current, record.recordId] : current.filter(id => id !== record.recordId))} />}<button className={styles.jobTitle} aria-pressed={active?.record.recordId === record.recordId} onClick={() => selectJob(entry, entry.draft?.hasResult ? "proposal" : isManualJob(record) ? "inputs" : "brief")}>{record.fields["Job Title"] || "Untitled job"}</button>{score !== undefined && <span className={styles.fit} data-high={score >= 75} title="Fit score recorded in the source Sheet">{score}<small>fit</small></span>}</div><p className={styles.jobMeta}>{record.fields["Client Country"] || "Country not recorded"}<span>·</span>{age(entry.discovered)}</p><p className={styles.budget}>{budgetLabel(record.fields)}</p><div className={styles.clientSignals}><span>Hire rate <strong>{record.fields["Client Hire Rate"] || "—"}</strong></span><span>Spent <strong>{record.fields["Client Total Spent"] || "—"}</strong></span>{/^yes$/i.test(record.fields["Payment Verified"] || "") && <span title="Payment verified in source Sheet"><CheckCircle2 size={12} />Verified</span>}</div><div className={styles.cardFooter}><Status stage={stage} draft={entry.draft} />{jobAction(entry)}</div></article>;
        })}{!visible.length && <div className={styles.empty}><Inbox size={28} strokeWidth={1.3} /><h3>{search ? "No matching jobs" : bucket === "drafts" ? "Your proposals will live here" : bucket === "progress" ? "Nothing waiting on you" : "No jobs in this view"}</h3><p>{search ? "Try another title, skill, or country." : bucket === "drafts" ? "Create a proposal from an opportunity. Its draft, answers and files will stay attached to that job." : "Try a wider date range or another workflow tab."}</p>{bucket === "opportunities" && windowHours !== "all" && <button className={styles.textButton} onClick={() => setWindowHours("all")}>Show all available jobs<ChevronRight size={14} /></button>}</div>}</div>
        <div className={styles.listFooter}><span>Showing {visible.length} of {filtered.length}</span>{filtered.length > limit && <button className={styles.textButton} onClick={() => setLimit(value => value + 25)}>Load 25 more</button>}{selectedEntries.length > 0 && <button className={styles.textButton} onClick={() => setChecked([])}>Clear selection</button>}</div>
      </aside>

      <section ref={workspaceRef} tabIndex={-1} className={styles.jobWorkspace} aria-label="Selected job workspace">
        {active ? <><div className={styles.detailHeader}><button className={styles.backButton} onClick={backToJobs}><ArrowLeft size={15} />Back to jobs</button><div className={styles.detailEyebrow}><span>{isManualJob(active.record) ? "MANUAL JOB · REUSABLE" : "JOB WORKSPACE"}</span><Status stage={active.stage} draft={active.draft} /></div><div className={styles.detailTitle}><h3>{active.record.fields["Job Title"] || "Untitled job"}</h3>{upworkJobKey(active.record.fields["Job URL"]) && <a className={styles.iconButton} href={active.record.fields["Job URL"]} target="_blank" rel="noopener noreferrer" aria-label="Open original Upwork job"><ArrowUpRight size={17} /></a>}</div><p className={styles.detailMeta}><strong>{profile}</strong><span>·</span>{active.record.fields["Job ID"] ? `Job ${active.record.fields["Job ID"]}` : "Saved job"}<span>·</span>{budgetLabel(active.record.fields)}</p>{isManualJob(active.record) && <p className={styles.manualHint}>Copy what you need before creating another manual job. Replacement deletes this job’s saved work for both profiles.</p>}</div>
          <nav className={styles.panelTabs} aria-label="Job workspace sections">{panes.map(item => <button key={item.id} aria-pressed={pane === item.id} disabled={item.needsDraft && !active.draft?.hasResult} onClick={() => { setPane(item.id); updateLocation(profile, active.record.recordId, item.id); }}>{item.label}{item.id === "proposal" && active.draft?.hasResult && <span className={styles.tabDot} />}</button>)}</nav>
          <div className={styles.detailBody}>
            <div hidden={pane !== "brief"}>
              <div className={styles.metricStrip}>{[["Budget", budgetLabel(active.record.fields)], ["Hire rate", active.record.fields["Client Hire Rate"] || "—"], ["Client spent", active.record.fields["Client Total Spent"] || "—"], ["Fit score", active.record.fields["Total Fit Score (100)"] || "—"]].map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
              <div className={styles.nextAction}><div><h4>{active.draft?.hasResult ? "Your draft is ready to review" : active.draft ? "This job is in your drafting workflow" : active.stage === "applied" ? "Already applied on Upwork" : inputReady ? "Ready to write your proposal" : "First, add the complete job listing"}</h4><p>{active.draft?.hasResult ? "The cover letter, answers and research are saved with this job." : "AI setup holds the full listing, your instructions and relevant projects."}</p></div>{active.draft?.hasResult ? <button className={styles.primaryButton} onClick={() => selectJob(active, "proposal")}><FileText size={15} />Review proposal</button> : !active.draft && active.stage !== "applied" ? <button className={styles.primaryButton} disabled={batch || !loaded || localExecution === undefined} onClick={() => inputReady || localExecution === false ? void generate([active]) : selectJob(active, "inputs")}><Sparkles size={15} />{inputReady || localExecution === false ? "Create proposal" : "Set up proposal"}</button> : null}</div>
              {active.record.fields["Decision Notes"] && <section className={styles.factSection}><h4>Why this job matched</h4><p className={styles.description}>{active.record.fields["Decision Notes"]}</p></section>}
              <JobFacts record={active.record} title="The opportunity" fields={["Job Type", "Duration", "Experience Level", "Required Skills", "Primary Vertical", "Posted At"]} />
              <JobFacts record={active.record} title="Know your client" fields={["Client Country", "Client Hire Rate", "Client Total Spent", "Payment Verified", "Client Jobs Posted", "Client Open Jobs"]} />
              <JobFacts record={active.record} title="Competition & fit" fields={["Total Fit Score (100)", "Priority", "Proposals at Discovery", "Interviewing at Discovery", "Invites Sent at Discovery", "Connects Required"]} />
              <JobFacts record={active.record} title="Relevant proof" fields={["Matched Projects", "Portfolio / Demo Links", "Proof Availability", "Preferred Submission Profile"]} />
              <details className={styles.allFields}><summary>All source details</summary><dl className={styles.facts}>{Object.entries(active.record.fields).filter(([, value]) => value.trim()).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl></details>
            </div>
            <div hidden={pane !== "inputs"}>
            <div className={styles.sectionHeading}><span className={styles.eyebrow}>BEFORE YOU WRITE</span><h4>Give your writer the right context</h4><p>Save the complete listing, choose your proof, then create the draft.</p></div>
            <ProposalInput key={`input/${profile}/${active.record.recordId}/${editorVersion}`} record={active.record} profile={profile} selection={choiceFor(active)} disabled={batch || active.draft?.execution?.routineActive} onDirty={setInputDirty} onReady={updateInputReady} />
            <ProjectPicker entries={catalogEntries} selection={choiceFor(active)} onChange={selection => setProjectSelections(current => ({ ...current, [`${profile}/${active.record.recordId}`]: selection }))} jobText={["Job Title", "Job Description", "Description", "Required Skills", "Primary Vertical", "Matched Projects", "Decision Notes"].map(key => active.record.fields[key] || "").join("\n")} disabled={batch || active.draft?.execution?.routineActive} error={catalogError || (!catalogSources.length ? "No external project catalog is connected. Add it in Data Sources; bundled case studies are no longer used." : undefined)} />
            {active.draft?.hasResult && <p className={styles.workspaceFootnote}>Changed project choices apply to your next AI revision; they do not change the current saved draft.</p>}
            {!active.draft && active.stage !== "applied" && <div className={styles.setupAction}><span>{inputDirty ? "Save the listing before continuing." : !choiceFor(active).projectIds.length && catalogEntries.length ? "Choose 1–3 relevant projects above." : inputReady ? "Listing saved. Your writer is ready." : "A complete job listing is required."}</span><button className={styles.primaryButton} disabled={!inputReady || inputDirty || batch || !loaded || localExecution === undefined || (catalogEntries.length > 0 && !choiceFor(active).projectIds.length)} onClick={() => void generate([active])}><Sparkles size={15} />Create proposal</button></div>}
            </div>
            {active.draft?.hasResult ? <DraftEditor key={`${profile}/${active.draft.routine}/${active.draft.jobFile}/${editorVersion}`} link={active.draft} pane={pane} onPaneChange={next => selectJob(active, next)} projectSelection={choiceFor(active)} inputDirty={inputDirty} onDirty={setDirty} onSaved={refresh} onNotice={setNotice} /> : showsDraftEditor(pane) && <div className={styles.draftEmpty}>
              {active.draft?.status === "running" ? <LoaderCircle className={styles.spin} size={30} /> : active.draft?.status === "failed" ? <RefreshCw size={28} /> : <FileText size={30} strokeWidth={1.3} />}
              <h4>{active.draft?.status === "running" ? "Writing your proposal" : active.draft?.status === "failed" ? "This draft needs another attempt" : active.draft?.execution?.state === "not-started" ? "Drafting has not started" : active.draft ? "Your job is queued" : "A proposal starts with this job"}</h4>
              <p>{active.draft?.error || (active.draft?.status === "running" ? "The local writer is active. The proposal, answers and research will appear here. You can review another job in the meantime." : active.draft ? localExecution ? active.draft.execution?.state === "waiting" ? "Waiting for the earlier jobs in this active batch. You do not need to start it again." : "The brief is saved, but no writer is processing this job. Start drafting or cancel it below." : "Your connected AI can pick up this job. Results will appear here automatically when saved." : "Create a profile-specific proposal using your knowledge base and relevant case studies.")}</p>
              {active.draft && localExecution && <p>Writer attempts: {active.draft.attempts || 0}{active.draft.lastAttemptAt ? ` · Last attempt: ${new Date(active.draft.lastAttemptAt).toLocaleString()}` : " · No attempt yet"}{active.draft.execution?.startedAt ? ` · Batch started: ${new Date(active.draft.execution.startedAt).toLocaleTimeString()}` : ""}</p>}
              {active.draft && localExecution ? <>
                {active.draft.execution?.routineActive ? <button className={styles.secondaryButton} disabled={stopping} onClick={() => void stopDrafting(active.draft!.routine)}>{stopping ? "Stopping…" : "Stop drafting"}</button> : <>
                  <button className={styles.primaryButton} disabled={batch || stopping} onClick={() => void generate([active], active.draft)}><Sparkles size={15} />{active.draft.status === "failed" ? "Retry this job" : "Start drafting"}</button>
                  {active.draft.status === "queued" && <button className={styles.secondaryButton} disabled={batch || stopping} onClick={() => void stopDrafting(active.draft!.routine, active.draft!.jobFile)}>{stopping ? "Cancelling…" : "Cancel waiting job"}</button>}
                </>}
              </> : !active.draft && active.stage !== "applied" ? <button className={styles.primaryButton} disabled={batch || !loaded || localExecution === undefined} onClick={() => void generate([active])}><Sparkles size={15} />Create proposal for {profile}</button> : null}
            </div>}
          </div>
        </> : <div className={styles.detailEmpty}><div><FileText size={34} strokeWidth={1.2} /><h3>A place for every proposal</h3><p>Choose a job on the left. Its brief, proposal, answers and files will stay together here.</p><span><CheckCircle2 size={14} />Nothing is submitted automatically</span></div></div>}
      </section>
    </div>
    <p className={styles.workspaceFootnote}><CheckCheck size={14} />Drafts are not applications. Review your profile, answers and attachments before submitting on Upwork.</p>
    {manualForm && <ManualJobForm previous={manualForm.previous} onClose={() => setManualForm(undefined)} onCreated={manualCreated} />}
  </section>;
}

function ManualJobForm({ previous, onClose, onCreated }: { previous: UpworkKnowledgeRecord | null; onClose: () => void; onCreated: (record: UpworkKnowledgeRecord, replaced: boolean) => Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState(""), [url, setUrl] = useState(""), [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  useEffect(() => { const element = dialog.current; element?.showModal(); return () => element?.close(); }, []);
  async function create() {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const result = await requestJson("/api/integrations/manual-job", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title, url, previousRecordId: previous?.recordId || null, replaceConfirmed: confirmed }) });
      await onCreated(result.record, result.replaced);
    } catch (error) { setError(error instanceof Error ? error.message : "Could not create the manual job."); setBusy(false); }
  }
  return <dialog ref={dialog} className={styles.manualDialog} aria-labelledby="manual-job-title" aria-describedby="manual-job-description" aria-busy={busy} onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <form onSubmit={event => { event.preventDefault(); void create(); }}>
      <div className={styles.manualDialogHeader}><h2 id="manual-job-title">{previous ? "Replace manual job" : "Create manual job"}</h2><button type="button" className={styles.iconButton} disabled={busy} aria-label="Close manual job form" onClick={onClose}><X size={16} /></button></div>
      <p id="manual-job-description">Use a job you found on Upwork immediately. Add its title and URL, then paste the full listing and choose projects in AI setup.</p>
      <label>Job title<input name="title" required maxLength={200} value={title} disabled={busy} onChange={event => setTitle(event.target.value)} placeholder="For example: Full-stack developer for a SaaS app" /></label>
      <label>Upwork job URL<input name="url" type="url" required maxLength={2000} value={url} disabled={busy} onChange={event => setUrl(event.target.value)} placeholder="https://www.upwork.com/jobs/~…" /></label>
      <div className={styles.manualWarning}><strong>One shared reusable job</strong><p>{previous ? `Replacing “${previous.fields["Job Title"]}” permanently deletes its saved full listing, proposals, answers, notes, files, conversation and AI versions for both ZAIN and HASSAN. Copy anything you need first.` : "This job is shared across ZAIN and HASSAN. Creating another manual job later will replace it and delete all of its saved work. Copy your final proposal to Upwork before replacing it."}</p></div>
      {previous && <label className={styles.manualConfirmation}><input type="checkbox" required checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} />I understand that the previous manual job and its saved work will be deleted for both profiles.</label>}
      {error && <p role="alert" className={styles.editorError}>{error}</p>}
      <div className={styles.manualActions}><button type="button" className={styles.secondaryButton} disabled={busy} onClick={onClose}>Cancel</button><button type="submit" className={styles.primaryButton} disabled={busy || !title.trim() || !url.trim() || (!!previous && !confirmed)}>{busy ? <><LoaderCircle size={15} className={styles.spin} />Creating…</> : previous ? "Replace and open AI setup" : "Create and open AI setup"}</button></div>
    </form>
  </dialog>;
}

function DraftEditor({ link, pane, onPaneChange, projectSelection, inputDirty, onDirty, onSaved, onNotice }: { link: JobDraft; pane: Pane; onPaneChange: (pane: Pane) => void; projectSelection: ProjectSelection; inputDirty: boolean; onDirty: (value: boolean) => void; onSaved: () => Promise<void>; onNotice: (value: string) => void }) {
  const [fields, setFields] = useState({ proposal: "", screeningAnswers: "", researchNotes: "" });
  const [attachments, setAttachments] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [revisionBusy, setRevisionBusy] = useState(false);
  const [baseHash, setBaseHash] = useState<string>();
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [savedAt, setSavedAt] = useState(link.updatedAt);
  const [conversationDirty, setConversationDirty] = useState(false);
  useEffect(() => { onDirty(dirty || conversationDirty); return () => onDirty(false); }, [dirty, conversationDirty, onDirty]);
  const [loadVersion, setLoadVersion] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const attachmentPrefix = `${link.jobFile}/`;

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError("");
    void requestJson(`/api/integrations/routines?routine=${encodeURIComponent(link.routine)}&jobFile=${encodeURIComponent(link.jobFile)}`, { signal: controller.signal }).then(result => {
      const file = (result.files as Array<{ file: string; content: string }>).find(file => file.file === link.resultFile);
      if (!file) throw new Error("The linked draft is not available yet. Refresh proposals and try again.");
      setFields(proposalSections(file.content));
      setBaseHash(result.baseHash);
      setAttachments((result.attachments || []).filter((file: string) => file.startsWith(`${link.jobFile}/`)));
      setReady(true); setLoading(false);
    }).catch(error => { if (!controller.signal.aborted) { setError(error.message); setLoading(false); } });
    return () => controller.abort();
  }, [link.routine, link.jobFile, link.resultFile, loadVersion]);

  function update(field: keyof typeof fields, value: string) { setFields(current => ({ ...current, [field]: value })); setDirty(true); }
  async function save(reviewed = false) {
    if (!ready || saving || revisionBusy || (reviewed ? !fields.proposal.trim() : !Object.values(fields).some(value => value.trim()))) return;
    setSaving(true); setError("");
    try {
      const saved = await requestJson("/api/integrations/routines", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ routine: link.routine, jobFile: link.jobFile, ...fields, baseHash, status: reviewed ? "reviewed" : "draft" }) });
      setBaseHash(saved.baseHash);
      setDirty(false); setSavedAt(new Date().toISOString());
      onNotice(reviewed ? `Marked the proposal for “${link.title}” as reviewed for ${link.profile}. Nothing was submitted.` : `Saved the proposal for “${link.title}” · ${link.profile}.`);
      await onSaved().catch(() => undefined);
    } catch (error) { setError(error instanceof Error ? error.message : "Could not save this proposal. Your edits are still here."); }
    finally { setSaving(false); }
  }
  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]; event.target.value = "";
    if (!file) return;
    if (!file.size || file.size > 10 * 1024 * 1024) { setError("Choose a file between 1 byte and 10 MB."); return; }
    setUploading(true); setError("");
    try {
      const form = new FormData(); form.set("routine", link.routine); form.set("jobFile", link.jobFile); form.set("file", file);
      const result = await requestJson("/api/integrations/routines/attachments", { method: "POST", body: form });
      setAttachments(current => [...new Set([...current, `${attachmentPrefix}${result.file}`])]);
      onNotice(`Attached ${result.file} to “${link.title}” · ${link.profile}.`);
    } catch (error) { setError(error instanceof Error ? error.message : "Could not attach this file."); }
    finally { setUploading(false); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(fields.proposal); onNotice("Proposal copied. Screening answers and notes remain separate."); }
    catch { setError("Clipboard access is unavailable. Select the proposal text to copy it."); }
  }
  function download() {
    const body = [`# ${link.title}`, `Profile: ${link.profile}`, "", "## Proposal", fields.proposal, "", "## Screening answers", fields.screeningAnswers, "", "## Research notes", fields.researchNotes, "", "## Attachments", ...attachments.map(file => `- ${file.slice(attachmentPrefix.length)}`), "", "Human review required. Not submitted to Upwork."].join("\n");
    const url = URL.createObjectURL(new Blob([body], { type: "text/markdown;charset=utf-8" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = `${link.title.replace(/[^a-z0-9]+/gi, "-").slice(0, 60)}-${link.profile}.md`; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }

  return <div hidden={!showsDraftEditor(pane)} className={styles.editor}>
    {error && <p role="alert" className={styles.editorError}>{error}</p>}
    {!loading && !ready && <button className={styles.secondaryButton} onClick={() => setLoadVersion(value => value + 1)}><RefreshCw size={14} />Retry opening proposal</button>}
    {loading ? <div className={styles.draftEmpty}><LoaderCircle size={25} className={styles.spin} /><p>Opening this job’s proposal…</p></div> : ready && <>
      <div className={styles.editorMeta}><span><span className={styles.profileAvatar}>{link.profile[0]}</span><strong>{link.profile}</strong><span>·</span>{dirty ? "Unsaved changes" : savedAt ? `Saved ${new Date(savedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}` : "Saved draft"}</span><div><button className={styles.iconButton} aria-label="Copy proposal" onClick={() => void copy()}><Copy size={15} /></button><button className={styles.iconButton} aria-label="Download proposal and answers" onClick={download}><ArrowDownToLine size={15} /></button></div></div>
      {!fields.proposal.trim() && <p className={styles.editorError}>This result has no cover letter. Check Research & internal notes for missing evidence or a reason not to bid. Add a cover letter before marking it reviewed.</p>}
      <div hidden={pane !== "proposal"}><label className={styles.editorLabel} htmlFor="proposal-body">Cover letter<span>Client-facing copy. Keep research and internal notes out of this field.</span></label><textarea id="proposal-body" className={styles.proposalText} disabled={saving || revisionBusy} value={fields.proposal} onChange={event => update("proposal", event.target.value)} /><p className={styles.wordCount}>{fields.proposal.trim() ? fields.proposal.trim().split(/\s+/).length : 0} words<span>{fields.proposal.length} characters</span></p></div>
      <div hidden={pane !== "answers"}><label className={styles.editorLabel} htmlFor="screening-answers">Screening answers<span>Answers stay separate from the cover letter. Verify the exact questions on Upwork.</span></label>{!fields.screeningAnswers.trim() && <p className={styles.editorError}>Pending verification: this draft contains no screening answers. Confirm the job’s exact questions on Upwork before final review.</p>}<textarea id="screening-answers" className={styles.proposalText} disabled={saving || revisionBusy} value={fields.screeningAnswers} onChange={event => update("screeningAnswers", event.target.value)} placeholder="Add the job’s screening questions and your answers…" /></div>
      <div hidden={pane !== "notes"}><label className={styles.editorLabel} htmlFor="research-notes">Research & internal notes<span>Client context, selected case studies, demo links and anything to verify.</span></label><textarea id="research-notes" className={styles.notesText} disabled={saving || revisionBusy} value={fields.researchNotes} onChange={event => update("researchNotes", event.target.value)} /><section className={styles.attachments}><div><h4>Attachments <span>{attachments.length}</span></h4><button className={styles.secondaryButton} disabled={uploading} onClick={() => fileInput.current?.click()}>{uploading ? <LoaderCircle size={14} className={styles.spin} /> : <Paperclip size={14} />}Add file</button><input ref={fileInput} type="file" className={styles.fileInput} aria-label="Attach a file to this proposal" onChange={event => void upload(event)} /></div><p>Supporting files for this job and profile only. Up to 10 MB each.</p>{attachments.length ? <ul>{attachments.map(file => <li key={file}><Paperclip size={14} /><a href={`/api/integrations/routines/attachments?${new URLSearchParams({ routine: link.routine, jobFile: link.jobFile, file: file.slice(attachmentPrefix.length) })}`} download>{file.slice(attachmentPrefix.length)}</a><ArrowDownToLine size={13} /></li>)}</ul> : <div className={styles.noAttachments}>No files attached to this proposal yet.</div>}</section></div>
      <div hidden={pane !== "conversation"}><ProposalStudio link={link} fields={fields} dirty={dirty || inputDirty} saving={saving} savedAt={savedAt} baseHash={baseHash} projectSelection={projectSelection} onBusy={setRevisionBusy} onUnsavedChange={setConversationDirty} onSaved={onSaved} onNotice={onNotice} onReload={() => { if (!dirty || window.confirm("Discard unsaved changes and reload the saved draft?")) { setDirty(false); setLoadVersion(value => value + 1); } }} onUse={(result, saved, hash) => { setFields(result); setDirty(!saved); if (hash) setBaseHash(hash); if (saved) setSavedAt(new Date().toISOString()); }} /></div>
      <div hidden={pane !== "proposal"} className={styles.refineBar}><div><Sparkles size={16} /><span>Want a stronger draft?</span></div><button className={styles.textButton} onClick={() => onPaneChange("conversation")}>Refine with AI<ChevronRight size={15} /></button><button className={styles.textButton} onClick={() => onPaneChange("inputs")}>Edit AI setup</button></div>
      <div hidden={pane === "conversation" && !dirty} className={styles.saveBar}><span>{dirty ? <><span className={styles.unsavedDot} />Unsaved changes</> : <><Check size={14} />All changes saved</>}</span><div><button className={styles.secondaryButton} disabled={saving || revisionBusy || !baseHash || !dirty || !Object.values(fields).some(value => value.trim())} onClick={() => void save()}>{saving ? "Saving…" : "Save draft"}</button><button className={styles.primaryButton} disabled={saving || revisionBusy || !baseHash || !fields.proposal.trim() || (link.status === "reviewed" && !dirty)} onClick={() => void save(true)}><CheckCheck size={15} />{link.status === "reviewed" && !dirty ? "Reviewed" : "Mark reviewed"}</button></div></div>
      <p className={styles.reviewNote}><Clock3 size={13} />Reviewing or saving a draft does not submit an application or spend Connects.</p>
    </>}
  </div>;
}
