import type { ProposalEvidence } from "./proposal-knowledge";
import type { ProposalResult } from "./proposal-workflow";

export type ProposalCheck = { id: string; level: "warning" | "info"; message: string };
export function proposalChecks(result: ProposalResult, evidence?: ProposalEvidence): ProposalCheck[] {
  const checks: ProposalCheck[] = [];
  const words = result.proposal.trim() ? result.proposal.trim().split(/\s+/).length : 0;
  if (!words) checks.push({ id: "empty", level: "warning", message: "No cover letter. Resolve the research blocker before reviewing." });
  const limit = evidence?.wordLimit || 250;
  if (words > limit) checks.push({ id: "length", level: "warning", message: `${words} words exceeds this job's ${limit}-word proposal ceiling.` });
  if (/—|--|!/.test(result.proposal)) checks.push({ id: "voice", level: "warning", message: "The cover letter contains punctuation excluded by the writing rules." });
  if (/pending verification|not recorded|\[insert|\[your|tbd/i.test(result.proposal)) checks.push({ id: "placeholder", level: "warning", message: "Internal uncertainty or placeholders appear in client-facing copy." });
  if (!result.screeningAnswers.trim() || /pending verification/i.test(result.screeningAnswers)) checks.push({ id: "questions", level: "info", message: "Verify the exact screening questions on Upwork. Missing questions must not be invented." });
  if (!evidence) checks.push({ id: "legacy", level: "info", message: "This older draft has no saved evidence manifest. A revision will select and record current repository evidence." });
  if (evidence?.studies.length && !evidence.studies.some(study => result.proposal.toLowerCase().includes(study.project.toLowerCase()))) checks.push({ id: "anchor", level: "warning", message: "No selected project is named. Check whether confidentiality or same-industry rules justify this; otherwise add a concrete proof anchor." });
  const documented = new Set(evidence?.studies.flatMap(study => study.links) || []);
  if (evidence && !/https?:\/\//i.test(result.proposal) && documented.size) checks.push({ id: "link", level: "warning", message: "A selected project has a documented URL, but the proposal has no link. Include it when relevant and permitted to share." });
  return checks;
}
