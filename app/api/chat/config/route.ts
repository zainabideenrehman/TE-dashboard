import { NextResponse } from "next/server";
import { localChatEnabled } from "@/lib/local-chat";
export const runtime = "nodejs";
export async function GET() { return NextResponse.json({ enabled: localChatEnabled(), host: "127.0.0.1", message: localChatEnabled() ? "CLI chat is local-only." : "CLI chat is disabled on hosted deployments." }); }
