import "server-only";
import { createHash } from "node:crypto";
import { readDashboardSnapshot } from "./dashboard-cache";
import { employeeDrive } from "./employee-drive";
import { employeeMediaStore } from "./employee-media-store";
import { matchEmployeeMedia, validateEmployeeMediaConfig, type EmployeeMediaKind } from "./employee-media";
import { UserError } from "./user-store";
import type { Employee } from "./domain";

const globalState = globalThis as typeof globalThis & { employeeDirectories?: Map<string, { at: number; people?: Employee[]; pending?: Promise<Employee[]> }> };
const directories = globalState.employeeDirectories ||= new Map();
export async function employeeDirectory(force = false): Promise<Employee[]> {
  const key = JSON.stringify([process.cwd(), process.env.DATA_MODE, process.env.REGISTRY_NAMESPACE, !!process.env.VERCEL]);
  let cached = directories.get(key);
  if (cached?.pending) return cached.pending;
  if (!force && cached?.people && Date.now() - cached.at < 5000) return cached.people;
  if (!cached) { cached = { at: 0 }; directories.set(key, cached); if (directories.size > 10) directories.delete(directories.keys().next().value!); }
  const entry = cached;
  entry.pending = (async () => {
  const snapshot = await readDashboardSnapshot();
  const people = snapshot.sources.filter(source => source.dataType === "employees" && source.version).flatMap(source => source.data?.employees || []);
  const ids = people.map(person => person.employeeId);
  if (new Set(ids).size !== ids.length) throw new UserError("Employee identifiers need review before photos can be linked.", 409);
  entry.people = people; entry.at = Date.now(); return people;
  })();
  try { return await entry.pending; } finally { entry.pending = undefined; }
}
export async function inspectEmployeeMedia(value = employeeMediaStore().read(), force = false) {
  const config = validateEmployeeMediaConfig(value), people = await employeeDirectory(force);
  const photos = config.folderId ? await employeeDrive.folder(config.folderId, force) : { name: "", files: [] };
  const documents = config.documentFolderId && config.documentFolderId !== config.folderId ? await employeeDrive.folder(config.documentFolderId, force) : photos;
  if (config.sharedPdfId && force) {
    const pdf = await employeeDrive.metadata(config.sharedPdfId);
    if (pdf.mimeType !== "application/pdf" || pdf.capabilities?.canDownload === false) throw new UserError("Choose a downloadable PDF for the shared document.");
  }
  if (Object.keys(config.overrides).some(id => !people.some(person => person.employeeId === id))) throw new UserError("A file choice belongs to an employee who is no longer in the published directory. Review the choices.", 409);
  const matches = matchEmployeeMedia(people, photos.files, documents.files, config);
  for (const row of matches) for (const [kind, id] of Object.entries(config.overrides[row.employeeId] || {})) if (id && row[kind as EmployeeMediaKind].status !== "matched") throw new UserError("An explicit file choice is no longer in the approved folder. Inspect again.", 409);
  const previewHash = createHash("sha256").update(JSON.stringify({ config, matches, photos: photos.files, documents: documents.files })).digest("hex");
  return { config, matches, photos, documents, previewHash };
}
export async function readEmployeeMedia(employeeId: string, kind: EmployeeMediaKind) {
  const view = await inspectEmployeeMedia();
  const row = view.matches.find(row => row.employeeId === employeeId);
  if (!row) throw new UserError("Employee not found.", 404);
  const match = row[kind];
  if (match.status !== "matched" || !match.fileId) throw new UserError(match.reason, 404);
  return employeeDrive.media(match.fileId, kind === "photo" ? "photo" : "pdf", kind === "photo" ? view.config.folderId : view.config.documentFolderId || view.config.folderId);
}
