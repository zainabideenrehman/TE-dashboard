import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { createDriveCaseReader, type DriveReadApi } from "../lib/drive-case-studies";
import type { ProjectCatalogEntry } from "../lib/project-catalog";

const DOC = "application/vnd.google-apps.document";
const FOLDER = "application/vnd.google-apps.folder";
const driveUrl = (id: string) => `https://drive.google.com/file/d/${id}/view`;
const folderUrl = (id: string) => `https://drive.google.com/drive/folders/${id}`;
const metadata = (id: string, name = "Atlas case study", mimeType = "text/markdown", size?: string) => ({ id, name, mimeType, size });
function project(links: string[] = [], technical: string[] = []): ProjectCatalogEntry {
  return { projectId: "catalog:synthetic-atlas", name: "Atlas", caseStudyUrls: links, technicalCaseStudyUrls: technical, websiteUrls: [], demoUrls: [], issues: [], source: { spreadsheetId: "unused", tab: "Projects", row: 2 } };
}
function fixture(files = [metadata("business"), metadata("technical", "Atlas technical case study")]) {
  const records = new Map(files.map(file => [file.id, file]));
  const bodies = new Map<string, unknown>(files.map(file => [file.id, `Synthetic ${file.id} evidence.`]));
  const calls: { method: string; params: Record<string, unknown>; options: Parameters<DriveReadApi["files"]["get"]>[1] }[] = [];
  let listing: Awaited<ReturnType<DriveReadApi["files"]["list"]>>["data"] = { files: [] };
  let error: unknown;
  const api: DriveReadApi = { files: {
    async get(params, options) {
      calls.push({ method: "get", params, options });
      if (error) throw error;
      if (params.alt === "media") return { data: bodies.get(params.fileId) };
      if (!records.has(params.fileId)) throw { response: { status: 404 } };
      return { data: records.get(params.fileId) };
    },
    async export(params, options) {
      calls.push({ method: "export", params, options });
      if (error) throw error;
      return { data: bodies.get(params.fileId) };
    },
    async list(params, options) { calls.push({ method: "list", params, options }); if (error) throw error; return { data: listing }; },
  } };
  return { api, records, bodies, calls, read: createDriveCaseReader(async () => api), setListing(value: typeof listing) { listing = value; }, fail(value: unknown) { error = value; } };
}

test("exports native Docs as text/plain and reads explicit markdown/plain files via alt=media", async () => {
  const mock = fixture([metadata("native", "Atlas native", DOC), metadata("markdown")]);
  mock.bodies.set("native", Readable.from([Buffer.from("Native "), Buffer.from("Google Doc")]));
  const input = project(["https://docs.google.com/document/d/native/edit?usp=sharing"], [driveUrl("markdown")]);
  input.websiteUrls = [driveUrl("unapproved-website")];
  input.demoUrls = [driveUrl("unapproved-demo")];
  const result = await mock.read(input);
  assert.deepEqual(result.documents.map(file => [file.fileId, file.text, file.truncated]), [["native", "Native Google Doc", false], ["markdown", "Synthetic markdown evidence.", false]]);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(mock.calls.map(call => [call.method, call.params.fileId, call.params.alt]), [["get", "native", undefined], ["export", "native", undefined], ["get", "markdown", undefined], ["get", "markdown", "media"]]);
  assert.equal(mock.calls[1].params.mimeType, "text/plain");
  for (const call of mock.calls) {
    assert.equal(call.options.timeout, 15_000);
    assert.equal(call.options.maxContentLength, 4 * 1024 * 1024);
    assert.equal(call.options.size, 4 * 1024 * 1024);
    assert.equal(call.options.maxRedirects, 0);
    assert.ok(call.options.signal instanceof AbortSignal);
  }
  assert.equal(result.documents[0].url, "https://docs.google.com/document/d/native/edit");
  const plain = fixture([metadata("plain", "Atlas.txt", "text/plain")]);
  assert.equal((await plain.read(project([driveUrl("plain")]))).documents.length, 1);
});

