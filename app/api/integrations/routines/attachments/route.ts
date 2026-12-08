import { NextRequest, NextResponse } from "next/server";
import { readRoutineAttachment, safeProposalSegment, saveRoutineAttachment } from "@/lib/proposal-storage";
import { loadRoutine, ProposalWorkflowError, requireRoutineJob, withRoutineLock } from "@/lib/proposal-routine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const MAX_BYTES = 10 * 1024 * 1024;

function failure(error: unknown) {
  return NextResponse.json({ error: error instanceof Error ? error.message : "Could not access attachment." }, { status: error instanceof ProposalWorkflowError ? error.status : 400 });
}

export async function GET(request: NextRequest) {
  try {
    const routine = safeProposalSegment(request.nextUrl.searchParams.get("routine"));
    const jobFile = safeProposalSegment(request.nextUrl.searchParams.get("jobFile"));
    const requested = request.nextUrl.searchParams.get("file") || request.nextUrl.searchParams.get("fileName");
    // Accept a basename or the exact jobFile/fileName returned by routine GET.
    const relative = jobFile && requested?.startsWith(`${jobFile}/`) ? requested.slice(jobFile.length + 1) : requested;
    const fileName = safeProposalSegment(relative);
    if (!routine || !jobFile || !fileName) throw new ProposalWorkflowError("An exact routine, job file, and attachment filename are required.");
    requireRoutineJob((await loadRoutine(routine)).summary, jobFile);
    const attachment = await readRoutineAttachment(routine, jobFile, fileName);
    if (!attachment) throw new ProposalWorkflowError("Attachment not found for the selected job.", 404);
    return new NextResponse(attachment.body, { headers: { "content-type": attachment.contentType, "content-disposition": `attachment; filename="${fileName}"`, "cache-control": "private, no-store", "x-content-type-options": "nosniff" } });
  } catch (error) { return failure(error); }
}

export async function POST(request: NextRequest) {
  try {
    const form = await request.formData();
    const routine = safeProposalSegment(form.get("routine"));
    const jobFile = safeProposalSegment(form.get("jobFile"));
    const received = form.get("file");
    if (!routine || !jobFile || !jobFile.endsWith(".md") || !(received instanceof File)) return NextResponse.json({ error: "A routine, job file, and attachment are required." }, { status: 400 });
    if (received.size === 0 || received.size > MAX_BYTES) return NextResponse.json({ error: "Attachments must be between 1 byte and 10 MB." }, { status: 400 });
    const fileName = safeProposalSegment(received.name.replace(/\s+/g, "-"));
    if (!fileName) return NextResponse.json({ error: "Attachment filename contains unsupported characters." }, { status: 400 });
    const body = await received.arrayBuffer();
    return await withRoutineLock(routine, async () => {
      requireRoutineJob((await loadRoutine(routine)).summary, jobFile);
      await saveRoutineAttachment(routine, jobFile, fileName, body, received.type || "application/octet-stream");
      return NextResponse.json({ routine, jobFile, file: fileName, path: `${jobFile}/${fileName}`, size: received.size, saved: true });
    });
  } catch (error) { return failure(error); }
}
