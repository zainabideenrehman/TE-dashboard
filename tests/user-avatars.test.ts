import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, scryptSync } from "node:crypto";
import { mkdir, mkdtemp, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { NextRequest } from "next/server";
import { createSession, sessionEmail } from "../lib/auth";
import { avatarMaxBytes, inspectAvatar, readAvatar, saveAvatar } from "../lib/user-avatars";
import { readUsers, setUserAvatar, updateUser, UserError, type ManagedUser } from "../lib/user-store";
import { GET as getAvatar, POST as uploadAvatar, DELETE as deleteAvatar } from "../app/api/users/[id]/avatar/route";

// Static synthetic 1x1 raster fixtures; no image services or network are used.
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGP4/x8AAwAB//wl3FEAAAAASUVORK5CYII=", "base64");
const jpeg = Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABBQJ//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPwF//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPwF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAGPwJ//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPyF//9oADAMBAAIAAwAAABD/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAEDAQE/EH//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAECAQE/EH//xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAE/EH//2Q==", "base64");
const repository = process.cwd();
const origin = "http://127.0.0.1:3000";
const salt = "c".repeat(32), hash = scryptSync("synthetic avatar password", salt, 64).toString("hex");
let originalEnvironment: NodeJS.ProcessEnv;
let directory: string;

beforeEach(async () => {
  originalEnvironment = { ...process.env };
  directory = await mkdtemp(path.join(repository, ".user-avatars-test-"));
  process.chdir(directory);
  process.env.REGISTRY_NAMESPACE = "avatars-" + randomUUID();
  process.env.DASHBOARD_USERS_JSON = JSON.stringify(["admin", "hr", "bd"].map(role => ({ email: `${role}@example.test`, name: `Synthetic ${role}`, role, salt, hash })));
  process.env.DASHBOARD_SESSION_SECRET = "synthetic-avatar-secret-".repeat(3);
  Reflect.set(process.env, "NODE_ENV", "production");
  delete process.env.VERCEL;
  delete process.env.K_SERVICE;
});

afterEach(async () => {
  process.chdir(repository);
  for (const key of Object.keys(process.env)) if (!(key in originalEnvironment)) delete process.env[key];
  Object.assign(process.env, originalEnvironment);
  await rm(directory, { recursive: true, force: true });
});

function user(role: string) { return readUsers().find(user => user.email === `${role}@example.test`)!; }
function find(id: string) { return readUsers().find(user => user.id === id)!; }
function avatarFolder() { return path.join(directory, ".data", `user-avatars-${process.env.REGISTRY_NAMESPACE}`); }
function photoFile(user: ManagedUser, extension = "png") { return path.join(avatarFolder(), `${user.id}-${user.avatarVersion}.${extension}`); }
function failure(status: number, message?: RegExp) { return (error: unknown) => error instanceof UserError && error.status === status && (!message || message.test(error.message)); }
function context(id: string) { return { params: Promise.resolve({ id }) }; }
function request(id: string, options: { method?: string; token?: string; body?: FormData | string; type?: string; origin?: string | null; length?: string } = {}) {
  const headers: Record<string, string> = { host: "127.0.0.1:3000" };
  if (options.token) headers.cookie = `agency_session=${options.token}`;
  if (options.origin !== null) headers.origin = options.origin ?? origin;
  if (options.type) headers["content-type"] = options.type;
  if (options.length) headers["content-length"] = options.length;
  return new NextRequest(`${origin}/api/users/${id}/avatar`, { method: options.method ?? "GET", headers, ...(options.body !== undefined ? { body: options.body } : {}) });
}
function form(bytes = png, filename = "synthetic.png", type = "image/png") {
  const result = new FormData();
  result.append("photo", new Blob([new Uint8Array(bytes)], { type }), filename);
  return result;
}
function privateResponse(response: Response) {
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
}

test("avatar inspection recognizes PNG and JPEG from bytes and reports raster dimensions", () => {
  assert.deepEqual(inspectAvatar(png), { extension: "png", type: "image/png", width: 1, height: 1 });
  assert.deepEqual(inspectAvatar(jpeg), { extension: "jpg", type: "image/jpeg", width: 1, height: 1 });
});

test("avatars reject empty, oversized, SVG, HTML and unsupported binary file types", () => {
  for (const bytes of [
    Buffer.alloc(0), Buffer.alloc(avatarMaxBytes + 1),
    Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script></svg>'),
    Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>'),
    Buffer.from("<html><script>alert(1)</script></html>"),
    Buffer.from("GIF89a" + "x".repeat(100)), Buffer.from("RIFFxxxxWEBP" + "x".repeat(100)),
    Buffer.from("not an image"),
  ]) assert.throws(() => inspectAvatar(bytes), failure(400));
});

test("PNG structural checks reject truncation, wrong headers, missing image/end chunks and appended payloads", () => {
  const wrongLength = Buffer.from(png); wrongLength.writeUInt32BE(12, 8);
  const wrongHeader = Buffer.from(png); wrongHeader.write("TEXT", 12, "ascii");
  const hugeChunk = Buffer.from(png); hugeChunk.writeUInt32BE(avatarMaxBytes, 33);
  const missingData = Buffer.from(png); missingData.write("tEXt", 37, "ascii");
  for (const bytes of [png.subarray(0, 7), png.subarray(0, 44), png.subarray(0, -1), png.subarray(0, -12), wrongLength, wrongHeader, hugeChunk, missingData, Buffer.concat([png, Buffer.from("<script>payload</script>")])]) {
    assert.throws(() => inspectAvatar(bytes), failure(400));
  }
});

test("avatar dimensions reject zero sizes, per-side overflow and more than 16 megapixels", () => {
  for (const [width, height] of [[0, 1], [1, 0], [4097, 1], [1, 4097], [4096, 4096], [4001, 4000], [0xffff_ffff, 1]]) {
    const bytes = Buffer.from(png);
    bytes.writeUInt32BE(width, 16); bytes.writeUInt32BE(height, 20);
    assert.throws(() => inspectAvatar(bytes), failure(400));
  }
});

test("JPEG structural checks reject missing end markers, invalid segment sizes and absent frame dimensions", () => {
  const invalidSegment = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 1, 0, 0, 0, 0, 0xff, 0xd9]);
  const overrunSegment = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xff, 0, 0, 0, 0, 0xff, 0xd9]);
  const noFrame = Buffer.from([0xff, 0xd8, 0xff, 0xda, 0, 6, 0, 0, 0, 0, 0xff, 0xd9]);
  for (const bytes of [jpeg.subarray(0, -1), jpeg.subarray(0, 10), invalidSegment, overrunSegment, noFrame]) assert.throws(() => inspectAvatar(bytes), failure(400));
});

