import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { NextRequest } from "next/server";
import type { Employee } from "../lib/domain";
import { driveMediaTarget, emptyEmployeeMediaConfig, matchEmployeeMedia, validateEmployeeMediaConfig, type EmployeeMediaFile } from "../lib/employee-media";
import { createEmployeeDriveReader, type EmployeeDriveApi } from "../lib/employee-drive";
import { LocalEmployeeMediaStore, employeeMediaStore } from "../lib/employee-media-store";
import { GET as MEDIA, POST as SAVE } from "../app/api/people/media/route";
import { GET as PHOTO } from "../app/api/people/employees/[id]/media/route";
import { accounts, cookieName, createSession } from "../lib/auth";
import { routeAllowed } from "../lib/user-roles";

const folderId = "folder-synthetic-0001", photoId = "photo-synthetic-00001", pdfId = "pdf-synthetic-000001";
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGP4/x8AAwAB//wl3FEAAAAASUVORK5CYII=", "base64");
const person = (employeeId: string, name: string, filename = ""): Employee => ({ employeeId, name, departmentId: "Engineering", employmentStatus: "Active", source: "synthetic", profile: { Picture: filename } });
const image = (id = photoId, name = "slack-profile-123.png"): EmployeeMediaFile => ({ id, name, mimeType: "image/png", parents: [folderId], modifiedTime: "2026-12-08T10:00:00Z", capabilities: { canDownload: true } });

test("media links accept explicit Drive paths/IDs and reject arbitrary, executable, query-ID and credential-bearing URLs", () => {
  assert.equal(driveMediaTarget(`https://drive.google.com/drive/folders/${folderId}?usp=sharing`, "folder"), folderId);
  assert.equal(driveMediaTarget(`https://drive.google.com/drive/u/1/folders/${folderId}`, "folder"), folderId);
  assert.equal(driveMediaTarget(`https://drive.google.com/file/d/${photoId}/view`, "file"), photoId);
  assert.equal(driveMediaTarget(folderId, "folder"), folderId);
  assert.equal(driveMediaTarget("", "file"), "");
  for (const url of ["javascript:alert(1)", "https://evil.test/drive/folders/" + folderId, "http://drive.google.com/drive/folders/" + folderId, "https://owner:secret@drive.google.com/drive/folders/" + folderId, "https://drive.google.com/open?id=" + folderId, "https://drive.google.com/drive/folders/../secret", "../../outside", 17]) assert.throws(() => driveMediaTarget(url, "folder"));
  assert.throws(() => validateEmployeeMediaConfig({ ...emptyEmployeeMediaConfig(), employeeRecords: [] }));
});

test("exact source filenames and stable IDs link photos; shared/duplicate names stay ambiguous until explicitly chosen", () => {
  const people = [person("EMP-1", "Alex Doe", "slack-profile-123.png"), person("EMP-2", "Sam Doe"), person("EMP-3", "Sam Other")];
  const files = [image(), image("photo-synthetic-00002", "EMP-2.jpg"), image("photo-synthetic-00003", "Sam.png")];
  const config = emptyEmployeeMediaConfig();
  let matches = matchEmployeeMedia(people, files, [], config);
  assert.equal(matches[0].photo.fileId, photoId); assert.equal(matches[1].photo.fileId, files[1].id); assert.equal(matches[2].photo.status, "missing", "Partial names never join");
  matches = matchEmployeeMedia([person("EMP-1", "Alex Doe", files[0].name), person("EMP-2", "Other Person", files[0].name)], files, [], config);
  assert.deepEqual(matches.map(row => row.photo.status), ["ambiguous", "ambiguous"]);
  assert.ok(matches.every(row => !row.photo.fileId));
  assert.equal(matchEmployeeMedia([people[0]], [files[0], image("photo-synthetic-00004", files[0].name)], [], config)[0].photo.status, "ambiguous");
  config.overrides = { "EMP-1": { photo: files[0].id }, "EMP-2": { photo: files[1].id } };
  matches = matchEmployeeMedia(people, files, [], config);
  assert.deepEqual(matches.slice(0, 2).map(row => row.photo.status), ["matched", "matched"]);
  config.overrides["EMP-1"].photo = "";
  assert.equal(matchEmployeeMedia(people, files, [], config)[0].photo.status, "missing");
});

