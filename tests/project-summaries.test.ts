import test from "node:test";
import assert from "node:assert/strict";
import { createProjectSummaryService, ProjectSummaryConflict, projectSummaryStateName } from "../lib/project-summary-service";
import { WritingConflict } from "../lib/writing-settings";
import { extractiveSummaryContent, projectIsConfidential, safeProofQuotes, validateSummaryEdit } from "../lib/project-summaries";
import type { ProjectCatalogEntry } from "../lib/project-catalog";
import type { SummaryCaseStudies } from "../lib/project-summaries";

function project(): ProjectCatalogEntry { return { projectId: "catalog:synthetic-atlas", name: "Atlas", summary: "A documented workflow coordinates support requests across an operations team.", category: "Unverified cloud architecture", updatedAt: "2026-12-01", caseStudyUrls: ["https://docs.google.com/document/d/synthetic-atlas/edit"], technicalCaseStudyUrls: [], websiteUrls: ["https://atlas.example.org/"], demoUrls: [], issues: [], source: { spreadsheetId: "synthetic", tab: "Projects", row: 2 } }; }
function fixture() {
  const entry = project(), files = new Map<string, { value: string; etag: string }>();
  let counter = 0, reads = 0, now = "2026-12-03T00:00:00Z", catalogWarnings: string[] = [];
  let cases: SummaryCaseStudies = { documents: [{ fileId: "synthetic-atlas", name: "Atlas case study", url: entry.caseStudyUrls[0], text: "# Atlas\nThe source describes a support queue with assignment and resolution tracking.\n## Internal only\nPRIVATE_SOURCE_DETAILS that must stay out of proof.\n## Planned improvements\nFuture implementation uses imaginary autoscaling.\n## Evidence\nThe documented interface groups incoming requests by the responsible team.", truncated: false }], warnings: [] };
  let sourceError = false;
  const deps = {
    catalog: async () => ({ projects: [entry], warnings: catalogWarnings }),
    now: () => now,
    readState: async (name: string) => ({ ...files.get(name) }),
    writeState: async (name: string, value: string, etag?: string, create = false) => {
      const previous = files.get(name);
      if (create && previous || etag && previous?.etag !== etag) throw new WritingConflict("Synthetic compare-and-swap conflict");
      files.set(name, { value, etag: String(++counter) });
    },
    readCases: async () => { reads++; if (sourceError) throw Error("UPSTREAM_PRIVATE_ERROR must not leak"); return structuredClone(cases); },
  };
  const service = createProjectSummaryService(deps);
  return { entry, deps, service, files, reads: () => reads, setCases(value: SummaryCaseStudies) { cases = value; }, fail() { sourceError = true; }, setNow(value: string) { now = value; }, warn(value: string[]) { catalogWarnings = value; } };
}

test("read/list do not prepare; generation prepares once and persists compact deterministic drafts", async () => {
  const mock = fixture();
  assert.deepEqual(await mock.service.read(mock.entry.projectId), { summary: null, stale: false });
  assert.deepEqual(await mock.service.list(), { summaries: [] }); assert.equal(mock.reads(), 0);
  const first = await mock.service.summaryForProposal(mock.entry);
  assert.equal(first.summary.schemaVersion, 1); assert.equal(first.summary.revision, 1);
  assert.equal(first.summary.status, "draft"); assert.equal(first.summary.origin, "deterministic-extraction");
  assert.equal(first.summary.sourceUpdatedAt, "2026-12-01"); assert.equal(first.stale, false);
  assert.equal(first.summary.generatedAt, first.summary.updatedAt); assert.equal(first.summary.sourceFingerprint.length, 64);
  assert.equal(first.summary.documents[0].fileId, "synthetic-atlas"); assert.equal(first.summary.documents[0].fingerprint.length, 64);
  assert.ok(first.summary.content.length <= 4000);
  const words = first.summary.content.split(/\s+/).length;
  assert.ok(words <= 300, `word count: ${words}`);
  assert.match(first.summary.content, /> The source describes/); assert.match(first.summary.content, /not an AI summary/);
  assert.doesNotMatch(first.summary.content, /PRIVATE_SOURCE_DETAILS|imaginary autoscaling|Unverified cloud architecture/);
  assert.ok(![...mock.files.values()].some(file => file.value.includes("PRIVATE_SOURCE_DETAILS")), "long document text is not persisted");
  await mock.service.summaryForProposal(mock.entry); await mock.service.list();
  const restarted = createProjectSummaryService(mock.deps); await restarted.summaryForProposal(mock.entry);
  assert.equal(mock.reads(), 1, "persistent card survives service restart without another source read");
});

