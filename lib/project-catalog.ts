import type { Grid, Parsed } from "./domain";

export type ProjectSelection = { mode: "automatic" | "manual"; projectIds: string[] };
export type ProjectCatalogEntry = {
  projectId: string; name: string; client?: string; icp?: string; vertical?: string;
  summary?: string; category?: string; year?: string; whyWon?: string; updatedAt?: string; status?: string;
  websiteUrls: string[]; demoUrls: string[]; caseStudyUrls: string[]; technicalCaseStudyUrls: string[];
  issues: string[]; source: { spreadsheetId: string; tab: string; row: number };
};
export const projectFieldHeaders = {
  name: "Project", client: "Client", icp: "ICP", vertical: "Vertical", summary: "One-liner",
  demoUrls: "Demo Link", websiteUrls: "Link", caseStudyUrls: "Case Study File",
  technicalCaseStudyUrls: "Technical Case Study File", updatedAt: "Case Study Updated Date",
  year: "Year", whyWon: "Why we won", category: "Category", status: "Status",
} as const;
export const projectHeaders = Object.values(projectFieldHeaders);
const normal = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");
export const excludedProjectHeader = /access|login|password|credential|secret|token|salary|payroll|finance|bank/i;
export function allowedProjectHeader(value: string) { return !excludedProjectHeader.test(value) && projectHeaders.some(header => normal(header) === normal(value)); }

export function projectColumns(header: string[]) {
  const columns = header.flatMap((value, index) => allowedProjectHeader(value) ? [index] : []);
  const names = columns.map(column => normal(header[column]));
  if (!names.includes("project")) throw Error("Project catalog needs a Project header in row 1. No body cells were read.");
  if (names.length !== new Set(names).size) throw Error("Duplicate approved project headers require mapping review.");
  if (!names.some(name => ["demo link", "case study file", "technical case study file"].includes(name))) throw Error("Project catalog needs a demo or case-study link column.");
  return columns;
}

export function catalogUrls(value: string) {
  return [...new Set((value.match(/https?:\/\/[^\s<>"\[\]]+/gi) || []).flatMap(raw => {
    try {
      const url = new URL(raw.replace(/[),;.]+$/, ""));
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.href.length > 2000) return [];
      if (/^(localhost|127\.|0\.|169\.254\.|10\.|192\.168\.|\[::1\])/i.test(url.hostname)) return [];
      return [url.href];
    } catch { return []; }
  }))];
}

export function parseProjectCatalog(grid: Grid, spreadsheetId: string, tab: string): Parsed {
  const header = grid[0] || [];
  projectColumns(header);
  const index = (field: keyof typeof projectFieldHeaders) => header.findIndex(value => normal(value) === normal(projectFieldHeaders[field]));
  const projects: ProjectCatalogEntry[] = [];
  const counts = new Map<string, number>();
  for (const row of grid.slice(1)) { const name = normal((row[index("name")] || "").trim().slice(0, 200)); if (name) counts.set(name, (counts.get(name) || 0) + 1); }
  for (let i = 1; i < grid.length; i++) {
    const row = grid[i];
    const text = (field: keyof typeof projectFieldHeaders) => row[index(field)]?.trim().slice(0, 12000) || "";
    const name = text("name").slice(0, 200); if (!name) continue;
    const issues: string[] = [];
    const duplicate = (counts.get(normal(name)) || 0) > 1;
    if (duplicate) issues.push("Duplicate project name: confirm this source row; records are not merged.");
    const projectId = `catalog:${encodeURIComponent(`${spreadsheetId}/${tab}/${normal(name)}`)}${duplicate ? `:row:${i + 1}` : ""}`;
    const project: ProjectCatalogEntry = { projectId, name, issues, source: { spreadsheetId, tab, row: i + 1 }, websiteUrls: catalogUrls(text("websiteUrls")), demoUrls: catalogUrls(text("demoUrls")), caseStudyUrls: catalogUrls(text("caseStudyUrls")), technicalCaseStudyUrls: catalogUrls(text("technicalCaseStudyUrls")) };
    for (const field of ["client", "icp", "vertical", "summary", "category", "year", "whyWon", "updatedAt", "status"] as const) if (text(field)) project[field] = text(field);
    if (!project.summary && !project.vertical) issues.push("Project details are incomplete; do not invent capabilities.");
    if (!project.caseStudyUrls.length && !project.technicalCaseStudyUrls.length) issues.push("No readable case-study link recorded; only catalog metadata is available.");
    projects.push(project);
  }
  return { employees: [], attendance: [], warnings: [], projectCatalog: projects };
}

const stop = new Set("the and for with this that from your have will are job client project work need looking build using our app web platform software development developer please proposal profile relevant recorded source skills required".split(" "));
function terms(value: string) { return new Set((value.toLowerCase().match(/[a-z][a-z0-9+#.-]{2,}/g) || []).filter(word => !stop.has(word))); }
export function rankProjects(jobText: string, entries: ProjectCatalogEntry[]) {
  const query = terms(jobText);
  return entries.map(project => {
    const content = terms([project.name, project.summary, project.vertical, project.category, project.icp, project.whyWon].filter(Boolean).join(" "));
    const name = terms(project.name), vertical = terms(project.vertical || "");
    const matched = [...query].filter(word => content.has(word));
    const score = matched.reduce((sum, word) => sum + (name.has(word) ? 8 : vertical.has(word) ? 4 : 1), 0);
    return { project, score, reasons: matched.length ? [`Matching evidence: ${matched.slice(0, 8).join(", ")}`] : ["No direct keyword match; review relevance manually."] };
  }).sort((a, b) => b.score - a.score || a.project.name.localeCompare(b.project.name) || a.project.projectId.localeCompare(b.project.projectId));
}

export function validateProjectSelection(value: unknown): ProjectSelection {
  if (value === undefined) return { mode: "manual", projectIds: [] };
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Invalid project selection.");
  const selection = value as ProjectSelection;
  if (!["automatic", "manual"].includes(selection.mode) || !Array.isArray(selection.projectIds) || selection.projectIds.some(id => typeof id !== "string" || id.length > 2000 || !id.startsWith("catalog:")) || new Set(selection.projectIds).size !== selection.projectIds.length) throw Error("Invalid project selection.");
  // Empty is a saved setup, not consent to invent or automatically pick proof.
  // Generation validates that a configured catalog has explicit project picks.
  if (selection.mode === "manual" && selection.projectIds.length > 3) throw Error("Choose between one and three projects.");
  if (selection.mode === "automatic" && selection.projectIds.length) throw Error("Automatic selection cannot contain manual project IDs.");
  return { mode: selection.mode, projectIds: [...selection.projectIds] };
}

export function selectCatalogProjects(jobText: string, entries: ProjectCatalogEntry[], selection: ProjectSelection) {
  if (selection.mode === "manual") return selection.projectIds.map(id => {
    const project = entries.find(project => project.projectId === id);
    if (!project) throw Error("A chosen project is missing from the approved catalog. Refresh and choose projects again.");
    return { project, score: 0, reasons: ["Explicitly selected for this job and profile"] };
  });
  return rankProjects(jobText, entries).filter(item => item.score > 0).slice(0, 2);
}
