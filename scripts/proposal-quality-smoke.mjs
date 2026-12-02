import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { loopbackCheck } from "./loopback-check.mjs";

// Explicitly authorized live subscription check: one synthetic job, one draft
// and one revision. No Upwork action, source-Sheet write or credential export.
if (process.argv[2] !== "--generate-verification-draft") throw Error("Use --generate-verification-draft only when live CLI validation is authorized.");
const origin = new URL(process.env.DASHBOARD_ORIGIN), [account] = JSON.parse(process.env.DASHBOARD_USERS_JSON), secret = process.env.DASHBOARD_SESSION_SECRET;
if (origin.protocol !== "https:" || !account?.hash || !secret || secret.length < 32) throw Error("Runtime authentication is not configured.");
const sign = value => createHmac("sha256", secret).update(value).digest("base64url");
const token = Buffer.from(JSON.stringify({ email: account.email, revision: sign(account.hash), exp: Date.now() + 15 * 60_000, nonce: randomBytes(16).toString("hex") })).toString("base64url");
const cookie = `agency_session=${token}.${sign(token)}`;
async function call(route, payload) {
  const response = await loopbackCheck(new URL("http://127.0.0.1:3000"), route, { method: payload === undefined ? "GET" : "POST", headers: { host: origin.host, origin: origin.origin, cookie, "content-type": "application/json" }, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }) });
  const body = await response.json();
  if (response.status < 200 || response.status >= 300) throw Error(`${route}: ${body.error || response.status}`);
  return body;
}
const catalog = await call("/api/project-catalog");
const project = catalog.projects.find(project => project.name.toLowerCase() === "aiora" && project.caseStudyUrls.length);
assert.ok(project, "The approved Aiora external catalog entry and case study must be available for this opt-in check.");
const recordId = `verification:${randomUUID()}`;
const record = { recordId, kind: "relevant-jobs", source: { spreadsheetId: "synthetic-verification-only", tab: "No source Sheet", row: 1 }, issues: ["Synthetic validation, not a real client or Upwork listing."], fields: { "Job ID": recordId, "Job Title": "[Verification only] Hotel supplier search consistency", "Job Type": "Fixed", "Budget Max": "1800", "Budget Currency": "USD", "Required Skills": "Next.js, Supabase, PostgreSQL, hotel supplier API integration" } };
const projectSelection = { mode: "manual", projectIds: [project.projectId] };
assert.equal((await call("/api/integrations/proposal-context", { action: "check", profile: "ZAIN", record })).ready, false);
const intake = { description: "SYNTHETIC VALIDATION ONLY, NOT A REAL CLIENT. Our Next.js and Supabase/PostgreSQL hotel-search SaaS receives out-of-order supplier responses: old searches overwrite new search results. Add request versioning or cancellation so the latest search wins. Supplier retries also create duplicate offer records; make writes idempotent using the supplier/rate identity. Preserve the existing search filters and include regression tests for delayed responses and repeated delivery. Do not add payment features or promise delivery dates. Begin the proposal with: Supplier data first. Explain a concrete first implementation step and relevant documented agency experience.", screeningStatus: "provided", screeningQuestions: "How would you prevent stale supplier responses from replacing a newer search?\nHow would you test retries without duplicate offers?", ownerNotes: "Use only the selected external Aiora evidence. Distinguish a proposed solution from features already documented in the case study. Keep the original two questions separate from the cover letter." };
await call("/api/integrations/proposal-context", { action: "save", recordId, profile: "ZAIN", baseRevision: 0, intake });
const preview = await call("/api/integrations/proposal-context", { action: "preview", profile: "ZAIN", record, projectSelection });
assert.ok(preview.ready); assert.equal(preview.upworkAccess, false);
assert.ok(preview.evidence.studies.length === 1 && preview.evidence.studies[0].documents.length > 0);
assert.ok(!preview.input.sources.some(source => source.startsWith("_reference/portfolio/")));
console.log(JSON.stringify({ stage: "preflight", descriptionCharacters: intake.description.length, skills: preview.skills.map(skill => skill.name), selectedProject: project.name, readableDocuments: preview.evidence.studies[0].documents.length, promptBytes: preview.bytes, wordCeiling: preview.wordLimit }));
const prepared = await call("/api/integrations/routines", { profile: "ZAIN", records: [record], projectSelections: { [recordId]: projectSelection } });
console.log(JSON.stringify({ stage: "prepared", routine: prepared.folder }));
const run = await call("/api/integrations/routines/run", { routine: prepared.folder, model: "chatgpt" });
assert.equal(run.count, 1, "Synthetic generation did not produce one draft.");
const listing = await call(`/api/integrations/routines?routine=${encodeURIComponent(prepared.folder)}`), job = listing.summary.jobs[0];
const query = new URLSearchParams({ routine: prepared.folder, jobFile: job.jobFile });
let snapshot = await call(`/api/integrations/routines/revisions?${query}`);
function validate(snapshot) {
  const proposal = snapshot.result.proposal, words = proposal.trim().split(/\s+/).length;
  assert.match(proposal, /supplier data first/i); assert.match(proposal, /stale|latest|out.of.order|newer|cancel|version/i); assert.match(proposal, /duplicate|idempoten|retr(?:y|ies)|unique/i); assert.match(proposal, /test/i); assert.match(proposal, /Aiora/i);
  assert.ok(snapshot.history.evidence.studies[0].links.some(link => proposal.includes(link)), "Proposal must include a documented selected-project URL.");
  assert.ok(words >= 120 && words <= snapshot.history.evidence.wordLimit, `Synthetic substantial-scope draft has ${words} words; expected 120 to configured ceiling.`);
  for (const question of intake.screeningQuestions.split("\n")) assert.ok(snapshot.result.screeningAnswers.includes(question), "An exact supplied screening question was lost.");
  assert.ok(!/pending verification/i.test(snapshot.result.screeningAnswers));
  return words;
}
const firstWords = validate(snapshot);
const firstInput = await call(`/api/integrations/routines/revisions?${query}&input=${snapshot.history.entries[0].id}`);
assert.equal(firstInput.input.prompt, preview.input.prompt, "The initial CLI input differs from the saved preflight preview.");
console.log(JSON.stringify({ stage: "drafted", words: firstWords, proposal: snapshot.result.proposal, screeningAnswers: snapshot.result.screeningAnswers }));
const revised = await call("/api/integrations/routines/revisions", { routine: prepared.folder, jobFile: job.jobFile, model: "chatgpt", baseHash: snapshot.baseHash, projectSelection, instruction: "Refine the implementation explanation: keep the latest-search response guard, idempotent supplier/rate writes and regression tests explicit. Preserve the required opening phrase, selected Aiora public proof and both exact screening questions. Keep the cover letter between 140 and 280 words, without padding, personal credentials or invented commitments." });
assert.equal(revised.applied, true);
snapshot = await call(`/api/integrations/routines/revisions?${query}`);
assert.equal(snapshot.history.entries.length, 2);
const revisedWords = validate(snapshot);
console.log(JSON.stringify({ stage: "verified", routine: prepared.folder, initialWords: firstWords, revisedWords, versions: snapshot.history.entries.length, proposal: snapshot.result.proposal, checks: snapshot.checks, submitted: false, reviewUrl: `${origin.origin}/bd/upwork?${new URLSearchParams({ view: "apply", profile: "ZAIN", job: recordId, pane: "proposal" })}` }, null, 2));
