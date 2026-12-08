import { NextRequest, NextResponse } from "next/server";
import { readEmployeeMedia } from "@/lib/employee-media-service";
import { mediaKinds, type EmployeeMediaKind } from "@/lib/employee-media";
import { userAccess, privateHeaders, userFailure } from "@/lib/user-api";
import { UserError } from "@/lib/user-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    userAccess(request, "people");
    const { id } = await context.params, kind = request.nextUrl.searchParams.get("kind") || "photo";
    if (!id || id.length > 200 || !mediaKinds.includes(kind as EmployeeMediaKind)) throw new UserError("Choose an employee photo or document.", 404);
    const file = await readEmployeeMedia(id, kind as EmployeeMediaKind);
    userAccess(request, "people");
    return new NextResponse(new Uint8Array(file.bytes), { headers: { ...privateHeaders, "Content-Type": file.type, "Content-Disposition": `inline; filename=employee-${kind === "photo" ? "photo.webp" : "document.pdf"}`, ...(kind === "photo" ? { "Content-Security-Policy": "default-src 'none'; sandbox" } : {}) } });
  } catch (error) { return userFailure(error); }
}
