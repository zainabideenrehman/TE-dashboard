import type { ProjectCatalogEntry } from "./project-catalog";

export const PROJECT_SUMMARY_SCHEMA_VERSION = 1;
export const PROJECT_SUMMARY_MAX_CHARACTERS = 4000;
export type ProjectSummaryStatus = "draft" | "reviewed";
export type ProjectSummaryDocument = {
  fileId: string; name: string; url: string; characters: number; truncated: boolean; fingerprint: string;
};
export type ProjectSummary = {
  schemaVersion: 1; projectId: string; name: string; revision: number;
  generatedAt: string; updatedAt: string; sourceUpdatedAt?: string;
  sourceFingerprint: string; catalogFingerprint: string;
  origin: "deterministic-extraction" | "owner-edited";
  content: string; status: ProjectSummaryStatus; confidential: boolean;
  websiteUrls: string[]; demoUrls: string[]; documents: ProjectSummaryDocument[]; warnings: string[];
  source: ProjectCatalogEntry["source"];
};
export type ProjectSummaryResult = { summary: ProjectSummary | null; stale: boolean };
export type SummaryCaseStudies = {
  documents: { fileId: string; name: string; url: string; text: string; truncated: boolean }[];
  warnings: string[];
};

/** Row movement alone is not a source change; links, dates and catalog claims are. */
export function summaryCatalogSource(project: ProjectCatalogEntry) {
  const { source, ...fields } = project;
  delete (fields as Partial<ProjectCatalogEntry>).issues;
  return { ...fields, source: { spreadsheetId: source.spreadsheetId, tab: source.tab } };
}

