"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import Image from "next/image";
import { ChevronDown, Check, FileText, FolderOpen, LoaderCircle, RefreshCw, X } from "lucide-react";
import type { Employee } from "@/lib/domain";
import { driveMediaTarget, employeeMediaUrl, emptyEmployeeMediaConfig, type EmployeeMediaConfig, type EmployeeMediaFile, type EmployeeMediaMatch } from "@/lib/employee-media";
import styles from "./employee-media.module.css";

type Manifest = { revision: number; checkedAt: number; configured: boolean; sharedPdf: boolean; matches: Array<{ employeeId: string; photo: string; CV: string; Performance: string }> };
type Inspection = { config: EmployeeMediaConfig; matches: EmployeeMediaMatch[]; photos: { name: string; files: EmployeeMediaFile[] }; documents: { name: string; files: EmployeeMediaFile[] }; previewHash: string; readOnly?: boolean };
type MediaContext = { manifest?: Manifest; inspection?: Inspection; error: string; loading: boolean; reload: () => void };
const Context = createContext<MediaContext>({ error: "", loading: false, reload() {} });
async function request(body?: unknown, signal?: AbortSignal, refresh = false) {
  const response = await fetch(`/api/people/media${refresh ? "?refresh=1" : ""}`, { cache: "no-store", signal, ...(body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || "Employee photos could not be loaded.");
  return result;
}

export function EmployeeMediaProvider({ enabled, sourceVersion, children }: { enabled: boolean; sourceVersion: string; children: ReactNode }) {
  const [state, setState] = useState<Omit<MediaContext, "reload">>({ loading: false, error: "" });
  const [refresh, setRefresh] = useState(0);
  const reload = useCallback(() => setRefresh(value => value + 1), []);
  useEffect(() => {
    if (!enabled) { setState({ loading: false, error: "" }); return; }
    const controller = new AbortController();
    setState({ loading: true, error: "" });
    void request(undefined, controller.signal, refresh > 0).then(body => { if (!controller.signal.aborted) setState({ loading: false, error: body.error || "", manifest: { revision: body.revision, checkedAt: Date.now(), configured: body.configured, sharedPdf: body.sharedPdf, matches: body.matches.map((row: EmployeeMediaMatch | Manifest["matches"][number]) => ({ employeeId: row.employeeId, photo: typeof row.photo === "string" ? row.photo : row.photo.status, CV: typeof row.CV === "string" ? row.CV : row.CV.status, Performance: typeof row.Performance === "string" ? row.Performance : row.Performance.status })) }, inspection: body.config ? body : undefined }); }).catch(error => { if (!controller.signal.aborted) setState({ loading: false, error: error.message }); });
    return () => controller.abort();
  }, [enabled, sourceVersion, refresh]);
  return <Context.Provider value={{ ...state, reload }}>{children}</Context.Provider>;
}

export function EmployeeAvatar({ employee, size = 40 }: { employee: Pick<Employee, "employeeId" | "name">; size?: number }) {
  const { manifest } = useContext(Context);
  const [failed, setFailed] = useState("");
  const matched = manifest?.matches.find(row => row.employeeId === employee.employeeId)?.photo === "matched";
  const url = matched ? `${employeeMediaUrl(employee.employeeId)}&revision=${manifest?.revision || 0}&checked=${manifest?.checkedAt || 0}` : "";
  const initials = employee.name.trim().split(/\s+/).slice(0, 2).map(name => name[0]).join("").toUpperCase();
  return <span aria-hidden="true" className={styles.avatar} style={{ width: size, height: size, fontSize: Math.max(10, size * .3) }}>
    {url && failed !== url ? <Image src={url} alt="" width={size} height={size} unoptimized onError={() => setFailed(url)} /> : initials}
  </span>;
}

export function EmployeeIdentity({ employee, size = 32 }: { employee: Employee; size?: number }) {
  return <span className={styles.identity}><EmployeeAvatar employee={employee} size={size} /><span className={employee.employmentStatus === "Left" ? styles.leftName : undefined}>{employee.name}</span></span>;
}

export function EmployeePicker({ people, value, onChange }: { people: Employee[]; value: string; onChange: (id: string) => void }) {
  const details = useRef<HTMLDetailsElement>(null);
  const selected = people.find(person => person.employeeId === value);
  useEffect(() => {
    const close = (event: PointerEvent) => { if (!details.current?.contains(event.target as Node) && details.current) details.current.open = false; };
    document.addEventListener("pointerdown", close); return () => document.removeEventListener("pointerdown", close);
  }, []);
  function choose(id: string) { onChange(id); if (details.current) details.current.open = false; }
  return <div className={styles.picker}><span>Employee</span><details ref={details} onKeyDown={event => { if (event.key === "Escape" && details.current) details.current.open = false; }}><summary aria-label={`Employee: ${selected?.name || "All employees"}`}>{selected ? <EmployeeIdentity employee={selected} size={26} /> : "All employees"}<ChevronDown size={14} /></summary><div className={styles.pickerMenu}><button type="button" aria-pressed={value === "All"} onClick={() => choose("All")}>All employees{value === "All" && <Check size={14} />}</button>{people.map(person => <button type="button" key={person.employeeId} aria-pressed={value === person.employeeId} onClick={() => choose(person.employeeId)}><EmployeeIdentity employee={person} size={30} />{value === person.employeeId && <Check size={14} />}</button>)}</div></details></div>;
}

export function EmployeeDocuments({ employee }: { employee: Employee }) {
  const row = useContext(Context).manifest?.matches.find(row => row.employeeId === employee.employeeId);
  const kinds = (["CV", "Performance"] as const).filter(kind => row?.[kind] === "matched");
  return kinds.length ? <div className={styles.documents}>{kinds.map(kind => <a key={kind} href={employeeMediaUrl(employee.employeeId, kind)} target="_blank" rel="noopener noreferrer"><FileText size={16} />Open latest {kind === "CV" ? "CV" : "performance PDF"}</a>)}</div> : null;
}

export function EmployeeMediaToolbar({ canManage = false }: { canManage?: boolean }) {
  const context = useContext(Context), [open, setOpen] = useState(false);
  const matched = context.manifest?.matches.filter(row => row.photo === "matched").length || 0;
  return <div className={styles.toolbar}>
    <div>{context.loading ? <span><LoaderCircle size={14} className={styles.spin} />Loading employee photos…</span> : context.error ? <span role="status">Photos unavailable. {context.error}</span> : context.manifest?.configured ? <span>{matched} employee photos connected from Drive</span> : <span>Employee photos appear here when the shared Drive folder is connected.</span>}
      {context.manifest?.sharedPdf && <a href="/api/people/media?sharedPdf=1" target="_blank" rel="noopener noreferrer"><FileText size={15} />Open latest PDF</a>}</div>
    <div><button type="button" onClick={context.reload} disabled={context.loading} aria-label="Refresh employee photos"><RefreshCw size={15} /></button>{canManage && <button type="button" onClick={() => setOpen(true)}><FolderOpen size={15} />Photos & documents</button>}</div>
    {open && <EmployeeMediaSettings initial={context.inspection} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); context.reload(); }} />}
  </div>;
}

