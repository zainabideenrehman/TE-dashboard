import "server-only";
import { createHash } from "node:crypto";
import { mkdir, rmdir, stat } from "node:fs/promises";
import path from "node:path";
import { readProjectCatalog } from "./project-catalog-service";
import { readProjectCaseStudies, redactCredentials } from "./drive-case-studies";
import type { ProjectCatalogEntry } from "./project-catalog";
import { localRoutineRoot, usesBlobStorage } from "./proposal-storage";
import { readStateFile, writeStateFile, WritingConflict } from "./writing-settings";
import {
  extractiveSummaryContent, projectIsConfidential, summaryCatalogSource, validateSummaryEdit,
  type ProjectSummary, type ProjectSummaryResult, type SummaryCaseStudies,
} from "./project-summaries";

export class ProjectSummaryConflict extends Error { status = 409; }
export type PreparedProjectSummary = { summary: ProjectSummary; stale: boolean };
type State = { schemaVersion: 1; summary: ProjectSummary; refreshFailed?: boolean; refreshWarnings?: string[] };
export type ProjectSummaryDependencies = {
  catalog: () => Promise<{ projects: ProjectCatalogEntry[]; warnings: string[] }>;
  readCases: (project: ProjectCatalogEntry) => Promise<SummaryCaseStudies>;
  readState: typeof readStateFile; writeState: typeof writeStateFile;
  now?: () => string;
  withLock?: <T>(key: string, action: () => Promise<T>) => Promise<T>;
};
const fingerprint = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const projectSummaryFingerprint = (project: ProjectCatalogEntry) => fingerprint(summaryCatalogSource(project));
export const projectSummaryStateName = (id: string) => `project-summary-${fingerprint(id)}.json`;
const revisionName = (id: string, revision: number) => `project-summary-${fingerprint(id)}-revision-${revision}.json`;
const unique = (values: string[]) => [...new Set(values)];
const sourceFailure = /failed|denied|unavailable|quota|timed out|last.good|stale|skipped|unsupported|ambiguous|no eligible|recognized HTTPS/i;
function redactValue<T>(value: T): T {
  if (typeof value === "string") return redactCredentials(value).text as T;
  if (Array.isArray(value)) return value.map(redactValue) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactValue(item)])) as T;
  return value;
}

function parseState(value: string | undefined, projectId: string): State | undefined {
  if (!value) return;
  const state = JSON.parse(value) as State, card = state.summary;
  if (state.schemaVersion !== 1 || card?.schemaVersion !== 1 || card.projectId !== projectId
    || !Number.isSafeInteger(card.revision) || card.revision < 1 || typeof card.content !== "string" || card.content.length > 4000
    || !["draft", "reviewed"].includes(card.status) || !["deterministic-extraction", "owner-edited"].includes(card.origin)
    || typeof card.sourceFingerprint !== "string" || typeof card.catalogFingerprint !== "string"
    || !Array.isArray(card.documents) || !Array.isArray(card.warnings) || !Array.isArray(card.websiteUrls) || !Array.isArray(card.demoUrls)) throw Error("Invalid saved project proof card; existing state was not changed.");
  return state;
}