test("rejects arbitrary URLs, query IDs, Sheets links, credentials and spoofed hosts without constructing an API client", async () => {
  let factories = 0;
  const read = createDriveCaseReader(async () => { factories++; throw Error("Must never initialize Google auth"); });
  for (const url of ["business", "http://drive.google.com/file/d/business/view", "https://drive.google.com.evil.example/file/d/business/view", "https://evil.example/?url=https://drive.google.com/file/d/business/view", "https://user:pass@drive.google.com/file/d/business/view", "https://drive.google.com:444/file/d/business/view", "https://docs.google.com/spreadsheets/d/business/edit", "https://drive.google.com/open?id=business", "https://drive.google.com/uc?export=download&id=business", "https://drive.google.com/file/d/../../private", "https://docs.google.com/document/d/e/published/pub", "file:///etc/passwd", "https://127.0.0.1/file/d/business/view"]) {
    const result = await read(project([url]));
    assert.equal(result.documents.length, 0);
    assert.match(result.warnings.join(" "), /recognized HTTPS/);
    assert.ok(!JSON.stringify(result).includes("user:pass"));
  }
  assert.equal(factories, 0);
  assert.match((await read(project())).warnings.join(" "), /No explicit/);
});

test("accepts recognized account-qualified document/file paths and deduplicates linked IDs", async () => {
  for (const url of ["https://docs.google.com/document/u/0/d/business/edit", "https://drive.google.com/file/d/business", "https://drive.google.com/d/business"]) {
    const mock = fixture();
    const result = await mock.read(project([url, driveUrl("business")]));
    assert.equal(result.documents.length, 1);
    assert.equal(mock.calls.length, 2);
  }
});

