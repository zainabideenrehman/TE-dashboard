"use client";
import { useEffect, useRef, useState } from "react";
import type { UpworkKnowledgeRecord } from "@/lib/domain";
import type { ProposalProfile } from "@/lib/proposal-workflow";
import type { ProjectSelection } from "@/lib/project-catalog";
import type { WritingInput } from "@/lib/writing-config";
import type { ProposalEvidence } from "@/lib/proposal-knowledge";
import { intakeFromFields, type JobIntake } from "@/lib/proposal-intake";
import styles from "./proposal-input.module.css";
type Preview = { input: WritingInput; evidence: ProposalEvidence; skills: { id: string; name: string }[]; ready: boolean; wordLimit: number; bytes: number };
async function request(url: string, init?: RequestInit) {
  const response = await fetch(url, { cache: "no-store", ...init }), body = await response.json();
  if (!response.ok) throw Error(body.error || "Could not load job input.");
  return body;
}
export function ProposalInput({ record, profile, selection, disabled, onDirty, onReady }: { record: UpworkKnowledgeRecord; profile: ProposalProfile; selection: ProjectSelection; disabled?: boolean; onDirty: (value: boolean) => void; onReady?: (ready: boolean) => void }) {
  const initialRecord = useRef(record);
  const [intake, setIntake] = useState<JobIntake>(() => intakeFromFields(record.fields)), [saved, setSaved] = useState<JobIntake>(() => intakeFromFields(record.fields));
  const [revision, setRevision] = useState(0), [loaded, setLoaded] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const selectionKey = JSON.stringify(selection);
  useEffect(() => { setPreview(undefined); }, [selectionKey]);
  const dirty = JSON.stringify(intake) !== JSON.stringify(saved);
  const params = new URLSearchParams({ recordId: record.recordId, profile }).toString();
  useEffect(() => {
    const controller = new AbortController();
    void request(`/api/integrations/proposal-context?${params}`, { signal: controller.signal }).then(body => {
      const value = body.saved?.intake || intakeFromFields(initialRecord.current.fields);
      setSaved(value); setIntake(value); setRevision(body.saved?.revision || 0); setLoaded(true);
    }).catch(error => { if (!controller.signal.aborted) setError(error.message); });
    return () => controller.abort();
  }, [params]);
  useEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty, onDirty]);
  useEffect(() => { onReady?.(loaded && !!saved.description.trim()); return () => onReady?.(false); }, [loaded, saved.description, onReady]);
  function update(change: Partial<JobIntake>) { setIntake(value => ({ ...value, ...change })); setPreview(undefined); setNotice(""); }
  async function save() {
    setBusy(true); setError("");
    try {
      const body = await request("/api/integrations/proposal-context", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "save", recordId: record.recordId, profile, intake, baseRevision: revision }) });
      setIntake(body.saved.intake); setSaved(body.saved.intake); setRevision(body.saved.revision); setPreview(undefined); setNotice("Full listing saved for this job and profile. The source Sheet and existing proposals were not changed.");
    } catch (error) { setError(error instanceof Error ? error.message : "Could not save job input."); }
    finally { setBusy(false); }
  }
  async function inspect() {
    setBusy(true); setError("");
    try { setPreview(await request("/api/integrations/proposal-context", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "preview", record, profile, projectSelection: selection }) })); }
    catch (error) { setError(error instanceof Error ? error.message : "Could not prepare input preview."); }
    finally { setBusy(false); }
  }
  return <details className={styles.input} open>
    <summary>Full listing & AI input <span>{!loaded ? "Loading…" : dirty ? "Unsaved input" : saved.description ? `${saved.description.length.toLocaleString()} description characters` : "Full description missing"}</span></summary>
    <div className={styles.body}>
      <p>The writer uses the complete job text below, one shared proposal playbook, optional profile facts and your chosen project summaries. It cannot open Upwork URLs or read your profile. Imported command files are not sent.</p>
      {!saved.description && <p className={styles.warning}>Generation is blocked until the full description is supplied. Title, skill tags and client metrics alone are insufficient.</p>}
      {error && <p role="alert" className={styles.warning}>{error}</p>}{notice && <p role="status">{notice}</p>}
      <label>Full job page / description<textarea aria-label="Full job description" value={intake.description} maxLength={40000} disabled={!loaded || busy || disabled} onChange={event => update({ description: event.target.value })} placeholder="Paste the whole Upwork job page, including scope, deliverables and application instructions. Do not paste only its URL." /></label>
      <label>Screening questions<select value={intake.screeningStatus} disabled={!loaded || busy || disabled} onChange={event => update({ screeningStatus: event.target.value as JobIntake["screeningStatus"], screeningQuestions: event.target.value === "provided" ? intake.screeningQuestions : "" })}><option value="unknown">Not verified yet</option><option value="provided">Questions supplied below</option><option value="none">I verified this listing has no questions</option></select></label>
      {intake.screeningStatus === "provided" && <label>Exact screening questions<textarea aria-label="Exact screening questions" value={intake.screeningQuestions} maxLength={20000} disabled={busy || disabled} onChange={event => update({ screeningQuestions: event.target.value })} /></label>}
      <label>Your context / instructions<textarea aria-label="Job-specific owner context" value={intake.ownerNotes} maxLength={6000} disabled={!loaded || busy || disabled} onChange={event => update({ ownerNotes: event.target.value })} placeholder="For example: emphasize the integration work; do not quote a timeline yet." /></label>
      <div className={styles.actions}><button disabled={!loaded || busy || disabled || (!dirty && revision > 0) || (!dirty && !intake.description)} onClick={() => void save()}>{busy ? "Working…" : "Save full listing"}</button><button disabled={!loaded || busy || disabled || dirty} onClick={() => void inspect()}>Preview initial AI input · no AI call</button><a href="/bd/upwork?view=writing">Edit proposal guidance & project summaries</a></div>
      {dirty && <p>Save this input before generating or previewing. It stays private to this job/profile and does not update Google Sheets.</p>}
      {preview && <section className={styles.preview} aria-label="Preflight AI input preview"><h4>What the writer would receive</h4><p>{preview.ready ? "Description supplied" : "Not ready: missing full description"} · {profile} · writing revision {preview.input.configRevision} · {preview.wordLimit}-word ceiling · {preview.bytes.toLocaleString()} input bytes</p>
        <p>One proposal playbook and optional profile instructions. No archived command files or later-stage skills.</p>
        <p>Selected project summaries: {preview.evidence.studies.map(project => project.project).join("; ") || "No project evidence selected"}. Source documents and audit metadata are retained privately, not pasted into the prompt.</p>
        {!!preview.evidence.warnings.length && <details><summary>Evidence gaps and source warnings</summary><ul>{preview.evidence.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></details>}
        <textarea aria-label="Preview of initial CLI prompt" readOnly value={preview.input.prompt} /><p>This is a preview, not an AI response. Generation uses the then-current saved settings; its actual input is recorded in version history. Revision inputs also include the saved draft and your revision feedback.</p>
      </section>}
    </div>
  </details>;
}
