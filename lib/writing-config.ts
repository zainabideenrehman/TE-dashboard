import type { ProposalProfile } from "./proposal-workflow";

export const writingStages = ["proposal", "revision", "reply", "followup"] as const;
export type WritingStage = typeof writingStages[number];
export const stageLabels: Record<WritingStage, string> = { proposal: "Initial proposal", revision: "Proposal revision", reply: "Client reply", followup: "Follow-up" };
export type WritingDocument = { id: string; name: string; content: string; enabled: boolean; profiles: ProposalProfile[]; stages: WritingStage[]; sourcePath?: string };
export type WritingVoice = "direct" | "consultative" | "technical";
export type WritingProfile = { bio: string; prompts: Record<WritingStage, string>; wordLimit: number; smallBudgetWordLimit: number; voice?: WritingVoice };
export type WritingConfig = { schemaVersion: 1; revision: number; updatedAt: string; materialPolicy?: "external-catalog"; proposalPolicy?: "focused-v1"; commonPrompt: string; profiles: Record<ProposalProfile, WritingProfile>; documents: WritingDocument[] };
export type WritingInput = { configRevision: number; profile: ProposalProfile; stage: WritingStage; createdAt: string; prompt: string; sources: string[]; skillIds: string[]; writer?: "chatgpt" | "claude"; context?: { mode: "fresh" | "resumed"; previousInputId?: string; cliContextRetained: boolean } };
export type JobMessage = { id: string; createdAt: string; role: "user" | "client" | "assistant"; stage: WritingStage; content: string; notes?: string; versionId?: string; writing?: Omit<WritingInput, "prompt">; input?: WritingInput; contentHash?: string; edits?: { content: string; createdAt: string }[] };
export type JobThread = { messages: JobMessage[]; submittedAt?: string; lastError?: string };

export const defaultCommonPrompt = [
  "Write a tailored proposal from the FULL job description, not just its title, skill tags or discovery scores. Identify the client's actual deliverables, constraints and application instructions. Address at least two concrete requirements from the supplied description, explain an appropriate first implementation step, and connect relevant selected project evidence to those requirements. Do not fill the proposal with generic advice or merely repeat the tech stack. Use the configured word limit as a ceiling, not a target; include enough substance for the actual scope. Do not force a P.S., arbitrary five-idea template or unrelated project. Never invent experience, client facts, numbers, prices or timelines.",
  "IMPORTANT PROOF REQUIREMENT: when supported and permitted by the selected material, NAME the relevant project and include its documented public URL in the cover letter. Do not replace concrete proof with 'a similar project'. Preserve confidentiality: confidential projects and same-industry competitors must stay anonymous; explain any missing name/link in Research notes. A documented URL is not a claim that the website was checked live or approved for every client. Never use technical-vendor URLs as portfolio proof. Never invent a demo or Loom link.",
  "Answer each supplied screening question separately, quoting its wording. If none were provided, write 'Pending verification: the exact screening questions were not supplied.' Keep evidence gaps out of client-facing copy. Research notes must state what is known about the client, what is inferred, the chosen project and why it fits, which claims/links are supported, missing evidence and a final self-review. A hard no-go requires an empty Proposal section and a clear internal explanation.",
].join("\n\n");

// One owner-editable playbook, not a concatenation of the imported CLI recipes.
export const focusedCommonPrompt = [
  "Read the full job description and application instructions before writing. Distinguish a broad hiring role, a defined build, and a specific problem or bug. For a broad role, establish relevant capability with supported project proof early; do not invent a broken workflow or an audit as the client's first task. For a defined build or fix, address the stated deliverable or symptom and connect an appropriate approach to relevant proof. Do not force the same opening or paragraph sequence onto every job.",
  "Make the connection explicit: what the client needs, which confirmed feature or capability in a selected project supports it, and why that experience applies. Use only the selected project summaries. Treat summaries as bounded evidence, not proof of every requested technology. Keep complementary SaaS and AI examples distinct. Name a relevant public project and include a supplied public website or demo when permitted. Never invent experience, personal contributions, links, metrics, client facts, prices or timelines. Attribute agency work to Tech Emulsion unless the selected profile's approved facts establish personal delivery.",
  "Write natural, specific client-facing copy with a clear opening, useful evidence and a relevant next step. Avoid generic engineering advice, technology shopping lists, stock P.S. templates, forced five-idea structures and invented deliverables. Use enough detail for this job; the word limit is a ceiling, not a target. Answer the actual screening questions separately. Keep the requirement-to-evidence mapping, unsupported claims, source limitations and a short final check in internal Research notes, not the cover letter.",
].join("\n\n");

export const voiceInstructions: Record<WritingVoice, string> = {
  direct: "Direct and natural: clear short paragraphs, concrete language, no hype or formulaic sales opening.",
  consultative: "Consultative and natural: show understanding of the stated business need, explain relevant evidence, and ask one useful question without assuming unprovided facts.",
  technical: "Technical and readable: explain the relevant implementation connection using confirmed evidence, without a stack dump or unsupported architecture claims.",
};

