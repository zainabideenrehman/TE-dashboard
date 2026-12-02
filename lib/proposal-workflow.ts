import type { UpworkKnowledgeRecord } from "./domain";

export type ProposalProfile = "ZAIN" | "HASSAN";
export type ProposalStatus = "queued" | "running" | "draft" | "reviewed" | "failed";

export type RoutineJob = {
  recordId: string;
  jobId: string;
  jobUrl?: string;
  title: string;
  jobFile: string;
  resultFile: string;
  hasResult: boolean;
  status: ProposalStatus;
  error?: string;
  updatedAt?: string;
  record?: UpworkKnowledgeRecord;
  attempts?: number;
  lastAttemptAt?: string;
  submittedAt?: string;
  projectSelection?: import("./project-catalog").ProjectSelection;
  execution?: { state: "not-started" | "waiting" | "running" | "interrupted"; routineActive: boolean; startedAt?: string };
};

export type RoutineSummary = {
  routine: string;
  profile: ProposalProfile;
  createdAt?: string;
  jobs: RoutineJob[];
};

export type ProposalResult = { proposal: string; screeningAnswers: string; researchNotes: string };

export function parseProposalResult(content: string): ProposalResult {
  content = content.replace(/\r\n/g, "\n");
  const result: ProposalResult = { proposal: "", screeningAnswers: "", researchNotes: "" };
  const headings = [...content.matchAll(/^##\s+(Proposal|Screening answers|Research notes|Human review)\s*\r?$/gim)];
  const preamble = content.slice(0, headings[0]?.index ?? content.length).replace(/^\s*#\s+Proposal result\s*\n?/i, "").trim();
  if (!headings.length) return { ...result, proposal: preamble };
  // Earlier writers saved the cover letter as plain text before the first
  // answers/notes heading. Do not hide that text or mix internal notes into it.
  if (!headings.some(heading => heading[1].toLowerCase() === "proposal")) result.proposal = preamble;
  const keys: Record<string, keyof ProposalResult> = { proposal: "proposal", "screening answers": "screeningAnswers", "research notes": "researchNotes" };
  headings.forEach((heading, index) => {
    const key = keys[heading[1].toLowerCase()];
    if (key) result[key] = content.slice(heading.index! + heading[0].length, headings[index + 1]?.index ?? content.length).trim();
  });
  return result;
}

export function serializeProposalResult(result: ProposalResult) {
  return ["# Proposal result", "", "## Proposal", result.proposal, "", "## Screening answers", result.screeningAnswers, "", "## Research notes", result.researchNotes, "", "## Human review", "", "Review the profile, proposal, answers, links, attachments, pricing, and Upwork destination before submission.", ""].join("\n");
}
