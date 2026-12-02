import { NextRequest, NextResponse } from "next/server";
import { authorized, authRequired, dashboardOrigin, validOrigin } from "@/lib/auth";
import { isProposalProfile, isProposalRecord } from "@/lib/proposal-routine";
import { readJobIntake, saveJobIntake, jobContext } from "@/lib/proposal-intake-store";
import { readWritingSettings, WritingConflict } from "@/lib/writing-settings";
import { proposalPrompt, readProposalKnowledge, writingInput } from "@/lib/proposal-writer";
import { intakeFromFields } from "@/lib/proposal-intake";
import { validateProjectSelection } from "@/lib/project-catalog";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const failure = (error: unknown) => NextResponse.json({ error: error instanceof Error ? error.message : "Could not load job input." }, { status: error instanceof WritingConflict ? 409 : 400, headers });
export async function GET(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: "Please sign in." }, { status: 401, headers });
  try {
    dashboardOrigin(request);
    const recordId = request.nextUrl.searchParams.get("recordId"), profile = request.nextUrl.searchParams.get("profile");
    if (!recordId || !isProposalProfile(profile)) throw Error("Choose a job and profile.");
    return NextResponse.json({ saved: await readJobIntake(recordId, profile) || null, upworkAccess: false }, { headers });
  } catch (error) { return failure(error); }
}
export async function POST(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: "Please sign in." }, { status: 401, headers });
  if (authRequired() && !validOrigin(request)) return NextResponse.json({ error: "Same-origin request required." }, { status: 403, headers });
  try {
    dashboardOrigin(request);
    const text = await request.text(); if (text.length > 500_000) throw Error("Job input request is too large.");
    const body = JSON.parse(text);
    if (!isProposalProfile(body.profile)) throw Error("Choose ZAIN or HASSAN.");
    if (body.action === "save") return NextResponse.json({ saved: await saveJobIntake(body.recordId, body.profile, body.intake, body.baseRevision) }, { headers });
    if (!isProposalRecord(body.record)) throw Error("Select a valid source job.");
    const record = body.record, fields = record.fields;
    const brief = [`# ${fields["Job Title"]}`, `- Profile: ${body.profile}`, ...Object.entries(fields).map(([key, value]) => `## ${key}\n${value || "Not recorded"}`)].join("\n\n");
    const context = await jobContext(brief, record.recordId, body.profile, fields);
    if (body.action === "check") return NextResponse.json({ ready: !!context.intake.description, intake: context.intake, source: context.source, upworkAccess: false }, { headers });
    if (body.action !== "preview") throw Error("Choose Save or Preview AI input.");
    const knowledge = await readProposalKnowledge(context.content, body.profile, validateProjectSelection(body.projectSelection));
    const input = writingInput(body.profile, "proposal", proposalPrompt(body.profile, context.content, knowledge), knowledge);
    const { config } = await readWritingSettings();
    return NextResponse.json({ input, evidence: knowledge.evidence, skills: config.documents.filter(doc => input.skillIds.includes(doc.id)).map(doc => ({ id: doc.id, name: doc.name })), ready: !!context.intake.description, intake: context.intake || intakeFromFields(fields), wordLimit: knowledge.evidence.wordLimit, source: context.source, upworkAccess: false, bytes: Buffer.byteLength(input.prompt, "utf8"), previewOnly: true }, { headers });
  } catch (error) { return failure(error); }
}
