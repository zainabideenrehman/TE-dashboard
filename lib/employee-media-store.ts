import "server-only";
import { closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { emptyEmployeeMediaConfig, validateEmployeeMediaConfig, type EmployeeMediaConfig } from "./employee-media";
import { UserError } from "./user-store";

export interface EmployeeMediaStore { read(): EmployeeMediaConfig; save(config: EmployeeMediaConfig, baseRevision: unknown): EmployeeMediaConfig }
export const employeeMediaWritable = () => !process.env.VERCEL && !process.env.K_SERVICE;
function configFile() {
  const namespace = process.env.REGISTRY_NAMESPACE || "";
  if (namespace && !/^[a-zA-Z0-9-]{1,64}$/.test(namespace)) throw new UserError("Invalid employee media namespace.", 503);
  return path.join(process.cwd(), ".data", `employee-media-${process.env.DATA_MODE === "GOOGLE" ? "google" : "demo"}${namespace ? "-" + namespace : ""}.json`);
}
export class LocalEmployeeMediaStore implements EmployeeMediaStore {
  constructor(private readonly file = configFile()) {}
  read() {
    try {
      const stat = lstatSync(this.file);
      if (!stat.isFile() || stat.size > 500_000) throw Error();
      return validateEmployeeMediaConfig(JSON.parse(readFileSync(this.file, "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyEmployeeMediaConfig();
      throw new UserError("Employee media settings could not be read. Restore the last verified configuration.", 503);
    }
  }
  save(value: EmployeeMediaConfig, baseRevision: unknown) {
    if (!employeeMediaWritable()) throw new UserError("Employee media settings need persistent VPS storage. This environment is read-only.", 409);
    const next = validateEmployeeMediaConfig(value);
    mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    let lock: number;
    try { lock = openSync(this.file + ".lock", "wx", 0o600); } catch { throw new UserError("Another employee media change is in progress. Reload and retry.", 409); }
    const temporary = this.file + ".pending-" + crypto.randomUUID();
    try {
      const previous = this.read();
      if (previous.revision !== baseRevision) throw new UserError("Employee media settings changed. Inspect again before saving.", 409);
      next.revision = previous.revision + 1;
      const fd = openSync(temporary, "wx", 0o600);
      try { writeFileSync(fd, JSON.stringify(next)); fsyncSync(fd); } finally { closeSync(fd); }
      renameSync(temporary, this.file);
      return next;
    } finally { try { unlinkSync(temporary); } catch {} closeSync(lock); unlinkSync(this.file + ".lock"); }
  }
}
export function employeeMediaStore(): EmployeeMediaStore {
  if (process.env.K_SERVICE) throw new UserError("Cloud Run requires durable employee media metadata storage.", 503);
  if (process.env.VERCEL) return {
    read() { try { return process.env.EMPLOYEE_MEDIA_CONFIG_JSON ? validateEmployeeMediaConfig(JSON.parse(process.env.EMPLOYEE_MEDIA_CONFIG_JSON)) : emptyEmployeeMediaConfig(); } catch { throw new UserError("Hosted employee media configuration is invalid.", 503); } },
    save() { throw new UserError("Hosted employee media settings are read-only.", 409); },
  };
  return new LocalEmployeeMediaStore();
}
