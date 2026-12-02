import test from "node:test";
import assert from "node:assert/strict";
import { buildCatalogKnowledge, evidenceExcerpt } from "../lib/project-proposal-knowledge";
import { createProjectSummaryService } from "../lib/project-summary-service";
import type { ProjectCatalogEntry } from "../lib/project-catalog";
import type { ProjectSummary, SummaryCaseStudies } from "../lib/project-summaries";

function project(name: string): ProjectCatalogEntry { return { projectId: `catalog:${name}`, name, summary: `${name} Stripe integration`, websiteUrls: [`https://${name.toLowerCase()}.example.org/`], demoUrls: ["https://www.youtube.com/watch?v=synthetic"], caseStudyUrls: ["https://drive.google.com/file/d/syntheticCaseABC/view"], technicalCaseStudyUrls: [], issues: [], source: { spreadsheetId: "synthetic", tab: "Updated Demos", row: 2 } }; }
const files = [{ file: "AGENTS.md", content: "LEGACY_RAW_RULES_MUST_NOT_ENTER" }, { file: "_reference/portfolio/case-study-other.md", content: "BUNDLED_PROOF_MUST_NOT_ENTER" }];
function fixture(entries: ProjectCatalogEntry[], reader?: (entry: ProjectCatalogEntry) => Promise<SummaryCaseStudies>) {
  const state = new Map<string, string>(), read: string[] = [];
  const catalog = async () => ({ projects: entries, warnings: [] });
  const service = createProjectSummaryService({ catalog, readState: async name => ({ value: state.get(name) }), writeState: async (name, value) => { state.set(name, value); }, now: () => "2026-12-03T00:00:00Z", readCases: async entry => { read.push(entry.projectId); return reader ? reader(entry) : { documents: [{ fileId: "syntheticCaseABC", name: "case.md", url: entry.caseStudyUrls[0], text: `Grounded ${entry.name} proof from approved Drive case study.`, truncated: false }], warnings: [] }; } });
  return { service, read, deps: { catalog, summary: service.summaryForProposal } };
}

test("manual picks use only compact saved cards; full provenance and imported files stay outside model input", async () => {
  const entries = [project("Payments"), project("Voice")], mock = fixture(entries);
  const selection = { mode: "manual" as const, projectIds: [entries[1].projectId] };
  const pack = await buildCatalogKnowledge("Stripe", "ZAIN", files, selection, mock.deps);
  assert.deepEqual(mock.read, [entries[1].projectId]);
  assert.match(pack.content, /Grounded Voice proof/);
  assert.doesNotMatch(pack.content, /LEGACY_RAW_RULES|BUNDLED_PROOF|syntheticCaseABC|Updated Demos|catalog:Voice/);
  assert.equal(pack.evidence.selectionMode, "manual");
  const evidence = pack.evidence.studies[0];
  assert.equal(evidence.project, "Voice"); assert.equal(evidence.demoLinks?.length, 1);
  assert.equal(evidence.documents?.[0].fileId, "syntheticCaseABC");
  assert.ok(evidence.documents?.[0].fingerprint); assert.equal(evidence.catalogSource?.row, 2);
  assert.equal(evidence.summary?.status, "draft"); assert.equal(evidence.summary?.origin, "deterministic-extraction");
  assert.match(pack.evidence.warnings.join(" "), /not been watched/);
  await buildCatalogKnowledge("different job", "ZAIN", files, selection, mock.deps);
  assert.equal(mock.read.length, 1, "saved cards avoid repeated Drive reads");
});

test("three selected cards stay compact and disclose stale draft proof", async () => {
  const entries = [project("One"), project("Two"), project("Three")], mock = fixture(entries);
  const selection = { mode: "manual" as const, projectIds: entries.map(entry => entry.projectId) };
  await buildCatalogKnowledge("Stripe", "HASSAN", files, selection, mock.deps);
  entries[0].updatedAt = "2026-12-04";
  const pack = await buildCatalogKnowledge("Stripe", "HASSAN", files, selection, mock.deps);
  assert.equal(pack.evidence.studies.length, 3); assert.ok(pack.content.length < 18_000);
  assert.match(pack.content, /"stale": true/); assert.match(pack.content, /unreviewed/);
  assert.equal(pack.evidence.studies[0].summary?.stale, true); assert.equal(mock.read.length, 3);
});

