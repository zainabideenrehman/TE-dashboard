"use client";

import { useId, useMemo, useState } from "react";
import { ArrowUpRight, BookOpen, FolderKanban, Info, LoaderCircle, Search, TriangleAlert, X } from "lucide-react";
import { rankProjects, type ProjectCatalogEntry, type ProjectSelection } from "@/lib/project-catalog";
import styles from "./project-picker.module.css";

export type ProjectPickerProps = {
  entries: ProjectCatalogEntry[];
  selection: ProjectSelection;
  onChange: (selection: ProjectSelection) => void;
  jobText: string;
  disabled?: boolean;
  loading?: boolean;
  error?: string;
};

const MAX_PROJECTS = 3;

function catalogLinks(project: ProjectCatalogEntry) {
  const groups = [
    { label: "Website", urls: project.websiteUrls },
    { label: "Demo", urls: project.demoUrls },
    { label: "Case study", urls: project.caseStudyUrls },
    { label: "Technical case study", urls: project.technicalCaseStudyUrls },
  ];
  let omitted = 0;
  const links = groups.flatMap(({ label, urls }) => {
    const safe = new Set<string>();
    for (const value of urls) {
      try {
        const url = new URL(value.trim());
        if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) {
          omitted++;
          continue;
        }
        safe.add(url.href);
      } catch {
        omitted++;
      }
    }
    return Array.from(safe, (href, index) => ({ href, label: safe.size > 1 ? `${label} ${index + 1}` : label }));
  });
  return { links, omitted };
}

function CatalogProjectCard({ project, reasons, selected, disabled, onToggle }: {
  project: ProjectCatalogEntry;
  reasons?: string[];
  selected?: boolean;
  disabled?: boolean;
  onToggle?: () => void;
}) {
  const id = useId();
  const name = project.name.trim() || "Untitled project";
  const summary = project.summary?.replace(/\s+/g, " ").trim() || "No project summary recorded.";
  const metadata = [
    { label: "Vertical", value: project.vertical },
    { label: "Year", value: project.year },
    { label: "Category", value: project.category },
  ].filter(item => item.value?.trim());
  const { links, omitted } = catalogLinks(project);
  const issues = project.issues.filter(issue => issue.trim());
  if (omitted) issues.push(`${omitted} catalog link${omitted === 1 ? " was" : "s were"} omitted because the URL is invalid, uses an unsupported protocol, or contains sign-in details.`);

  return <article className={styles.project} data-selected={selected || undefined}>
    {onToggle ? <label className={styles.projectChoice}>
      <input type="checkbox" checked={selected} disabled={disabled} onChange={onToggle} aria-describedby={`${id}-summary`} />
      <strong>{name}</strong>
    </label> : <div className={styles.projectHeading}><BookOpen size={14} aria-hidden="true" /><h5>{name}</h5></div>}
    <p className={styles.oneLiner} id={`${id}-summary`} title={summary}>{summary}</p>
    {metadata.length > 0 && <div className={styles.metadata}>{metadata.map(item => <span key={item.label}><span className={styles.srOnly}>{item.label}: </span>{item.value}</span>)}</div>}
    {!!reasons?.length && <p className={styles.reasons}><span className={styles.srOnly}>Match reasons: </span>{reasons.join(" · ")}</p>}
    {links.length > 0 ? <div className={styles.links}>{links.map(link => <a key={`${link.label}-${link.href}`} href={link.href} target="_blank" rel="noopener noreferrer" title={link.href} aria-label={`${name}: ${link.label} (opens in a new tab)`}>{link.label}<ArrowUpRight size={12} aria-hidden="true" /></a>)}</div> : <p className={styles.noLinks}>No usable links recorded.</p>}
    {issues.length > 0 && <ul className={styles.issues} aria-label={`Catalog issues for ${name}`}>{issues.map((issue, index) => <li key={`${index}-${issue}`}><TriangleAlert size={12} aria-hidden="true" /><span>{issue}</span></li>)}</ul>}
  </article>;
}

