export type KnowledgeFile = { file: string; content: string };
export type StudyEvidence = {
  file: string; project: string; score: number; reasons: string[]; links: string[]; confidential: boolean;
  source?: "repository" | "catalog"; projectId?: string; demoLinks?: string[]; documentLinks?: string[];
  documents?: { fileId?: string; name: string; url: string; characters: number; truncated: boolean; fingerprint?: string }[];
  catalogSource?: import("./project-catalog").ProjectCatalogEntry["source"];
  summary?: {
    schemaVersion: 1; revision: number; generatedAt: string; updatedAt: string; sourceUpdatedAt?: string;
    sourceFingerprint: string; origin: import("./project-summaries").ProjectSummary["origin"];
    status: import("./project-summaries").ProjectSummaryStatus; stale: boolean;
  };
};
export type ProposalEvidence = { catalogCount: number; files: string[]; studies: StudyEvidence[]; warnings: string[]; omittedFiles: string[]; characters: number; fingerprint?: string; wordLimit?: number; selectionMode?: "automatic" | "manual"; projectIds?: string[] };
export type KnowledgePack = { files: string[]; content: string; evidence: ProposalEvidence; writing?: { configRevision: number; commonPrompt: string; profilePrompt: string; profileBio: string; skillIds: string[]; stage: import("./writing-config").WritingStage; voice?: import("./writing-config").WritingVoice } };
const core = ["AGENTS.md", "CLAUDE.md", ".claude/commands/proposal.md", ".claude/commands/questions.md", "_reference/voice-rules.md", "_reference/discovery-format.md", "_reference/verticals.md", "_reference/portfolio/_index.md"];
const stop = new Set("the and for with that this from you your have will are job client work need looking proposal instructions relevant data recorded profile source row read only screening questions required create select supported studies research save outputs human review into folder jobfile index title description developer development software using build project experience technical team phase not our was can has their they more also than should must about here how all any some use new make each one two platform production built app web application ai live system saas user users react next node typescript javascript".split(" "));
function tokens(value: string) { return new Set((value.toLowerCase().match(/[a-z][a-z0-9+#.-]{2,}/g) || []).filter(term => !stop.has(term))); }

// Bounded, deterministic retrieval: shared rules + at most two relevant case
// studies, never old proposals, initiatives, or the entire portfolio.
export function retrievalText(jobContent: string) {
  const headings = [...jobContent.matchAll(/^## ([^\r\n]+)\r?$/gm)];
  if (!headings.length) return jobContent;
  const allowed = new Set(["Job Title", "Job Description", "Description", "Required Skills", "Primary Vertical", "Matched Projects", "Decision Notes", "Additional Notes", "Canonical job description and owner context"]);
  return [jobContent.match(/^# (.+)$/m)?.[1] || "", ...headings.flatMap((heading, index) => allowed.has(heading[1]) ? [jobContent.slice(heading.index! + heading[0].length, headings[index + 1]?.index ?? jobContent.length)] : [])].join("\n");
}

export function studyEvidence(item: KnowledgeFile): StudyEvidence {
  const project = item.content.match(/^#\s+(.+)$/m)?.[1]?.trim() || item.file.split("/").at(-1)!.replace(/^case-study-|\.md$/g, "");
  const confidential = /\bconfidential\b/i.test(item.content.slice(0, 900));
  // Only explicit portfolio URL fields, never vendor links or old Loom scripts.
  const lines = item.content.split("\n").filter(line => /^\*\*(?:URL|Website|App URL|Demo URL):\*\*/i.test(line));
  const links = confidential ? [] : lines.flatMap(line => [...line.matchAll(/(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s<>"'()]*)?/gi)].map(match => {
    const url = match[0].replace(/[.,;]+$/, "");
    return url.startsWith("http") ? url : `https://${url}`;
  })).filter(url => { try { const parsed = new URL(url); return parsed.protocol === "https:" && !parsed.username && !parsed.password && !/localhost|example\.(com|org)|placeholder/i.test(parsed.hostname); } catch { return false; } });
  return { file: item.file, project, score: 0, reasons: [], links: [...new Set(links)], confidential };
}

export function selectProposalKnowledge(jobContent: string, files: KnowledgeFile[], profile?: "ZAIN" | "HASSAN"): KnowledgePack {
  const search = retrievalText(jobContent), terms = tokens(search);
  const index = files.find(item => item.file === "_reference/portfolio/_index.md")?.content || "";
  const warnings: string[] = [], omittedFiles: string[] = [];
  const catalog = files.filter(item => /^_reference\/portfolio\/case-study-[a-z0-9-]+\.md$/.test(item.file));
  const mandatory = /automotive|dealership|tekmetric|\bdms\b|auto repair/i.test(search) ? "autocar-intelligence" : /wordpress|woocommerce|\bwoo\b/i.test(search) ? "hire-on-the-spot" : /\bcoppa\b|\bferpa\b|children.s (?:book|educat)|kids? (?:book|edu|publish)/i.test(search) ? "ludooka" : undefined;
  const scored = catalog.map(item => {
    const evidence = studyEvidence(item), allTerms = tokens(item.content), titleTerms = tokens(evidence.project);
    const matches = [...terms].filter(term => allTerms.has(term));
    evidence.score = matches.length + [...terms].filter(term => titleTerms.has(term)).length * 8;
    if (matches.length) evidence.reasons.push(`Relevant terms: ${matches.slice(0, 7).join(", ")}`);
    if (search.toLowerCase().includes(evidence.project.toLowerCase()) && evidence.project.length > 3) { evidence.score += 100; evidence.reasons.push("Project explicitly named in the job evidence"); }
    // The approved vertical → anchor mapping outranks incidental mentions in
    // long case studies. Match the vertical cell, not its list of filenames.
    for (const row of index.split("\n").filter(line => line.trim().startsWith("|"))) {
      const cells = row.split("|");
      if (!row.includes(item.file.split("/").at(-1)!)) continue;
      const vertical = tokens(cells[1] || "");
      const matching = [...terms].filter(term => vertical.has(term));
      if (!matching.length) continue;
      const lead = cells[2]?.includes(item.file.split("/").at(-1)!);
      evidence.score += matching.length * (lead ? 12 : 5);
      evidence.reasons.push(`${lead ? "Lead" : "Supporting"} anchor in portfolio map: ${cells[1]?.trim()}`);
    }
    if (mandatory && item.file.endsWith(`case-study-${mandatory}.md`)) { evidence.score += 1000; evidence.reasons.push("Mandatory anchor for this job context"); }
    return { ...item, evidence };
  }).filter(item => item.evidence.score > 0).sort((a, b) => b.evidence.score - a.evidence.score || a.file.localeCompare(b.file));
  const selected = [...core.flatMap(name => files.filter(item => item.file === name)), ...files.filter(item => profile && item.file === `_reference/profiles/${profile}.md`), ...scored.slice(0, 2)];
  let total = 0;
  const included: KnowledgeFile[] = [];
  for (const item of selected) {
    const section = `\n--- ${item.file} ---\n${item.content}`;
    // Never cut a rule or case study mid-sentence: omit whole files if the
    // safety budget is reached and disclose the omission to the writer.
    if (total + section.length + 1 > 80_000) { omittedFiles.push(item.file); continue; }
    total += section.length; included.push(item);
  }
  const includedNames = included.map(item => item.file);
  const studies = scored.filter(item => includedNames.includes(item.file)).map(item => item.evidence);
  for (const name of core) if (!includedNames.includes(name)) warnings.push(`Required workflow material unavailable: ${name}`);
  if (!studies.length) warnings.push("No relevant case study found. Do not invent a project or force unrelated proof.");
  for (const study of studies) if (!study.links.length) warnings.push(`${study.project}: ${study.confidential ? "confidential; keep client identity anonymous" : "no documented public project URL"}.`);
  if (profile === "ZAIN" && !includedNames.includes("_reference/profiles/ZAIN.md")) warnings.push("ZAIN-specific credentials are not documented. Do not transfer Hassan's personal claims to ZAIN.");
  if (/case-study-atarim\.md/.test(index) && /cto|retainer|long.term/i.test(search) && !catalog.some(item => item.file.endsWith("case-study-atarim.md"))) warnings.push("The intended Atarim case study is missing; only available, supported alternatives may be used.");
  if (omittedFiles.length) warnings.push(`Knowledge budget omitted whole files: ${omittedFiles.join(", ")}.`);
  const content = included.map(item => `\n--- ${item.file} ---\n${item.content}`).join("\n");
  return { files: includedNames, content, evidence: { catalogCount: catalog.length, files: includedNames, studies, warnings, omittedFiles, characters: content.length } };
}