function driveFixture() {
  const meta = new Map<string, EmployeeMediaFile>([[folderId, { id: folderId, name: "Synthetic employee photos", mimeType: "application/vnd.google-apps.folder" }], [photoId, image()], [pdfId, { id: pdfId, name: "Alex CV.pdf", mimeType: "application/pdf", parents: [folderId], modifiedTime: "v1", capabilities: { canDownload: true } }]]);
  const contents = new Map([[photoId, png], [pdfId, Buffer.from("%PDF-1.7\nSynthetic version 1")]]);
  const calls: Array<{ operation: string; id?: string; query?: string; media?: boolean }> = [];
  let fail = false;
  const api: EmployeeDriveApi = {
    async get(params, options) { calls.push({ operation: "get", id: params.fileId, media: params.alt === "media" }); assert.equal(options.maxRedirects, 0); assert.equal(options.timeout, 15_000); if (fail) throw Object.assign(Error("PRIVATE_UPSTREAM_SENTINEL"), { code: 403 }); return { data: params.alt === "media" ? contents.get(params.fileId) : structuredClone(meta.get(params.fileId)) }; },
    async list(params) { calls.push({ operation: "list", query: params.q }); assert.ok(params.q.startsWith(`'${folderId}' in parents and trashed = false`)); return { data: { files: [...meta.values()].filter(file => file.parents?.includes(folderId)) } }; },
  };
  return { reader: createEmployeeDriveReader(async () => api), api, meta, contents, calls, deny: () => { fail = true; } };
}

test("Drive reader lists only the approved folder, caches bounded metadata and re-encodes safe portraits without embedded metadata", async () => {
  const { reader, calls, meta } = driveFixture();
  meta.set("excluded-synthetic-001", image("excluded-synthetic-001", "passwords.png"));
  const folder = await reader.folder(folderId);
  assert.equal(folder.files.length, 2); assert.equal(calls.filter(call => call.operation === "list").length, 1);
  await reader.folder(folderId); assert.equal(calls.filter(call => call.operation === "list").length, 1);
  const results = await Promise.all([reader.media(photoId, "photo", folderId), reader.media(photoId, "photo", folderId)]);
  const decoded = await sharp(results[0].bytes).metadata();
  assert.equal(decoded.format, "webp"); assert.equal(decoded.width, 1); assert.equal(decoded.exif, undefined);
  assert.equal(results[0].type, "image/webp"); assert.equal(calls.filter(call => call.media).length, 1);
  assert.deepEqual(results[0].bytes, results[1].bytes);
  meta.get(photoId)!.parents = ["different-folder-0001"];
  await assert.rejects(reader.media(photoId, "photo", folderId), /approved folder/);
});

test("PDF opens read the current Drive bytes each time; photos reject oversized, unsupported and invalid media", async () => {
  const { reader, meta, contents, calls } = driveFixture();
  const first = await reader.media(pdfId, "pdf", folderId);
  contents.set(pdfId, Buffer.from("%PDF-1.7\nSynthetic version 2")); meta.get(pdfId)!.modifiedTime = "v2";
  const next = await reader.media(pdfId, "pdf", folderId);
  assert.notDeepEqual(first.bytes, next.bytes); assert.equal(calls.filter(call => call.media && call.id === pdfId).length, 2);
  meta.get(photoId)!.size = String(9 * 1024 * 1024);
  await assert.rejects(reader.media(photoId, "photo", folderId), /8 MB/);
  meta.get(photoId)!.size = "10"; meta.get(photoId)!.mimeType = "image/svg+xml";
  await assert.rejects(reader.media(photoId, "photo", folderId), /approved folder/);
  meta.get(photoId)!.mimeType = "image/png"; contents.set(photoId, Buffer.from("<svg onload='untrusted()'/>"));
  await assert.rejects(reader.media(photoId, "photo", folderId), /could not be decoded/);
  contents.set(pdfId, Buffer.from("<html>not PDF</html>"));
  await assert.rejects(reader.media(pdfId, "pdf", folderId), /not a valid PDF/);
});

