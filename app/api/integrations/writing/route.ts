import { NextRequest, NextResponse } from "next/server";
import { authorized, dashboardOrigin, authRequired, validOrigin } from "@/lib/auth";
import { readWritingSettings, saveWritingSettings, WritingConflict } from "@/lib/writing-settings";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const fail = (error: unknown) => NextResponse.json({ error: error instanceof Error ? error.message : "Could not load writing settings." }, { status: error instanceof WritingConflict ? 409 : 400, headers });
export async function GET(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: "Please sign in." }, { status: 401, headers });
  try {
    dashboardOrigin(request);
    const revision = request.nextUrl.searchParams.get("revision");
    return NextResponse.json(await readWritingSettings(revision === null ? undefined : Number(revision)), { headers });
  } catch (error) { return fail(error); }
}
export async function PUT(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: "Please sign in." }, { status: 401, headers });
  if (authRequired() && !validOrigin(request)) return NextResponse.json({ error: "Same-origin request required." }, { status: 403, headers });
  try {
    dashboardOrigin(request);
    const raw = await request.text();
    if (raw.length > 1_600_000) throw Error("Writing settings request is too large.");
    const body = JSON.parse(raw);
    return NextResponse.json(await saveWritingSettings(body.config, body.baseRevision), { headers });
  } catch (error) { return fail(error); }
}