test("never reads contents of excluded filenames, spreadsheets, shortcuts or unsupported PDF/DOCX files", async () => {
  for (const word of ["credential", "Password", "LOGIN", "secret", "Finance", "payroll", "salary"]) {
    const mock = fixture([metadata("excluded", `Atlas ${word}.md`)]);
    const result = await mock.read(project([driveUrl("excluded")]));
    assert.equal(result.documents.length, 0);
    assert.match(result.warnings.join(" "), /excluded/);
    assert.equal(mock.calls.length, 1);
  }
  for (const [mime, warning] of [["application/vnd.google-apps.spreadsheet", /spreadsheet/], ["application/vnd.google-apps.shortcut", /Unsupported/], ["application/pdf", /application\/pdf.*not available/], ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", /DOCX.*not available/]]) {
    const mock = fixture([metadata("excluded", "Atlas", mime as string)]);
    const result = await mock.read(project([driveUrl("excluded")]));
    assert.equal(result.documents.length, 0);
    assert.match(result.warnings.join(" "), warning as RegExp);
    assert.equal(mock.calls.length, 1);
  }
});

test("enforces two documents and declared/actual byte bounds, and flags the 60k character cap", async () => {
  const mock = fixture([metadata("business"), metadata("technical"), metadata("extra")]);
  mock.bodies.set("business", "b".repeat(44_787));
  mock.bodies.set("technical", "t".repeat(92_453));
  const result = await mock.read(project([driveUrl("business"), driveUrl("technical"), driveUrl("extra")]));
  assert.deepEqual(result.documents.map(file => [file.text.length, file.truncated]), [[44_787, false], [60_000, true]]);
  assert.match(result.warnings.join(" "), /two.*60,000/);
  assert.ok(mock.calls.every(call => call.params.fileId !== "extra"));
  const declared = fixture([metadata("large", "Atlas.md", "text/markdown", String(4 * 1024 * 1024 + 1))]);
  assert.match((await declared.read(project([driveUrl("large")]))).warnings.join(" "), /4 MiB/);
  assert.equal(declared.calls.length, 1);
  for (const content of ["é".repeat(2 * 1024 * 1024 + 1), Readable.from([Buffer.alloc(3 * 1024 * 1024, "a"), Buffer.alloc(2 * 1024 * 1024, "b")])]) {
    const streamed = fixture(); streamed.bodies.set("business", content);
    const oversized = await streamed.read(project([driveUrl("business")]));
    assert.equal(oversized.documents.length, 0);
    assert.match(oversized.warnings.join(" "), /4 MiB/);
    if (content instanceof Readable) assert.equal(content.destroyed, true);
  }
});

test("lists only the supplied folder, reads project-name matches and never traverses subfolders", async () => {
  const mock = fixture([metadata("folder", "Project studies", FOLDER)]);
  mock.setListing({ files: [metadata("business", "Atlas business.md"), metadata("technical", "Atlas technical.md"), metadata("unrelated", "AtlasExtra.md"), metadata("password", "Atlas passwords.md"), metadata("sheet", "Atlas data", "application/vnd.google-apps.spreadsheet"), metadata("child", "Atlas archive", FOLDER)] });
  mock.bodies.set("business", "Business"); mock.bodies.set("technical", "Technical");
  const result = await mock.read(project([folderUrl("folder")]));
  assert.deepEqual(result.documents.map(file => file.fileId), ["business", "technical"]);
  assert.equal(mock.calls.filter(call => call.method === "list").length, 1);
  assert.deepEqual(mock.calls.find(call => call.method === "list")?.params, { q: "'folder' in parents and trashed = false", pageSize: 100, fields: "nextPageToken,files(id,name,mimeType,size,trashed)" });
  assert.deepEqual(mock.calls.filter(call => call.params.alt === "media").map(call => call.params.fileId), ["business", "technical"]);
});

test("rejects ambiguous, paginated, oversized, excluded and empty folders without content reads", async () => {
  for (const listing of [{ files: [metadata("one"), metadata("two"), metadata("three")] }, { files: [metadata("one"), metadata("two")] }, { files: [metadata("one")], nextPageToken: "more" }, { files: Array.from({ length: 101 }, (_, i) => metadata(`file${i}`)) }, { files: [metadata("unrelated", "Other project.md")] }]) {
    const mock = fixture([metadata("folder", "Studies", FOLDER)]); mock.setListing(listing);
    const result = await mock.read(project([folderUrl("folder")]));
    assert.equal(result.documents.length, 0);
    assert.match(result.warnings.join(" "), /Ambiguous|100-file|No eligible/);
    assert.equal(mock.calls.length, 2);
  }
  const excluded = fixture([metadata("folder", "Access credentials", FOLDER)]);
  assert.match((await excluded.read(project([folderUrl("folder")]))).warnings.join(" "), /excluded/);
  assert.equal(excluded.calls.length, 1);
});

test("redacts private keys, recognized tokens, assignment lines and credential sections before output and cached fallback", async context => {
  let now = 1000; context.mock.method(Date, "now", () => now);
  const mock = fixture();
  const token = "ghp_" + "x".repeat(36);
  const keyBoundary = (kind: string) => ["-----", kind, " PRIVATE ", "KEY-----"].join("");
  mock.bodies.set("business", ["# Atlas", "OAuth provides delegated sign-in.", "Password-reset links expire after 15 minutes.", "## Password reset", "Users can request another reset email.", "API_KEY=synthetic-assignment", '"client_secret": "synthetic-client-secret",', "DB_PASSWORD: synthetic-db-password", `An embedded token ${token} is unsafe.`, keyBoundary("BEGIN"), "synthetic-key-payload", keyBoundary("END"), "## Access Credentials", "synthetic-login-details", "### Production", "synthetic-nested-secret", "## Architecture", "Ordinary OAuth architecture.", "## Passwords", "synthetic-password-section", "## Results", "Approved results."].join("\n"));
  const input = project([driveUrl("business")]);
  const result = await mock.read(input), text = result.documents[0].text;
  for (const secret of [token, "synthetic-assignment", "synthetic-client-secret", "synthetic-db-password", "synthetic-key-payload", "synthetic-login-details", "synthetic-nested-secret", "synthetic-password-section"]) assert.ok(!text.includes(secret), secret);
  for (const ordinary of ["OAuth provides delegated sign-in.", "Password-reset links expire", "## Password reset", "Users can request another reset email.", "Ordinary OAuth architecture.", "Approved results."]) assert.ok(text.includes(ordinary), ordinary);
  assert.match(result.warnings.join(" "), /redacted.*before caching/);
  result.documents[0].text = "mutated by caller";
  assert.equal((await mock.read(input)).documents[0].text, text);
  now += 60_001; mock.fail(Error("unsafe upstream message"));
  const fallback = await mock.read(input);
  assert.equal(fallback.documents[0].text, text);
  assert.match(fallback.warnings.join(" "), /redacted.*last-good/);
  assert.ok(!JSON.stringify(fallback).includes("unsafe upstream"));
});

test("redacts setext and bold credential sections while retaining later sections", async () => {
  const mock = fixture();
  mock.bodies.set("business", "Login\n=====\nsynthetic-login\nResults\n=======\nUseful result\n**Secrets**\nsynthetic-secret\n**Architecture**\nUseful design");
  const result = await mock.read(project([driveUrl("business")]));
  assert.ok(!result.documents[0].text.includes("synthetic-"));
  assert.match(result.documents[0].text, /Useful result/);
  assert.match(result.documents[0].text, /Useful design/);
});

test("cache expires at 60 seconds, coalesces reads, isolates project/link changes and retains last-good data on failures", async context => {
  let now = 1000; context.mock.method(Date, "now", () => now);
  const mock = fixture(), input = project([driveUrl("business")]);
  const [first, second] = await Promise.all([mock.read(input), mock.read(input)]);
  assert.deepEqual(first, second); assert.equal(mock.calls.length, 2);
  now += 59_999; await mock.read(input); assert.equal(mock.calls.length, 2);
  now++; mock.fail({ response: { status: 403 }, message: "must not expose synthetic secrets https://signed.example" });
  const stale = await mock.read(input);
  assert.deepEqual(stale.documents, first.documents);
  assert.match(stale.warnings.join(" "), /access denied.*last-good.*stale/);
  assert.ok(!JSON.stringify(stale).includes("signed.example"));
  const changed = await mock.read(project([driveUrl("technical")]));
  assert.equal(changed.documents.length, 0);
  assert.ok(!changed.warnings.some(warning => warning.includes("last-good")));
  mock.fail(undefined); now += 60_001; mock.bodies.set("business", "Updated evidence");
  assert.equal((await mock.read(input)).documents[0].text, "Updated evidence");
});

test("cache is bounded and safety exclusions prevent stale content from being resurrected", async context => {
  let now = 1000; context.mock.method(Date, "now", () => now);
  const mock = fixture();
  const original = project([driveUrl("business")], [driveUrl("technical")]);
  await mock.read(original);
  now += 60_001;
  mock.records.set("business", metadata("business", "Atlas credentials"));
  mock.bodies.set("technical", { invalid: true });
  const result = await mock.read(original);
  assert.equal(result.documents.length, 0);
  assert.ok(!result.warnings.some(warning => warning.includes("last-good")));
  const bounded = fixture(), first = project([driveUrl("business")]);
  await bounded.read(first);
  for (let i = 0; i < 33; i++) await bounded.read({ ...first, projectId: `catalog:project${i}` });
  const count = bounded.calls.length;
  await bounded.read(first);
  assert.equal(bounded.calls.length, count + 2);
});

test("returns sanitized initial errors and aborts API construction after 15 seconds", async context => {
  for (const [status, expected] of [[404, /unavailable/], [429, /quota/], [500, /read failed/]] as const) {
    const mock = fixture(); mock.fail({ response: { status }, message: "sensitive upstream detail" });
    const result = await mock.read(project([driveUrl("business")]));
    assert.equal(result.documents.length, 0); assert.match(result.warnings.join(" "), expected);
    assert.ok(!JSON.stringify(result).includes("sensitive upstream"));
  }
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const read = createDriveCaseReader(() => new Promise(() => {}));
  const pending = read(project([driveUrl("business")]));
  context.mock.timers.tick(15_001);
  const result = await pending;
  assert.equal(result.documents.length, 0);
  assert.match(result.warnings.join(" "), /timed out after 15 seconds/);
});
