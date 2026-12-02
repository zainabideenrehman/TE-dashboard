"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, BookOpen, CheckCircle2, History, LoaderCircle, MessageSquare, Send, ShieldCheck, Square, TriangleAlert } from "lucide-react";
import type { JobDraft } from "@/lib/apply-jobs-view";
import type { ProposalHistory } from "@/lib/proposal-history";
import type { ProposalResult } from "@/lib/proposal-workflow";
import { parseProposalResult } from "@/lib/proposal-workflow";
import { proposalChecks } from "@/lib/proposal-quality";
import type { ProjectSelection } from "@/lib/project-catalog";
import type { JobMessage, JobThread, WritingInput } from "@/lib/writing-config";
import { stageLabels } from "@/lib/writing-config";
import styles from "./proposal-studio.module.css";

type Snapshot = { history: Pick<ProposalHistory, "evidence" | "lastError"> & { entries: (ProposalHistory["entries"][number] & { writing?: Omit<WritingInput, "prompt"> })[]; thread?: JobThread }; baseHash: string; result: ProposalResult; active: boolean; localExecution: boolean };
type Props = { link: JobDraft; fields: ProposalResult; dirty: boolean; saving: boolean; savedAt?: string; baseHash?: string; projectSelection?: ProjectSelection; onUse: (result: ProposalResult, saved: boolean, hash?: string) => void; onReload: () => void; onBusy: (busy: boolean) => void; onUnsavedChange: (dirty: boolean) => void; onSaved: () => Promise<void>; onNotice: (message: string) => void };
async function json(url: string, init?: RequestInit) {
  const response = await fetch(url, { cache: "no-store", ...init });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) throw Error(body?.error || `Could not update proposal (${response.status}).`);
  return body;
}
export function ProposalStudio({ link, fields, dirty, saving, savedAt, baseHash, projectSelection, onUse, onReload, onBusy, onUnsavedChange, onSaved, onNotice }: Props) {
  const [data, setData] = useState<Snapshot>();
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [model, setModel] = useState<"chatgpt" | "claude">("chatgpt");
  const [busy, setBusy] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [retry, setRetry] = useState(0);
  const [mode, setMode] = useState<"revision" | "client-message" | "reply" | "followup">("revision");
  const [inputView, setInputView] = useState<WritingInput>();
  const [inputLoading, setInputLoading] = useState(false), [inputError, setInputError] = useState("");
  const [draftEdits, setDraftEdits] = useState<Set<string>>(() => new Set());
  const messageDirty = useCallback((id: string, value: boolean) => setDraftEdits(current => {
    if (current.has(id) === value) return current;
    const next = new Set(current); if (value) next.add(id); else next.delete(id); return next;
  }), []);
  useEffect(() => { onUnsavedChange(!!feedback.trim() || !!draftEdits.size); return () => onUnsavedChange(false); }, [feedback, draftEdits, onUnsavedChange]);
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
    if (locked.current || dirty || draftEdits.size || saving || !data || data.active || (["revision", "client-message"].includes(mode) && !feedback.trim())) return;
    locked.current = true; setBusy(true); setError("");
    request.current = new AbortController();
    try {
      if (mode !== "revision") {
        const result = await json("/api/integrations/routines/thread", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ routine: link.routine, jobFile: link.jobFile, action: mode === "client-message" ? "client-message" : "generate", stage: mode === "client-message" ? undefined : mode, model, instruction: feedback.trim(), content: mode === "client-message" ? feedback.trim() : undefined, projectSelection }), signal: request.current.signal });
        if (!mounted.current) return;
        setFeedback(""); if (mode === "client-message") setMode("reply");
        onNotice(typeof result.message === "string" ? result.message : "Message draft saved to this job's conversation. Nothing was sent.");
        await load(); await onSaved().catch(() => undefined); return;
      }
      const result = await json("/api/integrations/routines/revisions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ routine: link.routine, jobFile: link.jobFile, model, instruction: feedback.trim(), baseHash, projectSelection }), signal: request.current.signal });
      if (!mounted.current) return;
      if (result.applied) onUse(result.result, true, result.baseHash);
      else setHistoryOpen(true);
      setFeedback(""); onNotice(result.message); await load(); await onSaved().catch(() => undefined);
    } catch (error) {
      if (mounted.current) { setError(error instanceof Error && error.name === "AbortError" ? "Writer stopped. Your saved proposal is unchanged; refresh history if a response was already saved." : error instanceof Error ? error.message : "Could not complete this request. Your saved proposal is unchanged."); await load().catch(() => undefined); }
    } finally { locked.current = false; if (mounted.current) setBusy(false); request.current = undefined; }
  }
  async function viewInput(id: string, message = false) {
    const result = await json(`/api/integrations/routines/${message ? "thread" : "revisions"}?${params}&input=${encodeURIComponent(id)}`);
    if (!result.input || typeof result.input.prompt !== "string") throw Error("This response has no recorded exact input. Legacy inputs cannot be reconstructed.");
    return result.input as WritingInput;
  }
  async function viewHistoryInput(id: string) {
    setInputLoading(true); setInputError(""); setInputView(undefined);
    try { setInputView(await viewInput(id)); }
    catch (error) { setInputError(error instanceof Error ? error.message : "Could not load exact input."); }
    finally { setInputLoading(false); }
  }
  async function markSubmitted() {
    if (!window.confirm("Confirm that you already submitted this proposal on Upwork outside this dashboard. This button only records that fact; it does not submit anything.")) return;
    try { await json("/api/integrations/routines/thread", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ routine: link.routine, jobFile: link.jobFile, action: "submitted", confirmed: true }) }); await load(); await onSaved(); onNotice("Recorded as submitted externally. No Upwork action was taken."); }
    catch (error) { setError(error instanceof Error ? error.message : "Could not record submission."); }
  }
  async function stop() {
    try { await json("/api/integrations/routines/run", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ routine: link.routine }) }); request.current?.abort(); await load(); }
    catch (error) { setError(error instanceof Error ? error.message : "Could not stop the writer."); }
  }
  const evidence = data?.history.evidence;
  const checks = proposalChecks(fields, evidence);
  const thread = data?.history.thread;
  return <section className={styles.studio} aria-label="Proposal evidence and revision chat">
    <details className={styles.evidence}>
      <summary><BookOpen size={16} /><strong>Proof behind this proposal</strong><span>{evidence ? `${evidence.studies.length} selected / ${evidence.catalogCount} available` : "Legacy draft"}</span></summary>
      {evidence ? <div className={styles.evidenceBody}>
        <p>{evidence.selectionMode === "manual" ? "You chose these projects for this job and profile." : "Available evidence is ranked for this job."} Open “Sent to AI” on a response for the exact evidence and writing guidance supplied to that run.</p>
        {evidence.studies.map(study => <article key={study.file} className={styles.project}><div><strong>{study.project}</strong><span>{study.confidential ? "Confidential" : study.summary ? "Saved project summary" : "Historical source evidence"}</span></div><p>{study.reasons.join(" · ")}</p>{study.summary && <p>Summary revision {study.summary.revision} · {study.summary.status === "reviewed" ? "Reviewed" : "Draft / needs review"} · {new Date(study.summary.updatedAt).toLocaleString()}{study.summary.stale ? " · stale source" : ""}. Only the summary was sent.</p>}{study.links.length ? study.links.map(url => <a key={url} href={url} target="_blank" rel="noopener noreferrer">{study.demoLinks?.includes(url) ? "Demo · " : ""}{url}<ArrowUpRight size={12} /></a>) : <p>No shareable public URL recorded.</p>}{study.documents?.map(doc => <p key={doc.url}>{doc.name} · {doc.characters.toLocaleString()} {study.summary ? "source characters read, not attached" : "characters supplied for this historical run"}{doc.truncated ? " · excerpt" : ""}</p>)}</article>)}
        <p className={styles.disclaimer}>Links are documented in your materials, not checked live. Confirm relevance and permission before sending.</p>
        {!!evidence.warnings.length && <ul className={styles.checks}>{evidence.warnings.map(warning => <li key={warning}><TriangleAlert size={13} />{warning}</li>)}</ul>}
        <details className={styles.files}><summary>Exact prompt sources · {evidence.characters.toLocaleString()} characters</summary><ul>{evidence.files.map(file => <li key={file}>{file}</li>)}</ul><p>Plus the saved job brief, chosen profile and, for a revision, your current draft and feedback. No account configuration, keys or source-sheet credentials.</p></details>
      </div> : <p className={styles.empty}>The original writer did not save a proof manifest for this draft. Ask for a revision below to build one from the current case studies.</p>}
    </details>
    <details className={styles.reviewChecks}><summary><ShieldCheck size={15} />Draft checks <span>Human review still required</span></summary>{checks.length ? <ul className={styles.checks}>{checks.map(check => <li key={check.id} data-level={check.level}>{check.level === "warning" ? <TriangleAlert size={13} /> : <CheckCircle2 size={13} />}{check.message}</li>)}</ul> : <p>No basic text warnings detected. Facts, confidentiality, pricing and fit still need your review.</p>}</details>
    <div className={styles.chat}>
      <header><div><MessageSquare size={17} /><h4>Job conversation</h4></div><span>{link.profile} · this job only</span></header>
      <p>The full job description and application instructions guide the proposal. Each AI response keeps its own exact input. Client-facing drafts and internal research are shown separately; client messages are pasted manually.</p>
      <div className={styles.threadTools}><a href="/bd/upwork?view=writing">Writing guidance & project summaries</a>{thread?.submittedAt ? <span>Recorded as submitted externally · {new Date(thread.submittedAt).toLocaleString()}</span> : <button disabled={busy || dirty || saving || !!data?.active} onClick={() => void markSubmitted()}>Mark as submitted externally</button>}</div>
      {!data && !error && <p role="status">Loading saved conversation…</p>}
      {!!thread?.messages.length && <div className={styles.messages} role="log" aria-label="Job and profile conversation">{thread.messages.map(message => <ThreadMessage key={message.id} message={message} disabled={busy || saving || !!data?.active} onDirty={messageDirty} onView={() => viewInput(message.versionId || message.id, !message.versionId)} onSave={async (content: string) => { await json("/api/integrations/routines/thread", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ routine: link.routine, jobFile: link.jobFile, action: "edit-draft", messageId: message.id, content, baseHash: message.contentHash }) }); await load(); }} onNotice={onNotice} />)}</div>}
      <div className={styles.modes} role="group" aria-label="Conversation action">{([["revision", "Revise proposal"], ["client-message", "Add client message"], ["reply", "Draft reply"], ["followup", "Draft follow-up"]] as const).map(([id, label]) => <button key={id} aria-pressed={mode === id} disabled={busy || !!data?.active} onClick={() => setMode(id)}>{label}</button>)}</div>
      {(busy || data?.active) && <div className={styles.progress} role="status"><LoaderCircle size={15} className={styles.spin} /><span>Working on this job. Your saved proposal and messages are safe.</span><button onClick={() => void stop()}><Square size={11} />Stop</button></div>}
      {(error || thread?.lastError || data?.history.lastError) && <div className={styles.error} role="alert">{error || thread?.lastError || data?.history.lastError}<button onClick={() => { setError(""); setRetry(value => value + 1); }}>Refresh history</button></div>}
      {data && baseHash && data.baseHash !== baseHash && !busy && <div className={styles.error}>The saved draft changed in another tab. <button onClick={onReload}>Reload saved draft</button></div>}
      {data?.localExecution === false ? <p className={styles.empty}>AI revision chat runs on your private CLI dashboard. This hosted version keeps its existing MCP workflow and saved drafts.</p> : <>
        <label htmlFor="proposal-feedback" className={styles.label}>{mode === "client-message" ? "Actual client message" : mode === "revision" ? "Your revision feedback" : "Optional guidance for this message draft"}</label><textarea id="proposal-feedback" value={feedback} maxLength={6000} disabled={busy || !!data?.active} placeholder={mode === "client-message" ? "Paste the client's actual message. Saving it does not invoke AI or send anything." : mode === "revision" ? "For example: Use a sharper opening, include the selected project's public link, and shorten the cover letter." : "For example: Answer their questions using our documented experience; do not quote a timeline yet."} onChange={event => setFeedback(event.target.value)} />
        {(dirty || !!draftEdits.size) && <p className={styles.saveFirst}>Save or cancel your draft edits before asking AI for the next response.</p>}
        <div className={styles.composerFooter}><select aria-label="Revision writer" value={model} disabled={busy || !!data?.active || mode === "client-message"} onChange={event => setModel(event.target.value as "chatgpt" | "claude")}><option value="chatgpt">ChatGPT / Codex</option><option value="claude">Claude</option></select><button className={styles.send} disabled={!data || !baseHash || dirty || !!draftEdits.size || saving || busy || data.active || data.baseHash !== baseHash || (["revision", "client-message"].includes(mode) && !feedback.trim())} onClick={() => void revise()}>{busy ? <LoaderCircle size={14} className={styles.spin} /> : <Send size={14} />}{mode === "revision" ? "Revise proposal" : mode === "client-message" ? "Save client message" : mode === "reply" ? "Generate reply draft" : "Generate follow-up draft"}</button></div>
      </>}
    </div>
    <div className={styles.history}><button className={styles.historyToggle} aria-expanded={historyOpen} onClick={() => setHistoryOpen(value => !value)}><History size={15} />Version history <span>{data?.history.entries.length || 0}</span></button>{historyOpen && <div>{data?.history.entries.map((entry, index) => <article key={entry.id}><div><strong>Version {index + 1}</strong><span>{entry.kind} · {new Date(entry.createdAt).toLocaleString()}</span>{entry.kind !== "manual" && !entry.writing && !entry.input && <span>Legacy version · exact input unavailable</span>}</div>{entry.kind !== "manual" && (entry.writing || entry.input) && <button disabled={inputLoading} onClick={() => void viewHistoryInput(entry.id)}>Sent to AI</button>}<button disabled={busy || saving || !!data.active} onClick={() => { if (!dirty || window.confirm("Replace your unsaved editor text with this version?")) { onUse(entry.result, false); onNotice("Previous version loaded into the editor. Review and Save draft to restore it."); } }}>Restore to editor</button></article>)}<p>Restoring loads a version into the editor. Save draft to restore it permanently. Exact input is shown only when it was recorded for that run; legacy snapshots are never reconstructed from current settings.</p></div>}</div>
    {(inputView || inputLoading || inputError) && <section className={styles.promptView} aria-label="Historical exact AI input"><div><h4>Sent to AI · historical version</h4><button onClick={() => { setInputView(undefined); setInputError(""); }}>Close input</button></div>{inputLoading ? <p role="status">Loading recorded input…</p> : inputError ? <p role="alert">{inputError}</p> : inputView && <InputSnapshot input={inputView} onNotice={onNotice} />}</section>}
  </section>;
}
function InputSnapshot({ input, onNotice }: { input: WritingInput; onNotice: (message: string) => void }) {
  const [copyError, setCopyError] = useState("");
  return <div className={styles.inputSnapshot}>
    <div className={styles.inputMetadata}><strong>{stageLabels[input.stage]} · {input.profile}</strong><span>Writing revision {input.configRevision} · {new Date(input.createdAt).toLocaleString()}{input.writer ? ` · ${input.writer === "chatgpt" ? "ChatGPT / Codex" : "Claude"}` : " · writer not recorded"}</span></div>
    <p>The full job description and application instructions are the primary context. This is the exact recorded input in its original order, including any evidence supplied for this run.</p>
    {input.context?.mode === "resumed" ? <p className={styles.contextNotice}>Resumed job session · {input.context.cliContextRetained ? "The AI also retained earlier context from this job’s CLI session. This input is the new payload for this response, not a complete export of that session." : "Earlier job context was supplied for this response."}{input.context.previousInputId ? ` Previous input reference: ${input.context.previousInputId}.` : ""}</p> : input.context?.mode === "fresh" ? <p className={styles.contextNotice}>Fresh session · no earlier CLI session was resumed.</p> : <p className={styles.contextNotice}>Legacy snapshot · session context metadata was not recorded. The captured input below is preserved exactly; additional session context cannot be determined.</p>}
    <pre tabIndex={0} aria-label="Exact input sent to AI">{input.prompt}</pre>
    <div className={styles.messageActions}><button onClick={() => void navigator.clipboard.writeText(input.prompt).then(() => { setCopyError(""); onNotice("Exact input copied."); }).catch(() => setCopyError("Clipboard unavailable. Select and copy the recorded input."))}>Copy exact input</button><span>{input.prompt.length.toLocaleString()} characters · {input.skillIds.length} recorded skills</span></div>
    {!!input.sources.length && <details><summary>Recorded sources · {input.sources.length}</summary><ul>{input.sources.map((source, index) => <li key={`${source}/${index}`}>{source}</li>)}</ul></details>}
    {copyError && <p role="alert">{copyError}</p>}
  </div>;
}
function ThreadMessage({ message, disabled, onDirty, onView, onSave, onNotice }: { message: JobMessage; disabled: boolean; onDirty: (id: string, value: boolean) => void; onView: () => Promise<WritingInput>; onSave: (content: string) => Promise<void>; onNotice: (message: string) => void }) {
  const [editing, setEditing] = useState(false), [text, setText] = useState(message.content), [saving, setSaving] = useState(false), [error, setError] = useState("");
  const [input, setInput] = useState<WritingInput>(), [loadingInput, setLoadingInput] = useState(false), [inputError, setInputError] = useState("");
  const inputLocked = useRef(false);
  const assistant = message.role === "assistant";
  const proposal = assistant && ["proposal", "revision"].includes(message.stage) ? parseProposalResult(message.content) : undefined;
  const editable = assistant && ["reply", "followup"].includes(message.stage);
  const fullJob = message.role === "user" && message.stage === "proposal";
  const hasInput = !!message.writing || !!message.versionId;
  useEffect(() => { onDirty(message.id, editing && text !== message.content); return () => onDirty(message.id, false); }, [message.id, message.content, editing, text, onDirty]);
  async function loadInput() {
    if (inputLocked.current || input) return;
    inputLocked.current = true; setLoadingInput(true); setInputError("");
    try { setInput(await onView()); }
    catch (error) { setInputError(error instanceof Error ? error.message : "Could not load the exact input. The saved response is unchanged."); }
    finally { inputLocked.current = false; setLoadingInput(false); }
  }
  return <article className={assistant ? styles.assistantMessage : styles.userMessage} data-full-job={fullJob}>
    <span>{fullJob ? "Full job brief · saved context" : message.role === "client" ? "Client · pasted by you" : assistant ? "Received from AI · draft only" : "You · instructions"} · {stageLabels[message.stage]} · {new Date(message.createdAt).toLocaleString()}</span>
    {assistant && (hasInput ? <details className={styles.sentInput} onToggle={event => { if (event.currentTarget.open && !input && !inputError) void loadInput(); }}><summary>Sent to AI{message.writing ? ` · writing revision ${message.writing.configRevision}` : " · recorded input"}</summary>{loadingInput ? <p role="status"><LoaderCircle size={13} className={styles.spin} />Loading exact input…</p> : inputError ? <div className={styles.error} role="alert">{inputError}<p>Legacy inputs cannot be reconstructed from current settings.</p><button onClick={() => void loadInput()}>Retry recorded input</button></div> : input && <InputSnapshot input={input} onNotice={onNotice} />}</details> : <p className={styles.legacyInput}>Sent to AI · unavailable for this legacy response. No exact input was recorded; it will not be reconstructed.</p>)}
    {fullJob ? <details className={styles.fullJob} open><summary>Full job description & application context</summary><p>{message.content}</p></details> : editing ? <textarea aria-label="Edit message draft" value={text} maxLength={20000} disabled={saving} onChange={event => setText(event.target.value)} /> : proposal ? <div className={styles.received}><section><h5>Client-facing proposal</h5><p>{proposal.proposal || "No cover letter supplied. Review internal research before proceeding."}</p></section>{proposal.screeningAnswers && <section><h5>Screening answers · review before sharing</h5><p>{proposal.screeningAnswers}</p></section>}{proposal.researchNotes && <details className={styles.internalNotes}><summary>Internal research · not client-facing</summary><p>{proposal.researchNotes}</p></details>}<details className={styles.originalResponse}><summary>Original saved response</summary><p>{message.content}</p></details></div> : <div className={assistant ? styles.received : undefined}>{assistant && <h5>Client-facing message draft</h5>}{message.content.length > 1200 ? <details><summary>Read full {message.role === "client" ? "client message" : "message"}</summary><p>{message.content}</p></details> : <p>{message.content}</p>}</div>}
    {message.notes && <details className={styles.internalNotes}><summary>Internal notes · not client-facing</summary><p>{message.notes}</p></details>}
    <div className={styles.messageActions}>{assistant && !editing && <button onClick={() => void navigator.clipboard.writeText(proposal ? proposal.proposal : message.content).then(() => onNotice("Client-facing draft copied. Nothing was sent.")).catch(() => setError("Clipboard unavailable."))}>Copy client-facing draft</button>}{editable && !editing && <button disabled={disabled} onClick={() => { setText(message.content); setEditing(true); }}>Edit draft</button>}{editing && <><button disabled={disabled || saving || !text.trim()} onClick={async () => { setSaving(true); setError(""); try { await onSave(text); setEditing(false); onNotice("Message draft saved. Nothing was sent."); } catch (error) { setError(error instanceof Error ? error.message : "Could not save message draft."); } finally { setSaving(false); } }}>Save message draft</button><button disabled={saving} onClick={() => setEditing(false)}>Cancel edit</button></>}</div>
    {!!message.edits?.length && <details><summary>Previous message text · {message.edits.length} saved edits</summary>{message.edits.map((edit, index) => <div key={`${edit.createdAt}/${index}`}><span>{new Date(edit.createdAt).toLocaleString()}</span><p>{edit.content}</p></div>)}</details>}
    {error && <p role="alert">{error}</p>}
  </article>;
}
