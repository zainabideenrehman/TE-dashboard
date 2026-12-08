import "server-only";
import sharp from "sharp";
import { driveMediaId, eligibleMedia, type EmployeeMediaFile } from "./employee-media";
import { UserError } from "./user-store";

type Options = { timeout: number; maxContentLength: number; maxRedirects: number; signal: AbortSignal };
export interface EmployeeDriveApi {
  get(params: { fileId: string; fields?: string; alt?: "media"; supportsAllDrives: true }, options: Options): Promise<{ data: unknown }>;
  list(params: { q: string; fields: string; pageSize: number; pageToken?: string; supportsAllDrives: true; includeItemsFromAllDrives: true }, options: Options): Promise<{ data: { files?: unknown[] | null; nextPageToken?: string | null; incompleteSearch?: boolean | null } }>;
}
const metadataFields = "id,name,mimeType,size,modifiedTime,parents,trashed,capabilities(canDownload)";
const photoLimit = 8 * 1024 * 1024, pdfLimit = 20 * 1024 * 1024, ttl = 60_000;
const safeError = (error: unknown) => {
  if (error instanceof UserError) return error;
  const status = (error as { code?: number; response?: { status?: number } })?.response?.status || (error as { code?: number })?.code;
  return new UserError(status === 401 || status === 403 ? "Drive access denied. Share the employee folder with the dashboard service account as Viewer." : status === 404 ? "The Drive folder or employee file is unavailable." : "Employee Drive media is temporarily unavailable. Retry in a moment.", status === 404 ? 404 : 503);
};
async function request<T>(operation: (options: Options) => Promise<T>, limit = pdfLimit): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new UserError("Employee Drive read timed out.", 503)); }, 15_000); });
  try { return await Promise.race([operation({ timeout: 15_000, maxContentLength: limit, maxRedirects: 0, signal: controller.signal }), deadline]); }
  catch (error) { throw safeError(error); }
  finally { if (timer) clearTimeout(timer); }
}
async function boundedBytes(data: unknown, signal: AbortSignal, limit: number) {
  const chunks: Buffer[] = []; let size = 0;
  function add(chunk: unknown) {
    if (signal.aborted) throw new UserError("Drive media read timed out.", 503);
    if (!(chunk instanceof Uint8Array)) throw new UserError("Drive returned an invalid media response.", 503);
    size += chunk.byteLength;
    if (size > limit) throw new UserError("Employee file exceeds the supported download size.", 413);
    chunks.push(Buffer.from(chunk));
  }
  if (data instanceof Uint8Array) add(data);
  else if (data && typeof data === "object" && Symbol.asyncIterator in data) {
    const stream = data as AsyncIterable<unknown> & { destroy?: () => void };
    const stop = () => stream.destroy?.(); signal.addEventListener("abort", stop, { once: true });
    try { for await (const chunk of stream) add(chunk); }
    finally { signal.removeEventListener("abort", stop); stream.destroy?.(); }
  } else throw new UserError("Drive returned an invalid media response.", 503);
  return Buffer.concat(chunks);
}

