/** Stable deep-link names keep existing jobs and drafts reachable. */
export const jobPanes = [
  { id: "brief", label: "Job brief", needsDraft: false },
  { id: "inputs", label: "AI setup", needsDraft: false },
  { id: "proposal", label: "Proposal", needsDraft: false },
  { id: "answers", label: "Answers", needsDraft: true },
  { id: "notes", label: "Notes & files", needsDraft: true },
  { id: "conversation", label: "AI & versions", needsDraft: true },
] as const;
export type JobPane = typeof jobPanes[number]["id"];
export function jobPane(value: string | null): JobPane {
  return jobPanes.find(pane => pane.id === value)?.id || "brief";
}
export function showsDraftEditor(pane: JobPane) { return pane !== "brief" && pane !== "inputs"; }
