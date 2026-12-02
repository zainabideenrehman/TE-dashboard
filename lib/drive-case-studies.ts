import "server-only";
import { createHash } from "node:crypto";
import type { ProjectCatalogEntry } from "./project-catalog";

export type ProjectCaseStudies = {
  documents: { fileId: string; name: string; url: string; text: string; truncated: boolean }[];
  warnings: string[];
};
type Metadata = { id?: string | null; name?: string | null; mimeType?: string | null; size?: string | null; trashed?: boolean | null };
type ReadOptions = { timeout: number; maxContentLength: number; size: number; maxRedirects: number; signal: AbortSignal };
/** Only the three read operations used here are exposed to injected clients. */
export interface DriveReadApi {
  files: {
    get(params: { fileId: string; fields?: string; alt?: "media" }, options: ReadOptions): Promise<{ data: unknown }>;
    export(params: { fileId: string; mimeType: "text/plain" }, options: ReadOptions): Promise<{ data: unknown }>;
    list(params: { q: string; pageSize: number; fields: string }, options: ReadOptions): Promise<{ data: { files?: Metadata[] | null; nextPageToken?: string | null } }>;
  };
}

const BYTES = 4 * 1024 * 1024, CHARACTERS = 60_000, TTL = 60_000, CACHE_SIZE = 32;
const FOLDER = "application/vnd.google-apps.folder", DOC = "application/vnd.google-apps.document";
const TEXT_TYPES = new Set(["text/plain", "text/markdown"]);
const FORBIDDEN_NAME = /credential|password|login|secret|finance|payroll|salary/i;
const ID = /^[a-zA-Z0-9_-]{1,150}$/;
const FIELDS = "id,name,mimeType,size,trashed";
type Target = { id: string; folder: boolean };

function target(raw: string): Target | undefined {
  try {
    if (raw.length > 2000) return;
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || url.port || !["drive.google.com", "docs.google.com"].includes(url.hostname)) return;
    // Do not accept /open, /uc, spreadsheets, published URLs, or IDs supplied in query parameters.
    const pattern = url.hostname === "docs.google.com"
      ? /^\/document\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]+)(?:\/(?:edit|view|preview))?\/?$/
      : /^\/(file\/d|drive\/(?:u\/\d+\/)?folders|folders|d)\/([a-zA-Z0-9_-]+)(?:\/(?:edit|view|preview))?\/?$/;
    const match = url.pathname.match(pattern);
    const id = url.hostname === "docs.google.com" ? match?.[1] : match?.[2];
    if (id && ID.test(id)) return { id, folder: url.hostname === "drive.google.com" && !!match?.[1].includes("folders") };
  } catch { /* Invalid URLs are reported without echoing their contents. */ }
}

async function request<T>(operation: (options: ReadOptions) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation({ timeout: 15_000, maxContentLength: BYTES, size: BYTES, maxRedirects: 0, signal: controller.signal }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(Error("Drive read timed out after 15 seconds.")); }, 15_000);
      }),
    ]);
  } finally { if (timer) clearTimeout(timer); }
}

async function textContent(data: unknown, signal: AbortSignal): Promise<string> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  const add = (chunk: unknown) => {
    if (signal.aborted) throw Error("Drive read timed out.");
    if (typeof chunk !== "string" && !(chunk instanceof Uint8Array)) throw Error("Unexpected Drive text response.");
    const buffer = Buffer.from(chunk);
    bytes += buffer.byteLength;
    if (bytes > BYTES) throw Error("Drive response exceeds the 4 MiB limit.");
    chunks.push(buffer);
  };
  if (typeof data === "string" || data instanceof Uint8Array) add(data);
  else if (data && typeof data === "object" && Symbol.asyncIterator in data) {
    const stream = data as AsyncIterable<unknown> & { destroy?: () => void };
    const abort = () => stream.destroy?.();
    signal.addEventListener("abort", abort, { once: true });
    try { for await (const chunk of stream) add(chunk); }
    finally { signal.removeEventListener("abort", abort); stream.destroy?.(); }
  } else throw Error("Unexpected Drive text response.");
  return Buffer.concat(chunks).toString("utf8");
}