export function createEmployeeDriveReader(api: () => Promise<EmployeeDriveApi>) {
  const folders = new Map<string, { at: number; value?: { name: string; files: EmployeeMediaFile[] }; pending?: Promise<{ name: string; files: EmployeeMediaFile[] }> }>();
  const photos = new Map<string, { at: number; value?: Buffer; pending?: Promise<Buffer> }>();
  async function metadata(id: string) {
    if (!driveMediaId(id)) throw new UserError("Invalid employee Drive identifier.", 400);
    const service = await api();
    const file = (await request(options => service.get({ fileId: id, fields: metadataFields, supportsAllDrives: true }, options))).data as EmployeeMediaFile;
    if (!file || file.id !== id || !file.name || file.name.length > 1000 || file.trashed) throw new UserError("Employee Drive file is unavailable.", 404);
    return file;
  }
  async function folder(id: string, force = false) {
    if (!driveMediaId(id)) throw new UserError("Choose an employee Drive folder.");
    let entry = folders.get(id);
    if (entry?.pending) return entry.pending;
    if (!force && entry?.value && Date.now() - entry.at < ttl) return entry.value;
    if (!entry) { entry = { at: 0 }; folders.set(id, entry); if (folders.size > 10) folders.delete(folders.keys().next().value!); }
    const current = entry;
    current.pending = (async () => {
      const info = await metadata(id);
      if (info.mimeType !== "application/vnd.google-apps.folder" || /credential|password|secret|salary|payroll|finance/i.test(info.name)) throw new UserError("Choose the employee photos/documents folder.");
      const service = await api(), files: EmployeeMediaFile[] = [];
      const seen = new Set<string>(); let pageToken: string | undefined;
      do {
        const result = (await request(options => service.list({ q: `'${id}' in parents and trashed = false and (mimeType = 'image/jpeg' or mimeType = 'image/png' or mimeType = 'image/webp' or mimeType = 'application/pdf')`, fields: `nextPageToken,incompleteSearch,files(${metadataFields})`, pageSize: 100, pageToken, supportsAllDrives: true, includeItemsFromAllDrives: true }, options))).data;
        if (result.incompleteSearch || (result.files?.length || 0) > 100 || (result.nextPageToken && seen.has(result.nextPageToken))) throw new UserError("Drive returned an incomplete employee folder listing. Review the folder before publishing.", 503);
        for (const value of result.files || []) {
          const file = value as EmployeeMediaFile;
          if (!file || typeof file.id !== "string" || typeof file.name !== "string" || typeof file.mimeType !== "string" || !Array.isArray(file.parents)) throw new UserError("Drive returned invalid employee file metadata.", 503);
          if (file.parents.includes(id) && (eligibleMedia(file, "photo") || eligibleMedia(file, "CV"))) files.push(file);
        }
        pageToken = result.nextPageToken || undefined;
        if (pageToken) seen.add(pageToken);
        if (files.length > 500 || seen.size >= 5 && pageToken) throw new UserError("Use a folder with at most 500 employee media files.");
      } while (pageToken);
      const ids = files.map(file => file.id);
      if (new Set(ids).size !== ids.length) throw new UserError("Drive returned duplicate employee file identifiers.", 503);
      files.sort((a, b) => a.id.localeCompare(b.id));
      const value = { name: info.name, files };
      current.value = value; current.at = Date.now(); return value;
    })();
    try { return await current.pending; }
    catch (error) { current.value = undefined; photos.clear(); throw safeError(error); }
    finally { current.pending = undefined; }
  }
  async function media(fileId: string, kind: "photo" | "pdf", folderId?: string) {
    const file = await metadata(fileId);
    if (!eligibleMedia(file, kind === "photo" ? "photo" : "CV") || file.capabilities?.canDownload === false || folderId && !file.parents?.includes(folderId)) throw new UserError("The employee file is no longer available in its approved folder.", 404);
    const limit = kind === "photo" ? photoLimit : pdfLimit;
    if (file.size && (!/^\d+$/.test(file.size) || Number(file.size) > limit)) throw new UserError(`Use employee photos up to 8 MB and PDFs up to 20 MB.`, 413);
    const key = `${folderId || ""}/${file.id}/${file.modifiedTime || ""}`;
    const cached = photos.get(key);
    if (kind === "photo" && cached && Date.now() - cached.at < ttl) {
      const bytes = cached.pending ? await cached.pending : cached.value;
      if (bytes) return { bytes, type: "image/webp", name: file.name, modifiedTime: file.modifiedTime };
    }
    const load = async () => {
      const service = await api();
      const bytes = await request(async options => boundedBytes((await service.get({ fileId, alt: "media", supportsAllDrives: true }, options)).data, options.signal, limit), limit);
      if (kind === "pdf") {
        if (!bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))) throw new UserError("The selected employee document is not a valid PDF.", 415);
        return bytes;
      }
      try {
        const image = sharp(bytes, { limitInputPixels: 32_000_000, failOn: "warning", animated: false });
        const info = await image.metadata();
        if (!["jpeg", "png", "webp"].includes(info.format || "")) throw Error();
        // Re-encoding strips EXIF/location metadata. Face recognition is unused.
        return await image.rotate().resize(384, 384, { fit: "cover", position: "centre", withoutEnlargement: true }).webp({ quality: 85 }).timeout({ seconds: 5 }).toBuffer();
      } catch { throw new UserError("Employee photo could not be decoded. Use a JPEG, PNG or WebP up to 32 megapixels.", 415); }
    };
    if (kind === "pdf") return { bytes: await load(), type: "application/pdf", name: file.name, modifiedTime: file.modifiedTime };
    const next = { at: Date.now(), pending: load(), value: undefined as Buffer | undefined }; photos.set(key, next);
    if (photos.size > 100) photos.delete(photos.keys().next().value!);
    try { next.value = await next.pending; return { bytes: next.value, type: "image/webp", name: file.name, modifiedTime: file.modifiedTime }; }
    catch (error) { photos.delete(key); throw error; }
    finally { Object.assign(next, { pending: undefined }); }
  }
  return { folder, media, metadata };
}

// Lazy, server-only credentials. Sheets keep their separate readonly scope.
export const employeeDrive = createEmployeeDriveReader(async () => {
  const { google } = await import("googleapis");
  const auth = new google.auth.GoogleAuth({ ...(process.env.GOOGLE_SERVICE_ACCOUNT_JSON ? { credentials: JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON) } : {}), scopes: ["https://www.googleapis.com/auth/drive.readonly"], projectId: process.env.GOOGLE_CLOUD_PROJECT_ID || undefined });
  const drive = google.drive({ version: "v3", auth });
  return {
    async get(params, options) { return params.alt === "media" ? drive.files.get(params, { ...options, responseType: "stream" }) : drive.files.get(params, options); },
    async list(params, options) { return drive.files.list(params, options); },
  };
});