const restriction = /\bconfidential\b|\bunder\s+(?:an?\s+)?nda\b|\b(?:private|internal)[ -](?:only|tool|crm|dashboard|platform|project)\b/i;
export function projectIsConfidential(project: ProjectCatalogEntry, cases: SummaryCaseStudies) {
  if (restriction.test([project.name, project.client, project.vertical, project.summary, project.category, project.status, project.icp, project.whyWon].filter(Boolean).join("\n"))) return true;
  return cases.documents.some(doc => restriction.test(doc.name) || doc.text.split(/\r?\n/).some(line => {
    const clean = line.replace(/[*_`#]/g, "").trim();
    const subsection = /^\s*#{2,6}\s+/.test(line);
    return /^(?:client|project|confidentiality|classification|sharing|visibility)\s*[:.]/i.test(clean) && restriction.test(clean)
      || !subsection && /^(?:confidential|internal[ -]only|private[ -]only)(?:\s+case study)?[.!:]?$/i.test(clean);
  }));
}

// Conservative extraction: a quote is source evidence, never a verified delivery claim.
const unsuitable = /\b(?:private|internal|confidential|nda|planned?|planning|roadmap|future|unverified|unconfirmed|todo|tbd|proposed?|proposal|recommend(?:ed|ation)?|should|will|could|would|pending|aspirational|hardening)\b|not\s+(?:yet\s+)?(?:implemented|verified|built|available)|\[REDACTED|ignore\b.*\binstructions|\b(?:system|developer)\s+(?:prompt|message)|\b(?:password|credential|secret|token)\b/i;
export function safeProofQuotes(text: string, budget = 180): string[] {
  const candidates: { text: string; score: number; index: number; list: boolean }[] = [];
  let restrictedDepth: number | undefined;
  let heading = "";
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const atx = line.match(/^\s*(#{1,6})\s+(.+)$/);
    const setext = lines[index + 1]?.match(/^\s*(=+|-+)\s*$/);
    const bold = line.match(/^\s*\*\*(.+?)\*\*\s*:?[\s]*$/);
    const depth = atx ? atx[1].length : setext ? (setext[1][0] === "=" ? 1 : 2) : bold ? 6 : undefined;
    if (depth !== undefined) {
      if (restrictedDepth !== undefined && depth <= restrictedDepth) restrictedDepth = undefined;
      heading = atx?.[2] || bold?.[1] || line;
      if (unsuitable.test(heading)) restrictedDepth = depth;
      if (setext) index++;
      continue;
    }
    const clean = line.trim();
    if (restrictedDepth !== undefined || !clean || clean.length < 25 || unsuitable.test(clean) || /https?:\/\/|<[^>]+>|^```|^>/i.test(clean)) continue;
    const table = clean.startsWith("|");
    if (table && (!/\bconfirmed\b|\bimplemented\b/i.test(clean) || /not confirmed|not implemented/i.test(clean))) continue;
    const count = clean.split(/\s+/).length;
    if (count > budget || clean.length > 1100) continue;
    const stack = clean.match(/\b(?:React|Next\.?js|Node\.?js|NestJS|TypeScript|Python|FastAPI|PostgreSQL|Prisma|Redis|OpenAI|Stripe|Twilio|RAG|authentication|webhooks?|backend|database|workers?)\b/gi) || [];
    const reusable = /(?:portfolio|public|reus(?:e|able)|executive|technical)\s+(?:summary|overview)|proposal.ready|proposal.safe|proven capabilities/i.test(heading);
    const delivered = /\b(?:we|Tech Emulsion)\s+(?:built|developed|delivered)|\bis (?:a|an)\b.*\b(?:platform|application|SaaS|system)\b/i.test(clean);
    const list = /^\s*(?:[-*]|\d+\.)\s/.test(clean);
    const score = new Set(stack.map(value => value.toLowerCase())).size * 12 + (reusable ? 55 : 0) + (delivered ? 35 : 0) + (table ? 8 : 0) - (list ? 15 : 0);
    candidates.push({ text: clean, score, index, list });
  }
  const quotes: string[] = [], seen = new Set<string>();
  let words = 0, listItems = 0;
  // Prefer a delivered overview and stack/capability proof over early shopping
  // lists or generic industry descriptions. Quotes remain literal and whole.
  for (const candidate of candidates.sort((a, b) => b.score - a.score || a.index - b.index)) {
    const key = candidate.text.toLowerCase().replace(/\W/g, "");
    const count = candidate.text.split(/\s+/).length;
    if (seen.has(key) || count > budget - words || candidate.list && listItems >= 1) continue;
    quotes.push(candidate.text); seen.add(key); words += count;
    if (candidate.list) listItems++;
    if (quotes.length >= 5 || words >= budget - 10) break;
  }
  return quotes;
}

export function extractiveSummaryContent(project: ProjectCatalogEntry, cases: SummaryCaseStudies, confidential: boolean) {
  const quotes = confidential ? [] : safeProofQuotes(cases.documents.map(doc => doc.text).join("\n\n"));
  const availability = confidential
    ? "Confidential project. Identifying details and source excerpts are withheld. Approved anonymous proof is required before client-facing use."
    : quotes.length ? `Literal source evidence (unreviewed):\n${quotes.map(quote => `> ${quote}`).join("\n\n")}`
      : "No suitable public proof excerpt was available. Do not infer implementation from catalog tags or a link.";
  return [
    "Draft proof card — deterministic extraction, not an AI summary. Source statements require review; they are not verified delivery claims.",
    ...(!confidential && project.summary && !unsuitable.test(project.summary) ? [`Catalog description (unverified context): ${project.summary.slice(0, 600)}`] : []),
    availability,
    "Limitations: verify implementation, personal attribution and sharing permission. Do not infer unrecorded technologies or outcomes. Videos were not watched; source documents were not modified.",
  ].join("\n\n").slice(0, PROJECT_SUMMARY_MAX_CHARACTERS);
}

export function validateSummaryEdit(content: unknown, status: unknown): { content: string; status: ProjectSummaryStatus } {
  if (typeof content !== "string" || !content.trim() || content.length > PROJECT_SUMMARY_MAX_CHARACTERS) throw Error("Proof card content must contain 1–4,000 characters.");
  if (status !== "draft" && status !== "reviewed") throw Error("Proof card status must be draft or reviewed.");
  return { content: content.trim(), status };
}