function EmployeeMediaSettings({ initial, onClose, onSaved }: { initial?: Inspection; onClose: () => void; onSaved: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [config, setConfig] = useState(initial?.config || emptyEmployeeMediaConfig());
  const [folder, setFolder] = useState(config.folderId), [documents, setDocuments] = useState(config.documentFolderId), [pdf, setPdf] = useState(config.sharedPdfId);
  const [view, setView] = useState<Inspection | undefined>(initial), [preview, setPreview] = useState<Inspection>();
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  useEffect(() => { const element = dialog.current; element?.showModal(); return () => element?.close(); }, []);
  function change() { setPreview(undefined); setError(""); }
  async function inspect(save = false) {
    setBusy(true); setError("");
    try {
      const next = { ...config, folderId: driveMediaTarget(folder, "folder"), documentFolderId: driveMediaTarget(documents, "folder"), sharedPdfId: driveMediaTarget(pdf, "file") };
      const result = await request({ action: save ? "save" : "inspect", config: next, baseRevision: config.revision, previewHash: preview?.previewHash });
      setConfig(result.config); setView(result); setPreview(save ? undefined : result);
      if (save) onSaved();
    } catch (error) { setError(error instanceof Error ? error.message : "Could not inspect employee media."); }
    finally { setBusy(false); }
  }
  const photoFiles = view?.photos.files.filter(file => file.mimeType.startsWith("image/")) || [];
  const pdfFiles = view?.documents.files.filter(file => file.mimeType === "application/pdf") || [];
  return <dialog ref={dialog} className={styles.dialog} aria-labelledby="employee-media-title" aria-describedby="employee-media-description" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className={styles.dialogHeading}><div><h2 id="employee-media-title">Employee photos & documents</h2><p id="employee-media-description">Connect the shared Drive folder, review the employee matches, then save. Source files stay in Drive.</p></div><button type="button" aria-label="Close employee media settings" disabled={busy} onClick={onClose}><X size={20} /></button></div>
    <div className={styles.settingsBody}>
      <div className={styles.fields}><label>Photo folder<input value={folder} disabled={busy} onChange={event => { setFolder(event.target.value); change(); }} placeholder="Google Drive folder URL or ID" /></label><label>CV / document folder (optional)<input value={documents} disabled={busy} onChange={event => { setDocuments(event.target.value); change(); }} placeholder="Uses the photo folder when blank" /></label><label>Shared PDF (optional)<input value={pdf} disabled={busy} onChange={event => { setPdf(event.target.value); change(); }} placeholder="Google Drive PDF URL or ID" /></label></div>
      <p className={styles.help}>Photos match the exact filename recorded in the Sheet, then an exact employee ID or full-name filename. Duplicate or missing matches need review. PDFs open directly from the latest Drive content.</p>
      {Object.keys(config.overrides).length > 0 && <button type="button" disabled={busy} className={styles.help} onClick={() => { setConfig({ ...config, overrides: {} }); change(); }}>Reset manual file choices before inspecting again</button>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {view?.matches && <div className={styles.matchTable}><table><thead><tr><th>Employee</th><th>Photo</th><th>CV / résumé</th></tr></thead><tbody>{view.matches.map(row => <tr key={row.employeeId}><td><strong>{row.name}</strong><small>{row.employeeId}</small></td>{(["photo", "CV"] as const).map(kind => <td key={kind}><span data-status={row[kind].status}>{row[kind].status === "matched" ? row[kind].fileName : row[kind].status === "ambiguous" ? "Needs review" : "No matching file"}</span><select aria-label={`${row.name} ${kind === "photo" ? "photo" : "CV"} file`} disabled={busy} value={config.overrides[row.employeeId]?.[kind] ?? "automatic"} onChange={event => {
          const overrides = structuredClone(config.overrides), choices = { ...overrides[row.employeeId] };
          if (event.target.value === "automatic") delete choices[kind]; else choices[kind] = event.target.value;
          if (Object.keys(choices).length) overrides[row.employeeId] = choices; else delete overrides[row.employeeId];
          setConfig({ ...config, overrides }); change();
        }}><option value="automatic">Match automatically</option><option value="">No file / hide</option>{(kind === "photo" ? photoFiles : pdfFiles).map(file => <option key={file.id} value={file.id}>{file.name}</option>)}</select></td>)}</tr>)}</tbody></table></div>}
      {preview && <p role="status" className={styles.previewNotice}>Preview ready: {preview.matches.filter(row => row.photo.status === "matched").length} photos matched. Save to publish these sources and choices.</p>}
    </div>
    <div className={styles.settingsActions}><button type="button" disabled={busy} onClick={onClose}>Cancel</button><button type="button" disabled={busy} onClick={() => void inspect()}>{busy ? "Working…" : "Inspect & preview"}</button><button type="button" disabled={busy || !preview || view?.readOnly} onClick={() => void inspect(true)}>Save connection & matches</button></div>
  </dialog>;
}
