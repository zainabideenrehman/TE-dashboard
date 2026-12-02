"use client";
import { useCallback, useEffect, useState } from "react";
import { Archive, Check, LoaderCircle, Save, ShieldCheck } from "lucide-react";
import { stageLabels, writingStages, type WritingConfig } from "@/lib/writing-config";
import type { ProposalProfile } from "@/lib/proposal-workflow";
import { ProjectSummaryEditor } from "./project-summary-editor";
import styles from "./writing-settings.module.css";

type Snapshot = { config: WritingConfig; revisions: { revision: number; updatedAt: string }[]; guardrails: string };
async function request(url: string, init?: RequestInit): Promise<Snapshot> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const body = await response.json();
  if (!response.ok) throw Error(body.error || "Could not update writing settings.");
  return body;
}
export function WritingSettings({ onUnsavedChange }: { onUnsavedChange?: (dirty: boolean) => void }) {
  const [saved, setSaved] = useState<Snapshot>(), [config, setConfig] = useState<WritingConfig>();
  const [profile, setProfile] = useState<ProposalProfile>("ZAIN");
  const [summaryDirty, setSummaryDirty] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const settingsDirty = !!saved && !!config && JSON.stringify(saved.config) !== JSON.stringify(config);
  const dirty = settingsDirty || summaryDirty;
  const onSummaryDirty = useCallback((value: boolean) => setSummaryDirty(value), []);
  async function load() {
    setBusy(true); setError("");
    try { const data = await request("/api/integrations/writing"); setSaved(data); setConfig(structuredClone(data.config)); }
    catch (error) { setError(error instanceof Error ? error.message : "Could not load settings."); }
    finally { setBusy(false); }
  }
  useEffect(() => { void load(); }, []);
  useEffect(() => { onUnsavedChange?.(dirty); return () => onUnsavedChange?.(false); }, [dirty, onUnsavedChange]);
  useEffect(() => {
    const leave = (event: BeforeUnloadEvent) => { if (dirty) { event.preventDefault(); event.returnValue = ""; } };
    const navigate = (event: MouseEvent) => {
      if (!dirty || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (anchor && anchor.target !== "_blank" && !anchor.hasAttribute("download") && !window.confirm("Discard your unsaved writing settings or project summary edits and leave this page?")) { event.preventDefault(); event.stopPropagation(); }
    };
    window.addEventListener("beforeunload", leave); window.document.addEventListener("click", navigate, true);
    return () => { window.removeEventListener("beforeunload", leave); window.document.removeEventListener("click", navigate, true); };
  }, [dirty]);
  async function save() {
    if (!config || !saved || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const data = await request("/api/integrations/writing", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ config: { ...config, proposalPolicy: "focused-v1" }, baseRevision: saved.config.revision }) });
      setSaved(data); setConfig(structuredClone(data.config)); setNotice(`Writing revision ${data.config.revision} saved. Future proposals use it. Existing proposals and exact input snapshots are unchanged.`);
    } catch (error) { setError(error instanceof Error ? error.message : "Could not save writing settings."); }
    finally { setBusy(false); }
  }
  async function restore(revision: number) {
    if (settingsDirty && !window.confirm("Replace your unsaved writing settings with this historical configuration? Project summary edits are kept separately.")) return;
    setBusy(true); setError("");
    try { const data = await request(`/api/integrations/writing?revision=${revision}`); setConfig({ ...data.config, proposalPolicy: "focused-v1" }); setNotice(`Revision ${revision} loaded into the editor. Save to publish it as a new revision. Archived documents remain excluded from initial proposals and revisions.`); }
    catch (error) { setError(error instanceof Error ? error.message : "Could not open revision."); }
    finally { setBusy(false); }
  }
  const updateProfile = (change: Partial<WritingConfig["profiles"]["ZAIN"]>) => setConfig(current => current && ({ ...current, profiles: { ...current.profiles, [profile]: { ...current.profiles[profile], ...change } } }));
  return <section className={styles.workspace} aria-label="Proposal writing settings">
    <header className={styles.header}><div><p>PROPOSAL SETTINGS</p><h2>How your proposals are written</h2><span>Start with shared guidance, add optional profile details, and review reusable project summaries. Opening this page does not call an AI model.</span></div><button className={styles.primary} disabled={!settingsDirty || busy} onClick={() => void save()}>{busy ? <LoaderCircle size={16} /> : <Save size={16} />}Save writing settings</button></header>
    {error && <div role="alert" className={styles.error}>{error}<button disabled={busy} onClick={() => { if (!settingsDirty || window.confirm("Discard unsaved writing settings and reload the published revision?")) void load(); }}>Reload published settings</button></div>}
    {notice && <p role="status" className={styles.notice}><Check size={15} />{notice}</p>}
    {!config ? <p role="status">{busy ? "Opening writing instructions…" : "Writing settings could not be loaded. Use Reload to try again."}</p> : <>
      <div className={styles.status}><span>{settingsDirty ? "Unsaved writing settings" : `Published writing revision ${saved?.config.revision}`} · {new Date(saved?.config.updatedAt || config.updatedAt).toLocaleString()}{summaryDirty ? " · Project summary has unsaved edits" : ""}</span><label>Restore into editor<select aria-label="Writing configuration revision" value="" disabled={busy} onChange={event => void restore(Number(event.target.value))}><option value="">Choose a saved revision</option>{[...(saved?.revisions || [])].reverse().map(item => <option key={item.revision} value={item.revision}>Revision {item.revision} · {new Date(item.updatedAt).toLocaleString()}</option>)}</select></label></div>
      <section className={styles.panel}><h3><span className={styles.step}>1</span>Shared proposal writing guidance</h3><p>Used for initial proposals and revisions alongside the full job description and selected project summaries. Keep client-facing writing separate from internal research.</p><label>Shared guidance<textarea className={styles.prompt} value={config.commonPrompt} maxLength={30000} disabled={busy} onChange={event => setConfig({ ...config, commonPrompt: event.target.value })} /></label></section>
      <section className={styles.panel}><div className={styles.row}><h3><span className={styles.step}>2</span>Optional profile details</h3><div className={styles.profiles} role="group" aria-label="Proposal profile">{(["ZAIN", "HASSAN"] as const).map(name => <button key={name} aria-pressed={profile === name} onClick={() => setProfile(name)}>{name}</button>)}</div></div>
        <p>Leave approved facts empty to make no personal experience claims. Project evidence can still describe documented agency work.</p>
        <label>Approved facts for {profile} · optional<textarea value={config.profiles[profile].bio} maxLength={20000} disabled={busy} onChange={event => updateProfile({ bio: event.target.value })} placeholder="Only verified facts approved for this person, such as their role, experience or public profile links." /></label>
        <label>Extra proposal instructions for {profile} · optional<textarea value={config.profiles[profile].prompts.proposal} maxLength={20000} disabled={busy} onChange={event => updateProfile({ prompts: { ...config.profiles[profile].prompts, proposal: event.target.value } })} placeholder="Any profile-specific instructions beyond the shared guidance." /></label>
        <div className={styles.limits}><label>Voice<select value={config.profiles[profile].voice || "direct"} disabled={busy} onChange={event => updateProfile({ voice: event.target.value as "direct" | "consultative" | "technical" })}><option value="direct">Direct</option><option value="consultative">Consultative</option><option value="technical">Technical</option></select></label><label>Standard proposal word limit<input type="number" min={25} max={1000} step={1} value={config.profiles[profile].wordLimit} disabled={busy} onChange={event => updateProfile({ wordLimit: Number(event.target.value) })} /></label><label>Fixed-budget under $1,000 word limit<input type="number" min={25} max={1000} step={1} value={config.profiles[profile].smallBudgetWordLimit} disabled={busy} onChange={event => updateProfile({ smallBudgetWordLimit: Number(event.target.value) })} /></label></div><p>Word limits are ceilings, not required lengths. They apply to the cover letter; screening answers and internal research are separate.</p>
      </section>
      <section className={styles.panel}><h3><span className={styles.step}>3</span>Project summary library</h3><p>Review concise project evidence once, then select it for relevant jobs. Summaries save separately from writing settings. Source Sheets and Drive documents stay read-only.</p><ProjectSummaryEditor onUnsavedChange={onSummaryDirty} /></section>
      <details className={`${styles.panel} ${styles.archive}`}><summary><Archive size={16} /><strong>Archive · later-stage prompts and legacy documents</strong><span>Not sent to initial proposals</span></summary><p>Archived documents and later-stage prompts are not sent to initial proposals or proposal revisions. Saved content is preserved here for reference. Reply and follow-up prompts may still be used for those later conversation actions. This archive is read-only; viewing it does not modify a source repository.</p>
        <div className={styles.archiveGrid}>{(["ZAIN", "HASSAN"] as const).map(name => <details key={name}><summary>{name} · later-stage prompts</summary>{writingStages.filter(stage => stage !== "proposal").map(stage => <label key={stage}>{stageLabels[stage]}<textarea readOnly value={config.profiles[name].prompts[stage]} /></label>)}</details>)}</div>
        {config.documents.length ? <div className={styles.archiveDocuments}>{config.documents.map(document => <details key={document.id}><summary>{document.name}<span>{document.profiles.join(" / ")} · {document.stages.map(stage => stageLabels[stage]).join(", ")}</span></summary>{document.sourcePath && <p>Imported identifier: {document.sourcePath}. The saved copy does not edit the source repository.</p>}<textarea aria-label={`Archived document: ${document.name}`} className={styles.documentText} readOnly value={document.content} /></details>)}</div> : <p>No legacy documents in this revision. Earlier saved revisions remain available above.</p>}
      </details>
      <details className={styles.panel}><summary><ShieldCheck size={16} />Fixed safety boundaries</summary><p>{saved?.guardrails}</p><p>Each new AI response records the exact input sent for that run. Open “Sent to AI” on the response in the job conversation to inspect it. Historical snapshots stay unchanged.</p></details>
    </>}
  </section>;
}