export const defaultStagePrompts: Record<WritingStage, string> = {
  proposal: "Create the first proposal using the job brief, selected projects and writing skills. Be specific, direct and grounded. Write as the selected submitting profile. Keep the cover letter within the configured word limit. Keep screening answers and research separate.",
  revision: "Return the complete revised proposal, screening answers and research notes, not a diff. Use the current human-edited draft as canonical. Apply the feedback, preserve accurate claims and questions, and describe the changes in Research notes. Follow the selected profile's voice and configured word limit.",
  reply: "Draft a concise, natural response to the client's latest message using the same job's proposal, research and conversation. Answer their actual questions. Ask for clarification where evidence is missing. Do not invent availability, prices or commitments. Return client-facing text separately from internal notes. This is a draft, not a sent message.",
  followup: "Draft a brief, helpful follow-up for this job using the initial proposal and conversation. Add one relevant point or question; avoid pressure, repetition or pretending the client has replied. Do not invent an elapsed time, deadline or new progress. Return client-facing text separately from internal notes. Never send automatically.",
};

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Invalid writing configuration.");
  return value as Record<string, unknown>;
}
function text(value: unknown, label: string, max: number) {
  if (typeof value !== "string" || value.length > max) throw Error(`${label} must be text of at most ${max.toLocaleString()} characters.`);
  return value;
}
export function validateWritingConfig(value: unknown): WritingConfig {
  const raw = object(value), profiles = object(raw.profiles);
  if (raw.schemaVersion !== 1 || !Number.isInteger(raw.revision) || Number(raw.revision) < 0) throw Error("Reload the current writing configuration before saving.");
  const result: WritingConfig = { schemaVersion: 1, revision: Number(raw.revision), updatedAt: text(raw.updatedAt, "Updated date", 100), ...(raw.materialPolicy === "external-catalog" ? { materialPolicy: "external-catalog" as const } : {}), ...(raw.proposalPolicy === "focused-v1" ? { proposalPolicy: "focused-v1" as const } : {}), commonPrompt: text(raw.commonPrompt, "Shared prompt", 30_000), profiles: {} as WritingConfig["profiles"], documents: [] };
  for (const name of ["ZAIN", "HASSAN"] as const) {
    const profile = object(profiles[name]), prompts = object(profile.prompts);
    if (![profile.wordLimit, profile.smallBudgetWordLimit].every(limit => Number.isInteger(limit) && Number(limit) >= 25 && Number(limit) <= 1000)) throw Error("Word limits must be whole numbers between 25 and 1,000.");
    if (profile.voice !== undefined && !["direct", "consultative", "technical"].includes(String(profile.voice))) throw Error("Choose a direct, consultative or technical voice.");
    result.profiles[name] = { bio: text(profile.bio, `${name} profile facts`, 20_000), prompts: Object.fromEntries(writingStages.map(stage => [stage, text(prompts[stage], `${name} ${stage} prompt`, 20_000)])) as WritingProfile["prompts"], wordLimit: Number(profile.wordLimit), smallBudgetWordLimit: Number(profile.smallBudgetWordLimit), voice: (profile.voice || "direct") as WritingVoice };
  }
  if (!Array.isArray(raw.documents) || raw.documents.length > 100) throw Error("Keep at most 100 writing documents/skills.");
  const ids = new Set<string>(), paths = new Set<string>();
  for (const item of raw.documents) {
    const doc = object(item);
    if (typeof doc.id !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/.test(doc.id) || ids.has(doc.id)) throw Error("Skills must have unique, safe identifiers.");
    ids.add(doc.id);
    if (typeof doc.enabled !== "boolean" || !Array.isArray(doc.profiles) || !doc.profiles.length || doc.profiles.some(value => value !== "ZAIN" && value !== "HASSAN") || !Array.isArray(doc.stages) || !doc.stages.length || doc.stages.some(value => !writingStages.includes(value))) throw Error("Choose a profile and writing stage for every skill.");
    if (doc.sourcePath !== undefined && (typeof doc.sourcePath !== "string" || doc.sourcePath.length > 240 || !/^(?:AGENTS\.md|CLAUDE\.md|(?:_reference|\.claude\/commands)\/[a-zA-Z0-9_./-]+\.md)$/.test(doc.sourcePath) || doc.sourcePath.split("/").some(part => part === ".." || !part) || paths.has(doc.sourcePath))) throw Error("Invalid or duplicate knowledge document identifier.");
    if (doc.sourcePath) paths.add(doc.sourcePath as string);
    result.documents.push({ id: doc.id, name: text(doc.name, "Skill name", 160), content: text(doc.content, "Skill content", 100_000), enabled: doc.enabled, profiles: [...new Set(doc.profiles)] as ProposalProfile[], stages: [...new Set(doc.stages)] as WritingStage[], ...(doc.sourcePath ? { sourcePath: doc.sourcePath as string } : {}) });
  }
  if (JSON.stringify(result).length > 1_500_000) throw Error("Writing configuration exceeds the 1.5 MB limit. Shorten unused materials.");
  return result;
}