/** Tests must inject storage as well as source readers; no implicit writes to normal private state. */
export function createProjectSummaryService(deps: ProjectSummaryDependencies) {
  const queue = new Map<string, Promise<unknown>>();
  async function locked<T>(id: string, action: () => Promise<T>): Promise<T> {
    const key = projectSummaryStateName(id);
    const result = (queue.get(key) || Promise.resolve()).then(() => deps.withLock ? deps.withLock(key, action) : action());
    const pending = result.catch(() => undefined); queue.set(key, pending);
    try { return await result; }
    catch (error) { if (error instanceof WritingConflict) throw new ProjectSummaryConflict("Proof card changed in another tab. Reload before saving; your edits were not overwritten."); throw error; }
    finally { if (queue.get(key) === pending) queue.delete(key); }
  }
  async function resolve(id: string) {
    if (typeof id !== "string" || !id.startsWith("catalog:") || id.length > 2000) throw Error("Choose a project from the approved catalog.");
    const catalog = await deps.catalog();
    const matches = catalog.projects.filter(project => project.projectId === id);
    if (matches.length !== 1) throw Error("Project is missing or ambiguous in the approved catalog. Refresh and choose it again.");
    return { project: matches[0], warnings: catalog.warnings };
  }
  async function load(id: string) {
    const file = await deps.readState(projectSummaryStateName(id));
    return { state: parseState(file.value, id), etag: file.etag };
  }
  function result(project: ProjectCatalogEntry, state: State | undefined, warnings: string[] = []): ProjectSummaryResult {
    if (!state) return { summary: null, stale: false };
    const stale = !!state.refreshFailed || state.summary.catalogFingerprint !== projectSummaryFingerprint(project) || warnings.length > 0;
    const confidential = state.summary.confidential || projectIsConfidential(project, { documents: [], warnings: [] });
    return { summary: {
      ...structuredClone(state.summary), confidential,
      websiteUrls: confidential ? [] : state.summary.websiteUrls, demoUrls: confidential ? [] : state.summary.demoUrls,
      warnings: unique([...state.summary.warnings, ...(state.refreshWarnings || []), ...warnings,
        ...(state.summary.status === "draft" ? ["Draft/unreviewed proof card; owner review is required before client-facing use."] : []),
        ...(stale ? ["Saved proof card is stale or source freshness could not be established. Explicitly refresh and review it before relying on current claims."] : []),
      ]),
    }, stale };
  }
  function checkBase(state: State | undefined, baseRevision: unknown) {
    if (!Number.isSafeInteger(baseRevision) || baseRevision !== (state?.summary.revision || 0)) throw new ProjectSummaryConflict("Proof card changed in another tab. Reload before saving; your edits were not overwritten.");
  }
  async function persist(id: string, previous: State | undefined, next: State, etag?: string) {
    // Archive before changing the pointer. A failed write leaves the current card intact.
    if (previous && previous.summary.revision !== next.summary.revision) await deps.writeState(revisionName(id, previous.summary.revision), JSON.stringify(previous));
    await deps.writeState(projectSummaryStateName(id), JSON.stringify(next), etag, !previous);
  }
  async function prepareResolved(project: ProjectCatalogEntry, warnings: string[], baseRevision: unknown, onlyMissing = false): Promise<PreparedProjectSummary> {
    return locked(project.projectId, async () => {
      const { state, etag } = await load(project.projectId);
      if (onlyMissing && state) return result(project, state, warnings) as PreparedProjectSummary;
      checkBase(state, baseRevision);
      let cases: SummaryCaseStudies;
      try { cases = await deps.readCases(project); }
      catch { cases = { documents: [], warnings: ["Drive source read failed. Saved proof has not been refreshed."] }; }
      cases = { documents: cases.documents.map(doc => ({ ...doc, name: redactCredentials(doc.name).text, text: redactCredentials(doc.text).text })), warnings: cases.warnings.map(warning => redactCredentials(warning).text) };
      const failed = cases.warnings.some(warning => sourceFailure.test(warning)) || (!!(project.caseStudyUrls.length + project.technicalCaseStudyUrls.length) && !cases.documents.length);
      if (failed && state) {
        const next = { ...state, refreshFailed: true, refreshWarnings: unique([...cases.warnings, "Source refresh was incomplete; the last-good proof card and its original source date were retained."]) };
        await persist(project.projectId, state, next, etag);
        return result(project, next, warnings) as PreparedProjectSummary;
      }
      const now = (deps.now || (() => new Date().toISOString()))();
      const confidential = projectIsConfidential(project, cases);
      // Redact catalog text too; the source reader only redacts Drive contents.
      const safeProject = redactValue(project);
      const documents = cases.documents.map(doc => ({ fileId: doc.fileId, name: doc.name, url: doc.url, characters: doc.text.length, truncated: doc.truncated, fingerprint: fingerprint(doc.text) }));
      const catalogFingerprint = projectSummaryFingerprint(project);
      const summary: ProjectSummary = {
        schemaVersion: 1, projectId: project.projectId, name: redactCredentials(project.name).text,
        revision: (state?.summary.revision || 0) + 1, generatedAt: now, updatedAt: now,
        sourceUpdatedAt: project.updatedAt, catalogFingerprint, sourceFingerprint: fingerprint({ catalogFingerprint, documents }),
        origin: "deterministic-extraction", status: "draft", confidential,
        content: extractiveSummaryContent(safeProject, cases, confidential), source: project.source,
        websiteUrls: confidential ? [] : project.websiteUrls, demoUrls: confidential ? [] : project.demoUrls, documents,
        warnings: unique([...project.issues, ...cases.warnings, "Deterministic extractive draft; not AI-generated or verified.",
          ...(confidential ? ["Confidential/internal project: do not identify the client or share project URLs."] : []),
          ...(!cases.documents.length ? ["No readable case-study documents were available; do not infer implementation from catalog metadata."] : []),
          ...(project.demoUrls.length ? ["Demo URLs are catalog references; videos have not been watched or transcribed."] : []),
        ]),
      };
      const next: State = { schemaVersion: 1, summary, refreshFailed: failed, refreshWarnings: failed ? ["Source read was incomplete; this draft does not establish source freshness."] : [] };
      await persist(project.projectId, state, next, etag);
      return result(project, next, warnings) as PreparedProjectSummary;
    });
  }
  return {
    async read(projectId: string): Promise<ProjectSummaryResult> {
      const { project, warnings } = await resolve(projectId);
      return result(project, (await load(projectId)).state, warnings);
    },
    async list(): Promise<{ summaries: ProjectSummary[] }> {
      const catalog = await deps.catalog();
      const cards = await Promise.all(catalog.projects.map(async project => result(project, (await load(project.projectId)).state, catalog.warnings).summary));
      return { summaries: cards.filter((card): card is ProjectSummary => card !== null) };
    },
    async prepare(projectId: string, baseRevision: unknown) {
      const { project, warnings } = await resolve(projectId);
      return prepareResolved(project, warnings, baseRevision);
    },
    async save(projectId: string, baseRevision: unknown, content: unknown, status: unknown): Promise<PreparedProjectSummary> {
      const edit = validateSummaryEdit(content, status);
      if (redactCredentials(edit.content).redacted) throw Error("Remove credentials from the proof card before saving.");
      const { project, warnings } = await resolve(projectId);
      return locked(projectId, async () => {
        const { state, etag } = await load(projectId); checkBase(state, baseRevision);
        if (!state) throw Error("Prepare a proof card before saving an owner edit.");
        const summary: ProjectSummary = { ...state.summary, ...edit, origin: "owner-edited", revision: state.summary.revision + 1, updatedAt: (deps.now || (() => new Date().toISOString()))() };
        const next = { ...state, summary }; await persist(projectId, state, next, etag);
        return result(project, next, warnings) as PreparedProjectSummary;
      });
    },
    async readRevision(projectId: string, revision: number): Promise<ProjectSummary | null> {
      await resolve(projectId);
      if (!Number.isSafeInteger(revision) || revision < 1) throw Error("Invalid proof card revision.");
      const current = (await load(projectId)).state;
      if (current?.summary.revision === revision) return structuredClone(current.summary);
      return parseState((await deps.readState(revisionName(projectId, revision))).value, projectId)?.summary || null;
    },
    async summaryForProposal(project: ProjectCatalogEntry): Promise<PreparedProjectSummary> {
      // Resolve the ID again: callers cannot introduce a document URL through a fabricated entry.
      const approved = await resolve(project.projectId);
      return prepareResolved(approved.project, approved.warnings, 0, true);
    },
  };
}