test("malformed JPEG with a frame but no scan/image data is rejected", () => {
  // SOI + a 1x1 grayscale SOF0 + EOI: dimensions alone do not make a photo.
  const noScan = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 1, 0, 1, 1, 1, 0x11, 0, 0xff, 0xd9]);
  assert.throws(() => inspectAvatar(noScan), failure(400));
});

test("malformed PNG with a valid empty IDAT chunk but no compressed pixels is rejected", () => {
  const emptyData = Buffer.from([0, 0, 0, 0, 73, 68, 65, 84, 0x35, 0xaf, 0x06, 0x1e]);
  const noPixels = Buffer.concat([png.subarray(0, 33), emptyData, png.subarray(-12)]);
  assert.throws(() => inspectAvatar(noPixels), failure(400));
});

test("saving and reading avatars uses private namespaced files and preserves existing login sessions", async () => {
  const target = user("hr"), cookie = createSession(target);
  const result = await saveAvatar(target, png);
  const stored = find(target.id);
  assert.match(result.avatarVersion!, /^[a-f0-9]{32}$/);
  assert.equal(result.version, target.version + 1);
  assert.equal(stored.sessionVersion, target.sessionVersion);
  assert.equal(sessionEmail(cookie), target.email);
  assert.equal((await stat(photoFile(stored))).mode & 0o777, 0o600);
  assert.equal((await stat(avatarFolder())).mode & 0o777, 0o700);
  assert.deepEqual(await readAvatar(stored), { bytes: png, type: "image/png" });
  const otherNamespace = process.env.REGISTRY_NAMESPACE;
  process.env.REGISTRY_NAMESPACE = "other-" + randomUUID();
  await assert.rejects(readAvatar(stored), failure(404));
  process.env.REGISTRY_NAMESPACE = otherNamespace;
  const replaced = await saveAvatar(stored, jpeg);
  assert.notEqual(replaced.avatarVersion, stored.avatarVersion);
  assert.deepEqual(await readAvatar(find(target.id)), { bytes: jpeg, type: "image/jpeg" });
  const removed = setUserAvatar(target.id, find(target.id).version);
  assert.equal(removed.avatarVersion, undefined);
  await assert.rejects(readAvatar(find(target.id)), failure(404));
  assert.equal(sessionEmail(cookie), target.email);
});