export function ProjectPicker({ entries, selection, onChange, jobText, disabled = false, loading = false, error }: ProjectPickerProps) {
  const id = useId();
  const [query, setQuery] = useState("");
  const manual = selection.mode === "manual";
  const locked = disabled || loading;
  const selectedIds = Array.from(new Set(selection.projectIds));
  const selectedCount = selectedIds.length;
  const atLimit = selectedCount >= MAX_PROJECTS;
  const suggestions = useMemo(() => jobText.trim() ? rankProjects(jobText, entries).filter(item => item.score > 0).slice(0, 2) : [], [jobText, entries]);
  const visibleEntries = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return entries.filter(project => {
      const text = [project.name, project.category, project.vertical, project.summary].filter(Boolean).join(" ").toLowerCase();
      return terms.every(term => text.includes(term));
    });
  }, [entries, query]);
  const availableIds = new Set(entries.map(project => project.projectId));
  const unavailableIds = selectedIds.filter(projectId => !availableIds.has(projectId));

  function changeMode(mode: ProjectSelection["mode"]) {
    if (locked || mode === selection.mode) return;
    onChange({ mode, projectIds: mode === "manual" ? selectedIds : [] });
  }

  function toggleProject(projectId: string) {
    if (locked || !manual) return;
    if (selectedIds.includes(projectId)) onChange({ mode: "manual", projectIds: selectedIds.filter(value => value !== projectId) });
    else if (!atLimit) onChange({ mode: "manual", projectIds: [...selectedIds, projectId] });
  }

  const selectionHint = selectedCount === 0
    ? "Choose 1–3 projects before creating a proposal."
    : selectedCount > MAX_PROJECTS
      ? "Keep up to 3 projects. Deselect a project to continue."
      : atLimit
        ? "3 project limit reached. Deselect one to choose another."
        : `Choose up to ${MAX_PROJECTS - selectedCount} more. Selected projects stay selected when you search.`;

  return <section className={styles.picker} aria-labelledby={`${id}-title`} aria-busy={loading}>
    <header className={styles.header}>
      <div className={styles.title}><FolderKanban size={16} aria-hidden="true" /><h4 id={`${id}-title`}>Project evidence</h4></div>
      <span className={styles.count} data-limit={manual && atLimit || undefined}>{loading ? "Loading" : manual ? `${selectedCount}/3 selected` : `${suggestions.length}/2 suggested`}</span>
    </header>
    <fieldset className={styles.modes} disabled={locked} aria-describedby={`${id}-info`}>
      <legend className={styles.srOnly}>Project selection mode</legend>
      <label className={styles.mode} data-active={!manual}>
        <input type="radio" name={`${id}-mode`} value="automatic" checked={!manual} onChange={() => changeMode("automatic")} />
        <span><strong>Automatic</strong><span>Suggested projects · default</span></span>
      </label>
      <label className={styles.mode} data-active={manual}>
        <input type="radio" name={`${id}-mode`} value="manual" checked={manual} onChange={() => changeMode("manual")} />
        <span><strong>Choose projects</strong><span>Select 1–3 projects</span></span>
      </label>
    </fieldset>
    <p className={styles.info} id={`${id}-info`}><Info size={13} aria-hidden="true" /><span>Suggestions use deterministic catalog matching. The proposal model decides the narrative from the provided evidence.</span></p>

    {error && <div className={styles.error} role="alert"><TriangleAlert size={14} aria-hidden="true" /><div><strong>Project catalog issue</strong><p>{error}</p></div></div>}
    {loading ? <div className={styles.state} role="status"><LoaderCircle size={18} className={styles.spin} aria-hidden="true" /><span>Loading project catalog…</span></div>
      : entries.length === 0 ? !error && <div className={styles.state}><BookOpen size={20} aria-hidden="true" /><div><strong>No projects available</strong><p>Projects will appear here when the catalog is available.</p></div></div>
        : manual ? <div className={styles.manual}>
          <label className={styles.srOnly} htmlFor={`${id}-search`}>Search projects by name, category, vertical, or summary</label>
          <div className={styles.search}>
            <Search size={14} aria-hidden="true" />
            <input id={`${id}-search`} type="search" value={query} onChange={event => setQuery(event.target.value)} disabled={disabled} placeholder="Search name, category, vertical, summary…" aria-controls={`${id}-catalog`} />
            {query && <button type="button" disabled={disabled} aria-label="Clear project search" onClick={() => setQuery("")}><X size={13} aria-hidden="true" /></button>}
          </div>
          <div className={styles.listMeta}><p id={`${id}-hint`} role="status">{selectionHint}</p><span aria-live="polite">{visibleEntries.length} of {entries.length}</span></div>
          {unavailableIds.length > 0 && <div className={styles.unavailable} role="status"><span>{unavailableIds.length} selected project{unavailableIds.length === 1 ? " is" : "s are"} unavailable in this catalog.</span><button type="button" disabled={disabled} onClick={() => onChange({ mode: "manual", projectIds: selectedIds.filter(projectId => availableIds.has(projectId)) })}>Remove unavailable</button></div>}
          <div className={styles.manualList} id={`${id}-catalog`} role="region" aria-label="Project catalog" aria-describedby={`${id}-hint`} tabIndex={0}>
            {visibleEntries.length ? <fieldset className={styles.choices} disabled={disabled}>
              <legend className={styles.srOnly}>Choose 1 to 3 projects</legend>
              <ul className={styles.projects}>{visibleEntries.map(project => <li key={project.projectId}><CatalogProjectCard project={project} selected={selectedIds.includes(project.projectId)} disabled={disabled || (atLimit && !selectedIds.includes(project.projectId))} onToggle={() => toggleProject(project.projectId)} /></li>)}</ul>
            </fieldset> : <div className={styles.state}><Search size={18} aria-hidden="true" /><div><strong>No matching projects</strong><p>Try another name, category, vertical, or summary term.</p></div></div>}
          </div>
        </div> : suggestions.length ? <ul className={styles.projects} aria-label="Suggested projects">{suggestions.map(({ project, reasons }) => <li key={project.projectId}><CatalogProjectCard project={project} reasons={reasons} /></li>)}</ul>
          : <div className={styles.state}><BookOpen size={20} aria-hidden="true" /><div><strong>{jobText.trim() ? "No matching suggestions" : "A job brief helps find matches"}</strong><p>{jobText.trim() ? "No projects match this job’s terms. Choose projects manually to provide relevant evidence." : "Add job details for automatic suggestions, or choose projects manually."}</p></div></div>}
    <p className={styles.permissionNote}>Verify sharing permission before including client work or links.</p>
  </section>;
}
