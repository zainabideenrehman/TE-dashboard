import type { UpworkProposal } from "./domain";

export function agencyReply(proposal: UpworkProposal, asOf: string) {
  if (proposal.flags?.replied !== undefined) return proposal.flags.replied;
  return proposal.replyDate ? proposal.replyDate <= asOf : proposal.stage === "Replied";
}

export function agencyInterview(proposal: UpworkProposal, asOf: string) {
  if (proposal.flags?.interviewed !== undefined) return proposal.flags.interviewed;
  return proposal.interviewDate ? proposal.interviewDate <= asOf : proposal.stage === "Interview";
}

export function agencyHire(proposal: UpworkProposal, asOf: string) {
  // Owner clarification: Hired beside Call is OUR application outcome, not the
  // listing's status or a client's hiring count. Explicit Yes/No takes priority.
  if (proposal.flags?.hired !== undefined) return proposal.flags.hired;
  return proposal.wonDate ? proposal.wonDate <= asOf : proposal.stage === "Won";
}
