import { NextRequest, NextResponse } from "next/server";
import { userAccess, privateHeaders, userFailure, boundedBody } from "@/lib/user-api";
import { employeeMediaStore, employeeMediaWritable } from "@/lib/employee-media-store";
import { inspectEmployeeMedia } from "@/lib/employee-media-service";
import { employeeDrive } from "@/lib/employee-drive";
import { UserError } from "@/lib/user-store";
import { validateEmployeeMediaConfig } from "@/lib/employee-media";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  try {
    const access = userAccess(request, "people"), config = employeeMediaStore().read();
    if (request.nextUrl.searchParams.get("sharedPdf") === "1") {
      if (!config.sharedPdfId) throw new UserError("No shared PDF is connected.", 404);
      const file = await employeeDrive.media(config.sharedPdfId, "pdf");
      userAccess(request, "people");
      return new NextResponse(new Uint8Array(file.bytes), { headers: { ...privateHeaders, "Content-Type": "application/pdf", "Content-Disposition": "inline; filename=employee-document.pdf" } });
    }
    let view;
    try { view = await inspectEmployeeMedia(config, request.nextUrl.searchParams.get("refresh") === "1"); }
    catch (error) {
      userAccess(request, "people");
      return NextResponse.json({ revision: config.revision, configured: !!config.folderId, sharedPdf: !!config.sharedPdfId, matches: [], error: error instanceof UserError ? error.message : "Employee Drive media could not be loaded.", ...(access.role === "admin" ? { config, photos: { name: "", files: [] }, documents: { name: "", files: [] }, readOnly: !employeeMediaWritable() } : {}) }, { headers: privateHeaders });
    }
    userAccess(request, "people");
    return NextResponse.json({ revision: config.revision, configured: !!config.folderId, sharedPdf: !!config.sharedPdfId, matches: view.matches.map(row => ({ employeeId: row.employeeId, photo: row.photo.status, CV: row.CV.status, Performance: row.Performance.status })), ...(access.role === "admin" ? { ...view, readOnly: !employeeMediaWritable() } : {}) }, { headers: privateHeaders });
  } catch (error) { return userFailure(error); }
}
export async function POST(request: NextRequest) {
  try {
    const access = userAccess(request, "people");
    if (access.role !== "admin") throw new UserError("Only admins can connect employee folders.", 403);
    if (!request.headers.get("content-type")?.startsWith("application/json")) throw new UserError("JSON request required.");
    let body;
    try { body = JSON.parse((await boundedBody(request, 300_000)).toString("utf8")); }
    catch (error) { if (error instanceof UserError) throw error; throw new UserError("Invalid employee media request."); }
    if (!["inspect", "save"].includes(body?.action)) throw new UserError("Inspect the folder, then explicitly save its file choices.");
    let config;
    try { config = validateEmployeeMediaConfig(body.config); } catch { throw new UserError("Invalid employee media configuration."); }
    const view = await inspectEmployeeMedia(config, true);
    if (userAccess(request, "people").role !== "admin") throw new UserError("Your permissions changed.", 403);
    if (body.action === "save") {
      if (view.previewHash !== body.previewHash) throw new UserError("Folder files or employee matches changed. Inspect again before saving.", 409);
      view.config = employeeMediaStore().save(view.config, body.baseRevision);
    }
    return NextResponse.json({ ...view, readOnly: !employeeMediaWritable(), saved: body.action === "save" }, { headers: privateHeaders });
  } catch (error) { return userFailure(error); }
}
