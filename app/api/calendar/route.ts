import { NextRequest, NextResponse } from "next/server";
import { calendarMonth, calendarTimeZone } from "@/lib/social-calendar";
import { readCalendar } from "@/lib/calendar-service";
import { privateHeaders, userAccess, userFailure, userJson } from "@/lib/user-api";
import { UserError } from "@/lib/user-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
async function snapshot(request: NextRequest, force: boolean) {
  const month = calendarMonth(request.nextUrl.searchParams.get("month"));
  const timeZone = calendarTimeZone(request.nextUrl.searchParams.get("timeZone") || "UTC");
  const result = await readCalendar(month, timeZone, force);
  userAccess(request, "calendar");
  return NextResponse.json(result, { headers: privateHeaders });
}
export async function GET(request: NextRequest) {
  try { userAccess(request, "calendar"); return await snapshot(request, false); }
  catch (error) { return userFailure(error instanceof Error && !(error instanceof UserError) ? new UserError(error.message) : error); }
}
export async function POST(request: NextRequest) {
  try {
    userAccess(request, "calendar");
    const body = await userJson(request, ["action"]);
    if (body.action !== "refresh") throw new UserError("Choose Refresh calendar.");
    return await snapshot(request, true);
  } catch (error) { return userFailure(error instanceof Error && !(error instanceof UserError) ? new UserError(error.message) : error); }
}
