import { NextRequest, NextResponse } from "next/server";
import { readUsers, setUserAvatar, UserError } from "@/lib/user-store";
import { avatarMaxBytes, readAvatar, saveAvatar } from "@/lib/user-avatars";
import { boundedBody, privateHeaders, routeUserId, userAccess, userFailure, type UserRoute } from "@/lib/user-api";
import { employeeDirectory, readEmployeeMedia } from "@/lib/employee-media-service";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
async function user(request: NextRequest, context: UserRoute) {
  const access = userAccess(request), id = await routeUserId(context);
  if (request.method !== "GET" && access.role !== "admin" && access.user?.id !== id) throw new UserError("You can only change your own photo.", 403);
  const target = readUsers().find(user => user.id === id);
  if (!target) throw new UserError("User not found.", 404);
  return target;
}
export async function GET(request: NextRequest, context: UserRoute) {
  try {
    const target = await user(request, context);
    let photo;
    if (target.avatarVersion) photo = await readAvatar(target);
    else {
      const matches = (await employeeDirectory()).filter(person => person.email?.trim().toLowerCase() === target.email.toLowerCase());
      if (matches.length !== 1) throw new UserError("No uniquely linked employee photo.", 404);
      photo = await readEmployeeMedia(matches[0].employeeId, "photo");
    }
    userAccess(request);
    return new NextResponse(new Uint8Array(photo.bytes), { headers: { ...privateHeaders, "Content-Type": photo.type, "Content-Disposition": "inline", "Content-Security-Policy": "default-src 'none'; sandbox" } });
  } catch (error) { return userFailure(error); }
}
export async function POST(request: NextRequest, context: UserRoute) {
  try {
    const target = await user(request, context), type = request.headers.get("content-type") || "";
    if (!type.startsWith("multipart/form-data;")) throw new UserError("Upload a JPEG or PNG photo.");
    const bytes = await boundedBody(request, avatarMaxBytes + 16_384);
    const form = await new Response(new Uint8Array(bytes), { headers: { "content-type": type } }).formData();
    const file = form.get("photo");
    if (!(file instanceof File) || form.getAll("photo").length !== 1 || [...form.keys()].some(key => key !== "photo")) throw new UserError("Choose one JPEG or PNG photo.");
    const photo = Buffer.from(await file.arrayBuffer());
    userAccess(request);
    return NextResponse.json({ user: await saveAvatar(target, photo, () => { userAccess(request); }) }, { headers: privateHeaders });
  } catch (error) { return userFailure(error); }
}
export async function DELETE(request: NextRequest, context: UserRoute) {
  try { const target = await user(request, context); return NextResponse.json({ user: setUserAvatar(target.id, target.version) }, { headers: privateHeaders }); }
  catch (error) { return userFailure(error); }
}
