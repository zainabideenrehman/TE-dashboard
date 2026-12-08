import { del, get, list, put } from "@vercel/blob";
import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const prefix = "proposal-routines/";
export type RoutineFile = { file: string; content: string };

export function safeProposalSegment(value: unknown): string | undefined {
  return typeof value === "string" && value.length <= 240 && /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(value) ? value : undefined;
}

function requireSegment(value: string) {
  if (!safeProposalSegment(value)) throw Error("Invalid proposal storage path.");
  return value;
}

export function proposalKnowledgeRoot() {
  return path.resolve(process.env.PROPOSAL_KNOWLEDGE_DIR || path.join(process.cwd(), "proposal-knowledge"));
}

export function localRoutineRoot() { return path.join(proposalKnowledgeRoot(), "proposals"); }
// A downloaded Vercel environment may include a Blob token. Its presence must
// not send local drafts to production or prevent offline/local review.
export function usesBlobStorage() { return !!process.env.VERCEL; }

function blobPath(folder: string, file: string) {
  requireSegment(folder);
  file.split("/").forEach(requireSegment);
  return `${prefix}${folder}/${file}`;
}

async function blobsAt(blobPrefix: string) {
  const blobs = [];
  let cursor: string | undefined;
  do {
    const result = await list({ prefix: blobPrefix, mode: "expanded", cursor });
    blobs.push(...result.blobs);
    cursor = result.hasMore ? result.cursor : undefined;
  } while (cursor);
  return blobs;
}

async function readBlob(url: string) {
  // Older deployments used public blobs, newer ones use private blobs. Use
  // unauthenticated reads only for the public Vercel Blob origin, never proxy
  // credentials to arbitrary URLs from metadata.
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || !parsed.hostname.endsWith(".blob.vercel-storage.com")) throw Error("Invalid hosted proposal storage URL.");
  const publicResponse = await fetch(url, { cache: "no-store" });
  if (publicResponse.ok) return publicResponse;
  const result = await get(url, { access: "private", useCache: false });
  if (!result || result.statusCode !== 200) throw Error("Could not read the saved proposal from hosted storage.");
  return new Response(result.stream, { headers: { "content-type": result.blob.contentType } });
}

export async function writeRoutineToBlob(folder: string, files: { name: string; content: string }[]) {
  for (const file of files) await put(blobPath(folder, file.name), file.content, { access: "private", addRandomSuffix: false, allowOverwrite: true, contentType: file.name.endsWith(".json") ? "application/json" : "text/markdown" });
}

export async function listRoutineFolders() {
  return [...new Set((await blobsAt(prefix)).map(blob => blob.pathname.slice(prefix.length).split("/")[0]).filter(folder => safeProposalSegment(folder)))].sort().reverse();
}

export async function readRoutineFromBlob(folder: string): Promise<RoutineFile[]> {
  const base = `${prefix}${requireSegment(folder)}/`;
  const blobs = await blobsAt(base);
  // Attachments can also be Markdown: only root-level routine files belong here.
  return Promise.all(blobs.filter(blob => {
    const name = blob.pathname.slice(base.length);
    return safeProposalSegment(name) && (name === "routine.json" || name.endsWith(".md"));
  }).map(async blob => ({ file: blob.pathname.slice(base.length), content: await (await readBlob(blob.url)).text() })));
}

export async function writeRoutineResultToBlob(folder: string, file: string, content: string) {
  await writeRoutineToBlob(folder, [{ name: requireSegment(file), content }]);
}

export async function writeRoutineAttachment(folder: string, jobFile: string, fileName: string, body: ArrayBuffer, contentType: string) {
  await put(blobPath(folder, `attachments/${requireSegment(jobFile)}/${requireSegment(fileName)}`), body, { access: "private", addRandomSuffix: false, allowOverwrite: true, contentType });
}

export async function listRoutineAttachments(folder: string) {
  const base = `${prefix}${requireSegment(folder)}/attachments/`;
  return (await blobsAt(base)).map(blob => blob.pathname.slice(base.length)).filter(file => {
    const segments = file.split("/");
    return segments.length === 2 && segments.every(segment => safeProposalSegment(segment));
  }).sort();
}

async function localDirectory(routine: string, create = false, jobFile?: string) {
  const directories = [path.join(localRoutineRoot(), requireSegment(routine))];
  if (jobFile) directories.push(path.join(directories[0], "attachments"), path.join(directories[0], "attachments", requireSegment(jobFile)));
  if (create) await mkdir(localRoutineRoot(), { recursive: true, mode: 0o700 });
  for (const directory of directories) {
    if (create) await mkdir(directory, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => { if (error.code !== "EEXIST") throw error; });
    if (!(await lstat(directory)).isDirectory()) throw Error("Invalid routine directory.");
  }
  return directories.at(-1)!;
}

async function atomicWrite(directory: string, name: string, content: string | Buffer) {
  const temporary = path.join(directory, `.pending-${crypto.randomUUID()}`);
  await writeFile(temporary, content, { mode: 0o600, flag: "wx" });
  await rename(temporary, path.join(directory, requireSegment(name)));
}

export async function listRoutines() {
  if (usesBlobStorage()) return listRoutineFolders();
  return (await readdir(localRoutineRoot(), { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return []; throw error; }))
    .filter(entry => entry.isDirectory() && safeProposalSegment(entry.name)).map(entry => entry.name).sort().reverse();
}