// Local storage's atomic rename is not compare-and-swap. A per-project filesystem
// lock protects revisions across app processes; hosted storage uses ETags instead.
async function privateStateLock<T>(key: string, action: () => Promise<T>): Promise<T> {
  if (usesBlobStorage()) return action();
  const root = localRoutineRoot(); await mkdir(root, { recursive: true, mode: 0o700 });
  const directory = path.join(root, `.lock-${key}`), deadline = Date.now() + 5000;
  for (;;) {
    try { await mkdir(directory, { mode: 0o700 }); break; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      // Source requests are bounded well below this lease. Recover an empty
      // orphan after a crashed process, never a recent/active lock directory.
      try {
        const observed = await stat(directory);
        if (Date.now() - observed.mtimeMs > 10 * 60_000) {
          const current = await stat(directory);
          if (current.ino === observed.ino && current.mtimeMs === observed.mtimeMs) {
            await rmdir(directory); continue;
          }
        }
      } catch (recoveryError) { if ((recoveryError as NodeJS.ErrnoException).code === "ENOENT") continue; }
      if (Date.now() >= deadline) throw new ProjectSummaryConflict("Proof card is being updated. Retry after the current writer finishes.");
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  }
  try { return await action(); } finally { await rmdir(directory); }
}
const service = createProjectSummaryService({ catalog: readProjectCatalog, readCases: readProjectCaseStudies, readState: readStateFile, writeState: writeStateFile, withLock: privateStateLock });
export const readProjectSummary = service.read;
export const listProjectSummaries = service.list;
export const prepareProjectSummary = service.prepare;
export const saveProjectSummary = service.save;
export const readProjectSummaryRevision = service.readRevision;
export const summaryForProposal = service.summaryForProposal;