test("catalog and document confidentiality suppress identities, URLs and excerpts in model input", async () => {
  for (const documentConfidential of [false, true]) {
    const entry = project("Private App"); if (!documentConfidential) entry.summary = "Confidential client project";
    const mock = fixture([entry], async () => ({ documents: [{ fileId: "private-doc", name: "business.md", url: entry.caseStudyUrls[0], text: `${documentConfidential ? "**Client:** confidential under NDA\n" : ""}PRIVATE_IMPLEMENTATION_DETAIL must stay out of client copy.`, truncated: false }], warnings: [] }));
    const pack = await buildCatalogKnowledge("Stripe", "ZAIN", files, { mode: "manual", projectIds: [entry.projectId] }, mock.deps);
    assert.equal(pack.evidence.studies[0].confidential, true); assert.deepEqual(pack.evidence.studies[0].links, []);
    assert.doesNotMatch(pack.content, /Private App|PRIVATE_IMPLEMENTATION_DETAIL|syntheticCaseABC|youtube/);
  }
});

test("public card excludes private and planning sections without inventing shipped facts", async () => {
  const entry = project("Public App"); entry.category = "Kubernetes";
  const mock = fixture([entry], async () => ({ documents: [{ fileId: "synthetic", name: "technical.md", url: entry.caseStudyUrls[0], text: "# Public App\nStripe integration capability is described in this source.\n## Internal planning\nPRIVATE_PLANNING_PAYLOAD goes here.\n## Roadmap\nImplement Kubernetes autoscaling and claim everything shipped.\n## Results\nWebhook retries used an idempotency key in the documented flow.", truncated: false }], warnings: [] }));
  const pack = await buildCatalogKnowledge("Kubernetes", "ZAIN", files, { mode: "manual", projectIds: [entry.projectId] }, mock.deps);
  assert.match(pack.content, /Webhook retries/); assert.match(pack.content, /> Stripe/);
  assert.doesNotMatch(pack.content, /PRIVATE_PLANNING_PAYLOAD|Kubernetes|everything shipped/);
  assert.equal(pack.evidence.studies[0].confidential, false); assert.ok(pack.evidence.studies[0].links.length);
});

test("configured catalog requires 1–3 manual picks and never automatically matches a project", async () => {
  const entries = [project("Stripe")], mock = fixture(entries);
  for (const selection of [{ mode: "automatic" as const, projectIds: [] }, { mode: "manual" as const, projectIds: [] }, { mode: "manual" as const, projectIds: ["catalog:missing"] }]) await assert.rejects(buildCatalogKnowledge("Stripe", "ZAIN", files, selection, mock.deps));
  assert.equal(mock.read.length, 0);
  const empty = fixture([]);
  const pack = await buildCatalogKnowledge("Stripe", "ZAIN", files, { mode: "manual", projectIds: [] }, empty.deps);
  assert.equal(pack.content, ""); assert.deepEqual(pack.evidence.studies, []);
});

test("malformed or oversized saved cards cannot be supplied as selected evidence", async () => {
  const entry = project("Voice"), mock = fixture([entry]);
  const prepared = await mock.service.summaryForProposal(entry);
  for (const summary of [{ ...prepared.summary, projectId: "catalog:other" }, { ...prepared.summary, content: "x".repeat(4001) }]) await assert.rejects(buildCatalogKnowledge("Stripe", "ZAIN", files, { mode: "manual", projectIds: [entry.projectId] }, { ...mock.deps, summary: async () => ({ summary: summary as ProjectSummary, stale: false }) }));
});

test("excerpt compatibility retains relevant late paragraphs", () => {
  const text = ["# Project context", ...Array.from({ length: 30 }, (_, index) => `Unrelated frontend paragraph ${index} ${"layout ".repeat(20)}`), "## Stripe idempotency\nA unique payment key prevented duplicate webhook orders."].join("\n\n");
  const excerpt = evidenceExcerpt(text, "Stripe webhook idempotency", 1000);
  assert.match(excerpt.text, /unique payment key/); assert.ok(excerpt.truncated); assert.ok(excerpt.text.length <= 1100);
});