test("a stale avatar save cleans up its new file and keeps the published photo unchanged", async () => {
  const target = user("hr");
  await saveAvatar(target, png);
  const before = await readdir(avatarFolder());
  await assert.rejects(saveAvatar(target, jpeg), failure(409));
  assert.deepEqual(await readdir(avatarFolder()), before);
  assert.deepEqual(await readAvatar(find(target.id)), { bytes: png, type: "image/png" });
});

test("avatar IDs, versions and storage namespaces cannot escape their assigned directory", async () => {
  const target = { ...user("hr"), avatarVersion: "a".repeat(32) };
  for (const id of ["../outside", "/absolute", "a/b", "a\\b", "x".repeat(81), ""]) {
    await assert.rejects(readAvatar({ ...target, id }), failure(404));
    await assert.rejects(saveAvatar({ ...target, id }, png), failure(404));
  }
  for (const avatarVersion of ["../outside", "a".repeat(31), "A".repeat(32), "g".repeat(32)]) await assert.rejects(readAvatar({ ...target, avatarVersion }), failure(404));
  const namespace = process.env.REGISTRY_NAMESPACE;
  for (const invalid of ["../live", "/absolute", "a/b", "a\\b", "x".repeat(65)]) {
    process.env.REGISTRY_NAMESPACE = invalid;
    await assert.rejects(readAvatar(target), failure(400, /namespace/));
    await assert.rejects(saveAvatar(target, png), failure(400, /namespace/));
  }
  process.env.REGISTRY_NAMESPACE = namespace;
});

test("avatar reads reject missing, oversized and symlinked files", async () => {
  const target = { ...user("hr"), avatarVersion: "d".repeat(32) };
  await assert.rejects(readAvatar(target), failure(404));
  await mkdir(avatarFolder(), { recursive: true });
  await writeFile(photoFile(target), Buffer.alloc(avatarMaxBytes + 1));
  await assert.rejects(readAvatar(target), failure(404));
  await rm(photoFile(target));
  const syntheticOutsideFile = path.join(directory, "synthetic-outside-photo.png");
  await writeFile(syntheticOutsideFile, png);
  await symlink(syntheticOutsideFile, photoFile(target));
  await assert.rejects(readAvatar(target), failure(404));
});

test("Vercel and Cloud Run reject photo writes and never serve local avatar files", async () => {
  const target = user("hr");
  await saveAvatar(target, png);
  const stored = find(target.id);
  for (const runtime of ["VERCEL", "K_SERVICE"]) {
    process.env[runtime] = "synthetic-runtime";
    await assert.rejects(saveAvatar(stored, png), failure(409));
    await assert.rejects(readAvatar(stored), failure(404));
    delete process.env[runtime];
  }
});

test("avatar endpoints authenticate requests, enforce owner/admin edits and serve photos with private safe headers", async () => {
  const target = user("hr"), ctx = context(target.id);
  const ownerToken = createSession(target), otherToken = createSession(user("bd")), adminToken = createSession(user("admin"));
  for (const response of [
    await getAvatar(request(target.id), ctx),
    await uploadAvatar(request(target.id, { method: "POST", body: form() }), ctx),
    await deleteAvatar(request(target.id, { method: "DELETE" }), ctx),
  ]) { assert.equal(response.status, 401); privateResponse(response); }
  for (const response of [
    await uploadAvatar(request(target.id, { method: "POST", token: otherToken, body: form() }), ctx),
    await deleteAvatar(request(target.id, { method: "DELETE", token: otherToken }), ctx),
  ]) { assert.equal(response.status, 403); privateResponse(response); }
  const upload = await uploadAvatar(request(target.id, { method: "POST", token: ownerToken, body: form(png, "../../untrusted.svg", "image/svg+xml") }), ctx);
  assert.equal(upload.status, 200, "type and storage filename are determined from bytes rather than the upload filename or MIME claim");
  privateResponse(upload);
  const payload = await upload.json();
  assert.equal(payload.user.id, target.id);
  assert.equal("hash" in payload.user, false);
  assert.equal("salt" in payload.user, false);
  assert.deepEqual(await readdir(avatarFolder()), [`${target.id}-${payload.user.avatarVersion}.png`]);
  for (const cookie of [ownerToken, otherToken, adminToken]) {
    const response = await getAvatar(request(target.id, { token: cookie }), ctx);
    assert.equal(response.status, 200, "authenticated workspace users may read a profile photo");
    privateResponse(response);
    assert.equal(response.headers.get("content-type"), "image/png");
    assert.equal(response.headers.get("content-disposition"), "inline");
    assert.equal(response.headers.get("content-security-policy"), "default-src 'none'; sandbox");
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);
  }
  const adminUpload = await uploadAvatar(request(target.id, { method: "POST", token: adminToken, body: form(jpeg, "synthetic.jpg", "image/jpeg") }), ctx);
  assert.equal(adminUpload.status, 200);
  assert.equal((await deleteAvatar(request(target.id, { method: "DELETE", token: ownerToken }), ctx)).status, 200);
  assert.equal((await getAvatar(request(target.id, { token: ownerToken }), ctx)).status, 404);
});

