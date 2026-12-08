import type { UpworkKnowledgeRecord, UpworkProposal } from "./domain";
import { discoveryTimestamp, pktDay } from "./upwork-discovery";
import { upworkJobKey } from "./upwork-knowledge";
import type { ProposalProfile, RoutineJob, RoutineSummary } from "./proposal-workflow";
import { parseProposalResult } from "./proposal-workflow";
import { isManualJob, isManualJobId } from "./manual-job";

export type JobDraft = RoutineJob & { routine: string; profile: ProposalProfile; createdAt?: string };
export type JobStage = "new" | "queued" | "running" | "draft" | "reviewed" | "failed" | "applied";

export function discoveryTime(record: UpworkKnowledgeRecord): number | undefined {
  const value = discoveryTimestamp(record.fields["Discovered At"]);
  if (!value || !pktDay(value) || value.length <= 10) return undefined;
  const zoned = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? value : value.replace(" ", "T") + "+05:00";
  const time = Date.parse(zoned);
  return Number.isFinite(time) ? time : undefined;
}

export function sameJob(record: UpworkKnowledgeRecord, job: Pick<RoutineJob, "recordId" | "jobId" | "jobUrl">): boolean {
  if (isManualJob(record) || isManualJobId(job.recordId)) return record.recordId === job.recordId;
  if (record.recordId && record.recordId === job.recordId) return true;
  const id = record.fields["Job ID"]?.trim();
  if (id && job.jobId && id === job.jobId) return true;
  const key = upworkJobKey(record.fields["Job URL"]);
  return Boolean(key && key === upworkJobKey(job.jobUrl));
}

export function draftForJob(record: UpworkKnowledgeRecord, summaries: RoutineSummary[], profile: ProposalProfile): JobDraft | undefined {
  const matches = summaries.filter(summary => summary.profile === profile).flatMap(summary => summary.jobs.filter(job => sameJob(record, job)).map(job => ({ ...job, routine: summary.routine, profile: summary.profile, createdAt: summary.createdAt })));
  // A saved draft always takes precedence over an older duplicate queued job.
  return matches.sort((a, b) => Number(b.hasResult) - Number(a.hasResult) || (b.updatedAt || b.createdAt || b.routine).localeCompare(a.updatedAt || a.createdAt || a.routine))[0];
}

export function isApplied(record: UpworkKnowledgeRecord, proposals: UpworkProposal[] | Set<string>): boolean {
  if (isManualJob(record)) return false;
  const key = upworkJobKey(record.fields["Job URL"]);
  return /^yes$/i.test(record.fields["Applied?"]?.trim()) || Boolean(key && (proposals instanceof Set ? proposals.has(key) : proposals.some(proposal => upworkJobKey(proposal.jobUrl) === key)));
}

export function stageForJob(record: UpworkKnowledgeRecord, draft: JobDraft | undefined, proposals: UpworkProposal[] | Set<string>): JobStage {
  if (draft?.submittedAt || isApplied(record, proposals)) return "applied";
  return draft?.status || (draft?.hasResult ? "draft" : "new");
}

export function collectJobs(records: UpworkKnowledgeRecord[], summaries: RoutineSummary[], profile: ProposalProfile): UpworkKnowledgeRecord[] {
  const result: UpworkKnowledgeRecord[] = [];
  const recordIds = new Set<string>(), jobIds = new Set<string>(), urls = new Set<string>();
  function add(record: UpworkKnowledgeRecord) {
    if (isManualJob(record)) {
      if (!recordIds.has(record.recordId)) { result.push(record); recordIds.add(record.recordId); }
      return;
    }
    const id = record.fields["Job ID"]?.trim(), url = upworkJobKey(record.fields["Job URL"]);
    if (recordIds.has(record.recordId) || (id && jobIds.has(id)) || (url && urls.has(url))) return;
    result.push(record);
    recordIds.add(record.recordId);
    if (id) jobIds.add(id);
    if (url) urls.add(url);
  }
  for (const record of records) {
    add(record);
  }
  // Saved work is not removed when a Sheet job ages out or its source is absent.
  for (const summary of summaries.filter(item => item.profile === profile)) {
    for (const job of summary.jobs) {
      add(job.record || { recordId: job.recordId || `${summary.routine}/${job.jobFile}`, kind: "relevant-jobs", fields: { "Job ID": job.jobId, "Job Title": job.title, "Job URL": job.jobUrl || "" }, issues: [], source: { spreadsheetId: "", tab: "Saved proposal", row: 0 } });
    }
  }
  return result;
}

export function budgetLabel(fields: Record<string, string>): string {
  const min = fields["Budget Min"]?.trim();
  const max = fields["Budget Max"]?.trim();
  if (!min && !max) return "Budget not listed";
  const currency = fields["Budget Currency"]?.trim();
  const format = (value: string) => /^\d+(\.\d+)?$/.test(value) ? Number(value).toLocaleString("en-US", { maximumFractionDigits: 2 }) : value;
  const sameAmount = min === max || Boolean(min && max && Number.isFinite(Number(min)) && Number(min) === Number(max));
  const amount = min && max && !sameAmount ? `${format(min)}–${format(max)}` : format(min || max || "");
  const prefix = currency === "USD" ? "$" : currency ? `${currency} ` : "";
  const suffix = /hour/i.test(fields["Job Type"] || "") ? " / hr" : /fixed/i.test(fields["Job Type"] || "") ? " fixed" : "";
  return `${prefix}${amount}${suffix}`;
}

export function proposalSections(content: string) {
  return parseProposalResult(content.replace(/\r\n/g, "\n"));
}
