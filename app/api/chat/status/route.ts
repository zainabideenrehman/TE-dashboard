import { NextResponse } from "next/server";
import { getCliStatuses } from "@/lib/local-cli";
import { localChatEnabled } from "@/lib/local-chat";
export const runtime = "nodejs";
export async function GET() { if (!localChatEnabled()) return NextResponse.json({ enabled: false, statuses: [] }); return NextResponse.json({ enabled: true, statuses: await getCliStatuses() }); }