function failure(error: unknown): string {
  const status = (error as { response?: { status?: number }; code?: number | string } | null)?.response?.status
    ?? (error as { code?: number | string } | null)?.code;
  if (status === 401 || status === 403) return "Drive access denied; check the backend identity, Drive API and Viewer sharing.";
  if (status === 404) return "Drive file or folder is unavailable or is not shared with the backend identity.";
  if (status === 429) return "Drive quota exceeded; retry after the cache expires.";
  // Never return upstream messages: they may contain credentials, signed URLs or document text.
  if (error instanceof Error && /^Drive (?:response exceeds the 4 MiB limit|read timed out after 15 seconds)\.$/.test(error.message)) return error.message;
  return "Drive case-study read failed; check backend credentials, API availability and Viewer sharing.";
}

const normalizedName = (name: string) => name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
function matchesProject(name: string, projectName: string) {
  const project = normalizedName(projectName);
  return !!project && ` ${normalizedName(name)} `.includes(` ${project} `);
}

/** Deterministic removal happens before either caching or returning document text. */
export function redactCredentials(text: string) {
  const original = text;
  text = text.replace(/-----BEGIN (?:[A-Z0-9 ]*PRIVATE KEY|PGP PRIVATE KEY BLOCK)-----[\s\S]*?(?:-----END (?:[A-Z0-9 ]*PRIVATE KEY|PGP PRIVATE KEY BLOCK)-----|$)/g, "[REDACTED PRIVATE KEY]");
  const lines = text.split(/\r?\n/), kept: string[] = [];
  let sectionDepth: number | undefined;
  const credentialHeading = (title: string) => {
    const clean = title.replace(/[*_`#]/g, "").trim();
    return /\b(?:credentials?|secrets?)\b/i.test(clean)
      || /^(?:(?:production|staging|development|admin|test)\s+)*(?:login(?:\s+details)?|passwords?)(?:\s*[:(].*)?$/i.test(clean);
  };
  const assignment = /(?:\b|_)(?:password|passwd|pwd|api[_ -]?key|client[_ -]?secret|private[_ -]?key|access[_ -]?token|refresh[_ -]?token|auth(?:orization)?|credentials?|secret|login|username|google_service_account_json)["'`]*\s*[:=|]/i;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const atx = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
    const setext = index + 1 < lines.length && /^\s{0,3}(?:=+|-+)\s*$/.test(lines[index + 1]) && line.trim();
    const bold = line.match(/^\s*\*\*(.+?)\*\*\s*:?\s*$/);
    const depth = atx ? atx[1].length : setext ? (lines[index + 1].trim().startsWith("=") ? 1 : 2) : bold ? 6 : undefined;
    const title = atx?.[2] ?? bold?.[1] ?? line;
    if (depth !== undefined) {
      if (sectionDepth !== undefined && depth <= sectionDepth) sectionDepth = undefined;
      if (sectionDepth === undefined && credentialHeading(title)) { sectionDepth = depth; kept.push("[REDACTED CREDENTIAL SECTION]"); }
    }
    if (sectionDepth !== undefined) { if (setext) index++; continue; }
    if (assignment.test(line)) { kept.push("[REDACTED CREDENTIAL ASSIGNMENT]"); continue; }
    kept.push(line);
  }
  text = kept.join("\n").replace(/\b(?:sk-(?:proj-|svcacct-|ant-)?[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AIza[A-Za-z0-9_-]{35}|(?:AKIA|ASIA)[A-Z0-9]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|ya29\.[A-Za-z0-9_-]{15,}|eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,})\b/g, "[REDACTED TOKEN]");
  text = text.replace(/https?:\/\/[^\s<>"']+[?&](?:X-Amz-Signature|X-Goog-Signature|signature|access_token|api_key)=[^\s<>"']*/gi, "[REDACTED SIGNED URL]");
  return { text, redacted: text !== original.replace(/\r\n/g, "\n") };
}

/** Each reader owns an LRU cache; nothing is persisted and no source URLs are fetched. */
export function createDriveCaseReader(api: () => Promise<DriveReadApi>) {
  type CacheEntry = { checkedAt: number; value?: ProjectCaseStudies; good?: ProjectCaseStudies; pending?: Promise<ProjectCaseStudies> };
  const cache = new Map<string, CacheEntry>();
  return async function read(project: ProjectCatalogEntry): Promise<ProjectCaseStudies> {
    const links = [...project.caseStudyUrls, ...project.technicalCaseStudyUrls];
    const key = createHash("sha256").update(JSON.stringify([project.projectId, project.name, links])).digest("hex");
    let entry = cache.get(key);
    if (entry) {
      cache.delete(key); cache.set(key, entry);
      if (entry.pending) return structuredClone(await entry.pending);
      if (entry.value && Date.now() - entry.checkedAt < TTL) return structuredClone(entry.value);
    } else {
      entry = { checkedAt: 0 };
      cache.set(key, entry);
      if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
    }
    const current = entry;
    current.pending = (async () => {
      const result: ProjectCaseStudies = { documents: [], warnings: [] };
      let failed = false, unsafe = false;
      const targets: Target[] = [];
      for (const link of links) {
        const parsed = target(link);
        if (!parsed) { result.warnings.push("Skipped case-study link: only recognized HTTPS Google Drive file/folder or Google Docs document URLs are supported."); continue; }
        if (!targets.some(item => item.id === parsed.id)) targets.push(parsed);
      }
      if (!links.length) result.warnings.push("No explicit case-study links are recorded for this project.");
      if (targets.length > 2) result.warnings.push("Only the first two distinct case-study links are considered; at most two documents are read per project.");
      if (targets.length) {
        try {
          const service = await request(() => api());
          const seen = new Set<string>();
          const readFile = async (id: string, metadata?: Metadata) => {
            if (seen.has(id) || result.documents.length >= 2) return;
            seen.add(id);
            try {
              const file = metadata ?? (await request(options => service.files.get({ fileId: id, fields: FIELDS }, options))).data as Metadata;
              if (!file || file.id !== id || !file.name || file.name.length > 1000 || file.trashed || !file.mimeType) {
                unsafe = true; result.warnings.push("Skipped file with missing, changed or unavailable metadata."); return;
              }
              if (FORBIDDEN_NAME.test(file.name)) { unsafe = true; result.warnings.push("Skipped file: credential, password, login, secret, finance, payroll and salary filenames are excluded."); return; }
              if (file.mimeType === "application/vnd.google-apps.spreadsheet") { unsafe = true; result.warnings.push("Skipped Google spreadsheet; case-study reads never access spreadsheet content."); return; }
              if (file.mimeType !== DOC && !TEXT_TYPES.has(file.mimeType)) {
                result.warnings.push(file.mimeType === "application/pdf" ? "Unsupported MIME type application/pdf: PDF text extraction is not available."
                  : file.mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ? "Unsupported MIME type application/vnd.openxmlformats-officedocument.wordprocessingml.document: DOCX text extraction is not available."
                    : "Unsupported Drive MIME type; only native Google Docs, text/plain and text/markdown are readable.");
                return;
              }
              if (file.size != null && (!/^\d+$/.test(file.size) || Number(file.size) > BYTES)) { result.warnings.push("Skipped file: declared size exceeds the 4 MiB limit or is invalid."); return; }
              const rawText = await request(async options => textContent((await (file.mimeType === DOC
                ? service.files.export({ fileId: id, mimeType: "text/plain" }, options)
                : service.files.get({ fileId: id, alt: "media" }, options))).data, options.signal));
              const { text, redacted } = redactCredentials(rawText);
              const safeName = redactCredentials(file.name);
              const truncated = text.length > CHARACTERS;
              result.documents.push({ fileId: id, name: safeName.text, url: file.mimeType === DOC ? `https://docs.google.com/document/d/${id}/edit` : `https://drive.google.com/file/d/${id}/view`, text: text.slice(0, CHARACTERS), truncated });
              if (redacted || safeName.redacted) result.warnings.push("Credentials were redacted from case-study content before caching and output.");
              if (truncated) result.warnings.push("Case-study text was truncated to 60,000 characters.");
            } catch (error) { failed = true; result.warnings.push(failure(error)); }
          };
          for (const supplied of targets.slice(0, 2)) {
            if (result.documents.length >= 2) { result.warnings.push("Two-document limit reached; remaining links were skipped."); break; }
            if (!supplied.folder) { await readFile(supplied.id); continue; }
            try {
              const folder = (await request(options => service.files.get({ fileId: supplied.id, fields: FIELDS }, options))).data as Metadata;
              if (!folder || folder.id !== supplied.id || folder.mimeType !== FOLDER || !folder.name || folder.trashed || FORBIDDEN_NAME.test(folder.name)) {
                unsafe = true; result.warnings.push("Skipped folder: metadata is invalid, unavailable or its name is excluded."); continue;
              }
              const listing = (await request(options => service.files.list({ q: `'${supplied.id}' in parents and trashed = false`, pageSize: 100, fields: `nextPageToken,files(${FIELDS})` }, options))).data;
              if (listing.nextPageToken || (listing.files?.length || 0) > 100) { unsafe = true; result.warnings.push("Folder exceeds the 100-file metadata limit; use explicit document links."); continue; }
              const matching = (listing.files || []).filter(file => file.id && ID.test(file.id) && file.name && !file.trashed && !FORBIDDEN_NAME.test(file.name) && file.mimeType !== FOLDER && file.mimeType !== "application/vnd.google-apps.spreadsheet" && matchesProject(file.name, project.name));
              const names = matching.map(file => normalizedName(file.name!));
              if (matching.length > 2 - result.documents.length || new Set(names).size !== names.length || new Set(matching.map(file => file.id)).size !== matching.length) {
                unsafe = true; result.warnings.push("Ambiguous folder matches; provide explicit case-study document links."); continue;
              }
              if (!matching.length) result.warnings.push("No eligible files matching this project's name were found in the supplied folder; subfolders are not traversed.");
              for (const file of matching) await readFile(file.id!, file);
            } catch (error) { failed = true; result.warnings.push(failure(error)); }
          }
        } catch (error) { failed = true; result.warnings.push(failure(error)); }
      }
      if (failed && current.good && !unsafe) {
        result.documents = structuredClone(current.good.documents);
        result.warnings.push(...current.good.warnings, "Drive refresh failed; using last-good cached case-study data, which may be stale.");
      } else if (!failed) current.good = structuredClone(result);
      result.warnings = [...new Set(result.warnings)];
      current.value = result; current.checkedAt = Date.now();
      return result;
    })();
    try { return structuredClone(await current.pending); }
    finally { current.pending = undefined; }
  };
}

// Lazy runtime-only auth: importing this module never reads ADC or environment credentials.
export const readProjectCaseStudies: (project: ProjectCatalogEntry) => Promise<ProjectCaseStudies> = createDriveCaseReader(async () => {
  const { google } = await import("googleapis");
  const auth = new google.auth.GoogleAuth({
    ...(process.env.GOOGLE_SERVICE_ACCOUNT_JSON ? { credentials: JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON) } : {}),
    scopes: ["https://www.googleapis.com/auth/drive.readonly"],
    projectId: process.env.GOOGLE_CLOUD_PROJECT_ID || undefined,
  });
  const drive = google.drive({ version: "v3", auth });
  return { files: {
    async get(params, options) { return params.alt === "media" ? drive.files.get(params, { ...options, responseType: "stream" }) : drive.files.get(params, options); },
    async export(params, options) { return drive.files.export(params, { ...options, responseType: "stream" }); },
    async list(params, options) { return drive.files.list(params, options); },
  } };
});
