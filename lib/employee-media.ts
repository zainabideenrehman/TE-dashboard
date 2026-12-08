import type { Employee } from "./domain";

export type EmployeeMediaKind = "photo" | "CV" | "Performance";
export type EmployeeMediaFile = { id: string; name: string; mimeType: string; modifiedTime?: string; size?: string; parents?: string[]; trashed?: boolean; capabilities?: { canDownload?: boolean } };
export type EmployeeMediaConfig = { schemaVersion: 1; revision: number; folderId: string; documentFolderId: string; sharedPdfId: string; overrides: Record<string, Partial<Record<EmployeeMediaKind, string>>> };
export type MediaMatch = { status: "matched" | "missing" | "ambiguous"; fileId?: string; fileName?: string; reason: string };
export type EmployeeMediaMatch = { employeeId: string; name: string; photo: MediaMatch; CV: MediaMatch; Performance: MediaMatch };
export const mediaKinds: EmployeeMediaKind[] = ["photo", "CV", "Performance"];
export const driveMediaId = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{10,150}$/.test(value);
export const emptyEmployeeMediaConfig = (): EmployeeMediaConfig => ({ schemaVersion: 1, revision: 0, folderId: "", documentFolderId: "", sharedPdfId: "", overrides: {} });

export function driveMediaTarget(value: unknown, kind: "folder" | "file"): string {
  if (value === "") return "";
  if (typeof value !== "string") throw Error("Paste a Google Drive link or file/folder ID.");
  const raw = value.trim();
  if (driveMediaId(raw)) return raw;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.hostname !== "drive.google.com" || url.port || url.username || url.password) throw Error();
    const match = kind === "folder" ? url.pathname.match(/^\/(?:drive\/(?:u\/\d+\/)?folders|folders)\/([\w-]+)\/?$/) : url.pathname.match(/^\/file\/d\/([\w-]+)(?:\/(?:view|preview|edit))?\/?$/);
    if (match && driveMediaId(match[1])) return match[1];
  } catch { /* Never fetch supplied URLs or echo their contents. */ }
  throw Error(`Paste a valid HTTPS Google Drive ${kind} link or ID.`);
}

export function validateEmployeeMediaConfig(value: unknown): EmployeeMediaConfig {
  const config = value as EmployeeMediaConfig;
  if (!config || Object.keys(config).some(key => !["schemaVersion", "revision", "folderId", "documentFolderId", "sharedPdfId", "overrides"].includes(key)) || config.schemaVersion !== 1 || !Number.isSafeInteger(config.revision) || config.revision < 0 || !config.overrides || typeof config.overrides !== "object" || Array.isArray(config.overrides) || Object.keys(config.overrides).length > 1000) throw Error("Employee media configuration is invalid.");
  for (const key of ["folderId", "documentFolderId", "sharedPdfId"] as const) if (typeof config[key] !== "string" || (config[key] && !driveMediaId(config[key]))) throw Error("Employee media source IDs are invalid.");
  for (const [id, choices] of Object.entries(config.overrides)) {
    if (!id || id.length > 200 || ["__proto__", "constructor", "prototype"].includes(id) || !choices || typeof choices !== "object" || Array.isArray(choices) || Object.entries(choices).some(([key, id]) => !mediaKinds.includes(key as EmployeeMediaKind) || (id !== "" && !driveMediaId(id)))) throw Error("Employee file choices are invalid.");
  }
  return structuredClone(config);
}

export const mediaName = (value: string) => value.normalize("NFKC").trim().toLowerCase();
const excludedMediaName = /credential|password|secret|salary|payroll|finance|bank|\bcnic\b|\bpassport\b/i;
export const eligibleMedia = (file: EmployeeMediaFile, kind: EmployeeMediaKind) => !file.trashed && file.capabilities?.canDownload !== false && driveMediaId(file.id) && !excludedMediaName.test(file.name) && (kind === "photo" ? ["image/jpeg", "image/png", "image/webp"].includes(file.mimeType) : file.mimeType === "application/pdf");

function candidates(employee: Employee, files: EmployeeMediaFile[], kind: EmployeeMediaKind): EmployeeMediaFile[] {
  const label = kind === "photo" ? "Picture" : kind;
  const recorded = [employee.profile?.[label] || "", ...(employee.profileLinks?.[label] || [])].filter(Boolean);
  const ids = recorded.flatMap(value => { try { return [driveMediaTarget(value, "file")]; } catch { return []; } });
  const exactIds = files.filter(file => ids.includes(file.id));
  if (exactIds.length) return exactIds;
  const filenames = recorded.filter(value => !/^https?:/i.test(value)).map(mediaName);
  const exactFiles = files.filter(file => filenames.includes(mediaName(file.name)));
  if (exactFiles.length || kind !== "photo") return exactFiles;
  // Full IDs/full names only. No partial names, face recognition or fuzzy joins.
  return files.filter(file => [mediaName(employee.employeeId), mediaName(employee.name)].includes(mediaName(file.name.replace(/\.(?:png|jpe?g|webp)$/i, ""))));
}

export function matchEmployeeMedia(people: Employee[], photos: EmployeeMediaFile[], documents: EmployeeMediaFile[], config: EmployeeMediaConfig): EmployeeMediaMatch[] {
  const rows = people.map(person => {
    const result = { employeeId: person.employeeId, name: person.name } as EmployeeMediaMatch;
    for (const kind of mediaKinds) {
      const files = (kind === "photo" ? photos : documents).filter(file => eligibleMedia(file, kind));
      const override = config.overrides[person.employeeId]?.[kind];
      const matches = override ? files.filter(file => file.id === override) : override === "" ? [] : candidates(person, files, kind);
      result[kind] = matches.length === 1 ? { status: "matched", fileId: matches[0].id, fileName: matches[0].name, reason: override ? "Explicit employee file choice" : "Exact source filename, employee ID or full-name match" } : matches.length > 1 ? { status: "ambiguous", reason: "Several Drive files match. Choose the correct file explicitly." } : { status: "missing", reason: override === "" ? "Hidden by an explicit file choice" : "No unique matching file in the connected folder" };
    }
    return result;
  });
  const owners = new Map<string, Set<string>>();
  for (const row of rows) for (const kind of mediaKinds) if (row[kind].fileId) {
    const key = `${kind}/${row[kind].fileId}`;
    owners.set(key, new Set([...(owners.get(key) || []), row.employeeId]));
  }
  for (const kind of mediaKinds) for (const row of rows) {
    const match = row[kind];
    if (match.status !== "matched" || config.overrides[row.employeeId]?.[kind]) continue;
    if ((owners.get(`${kind}/${match.fileId}`)?.size || 0) > 1) row[kind] = { status: "ambiguous", reason: "This file matches several employees. Review their file choices." };
  }
  return rows;
}

export function employeeMediaUrl(employeeId: string, kind: EmployeeMediaKind = "photo") {
  return `/api/people/employees/${encodeURIComponent(employeeId)}/media?kind=${encodeURIComponent(kind)}`;
}
