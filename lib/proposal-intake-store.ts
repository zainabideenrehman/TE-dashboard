import "server-only";
import { createHash } from "node:crypto";
import { readStateFile, writeStateFile, WritingConflict } from "./writing-settings";
import { localRoutineRoot } from "./proposal-storage";
import { isProposalProfile } from "./proposal-routine";
import { effectiveJobBrief, intakeFromBrief, intakeFromFields, validateIntake, type JobIntake } from "./proposal-intake";
import type { ProposalProfile } from "./proposal-workflow";
type SavedIntake = { profile: ProposalProfile; recordId: string; revision: number; updatedAt: string; intake: JobIntake };
const globals = globalThis as typeof globalThis & { teIntakeLocks?: Map<string, Promise<unknown>> };
const locks = globals.teIntakeLocks ||= new Map();
function fileName(recordId: unknown, profile: unknown) {
  if (typeof recordId !== "string" || !recordId.trim() || recordId.length > 2000 || !isProposalProfile(profile)) throw Error("Choose a valid job and profile.");
  return `job-input-${createHash("sha256").update(JSON.stringify([recordId, profile])).digest("hex")}.json`;
}
export async function readJobIntake(recordId: string, profile: ProposalProfile): Promise<SavedIntake | undefined> {
  const file = await readStateFile(fileName(recordId, profile));
  if (!file.value) return;
  const saved = JSON.parse(file.value) as SavedIntake;
  if (saved.recordId !== recordId || saved.profile !== profile || !Number.isInteger(saved.revision) || saved.revision < 1) throw Error("The saved job input is invalid. No generation was started.");
  return { ...saved, intake: validateIntake(saved.intake) };
}
export async function saveJobIntake(recordId: string, profile: ProposalProfile, intake: unknown, baseRevision: unknown) {
  const name = fileName(recordId, profile), key = `${localRoutineRoot()}/${name}`;
  const action = (locks.get(key) || Promise.resolve()).then(async () => {
    const file = await readStateFile(name), previous = file.value ? JSON.parse(file.value) as SavedIntake : undefined;
    if (baseRevision !== (previous?.revision || 0)) throw new WritingConflict("This job brief changed in another tab. Reload before saving; your edits were not overwritten.");
    const next: SavedIntake = { recordId, profile, revision: (previous?.revision || 0) + 1, updatedAt: new Date().toISOString(), intake: validateIntake(intake) };
    await writeStateFile(name, JSON.stringify(next), file.etag, !previous);
    return next;
  });
  const pending = action.catch(() => undefined); locks.set(key, pending);
  try { return await action; } finally { if (locks.get(key) === pending) locks.delete(key); }
}
export async function jobContext(brief: string, recordId: string, profile: ProposalProfile, fields?: Record<string, string>) {
  const saved = await readJobIntake(recordId, profile), intake = saved?.intake || (fields ? intakeFromFields(fields) : intakeFromBrief(brief));
  const metadata = fields ? [`# ${fields["Job Title"]}`, `- Profile: ${profile}`, `- Job ID: ${fields["Job ID"] || "Not recorded"}`, ...Object.entries(fields).filter(([key]) => !["Job Description", "Description", "Screening Questions"].includes(key)).map(([key, value]) => `## ${key}\n${value || "Not recorded"}`)].join("\n\n") : brief;
  return { intake, content: effectiveJobBrief(metadata, intake), revision: saved?.revision || 0, source: saved ? "Dashboard full listing" : "Saved source fields" };
}