export async function readRoutineFiles(routine: string): Promise<RoutineFile[]> {
  if (usesBlobStorage()) return readRoutineFromBlob(routine);
  const directory = await localDirectory(routine);
  const entries = await readdir(directory, { withFileTypes: true });
  return Promise.all(entries.filter(entry => entry.isFile() && safeProposalSegment(entry.name) && (entry.name.endsWith(".md") || entry.name === "routine.json"))
    .map(async entry => ({ file: entry.name, content: await readFile(path.join(directory, entry.name), "utf8") })));
}

// Large per-job revision journals are loaded on demand, never in the polling
// list of routines. This also keeps them out of the proposal writer's briefs.
export async function readRoutineFile(routine: string, name: string): Promise<string | undefined> {
  requireSegment(name);
  if (usesBlobStorage()) {
    const exact = blobPath(routine, name);
    const blob = (await blobsAt(exact)).find(item => item.pathname === exact);
    return blob ? (await readBlob(blob.url)).text() : undefined;
  }
  const directory = await localDirectory(routine);
  const file = path.join(directory, name);
  const entry = await lstat(file).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return undefined; throw error; });
  if (!entry) return undefined;
  if (!entry.isFile()) throw Error("Invalid proposal journal file.");
  return readFile(file, "utf8");
}

export async function writeRoutineFiles(routine: string, files: { name: string; content: string }[]) {
  if (usesBlobStorage()) return writeRoutineToBlob(routine, files);
  const directory = await localDirectory(routine, true);
  for (const file of files) await atomicWrite(directory, file.name, file.content);
}

// Only the confirmed manual-job lifecycle calls this, under its routine lock.
// Removing the complete directory/prefix includes journals and all attachments.
export async function deleteRoutineData(routine: string) {
  requireSegment(routine);
  if (!/^manual-[a-f0-9-]{36}_/.test(routine)) throw Error("Only reusable manual job data can be removed.");
  if (usesBlobStorage()) {
    const blobs = await blobsAt(`${prefix}${routine}/`);
    if (blobs.length) await del(blobs.map(blob => blob.url));
    return;
  }
  const directory = await localDirectory(routine);
  await rm(directory, { recursive: true });
}

export async function routineAttachments(routine: string) {
  if (usesBlobStorage()) return listRoutineAttachments(routine);
  const directory = await localDirectory(routine);
  const attachmentRoot = path.join(directory, "attachments");
  const rootEntry = await lstat(attachmentRoot).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return undefined; throw error; });
  if (!rootEntry?.isDirectory()) return [];
  const results: string[] = [];
  for (const job of await readdir(attachmentRoot, { withFileTypes: true })) {
    if (!job.isDirectory() || !safeProposalSegment(job.name)) continue;
    for (const file of await readdir(path.join(attachmentRoot, job.name), { withFileTypes: true })) {
      if (file.isFile() && safeProposalSegment(file.name)) results.push(`${job.name}/${file.name}`);
    }
  }
  return results.sort();
}

export async function saveRoutineAttachment(routine: string, jobFile: string, fileName: string, body: ArrayBuffer, contentType: string) {
  if (usesBlobStorage()) return writeRoutineAttachment(routine, jobFile, fileName, body, contentType);
  const directory = await localDirectory(routine, true, jobFile);
  await atomicWrite(directory, fileName, Buffer.from(body));
}

export async function readRoutineAttachment(routine: string, jobFile: string, fileName: string) {
  const relative = `${requireSegment(jobFile)}/${requireSegment(fileName)}`;
  if (!(await routineAttachments(routine)).includes(relative)) return undefined;
  if (usesBlobStorage()) {
    const exact = blobPath(routine, `attachments/${relative}`);
    const blob = (await blobsAt(exact)).find(item => item.pathname === exact);
    if (!blob) return undefined;
    const response = await readBlob(blob.url);
    return { body: await response.arrayBuffer(), contentType: response.headers.get("content-type") || "application/octet-stream" };
  }
  const directory = await localDirectory(routine, false, jobFile);
  return { body: new Uint8Array(await readFile(path.join(directory, fileName))), contentType: "application/octet-stream" };
}

// Explicit, read-only import from the hosted store. Never overwrite local work
// or modify/delete hosted records. Normal local operation makes no Blob calls.
export async function importHostedRoutines() {
  if (usesBlobStorage()) throw Error("Hosted draft import is available only on this computer.");
  if (!process.env.BLOB_READ_WRITE_TOKEN) throw Error("Hosted proposal storage is not configured for import.");
  const existing = new Set(await listRoutines());
  let imported = 0, skipped = 0;
  for (const routine of await listRoutineFolders()) {
    // A reusable manual slot belongs to its current store, not the historical
    // hosted import. Importing it could resurrect already replaced private work.
    if (routine.startsWith("manual-")) { skipped++; continue; }
    if (existing.has(routine)) { skipped++; continue; }
    const files = await readRoutineFromBlob(routine);
    if (!files.length) continue;
    const base = `${prefix}${routine}/attachments/`;
    const attachments = await Promise.all((await blobsAt(base)).filter(blob => {
      const parts = blob.pathname.slice(base.length).split("/");
      return parts.length === 2 && parts.every(part => safeProposalSegment(part));
    }).map(async blob => ({ parts: blob.pathname.slice(base.length).split("/"), response: await readBlob(blob.url) })));
    // Complete the reads before creating the local routine.
    const bodies = await Promise.all(attachments.map(async attachment => ({ ...attachment, body: await attachment.response.arrayBuffer() })));
    await writeRoutineFiles(routine, files.map(file => ({ name: file.file, content: file.content })));
    for (const attachment of bodies) await saveRoutineAttachment(routine, attachment.parts[0], attachment.parts[1], attachment.body, attachment.response.headers.get("content-type") || "application/octet-stream");
    imported++;
  }
  return { imported, skipped };
}
