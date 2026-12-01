import { NextResponse } from "next/server";
import { readProjectCatalog } from "@/lib/project-catalog-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try { return NextResponse.json(await readProjectCatalog(), { headers: { "Cache-Control": "no-store" } }); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Project catalog could not be loaded." }, { status: 503 }); }
}
