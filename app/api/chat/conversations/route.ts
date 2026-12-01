import { NextRequest, NextResponse } from "next/server";
import { createConversation, ensureChatDirectory, listConversations, localChatEnabled } from "@/lib/local-chat";
export const runtime = "nodejs";
export async function GET() { if (!localChatEnabled()) return NextResponse.json({ enabled: false, conversations: [] }); await ensureChatDirectory(); return NextResponse.json({ enabled: true, conversations: listConversations() }); }
export async function POST(request: NextRequest) { if (!localChatEnabled()) return NextResponse.json({ error: "CLI chat is local-only." }, { status: 404 }); const body = await request.json().catch(() => ({})); if (!["claude", "chatgpt"].includes(body?.model)) return NextResponse.json({ error: "Choose claude or chatgpt." }, { status: 400 }); await ensureChatDirectory(); return NextResponse.json({ conversation: createConversation(body.model) }); }
