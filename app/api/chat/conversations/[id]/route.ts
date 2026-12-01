import { NextRequest, NextResponse } from "next/server";
import { deleteConversation, getConversation, localChatEnabled } from "@/lib/local-chat";
export const runtime = "nodejs";
export async function GET(_: NextRequest, context: { params: Promise<{ id: string }> }) { if (!localChatEnabled()) return NextResponse.json({ error: "CLI chat is local-only." }, { status: 404 }); const { id } = await context.params; const result = getConversation(id); return result ? NextResponse.json(result) : NextResponse.json({ error: "Conversation not found." }, { status: 404 }); }
export async function DELETE(_: NextRequest, context: { params: Promise<{ id: string }> }) { if (!localChatEnabled()) return NextResponse.json({ error: "CLI chat is local-only." }, { status: 404 }); const { id } = await context.params; deleteConversation(id); return NextResponse.json({ deleted: true }); }