test("summary extraction prioritizes later delivered technical proof over introductory domain lists", () => {
  const source = ["# Travel project", ...Array.from({ length: 20 }, (_, i) => `- A generic travel booking item number ${i} for a customer's itinerary`),
    "## Public summary", "Tech Emulsion built a React application with a Node.js backend, PostgreSQL and OpenAI, connecting conversational intake to validated editable results.",
    "## Implemented stack", "| Redis | Recurring background worker | Confirmed |", "## Planned roadmap", "We will add imaginary telepathy integrations next year."].join("\n");
  const quotes = safeProofQuotes(source, 100).join("\n");
  assert.match(quotes, /Tech Emulsion built a React application/);
  assert.match(quotes, /Redis/);
  assert.doesNotMatch(quotes, /telepathy/);
  assert.ok((quotes.match(/generic travel/g) || []).length <= 1);
});

test("explicit project sharing restrictions remain confidential without hiding public projects with internal subsections", () => {
  const entry = project();
  const cases = (text: string): SummaryCaseStudies => ({ documents: [{ fileId: "synthetic", name: "case.md", url: entry.caseStudyUrls[0], text, truncated: false }], warnings: [] });
  assert.equal(projectIsConfidential(entry, cases("# Atlas\nSharing: confidential under NDA\nSupported application details.")), true);
  assert.equal(projectIsConfidential(entry, cases("# Atlas\n## Internal only\nPrivate planning details\n## Public overview\nDocumented application details.")), false);
});

test("explicit prepare refreshes source and saves revisions; owner review is explicit and conflict-safe", async () => {
  const mock = fixture();
  const first = await mock.service.prepare(mock.entry.projectId, 0);
  mock.setNow("2026-12-04T00:00:00Z");
  const reviewed = await mock.service.save(mock.entry.projectId, 1, "Owner-approved support queue proof.", "reviewed");
  assert.equal(reviewed.summary.revision, 2); assert.equal(reviewed.summary.status, "reviewed");
  assert.equal(reviewed.summary.origin, "owner-edited"); assert.equal(reviewed.summary.generatedAt, first.summary.generatedAt);
  assert.equal(reviewed.summary.updatedAt, "2026-12-04T00:00:00Z"); assert.equal(mock.reads(), 1);
  assert.equal((await mock.service.readRevision(mock.entry.projectId, 1))?.content, first.summary.content);
  await assert.rejects(mock.service.save(mock.entry.projectId, 1, "stale tab", "draft"), ProjectSummaryConflict);
  await assert.rejects(mock.service.prepare(mock.entry.projectId, 1), ProjectSummaryConflict); assert.equal(mock.reads(), 1);
  const refresh = await mock.service.prepare(mock.entry.projectId, 2);
  assert.equal(refresh.summary.revision, 3); assert.equal(refresh.summary.status, "draft"); assert.equal(mock.reads(), 2);
  assert.equal((await mock.service.readRevision(mock.entry.projectId, 2))?.content, reviewed.summary.content);
});

