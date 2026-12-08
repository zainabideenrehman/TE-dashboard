import type { UpworkKnowledgeRecord } from "./domain";
import { listRoutines, proposalKnowledgeRoot, readRoutineFiles, safeProposalSegment, writeRoutineFiles, type RoutineFile } from "./proposal-storage";
import type { ProposalProfile, ProposalStatus, RoutineJob, RoutineSummary } from "./proposal-workflow";
import { relevantFields, upworkJobKey } from "./upwork-knowledge";
import { validateProjectSelection, type ProjectSelection } from "./project-catalog";
import { isManualJobId, manualRoutinePrefix } from "./manual-job";
import { assertCurrentManualJob, requireCurrentManualJob } from "./manual-job-state";

export type { ProposalProfile } from "./proposal-workflow";

export class ProposalWorkflowError extends Error {
  constructor(message: string, public status = 400, public routine?: string) { super(message); }
}

const state = globalThis as typeof globalThis & { teProposalLocks?: Map<string, Promise<void>> };
const locks = state.teProposalLocks ??= new Map<string, Promise<void>>();
// Protect metadata read/modify/write and draft commits in this process. Blob-backed
// multi-instance execution is disabled; shared distributed execution is not offered.
export async function withRoutineLock<T>(routine: string, action: () => Promise<T>): Promise<T> {
  const key = `${proposalKnowledgeRoot()}/${routine}`;
  const previous = locks.get(key) || Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>(resolve => { release = resolve; });
  locks.set(key, current);
  await previous;
  try { return await action(); }
  finally { release(); if (locks.get(key) === current) locks.delete(key); }
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function text(value: unknown) { return typeof value === "string" ? value : ""; }

export function isProposalProfile(value: unknown): value is ProposalProfile { return value === "ZAIN" || value === "HASSAN"; }

export function isProposalRecord(value: unknown): value is UpworkKnowledgeRecord {
  const record = object(value), source = object(record.source), fields = object(record.fields);
  return record.kind === "relevant-jobs" && text(record.recordId).trim().length > 0 && text(record.recordId).length <= 2000
    && !!text(fields["Job Title"]).trim() && !!(text(fields["Job ID"]).trim() || upworkJobKey(text(fields["Job URL"])))
    && Object.keys(fields).length <= 300 && Object.entries(fields).every(([key, value]) => key.length <= 200 && typeof value === "string" && value.length <= 100_000)
    && typeof source.spreadsheetId === "string" && typeof source.tab === "string" && Number.isInteger(source.row) && Number(source.row) > 0
    && Array.isArray(record.issues) && record.issues.every(issue => typeof issue === "string");
}

function metadataOf(files: RoutineFile[]): Record<string, unknown> {
  const content = files.find(file => file.file === "routine.json")?.content;
  return content ? object(JSON.parse(content)) : {};
}

const safeBriefFields = new Set([...relevantFields, "Job Description", "Description", "Screening Questions", "Budget Min", "Budget Max", "Budget Currency", "Client Total Spent", "Additional Notes", "Block Date", "Block Shift"]);
function briefRecord(routine: string, file: RoutineFile, job: Record<string, unknown>): UpworkKnowledgeRecord | undefined {
  const fields: Record<string, string> = {};
  const headings = [...file.content.matchAll(/^## ([^\r\n]+)\r?$/gm)];
  headings.forEach((heading, index) => {
    if (!safeBriefFields.has(heading[1])) return;
    const value = file.content.slice(heading.index! + heading[0].length, headings[index + 1]?.index ?? file.content.length).trim();
    if (value && value !== "Not recorded") fields[heading[1]] = value;
  });
  fields["Job Title"] ||= text(job.title) || file.content.match(/^# (.+)$/m)?.[1] || "Untitled job";
  fields["Job ID"] ||= text(job.jobId) || file.content.match(/^- Job ID: (.+)$/m)?.[1] || "";
  if (fields["Job ID"] === "Not recorded") fields["Job ID"] = "";
  if (!fields["Job ID"] && !fields["Job URL"]) return undefined;
  const source = object(job.source);
  return {
    recordId: text(job.recordId) || `routine:${routine}/${file.file}`,
    kind: "relevant-jobs", fields,
    source: { spreadsheetId: text(source.spreadsheetId), tab: text(source.tab), row: Number(source.row) || Number(file.content.match(/^- Source row: (\d+)$/m)?.[1]) || 0 },
    issues: ["Record metadata reconstructed from a saved job brief; verify missing fields against the source."],
  };
}

export function summarizeRoutine(routine: string, files: RoutineFile[]): RoutineSummary {
  let metadata: Record<string, unknown> = {};
  try { metadata = metadataOf(files); } catch { /* Keep legacy briefs and drafts visible even if metadata is damaged. */ }
  const descriptors = Array.isArray(metadata.jobs) ? metadata.jobs.map(object) : [];
  const resultNames = new Set(descriptors.map(job => text(job.resultFile)).filter(Boolean));
  const briefs = files.filter(file => file.file.endsWith(".md") && !file.file.endsWith(".result.md") && !resultNames.has(file.file));
  const used = new Set<string>();
  const pairs: { descriptor: Record<string, unknown>; file: RoutineFile }[] = [];
  descriptors.forEach((job, position) => {
    const explicit = text(job.jobFile) || text(job.fileName) || text(job.file) || text(job.briefFile);
    const index = Number(job.index) || position + 1;
    const candidates = explicit ? briefs.filter(file => file.file === explicit) : briefs.filter(file => new RegExp(`^0*${index}[_-]`).test(file.file));
    const matched = candidates.length === 1 ? candidates[0] : undefined;
    if (matched && !used.has(matched.file)) { pairs.push({ descriptor: job, file: matched }); used.add(matched.file); }
  });
  for (const file of briefs) {
    if (!used.has(file.file) && (!descriptors.length || /^\d+[_-]/.test(file.file))) pairs.push({ descriptor: {}, file });
  }
  const jobs = pairs.map(({ descriptor: job, file }): RoutineJob => {
    const snapshot = isProposalRecord(job.record) ? job.record : undefined;
    const record = snapshot || briefRecord(routine, file, job);
    const specifiedResult = safeProposalSegment(job.resultFile);
    const resultFile = specifiedResult && specifiedResult.endsWith(".md") && !briefs.some(brief => brief.file === specifiedResult)
      ? specifiedResult : file.file.replace(/\.md$/, ".result.md");
    const hasResult = files.some(result => result.file === resultFile);
    const storedStatus = ["queued", "running", "draft", "reviewed", "failed"].includes(text(job.status)) ? job.status as ProposalStatus : "queued";
    // MCP and earlier versions save drafts without updating routine.json.
    const status = hasResult ? (storedStatus === "reviewed" ? "reviewed" : "draft") : (["draft", "reviewed"].includes(storedStatus) ? "queued" : storedStatus);
    return {
      recordId: text(job.recordId) || record?.recordId || "", jobId: text(job.jobId) || record?.fields["Job ID"] || "",
      jobUrl: text(job.jobUrl) || record?.fields["Job URL"] || undefined,
      title: text(job.title) || record?.fields["Job Title"] || "Untitled job",
      jobFile: file.file, resultFile, hasResult, status,
      error: status === "failed" ? text(job.error) || undefined : undefined,
      updatedAt: text(job.updatedAt) || undefined, record,
      attempts: Number.isInteger(job.attempts) ? Number(job.attempts) : undefined,
      lastAttemptAt: text(job.lastAttemptAt) || undefined,
      submittedAt: text(job.submittedAt) || undefined,
      ...(job.projectSelection ? { projectSelection: validateProjectSelection(job.projectSelection) } : {}),
    };
  });
  return { routine, profile: isProposalProfile(metadata.profile) ? metadata.profile : /hassan/i.test(routine) ? "HASSAN" : "ZAIN", createdAt: text(metadata.createdAt) || undefined, jobs };
}

export async function loadRoutine(routine: string) {
  if (!safeProposalSegment(routine) || !(await listRoutines()).includes(routine)) throw new ProposalWorkflowError("Routine not found.", 404);
  const files = await readRoutineFiles(routine);
  const summary = summarizeRoutine(routine, files);
  for (const job of summary.jobs) await assertCurrentManualJob(job.recordId);
  return { files, summary };
}

export function requireRoutineJob(summary: RoutineSummary, jobFile: string) {
  const job = summary.jobs.find(job => job.jobFile === jobFile);
  if (!job) throw new ProposalWorkflowError("The selected job does not belong to this routine.", 404);
  return job;
}

// Caller holds the routine lock. Preserve unknown metadata and other jobs.
export async function updateRoutineJob(routine: string, files: RoutineFile[], jobFile: string, changes: Partial<RoutineJob> & { runId?: string; retryable?: boolean; failedAt?: string; completedAt?: string }) {
  const summary = summarizeRoutine(routine, files);
  requireRoutineJob(summary, jobFile);
  const metadata = metadataOf(files);
  const oldJobs = Array.isArray(metadata.jobs) ? metadata.jobs.map(object) : [];
  const jobs = summary.jobs.map((job, index) => {
    const original = oldJobs.find(old => old.jobFile === job.jobFile || (old.recordId && old.recordId === job.recordId)) || oldJobs[index] || {};
    return { ...original, ...job, ...(job.jobFile === jobFile ? changes : {}) };
  });
  await writeRoutineFiles(routine, [{ name: "routine.json", content: JSON.stringify({ ...metadata, version: 2, profile: summary.profile, jobs }, null, 2) }]);
}

function identityKeys(job: { recordId: string; jobId?: string; jobUrl?: string }) {
  if (isManualJobId(job.recordId)) return [`record:${job.recordId}`];
  return [job.recordId ? `record:${job.recordId}` : "", job.jobId ? `job:${job.jobId.trim().replace(/^~/, "")}` : "", upworkJobKey(job.jobUrl) ? `job:${upworkJobKey(job.jobUrl)!.replace(/^~/, "")}` : ""].filter(Boolean);
}

function safeName(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 70) || "job";
}

export async function createProposalRoutine(records: UpworkKnowledgeRecord[], profile: ProposalProfile, projectSelections: Record<string, ProjectSelection> = {}) {
  if (!isProposalProfile(profile)) throw new ProposalWorkflowError("A valid submission profile is required.");
  if (!Array.isArray(records) || !records.length || records.length > 25) throw new ProposalWorkflowError("Select between 1 and 25 relevant jobs per routine.");
  if (!records.every(isProposalRecord)) throw new ProposalWorkflowError("Each selection must be a relevant job with an ID, title, string fields, and source row.");
  return withRoutineLock("__create", async () => {
  if (records.some(record => isManualJobId(record.recordId))) {
    if (records.length !== 1) throw new ProposalWorkflowError("Create a proposal for the manual job separately from Sheet jobs.");
    records = [await requireCurrentManualJob(records[0].recordId)];
  }
  const selectedKeys = new Set<string>();
  for (const record of records) {
    const keys = identityKeys({ recordId: record.recordId, jobId: record.fields["Job ID"], jobUrl: record.fields["Job URL"] });
    if (keys.some(key => selectedKeys.has(key))) throw new ProposalWorkflowError("The selection contains the same job more than once.");
    keys.forEach(key => selectedKeys.add(key));
  }
  for (const routine of await listRoutines()) {
    const existing = summarizeRoutine(routine, await readRoutineFiles(routine));
    if (existing.profile === profile && existing.jobs.some(job => identityKeys(job).some(key => selectedKeys.has(key)))) {
      throw new ProposalWorkflowError(`A ${profile} routine already exists for a selected job. Open the existing routine to review or retry it.`, 409, routine);
    }
  }
  const now = new Date();
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  const manualPrefix = isManualJobId(records[0].recordId) ? manualRoutinePrefix(records[0].recordId) : "";
  const folderName = `${manualPrefix}${stamp}_${profile.toLowerCase()}_${crypto.randomUUID().slice(0, 8)}_routine`;
  const jobs = records.map((record, index) => {
    const jobFile = `${String(index + 1).padStart(2, "0")}_${safeName(record.fields["Job Title"])}.md`;
    return { index: index + 1, recordId: record.recordId, jobId: record.fields["Job ID"] || "", jobUrl: record.fields["Job URL"] || undefined, title: record.fields["Job Title"], source: record.source, record, jobFile, resultFile: jobFile.replace(/\.md$/, ".result.md"), status: "queued", attempts: 0, updatedAt: now.toISOString(), projectSelection: validateProjectSelection(Object.hasOwn(projectSelections, record.recordId) ? projectSelections[record.recordId] : undefined) };
  });
  const files = [{ name: "routine.json", content: JSON.stringify({ version: 2, createdAt: now.toISOString(), profile, status: "queued", provider: "pending", jobs }, null, 2) }, ...records.map((record, index) => {
    const title = record.fields["Job Title"] || "Untitled job";
    const fields = Object.entries(record.fields).map(([key, value]) => `## ${key}\n${value || "Not recorded"}`).join("\n\n");
    const body = [`# ${title}`, "", `- Profile: ${profile}`, `- Job ID: ${record.fields["Job ID"] || "Not recorded"}`, `- Source row: ${record.source.row}`, "", "## Relevant job data", "", fields, "", "## Routine instructions", "", "Read the repository proposal knowledge, perform the required research, select only supported case studies, draft the proposal and screening answers, then save the outputs in this folder for human review.", ""].join("\n");
    return { name: jobs[index].jobFile, content: body };
  })];
  await writeRoutineFiles(folderName, files);
  // The folder identifier crosses the browser/API boundary. Keep it stable and
  // safe in both local and hosted storage; localRoot() resolves it to disk.
  return { folder: folderName, count: records.length, profile, status: "queued" as const };
  });
}
