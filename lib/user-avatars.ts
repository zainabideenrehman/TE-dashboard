import { randomBytes } from "node:crypto";
import { lstat, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { setUserAvatar, UserError, userStorageWritable, type ManagedUser } from "./user-store";

export const avatarMaxBytes = 2 * 1024 * 1024;
export function inspectAvatar(bytes: Buffer): { extension: "png" | "jpg"; type: string; width: number; height: number } {
  if (!bytes.length || bytes.length > avatarMaxBytes) throw new UserError("Choose a JPEG or PNG photo no larger than 2 MB.");
  let width = 0, height = 0, extension: "png" | "jpg";
  if (bytes.length >= 45 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    if (bytes.readUInt32BE(8) !== 13 || bytes.toString("ascii", 12, 16) !== "IHDR") throw new UserError("Invalid PNG photo.");
    width = bytes.readUInt32BE(16); height = bytes.readUInt32BE(20); extension = "png";
    let at = 8, ended = false, data = false;
    while (at + 12 <= bytes.length) {
      const length = bytes.readUInt32BE(at), type = bytes.toString("ascii", at + 4, at + 8);
      if (length > avatarMaxBytes || at + length + 12 > bytes.length) throw new UserError("Invalid PNG photo.");
      if (type === "IDAT" && length > 0) data = true;
      if (type === "IEND") { ended = length === 0 && at + 12 === bytes.length; break; }
      at += length + 12;
    }
    if (!ended || !data) throw new UserError("Invalid PNG photo.");
  } else if (bytes.length >= 12 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9) {
    extension = "jpg";
    let at = 2, scan = false;
    while (at + 4 <= bytes.length) {
      if (bytes[at++] !== 0xff) throw new UserError("Invalid JPEG photo.");
      while (at < bytes.length && bytes[at] === 0xff) at++;
      if (at + 3 > bytes.length) throw new UserError("Invalid JPEG photo.");
      const marker = bytes[at++];
      if (marker === 0xd9) break;
      if (marker >= 0xd0 && marker <= 0xd7) continue;
      const length = bytes.readUInt16BE(at);
      if (length < 2 || at + length > bytes.length) throw new UserError("Invalid JPEG photo.");
      if (marker === 0xda) { scan = length >= 6 && at + length < bytes.length - 2; break; }
      if ([0xc0, 0xc1, 0xc2].includes(marker)) {
        if (length < 8) throw new UserError("Invalid JPEG photo.");
        height = bytes.readUInt16BE(at + 3); width = bytes.readUInt16BE(at + 5);
      }
      at += length;
    }
    if (!scan) throw new UserError("Invalid JPEG photo.");
  } else throw new UserError("Only JPEG and PNG photos are accepted. SVG and other file types are not allowed.");
  if (!width || !height || width > 4096 || height > 4096 || width * height > 16_000_000) throw new UserError("Use a photo up to 4096 pixels per side and 16 megapixels.");
  return { extension, type: extension === "png" ? "image/png" : "image/jpeg", width, height };
}
function avatarPath(id: string, version: string, extension: "png" | "jpg") {
  if (!/^[a-zA-Z0-9-]{1,80}$/.test(id) || !/^[a-f0-9]{32}$/.test(version)) throw new UserError("Invalid photo identifier.", 404);
  const namespace = process.env.REGISTRY_NAMESPACE || "";
  if (namespace && !/^[a-zA-Z0-9-]{1,64}$/.test(namespace)) throw new UserError("Invalid photo storage namespace.");
  return path.join(process.cwd(), ".data", `user-avatars${namespace ? "-" + namespace : ""}`, `${id}-${version}.${extension}`);
}
export async function saveAvatar(user: ManagedUser, bytes: Buffer, authorize?: () => void) {
  if (!userStorageWritable()) throw new UserError("Photo uploads need the persistent VPS runtime.", 409);
  const photo = inspectAvatar(bytes), version = randomBytes(16).toString("hex"), file = avatarPath(user.id, version, photo.extension);
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(file, bytes, { flag: "wx", mode: 0o600 });
  try { authorize?.(); return setUserAvatar(user.id, user.version, version); }
  catch (error) { await unlink(file).catch(() => undefined); throw error; }
}
export async function readAvatar(user: ManagedUser) {
  if (!user.avatarVersion || !userStorageWritable()) throw new UserError("No profile photo.", 404);
  for (const extension of ["png", "jpg"] as const) {
    const file = avatarPath(user.id, user.avatarVersion, extension);
    try {
      const stat = await lstat(file);
      if (!stat.isFile() || stat.size > avatarMaxBytes) throw new UserError("Profile photo unavailable.", 404);
      const bytes = await readFile(file), photo = inspectAvatar(bytes);
      return { bytes, type: photo.type };
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  throw new UserError("Profile photo unavailable.", 404);
}