test("avatar mutations require same-origin requests and reject SVG even with a PNG filename", async () => {
  const target = user("hr"), cookie = createSession(target), ctx = context(target.id);
  for (const badOrigin of [null, "null", "https://evil.example.test", "http://127.0.0.1:3001"]) {
    for (const response of [
      await uploadAvatar(request(target.id, { method: "POST", token: cookie, origin: badOrigin, body: form() }), ctx),
      await deleteAvatar(request(target.id, { method: "DELETE", token: cookie, origin: badOrigin }), ctx),
    ]) { assert.equal(response.status, 403); privateResponse(response); }
  }
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
  const response = await uploadAvatar(request(target.id, { method: "POST", token: cookie, body: form(svg, "disguised.png", "image/png") }), ctx);
  assert.equal(response.status, 400);
  privateResponse(response);
  assert.equal(find(target.id).avatarVersion, undefined);
});

test("multipart validation rejects missing, duplicate and unexpected fields, oversized bodies and invalid IDs", async () => {
  const target = user("hr"), cookie = createSession(target), ctx = context(target.id);
  const empty = new FormData();
  const textPhoto = new FormData(); textPhoto.append("photo", "not a file");
  const duplicate = form(); duplicate.append("photo", new Blob([new Uint8Array(png)]), "second.png");
  const extra = form(); extra.append("role", "admin");
  const oversized = form(Buffer.alloc(avatarMaxBytes + 1));
  for (const body of [empty, textPhoto, duplicate, extra, oversized]) {
    const response = await uploadAvatar(request(target.id, { method: "POST", token: cookie, body }), ctx);
    assert.equal(response.status, 400);
    privateResponse(response);
  }
  assert.equal((await uploadAvatar(request(target.id, { method: "POST", token: cookie, body: "{}", type: "application/json" }), ctx)).status, 400);
  assert.equal((await uploadAvatar(request(target.id, { method: "POST", token: cookie, body: form(), length: String(avatarMaxBytes + 16_385) }), ctx)).status, 413);
  assert.equal((await uploadAvatar(request(target.id, { method: "POST", token: cookie, body: "x".repeat(avatarMaxBytes + 16_385), type: "multipart/form-data; boundary=synthetic" }), ctx)).status, 413);
  for (const id of ["../outside", "a/b", "x".repeat(81)]) assert.equal((await getAvatar(request("invalid", { token: cookie }), context(id))).status, 404);
  assert.equal((await getAvatar(request("unknown-user", { token: cookie }), context("unknown-user"))).status, 404);
  assert.equal(find(target.id).avatarVersion, undefined);
});

test("a role/activation change revokes avatar access with the old cookie", async () => {
  const target = user("hr"), cookie = createSession(target), ctx = context(target.id);
  await saveAvatar(target, png);
  const current = find(target.id);
  updateUser(target.id, { version: current.version, active: false }, user("admin").id);
  const response = await getAvatar(request(target.id, { token: cookie }), ctx);
  assert.equal(response.status, 401);
  privateResponse(response);
  updateUser(target.id, { version: find(target.id).version, active: true }, user("admin").id);
  assert.equal((await getAvatar(request(target.id, { token: cookie }), ctx)).status, 401);
});
