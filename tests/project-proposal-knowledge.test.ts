import test from "node:test";
import assert from "node:assert/strict";
import { buildCatalogKnowledge, evidenceExcerpt } from "../lib/project-proposal-knowledge";
import type { ProjectCatalogEntry } from "../lib/project-catalog";

function project(name: string): ProjectCatalogEntry { return { projectId: `catalog:${name}`, name, summary: `${name} Stripe integration`, websiteUrls: [`https://${name.toLowerCase()}.example.org/`], demoUrls: ["https://www.youtube.com/watch?v=synthetic"], caseStudyUrls: ["https://drive.google.com/file/d/syntheticCaseABC/view"], technicalCaseStudyUrls: [], issues: [], source: { spreadsheetId: "synthetic", tab: "Updated Demos", row: 2 } }; }
const files = [{ file: "AGENTS.md", content: "Do not invent experience. Keep client confidentiality." }, { file: "_reference/portfolio/case-study-other.md", content: "# Other Project\nUnrelated private technical details must not enter selected proof." }];

test("manual catalog picks supply only chosen documents, source manifest and documented demo links", async () => {
  const entries = [project("Payments"), project("Voice")], read: string[] = [];
  const pack = await buildCatalogKnowledge("# Fix Stripe webhook\n## Required Skills\nStripe", "ZAIN", files, { mode: "manual", projectIds: [entries[1].projectId] }, { catalog: async () => ({ projects: entries, warnings: [] }), readCases: async entry => { read.push(entry.projectId); return { documents: [{ fileId: "syntheticCaseABC", name: "case.md", url: entry.caseStudyUrls[0], text: "Grounded Voice proof from approved Drive case study.", truncated: false }], warnings: [] }; } });
  assert.deepEqual(read, [entries[1].projectId]);
  assert.match(pack.content, /Grounded Voice proof/); assert.doesNotMatch(pack.content, /Unrelated private technical details/);
  assert.equal(pack.evidence.selectionMode, "manual"); assert.equal(pack.evidence.studies[0].project, "Voice");
  assert.equal(pack.evidence.studies[0].demoLinks?.length, 1);
  assert.equal(pack.evidence.studies[0].documents?.[0].characters, "Grounded Voice proof from approved Drive case study.".length);
  assert.ok(pack.evidence.warnings.some(warning => warning.includes("not been watched")));
});

test("up to three project choices fit a bounded prompt; stale/missing evidence is disclosed", async () => {
  const entries = [project("One"), project("Two"), project("Three")];
  const pack = await buildCatalogKnowledge("Stripe", "HASSAN", files, { mode: "manual", projectIds: entries.map(entry => entry.projectId) }, { catalog: async () => ({ projects: entries, warnings: ["Using last-good catalog"] }), readCases: async entry => ({ documents: [{ fileId: "synthetic", name: "technical.md", url: entry.caseStudyUrls[0], text: Array.from({ length: 1000 }, (_, index) => `## Section ${index}\nStripe idempotency proof ${index}.`).join("\n\n"), truncated: true }], warnings: [] }) });
  assert.equal(pack.evidence.studies.length, 3); assert.ok(pack.content.length <= 80_000);
  assert.match(pack.evidence.warnings.join(" "), /last-good|excerpt/);
  assert.ok(pack.evidence.studies.every(study => study.documents?.[0].truncated));
});

test("external confidentiality labels suppress URLs while bundled project content is never supplied", async () => {
  const entry = project("Private App");
  entry.summary = "Confidential client project";
  const pack = await buildCatalogKnowledge("Stripe", "ZAIN", [{ file: "_reference/portfolio/case-study-private.md", content: "# Private App\nBUNDLED_PROOF_MUST_NOT_ENTER_PROMPT" }], { mode: "manual", projectIds: [entry.projectId] }, { catalog: async () => ({ projects: [entry], warnings: [] }), readCases: async () => ({ documents: [], warnings: ["Drive permission denied"] }) });
  assert.equal(pack.evidence.studies[0].confidential, true); assert.deepEqual(pack.evidence.studies[0].links, []);
  assert.match(pack.evidence.warnings.join(" "), /Drive permission denied/);
  assert.ok(!pack.content.includes("https://private app"));
  assert.doesNotMatch(pack.content, /BUNDLED_PROOF_MUST_NOT_ENTER_PROMPT/);
});

test("excerpt retrieval includes relevant late paragraphs and marks excerpts explicitly", () => {
  const text = ["# Project context", ...Array.from({ length: 30 }, (_, index) => `Unrelated frontend paragraph ${index} ${"layout ".repeat(20)}`), "## Stripe idempotency\nA unique payment key prevented duplicate webhook orders."].join("\n\n");
  const excerpt = evidenceExcerpt(text, "Stripe webhook idempotency", 1000);
  assert.match(excerpt.text, /unique payment key/); assert.ok(excerpt.truncated); assert.ok(excerpt.text.length <= 1100);
});

test("internal document planning notes do not suppress a public project's documented links", async () => {
  const entry = project("Public App");
  const pack = await buildCatalogKnowledge("Stripe", "ZAIN", files, { mode: "manual", projectIds: [entry.projectId] }, { catalog: async () => ({ projects: [entry], warnings: [] }), readCases: async () => ({ documents: [{ fileId: "synthetic", name: "technical.md", url: entry.caseStudyUrls[0], text: "# Public App\n**Sharing note.** A section lists hardening items for internal planning. Remove that section before sharing this document outside the team.\n\nStripe integration capability.", truncated: false }], warnings: [] }) });
  assert.equal(pack.evidence.studies[0].confidential, false);
  assert.ok(pack.evidence.studies[0].demoLinks?.length);
  const privatePack = await buildCatalogKnowledge("Stripe", "ZAIN", files, { mode: "manual", projectIds: [entry.projectId] }, { catalog: async () => ({ projects: [entry], warnings: [] }), readCases: async () => ({ documents: [{ fileId: "synthetic", name: "business.md", url: entry.caseStudyUrls[0], text: "# Public App\n**Client:** confidential under NDA\nDocumented technical capability.", truncated: false }], warnings: [] }) });
  assert.equal(privatePack.evidence.studies[0].confidential, true);
  assert.deepEqual(privatePack.evidence.studies[0].links, []);
});
