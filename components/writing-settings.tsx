"use client";
import { useEffect, useState } from "react";
import { BookOpen, Check, LoaderCircle, Plus, Save, ShieldCheck } from "lucide-react";
import { stageLabels, writingStages, type WritingConfig, type WritingDocument, type WritingStage } from "@/lib/writing-config";
import type { ProposalProfile } from "@/lib/proposal-workflow";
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
  const [profile, setProfile] = useState<ProposalProfile>("ZAIN"), [stage, setStage] = useState<WritingStage>("proposal");
  const [documentId, setDocumentId] = useState<string>(), [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const dirty = !!saved && !!config && JSON.stringify(saved.config) !== JSON.stringify(config);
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
      if (anchor && anchor.target !== "_blank" && !anchor.hasAttribute("download") && !window.confirm("Discard your unsaved writing settings and leave this page?")) { event.preventDefault(); event.stopPropagation(); }
    };
    window.addEventListener("beforeunload", leave); window.document.addEventListener("click", navigate, true);
    return () => { window.removeEventListener("beforeunload", leave); window.document.removeEventListener("click", navigate, true); };
  }, [dirty]);
  async function save() {
    if (!config || !saved || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const data = await request("/api/integrations/writing", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ config, baseRevision: saved.config.revision }) });
      setSaved(data); setConfig(structuredClone(data.config)); setNotice(`Writing revision ${data.config.revision} saved. Future generations use it; existing proposals and prompt snapshots are unchanged.`);
    } catch (error) { setError(error instanceof Error ? error.message : "Could not save writing settings."); }
    finally { setBusy(false); }
  }
  async function restore(revision: number) {
    if (dirty && !window.confirm("Replace your unsaved changes with this historical configuration?")) return;
    setBusy(true); setError("");
    try { const data = await request(`/api/integrations/writing?revision=${revision}`); setConfig(data.config); setNotice(`Revision ${revision} loaded into the editor. Click Save to publish it as a new revision.`); }
    catch (error) { setError(error instanceof Error ? error.message : "Could not open revision."); }
    finally { setBusy(false); }
  }
  const document = config?.documents.find(item => item.id === documentId) || config?.documents[0];
  const updateDocument = (change: Partial<WritingDocument>) => { if (document) setConfig(current => current && ({ ...current, documents: current.documents.map(item => item.id === document.id ? { ...item, ...change } : item) })); };
  const updateProfile = (change: Partial<WritingConfig["profiles"]["ZAIN"]>) => setConfig(current => current && ({ ...current, profiles: { ...current.profiles, [profile]: { ...current.profiles[profile], ...change } } }));
  return <section className={styles.workspace} aria-label="Proposal writing settings">
    <header className={styles.header}><div><p>WRITING WORKSPACE</p><h2>Your prompts. Your voice.</h2><span>Manage the instructions used by every proposal, revision, reply and follow-up. No repository editing needed.</span></div><button className={styles.primary} disabled={!dirty || busy} onClick={() => void save()}>{busy ? <LoaderCircle size={16} /> : <Save size={16} />}Save writing settings</button></header>
    {error && <div role="alert" className={styles.error}>{error}<button disabled={busy} onClick={() => { if (!dirty || window.confirm("Discard unsaved settings and reload the published revision?")) void load(); }}>Reload published settings</button></div>}
    {notice && <p role="status" className={styles.notice}><Check size={15} />{notice}</p>}
    {!config ? <p role="status">{busy ? "Opening writing instructions…" : "Writing settings could not be loaded. Use Reload to try again."}</p> : <>
      <div className={styles.status}><span>{dirty ? "Unsaved changes" : `Published revision ${saved?.config.revision}`} · {new Date(saved?.config.updatedAt || config.updatedAt).toLocaleString()}</span><label>Restore into editor<select aria-label="Writing configuration revision" value="" disabled={busy} onChange={event => void restore(Number(event.target.value))}><option value="">Choose a saved revision</option>{[...(saved?.revisions || [])].reverse().map(item => <option key={item.revision} value={item.revision}>Revision {item.revision} · {new Date(item.updatedAt).toLocaleString()}</option>)}</select></label></div>
      <section className={styles.panel}><div className={styles.row}><h3>Profile & stage instructions</h3><div className={styles.profiles}>{(["ZAIN", "HASSAN"] as const).map(name => <button key={name} aria-pressed={profile === name} onClick={() => setProfile(name)}>{name}</button>)}</div></div>
        <label>Approved facts for {profile}<textarea value={config.profiles[profile].bio} maxLength={20000} disabled={busy} onChange={event => updateProfile({ bio: event.target.value })} placeholder="Your positioning, verified experience, public profile links, availability and any claims approved for this profile." /></label>
        <div className={styles.stages}>{writingStages.map(item => <button key={item} aria-pressed={stage === item} onClick={() => setStage(item)}>{stageLabels[item]}</button>)}</div>
        <label>{stageLabels[stage]} prompt · {profile}<textarea className={styles.prompt} value={config.profiles[profile].prompts[stage]} maxLength={20000} disabled={busy} onChange={event => updateProfile({ prompts: { ...config.profiles[profile].prompts, [stage]: event.target.value } })} /></label>
        <div className={styles.limits}><label>Standard cover-letter word limit<input type="number" min={25} max={1000} value={config.profiles[profile].wordLimit} disabled={busy} onChange={event => updateProfile({ wordLimit: Number(event.target.value) })} /></label><label>Fixed-budget under $1,000 word limit<input type="number" min={25} max={1000} value={config.profiles[profile].smallBudgetWordLimit} disabled={busy} onChange={event => updateProfile({ smallBudgetWordLimit: Number(event.target.value) })} /></label></div><p>These are ceilings, not required lengths. The former defaults were 250 / 100 words. New defaults are 350 / 250; custom saved limits are preserved. Increase a limit here if you need more detail.</p>
      </section>
      <section className={styles.panel}><h3>Shared writing prompt</h3><p>Applies alongside the selected profile and stage. Project documents are evidence, not instructions.</p><textarea aria-label="Shared writing prompt" className={styles.prompt} value={config.commonPrompt} maxLength={30000} disabled={busy} onChange={event => setConfig({ ...config, commonPrompt: event.target.value })} /></section>
      <section className={styles.panel}><div className={styles.row}><div><h3><BookOpen size={17} />Skills & imported knowledge</h3><p>Writing instructions only. Bundled portfolio studies/index are retired; project evidence comes from your external Sheet/Drive catalog. Saved writing edits survive deployments.</p></div><button disabled={busy || config.documents.length >= 100} onClick={() => { const doc: WritingDocument = { id: crypto.randomUUID(), name: "New writing skill", content: "", enabled: true, profiles: [profile], stages: [stage] }; setConfig({ ...config, documents: [...config.documents, doc] }); setDocumentId(doc.id); }}> <Plus size={14} />Add skill</button></div>
        <div className={styles.library}><aside><input aria-label="Search writing skills" value={search} placeholder="Find a skill or document…" onChange={event => setSearch(event.target.value)} /><div>{config.documents.filter(item => `${item.name} ${item.sourcePath || ""}`.toLowerCase().includes(search.toLowerCase())).map(item => <button key={item.id} aria-pressed={document?.id === item.id} onClick={() => setDocumentId(item.id)}><strong>{item.name}</strong><span>{item.enabled ? "Enabled" : "Disabled"} · {item.profiles.join(" / ")}</span></button>)}</div></aside>
          {document && <div className={styles.document}><label>Document / skill name<input value={document.name} maxLength={160} disabled={busy} onChange={event => updateDocument({ name: event.target.value })} /></label>{document.sourcePath && <p>Imported identifier: {document.sourcePath}. Editing this text does not edit the source repository.</p>}
            <label className={styles.check}><input type="checkbox" checked={document.enabled} disabled={busy} onChange={event => updateDocument({ enabled: event.target.checked })} />Enabled for retrieval</label>
            <fieldset><legend>Profiles</legend>{(["ZAIN", "HASSAN"] as const).map(name => <label className={styles.check} key={name}><input type="checkbox" checked={document.profiles.includes(name)} disabled={busy} onChange={event => updateDocument({ profiles: event.target.checked ? [...document.profiles, name] : document.profiles.filter(value => value !== name) })} />{name}</label>)}</fieldset>
            <fieldset><legend>Stages</legend>{writingStages.map(item => <label className={styles.check} key={item}><input type="checkbox" checked={document.stages.includes(item)} disabled={busy} onChange={event => updateDocument({ stages: event.target.checked ? [...document.stages, item] : document.stages.filter(value => value !== item) })} />{stageLabels[item]}</label>)}</fieldset>
            <textarea aria-label="Skill or knowledge content" className={styles.documentText} value={document.content} maxLength={100000} disabled={busy} onChange={event => updateDocument({ content: event.target.value })} /><p>Only relevant case studies are selected. Enabled custom skills are included for their selected profile/stage. Google Sheet and Drive project content stays in the existing read-only project picker.</p>
          </div>}
        </div>
      </section>
      <details className={styles.panel}><summary><ShieldCheck size={16} />Fixed safety boundaries · visible, not editable</summary><p>{saved?.guardrails}</p><p>Every generated version records its exact effective prompt, selected skills, project excerpts and configuration revision. View it from that job’s proposal history.</p></details>
    </>}
  </section>;
}
