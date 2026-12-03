import { NextRequest, NextResponse } from "next/server";
import { calendarId, calendarLabel, calendarStorageWritable, calendarStore, connectCalendar } from "@/lib/calendar-store";
import { CalendarReadError } from "@/lib/calendar-google";
import { inspectCalendar } from "@/lib/calendar-service";
import { calendarColors, calendarTimeZone, type CalendarColor } from "@/lib/social-calendar";
import { privateHeaders, userAccess, userFailure, userJson } from "@/lib/user-api";
import { UserError } from "@/lib/user-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: NextRequest) {
  try {
    userAccess(request, "users");
    if (!calendarStorageWritable()) throw new UserError("Calendar connections need persistent VPS storage.", 409);
    const body = await userJson(request, ["action", "calendarId", "displayName", "color", "revision"]);
    if (body.action !== "inspect" && body.action !== "connect") throw new UserError("Inspect a calendar, then explicitly connect it.");
    const id = calendarId(body.calendarId), metadata = await inspectCalendar(id);
    userAccess(request, "users");
    if (body.action === "inspect") return NextResponse.json({ calendarId: id, ...metadata }, { headers: privateHeaders });
    const displayName = calendarLabel(body.displayName), color = body.color as CalendarColor;
    if (!calendarColors.includes(color)) throw new UserError("Choose a calendar color.");
    const result = calendarStore().update(body.revision, state => connectCalendar(state, { calendarId: id, displayName, color, timeZone: calendarTimeZone(metadata.timeZone) }));
    return NextResponse.json({ revision: result.revision }, { status: 201, headers: privateHeaders });
  } catch (error) { return userFailure(error instanceof CalendarReadError ? new UserError(error.message) : error); }
}
export async function DELETE(request: NextRequest) {
  try {
    userAccess(request, "users");
    const body = await userJson(request, ["sourceId", "revision"]);
    const result = calendarStore().update(body.revision, state => {
      const source = state.sources.find(source => source.sourceId === body.sourceId);
      if (!source) throw new UserError("Calendar connection not found.", 404);
      state.sources = state.sources.filter(item => item.sourceId !== source.sourceId);
    });
    return NextResponse.json({ revision: result.revision }, { headers: privateHeaders });
  } catch (error) { return userFailure(error); }
}
