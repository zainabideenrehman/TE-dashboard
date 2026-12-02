import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import http from "node:http";

// Explicit opt-in: creates one clearly labeled synthetic job, draft and revision
// on this dashboard only. Never writes a Sheet or submits an Upwork application.
if (process.argv[2] !== "--generate-verification-draft") throw Error("Run with --generate-verification-draft only when a live CLI verification is authorized.");
const origin = new URL(process.env.DASHBOARD_ORIGIN);
const [account] = JSON.parse(process.env.DASHBOARD_USERS_JSON);
const secret = process.env.DASHBOARD_SESSION_SECRET;
if (origin.protocol !== "https:" || !account?.hash || !secret || secret.length < 32) throw Error("Runtime authentication is not configured.");
const sign = value => createHmac("sha256", secret).update(value).digest("base64url");
const token = Buffer.from(JSON.stringify({ email: account.email, revision: sign(account.hash), exp: Date.now() + 15 * 60_000, nonce: randomBytes(16).toString("hex") })).toString("base64url");
const cookie = `agency_session=${token}.${sign(token)}`;
async function call(route, body) {
  // This Node version's fetch drops a supplied Host header. Use core HTTP so
  // loopback verification preserves the real proxy Host + Origin exactly.
  return new Promise((resolve, reject) => {
    const request = http.request({ hostname: "127.0.0.1", port: 3000, path: route, method: body === undefined ? "GET" : "POST", headers: { Host: origin.host, Origin: origin.origin, Cookie: cookie, "Content-Type": "application/json" } }, response => {
      let content = ""; response.setEncoding("utf8"); response.on("data", chunk => { content += chunk; }); response.on("error", reject);
      response.on("end", () => { try { const result = JSON.parse(content); if (response.statusCode < 200 || response.statusCode >= 300) reject(Error(`${route}: ${result.error || response.statusCode}`)); else resolve(result); } catch { reject(Error(`${route}: unreadable verification response`)); } });
    });
    request.setTimeout(300_000, () => request.destroy(Error("Verification request timed out."))); request.on("error", reject);
    request.end(body === undefined ? undefined : JSON.stringify(body));
  });
}
const status = await call("/api/chat/status");
assert.ok(status.statuses.some(item => item.model === "chatgpt" && item.loggedIn), "Codex must be logged in before this check.");
const catalog = await call("/api/project-catalog");
const proof = catalog.projects.find(project => /^funnelstudio$/i.test(project.name));
assert.ok(proof, "Choose the documented FunnelStudio catalog project explicitly for this verification.");
const projectSelection = { mode: "manual", projectIds: [proof.projectId] };
let recordId = `verification:${randomUUID()}`;
const existing = process.argv[3];
if (existing && !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,239}$/.test(existing)) throw Error("Invalid verification routine name.");
const prepared = existing ? { folder: existing } : await call("/api/integrations/routines", { profile: "ZAIN", projectSelections: { [recordId]: projectSelection }, records: [{ recordId, kind: "relevant-jobs", source: { spreadsheetId: "synthetic-verification-only", tab: "No source Sheet", row: 1 }, issues: ["Synthetic verification job, not a real Upwork listing."], fields: {
  "Job ID": recordId, "Job Title": "[Verification only] Funnel checkout reliability", "Job Type": "Fixed", "Budget Max": "1500", "Budget Currency": "USD", "Primary Vertical": "Funnel commerce", "Matched Projects": "FunnelStudio", "Required Skills": "Stripe Connect, PayPal, Shopify, one-click upsells",
  "Job Description": "SYNTHETIC VERIFICATION, NOT A REAL CLIENT. We have a funnel builder with Stripe Connect and PayPal checkout. We need to prevent duplicate orders when payment webhooks retry and support one-click upsells. Explain a focused first step and one relevant Tech Emulsion project, with its documented public URL. No invented client research, personal credentials or commercial guarantees.",
  "Screening Questions": "How would you prevent duplicate orders when Stripe webhooks retry?",
} }] });
console.log(JSON.stringify({ stage: "prepared", routine: prepared.folder }));
let listing = await call(`/api/integrations/routines?routine=${encodeURIComponent(prepared.folder)}`);
let job = listing.summary.jobs[0];
assert.equal(listing.summary.profile, "ZAIN"); assert.match(job.title, /^\[Verification only\]/); assert.equal(job.record.source.spreadsheetId, "synthetic-verification-only");
recordId = job.recordId;
if (!job.hasResult) {
  const run = await call("/api/integrations/routines/run", { routine: prepared.folder, jobFile: job.jobFile, projectSelection, model: "chatgpt" });
  listing = await call(`/api/integrations/routines?routine=${encodeURIComponent(prepared.folder)}`); job = listing.summary.jobs[0];
  if (run.count !== 1) throw Error(`Verification draft failed: ${job.error || run.status}. Routine ${prepared.folder} remains labeled for diagnosis.`);
}
const query = new URLSearchParams({ routine: prepared.folder, jobFile: job.jobFile });
let snapshot = await call(`/api/integrations/routines/revisions?${query}`);
assert.ok(snapshot.history.evidence.catalogCount >= 26);
assert.ok(snapshot.history.evidence.studies.some(study => /funnelstudio/i.test(study.project)));
assert.match(snapshot.result.proposal, /FunnelStudio/i);
assert.match(snapshot.result.proposal, /https:\/\/funnelstudio\.ai/i);
assert.match(snapshot.result.screeningAnswers, /duplicate|idempot|webhook/i);
console.log(JSON.stringify({ stage: "drafted", versions: snapshot.history.entries.length, words: snapshot.result.proposal.trim().split(/\s+/).length, selected: snapshot.history.evidence.studies.map(study => study.project) }));
const revised = await call("/api/integrations/routines/revisions", { routine: prepared.folder, jobFile: job.jobFile, model: "chatgpt", projectSelection, baseHash: snapshot.baseHash, instruction: "Make the cover letter under 120 words. Keep the concrete first step, explicitly name Tech Emulsion's FunnelStudio project and retain its documented https://funnelstudio.ai link. Keep the supplied screening question and answer separate. Do not add a personal rating, timeline, budget commitment or new facts." });
assert.equal(revised.applied, true);
snapshot = await call(`/api/integrations/routines/revisions?${query}`);
assert.equal(snapshot.history.entries.length, 2);
assert.match(snapshot.result.proposal, /FunnelStudio/i); assert.match(snapshot.result.proposal, /https:\/\/funnelstudio\.ai/i);
const words = snapshot.result.proposal.trim().split(/\s+/).length;
assert.ok(words <= 120, `Revision has ${words} words, expected at most 120.`);
console.log(JSON.stringify({ stage: "verified", routine: prepared.folder, jobFile: job.jobFile, versions: snapshot.history.entries.length, words, checks: snapshot.checks, reviewUrl: `${origin.origin}/bd/upwork?${new URLSearchParams({ view: "apply", profile: "ZAIN", job: recordId, pane: "proposal" })}`, submitted: false }, null, 2));