test("Drive denial discards cached listings and returns a sanitized error", async () => {
  const { reader, deny } = driveFixture();
  await reader.folder(folderId); await reader.media(photoId, "photo", folderId);
  deny();
  await assert.rejects(reader.folder(folderId, true), error => error instanceof Error && /access denied/.test(error.message) && !error.message.includes("PRIVATE_UPSTREAM_SENTINEL"));
  await assert.rejects(reader.media(photoId, "photo", folderId), /access denied/);
});

test("media configuration persists metadata only, protects revisions, rejects malformed state and stays read-only without durable storage", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "te-employee-media-")), previous = { vercel: process.env.VERCEL, cloud: process.env.K_SERVICE };
  delete process.env.VERCEL; delete process.env.K_SERVICE;
  try {
    const file = path.join(root, "media.json"), storage = new LocalEmployeeMediaStore(file);
    assert.equal(storage.read().revision, 0);
    const saved = storage.save({ ...emptyEmployeeMediaConfig(), folderId }, 0);
    assert.equal(new LocalEmployeeMediaStore(file).read().folderId, folderId); assert.equal(saved.revision, 1);
    assert.throws(() => storage.save({ ...saved, folderId: "different-folder-001" }, 0), /changed/);
    assert.deepEqual(Object.keys(JSON.parse(await readFile(file, "utf8"))).sort(), ["documentFolderId", "folderId", "overrides", "revision", "schemaVersion", "sharedPdfId"]);
    process.env.VERCEL = "1"; assert.throws(() => employeeMediaStore().save(saved, 1), /read-only/); delete process.env.VERCEL;
    process.env.K_SERVICE = "synthetic-cloud-run"; assert.throws(employeeMediaStore, /durable/); delete process.env.K_SERVICE;
    await writeFile(file, "not JSON"); assert.throws(() => storage.read(), /last verified/); assert.equal(await readFile(file, "utf8"), "not JSON");
  } finally { for (const [key, value] of [["VERCEL", previous.vercel], ["K_SERVICE", previous.cloud]] as const) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } await rm(root, { recursive: true, force: true }); }
});

test("media routes require production authentication, correct roles and same-origin admin writes", async () => {
  const keys = ["NODE_ENV", "DASHBOARD_USERS_JSON", "DASHBOARD_SESSION_SECRET", "DASHBOARD_ORIGIN", "REGISTRY_NAMESPACE"];
  const previous = new Map(keys.map(key => [key, process.env[key]]));
  try {
    Object.assign(process.env, { NODE_ENV: "production", DASHBOARD_USERS_JSON: JSON.stringify([{ email: "owner@synthetic.test", salt: "a".repeat(32), hash: "b".repeat(128) }]), DASHBOARD_SESSION_SECRET: "employee-media-synthetic-".repeat(3), DASHBOARD_ORIGIN: "https://dashboard.synthetic.test", REGISTRY_NAMESPACE: "employee-media-auth-test" });
    const url = "https://dashboard.synthetic.test/api/people/media", get = () => new NextRequest(url, { headers: { host: "dashboard.synthetic.test" } });
    assert.equal((await MEDIA(get())).status, 401); assert.equal((await SAVE(get())).status, 401);
    assert.equal((await PHOTO(get(), { params: Promise.resolve({ id: "EMP-1" }) })).status, 401);
    const cookie = `${cookieName}=${createSession(accounts()[0])}`;
    const post = (origin: string, body: unknown) => new NextRequest(url, { method: "POST", headers: { host: "dashboard.synthetic.test", origin, cookie, "content-type": "application/json" }, body: JSON.stringify(body) });
    assert.equal((await SAVE(post("https://untrusted.test", {}))).status, 403);
    assert.equal((await SAVE(post("https://dashboard.synthetic.test", {}))).status, 400);
    assert.equal((await SAVE(post("https://dashboard.synthetic.test", { action: "inspect", config: null }))).status, 400);
    for (const route of ["/api/people/media", "/api/people/employees/EMP-1/media"]) {
      assert.equal(routeAllowed("hr", route, "GET"), true); assert.equal(routeAllowed("bd", route, "GET"), false); assert.equal(routeAllowed("social", route, "GET"), false);
    }
  } finally { for (const [key, value] of previous) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } }
});