test("concurrent saves and independent hosted-style services reject lost updates", async () => {
  const mock = fixture(); await mock.service.prepare(mock.entry.projectId, 0);
  const other = createProjectSummaryService(mock.deps);
  const results = await Promise.allSettled([mock.service.save(mock.entry.projectId, 1, "first owner content", "reviewed"), other.save(mock.entry.projectId, 1, "second owner content", "reviewed")]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  const failure = results.find(result => result.status === "rejected");
  assert.ok(failure?.status === "rejected" && failure.reason instanceof ProjectSummaryConflict);
  assert.equal((await mock.service.read(mock.entry.projectId)).summary?.revision, 2);
  assert.ok(await mock.service.readRevision(mock.entry.projectId, 1));
});

test("concurrent missing-card generation reads Drive only once", async () => {
  const mock = fixture();
  const results = await Promise.all([mock.service.summaryForProposal(mock.entry), mock.service.summaryForProposal(mock.entry)]);
  assert.deepEqual(results[0], results[1]); assert.equal(mock.reads(), 1);
});

test("catalog dates/links mark saved cards stale and owner edits cannot imply a source refresh", async () => {
  const mock = fixture(); const original = await mock.service.prepare(mock.entry.projectId, 0);
  mock.entry.source.row = 30;
  assert.equal((await mock.service.read(mock.entry.projectId)).stale, false, "row movement alone is harmless");
  mock.entry.updatedAt = "2026-12-05";
  mock.entry.caseStudyUrls = ["https://docs.google.com/document/d/replacement-synthetic/edit"];
  const stale = await mock.service.summaryForProposal(mock.entry);
  assert.equal(stale.stale, true); assert.equal(stale.summary.sourceUpdatedAt, "2026-12-01"); assert.equal(mock.reads(), 1);
  const edited = await mock.service.save(mock.entry.projectId, 1, "Owner edited old proof", "reviewed");
  assert.equal(edited.stale, true); assert.equal(edited.summary.sourceFingerprint, original.summary.sourceFingerprint);
  assert.match(edited.summary.warnings.join(" "), /stale/);
  const refreshed = await mock.service.prepare(mock.entry.projectId, 2);
  assert.equal(refreshed.stale, false); assert.equal(refreshed.summary.sourceUpdatedAt, "2026-12-05");
  assert.notEqual(refreshed.summary.sourceFingerprint, original.summary.sourceFingerprint);
});

test("source errors and partial last-good reader responses preserve saved content and timestamps", async () => {
  for (const thrown of [true, false]) {
    const mock = fixture(); await mock.service.prepare(mock.entry.projectId, 0);
    const old = await mock.service.save(mock.entry.projectId, 1, "Reviewed last-good content", "reviewed");
    mock.setNow("2026-12-05T00:00:00Z"); mock.entry.updatedAt = "2026-12-05";
    if (thrown) mock.fail(); else mock.setCases({ documents: [{ fileId: "cached", name: "Cached case study", url: mock.entry.caseStudyUrls[0], text: "OLD_CACHED_EXCERPT that must not replace the reviewed card.", truncated: false }], warnings: ["Drive refresh failed; using last-good cached case-study data, which may be stale."] });
    const failed = await mock.service.prepare(mock.entry.projectId, 2);
    assert.equal(failed.summary.content, old.summary.content); assert.equal(failed.summary.revision, 2);
    assert.equal(failed.summary.status, "reviewed"); assert.equal(failed.summary.updatedAt, old.summary.updatedAt);
    assert.equal(failed.summary.sourceUpdatedAt, old.summary.sourceUpdatedAt); assert.equal(failed.stale, true);
    assert.doesNotMatch(JSON.stringify(failed), /UPSTREAM_PRIVATE_ERROR|OLD_CACHED_EXCERPT/);
    const restarted = createProjectSummaryService(mock.deps);
    assert.equal((await restarted.read(mock.entry.projectId)).stale, true);
    await restarted.summaryForProposal(mock.entry); assert.equal(mock.reads(), 2);
  }
});

test("first source failure persists a clearly stale draft without automatic retries", async () => {
  const mock = fixture(); mock.fail();
  const card = await mock.service.summaryForProposal(mock.entry);
  assert.equal(card.stale, true); assert.equal(card.summary.status, "draft"); assert.equal(card.summary.documents.length, 0);
  assert.match(card.summary.warnings.join(" "), /incomplete|failed/);
  await mock.service.summaryForProposal(mock.entry); assert.equal(mock.reads(), 1);
});

test("documents and catalog confidentiality are detected, and newly private catalog labels apply to saved cards", async () => {
  const mock = fixture(); await mock.service.prepare(mock.entry.projectId, 0);
  mock.entry.status = "Internal-only project";
  const saved = await mock.service.read(mock.entry.projectId);
  assert.equal(saved.summary?.confidential, true); assert.deepEqual(saved.summary?.websiteUrls, []);
  mock.entry.status = "Public";
  mock.setCases({ documents: [{ fileId: "private", name: "Atlas case study", url: mock.entry.caseStudyUrls[0], text: "# Atlas\n**Client:** confidential under NDA\nPRIVATE_CLIENT_DATA with an implementation claim.", truncated: false }], warnings: [] });
  const refreshed = await mock.service.prepare(mock.entry.projectId, 1);
  assert.equal(refreshed.summary.confidential, true); assert.deepEqual(refreshed.summary.websiteUrls, []);
  assert.doesNotMatch(refreshed.summary.content, /PRIVATE_CLIENT_DATA/);
});

test("injected IDs are catalog-resolved; malformed cards, oversized edits and secret edits fail without source mutation", async () => {
  const mock = fixture();
  for (const id of ["https://evil.example/", "catalog:missing", "../../data.json"]) await assert.rejects(mock.service.prepare(id, 0));
  assert.equal(mock.reads(), 0); assert.equal(mock.files.size, 0);
  await mock.service.summaryForProposal({ ...mock.entry, caseStudyUrls: ["https://evil.example/"] });
  assert.equal((await mock.service.read(mock.entry.projectId)).summary?.documents[0].url, mock.entry.caseStudyUrls[0]);
  for (const content of ["", " ", "x".repeat(4001), "API_KEY=synthetic-secret"]) await assert.rejects(mock.service.save(mock.entry.projectId, 1, content, "reviewed"));
  await assert.rejects(mock.service.save(mock.entry.projectId, 1, "valid text", "verified"));
  assert.equal((await mock.service.read(mock.entry.projectId)).summary?.revision, 1);
  mock.files.set(projectSummaryStateName(mock.entry.projectId), { value: '{"schemaVersion":200}', etag: "corrupt" });
  await assert.rejects(mock.service.prepare(mock.entry.projectId, 0), /Invalid saved/);
  assert.equal(mock.reads(), 1);
});

test("source redaction precedes extraction and catalog-warning freshness is disclosed", async () => {
  const mock = fixture();
  mock.entry.summary = "API_KEY=synthetic-catalog-secret";
  mock.setCases({ documents: [{ fileId: "synthetic-atlas", name: "Atlas", url: mock.entry.caseStudyUrls[0], text: "API_KEY=synthetic-doc-secret\nA documented support queue routes customer requests to the responsible team.", truncated: true }], warnings: ["Text was truncated."] });
  mock.warn(["Using last-good catalog data."]);
  const card = await mock.service.prepare(mock.entry.projectId, 0);
  assert.doesNotMatch(JSON.stringify(card), /synthetic-catalog-secret|synthetic-doc-secret/);
  assert.equal(card.stale, true); assert.equal(card.summary.documents[0].truncated, true);
});

test("pure extraction omits private/planned sections and retains complete literal evidence", () => {
  assert.deepEqual(safeProofQuotes("## Roadmap\nAn imaginary future feature with unsupported claims.\n## Delivered\nA source sentence about a workflow that is long enough to quote."), ["A source sentence about a workflow that is long enough to quote."]);
  assert.deepEqual(safeProofQuotes("**Internal notes**\nA private payload is excluded.\n**Evidence**\nThis complete source sentence can be quoted without changing its words."), ["This complete source sentence can be quoted without changing its words."]);
  const empty = extractiveSummaryContent(project(), { documents: [], warnings: [] }, false);
  assert.ok(empty.length <= 4000); assert.match(empty, /No suitable public proof/);
  assert.throws(() => validateSummaryEdit("x".repeat(4001), "draft"));
});
