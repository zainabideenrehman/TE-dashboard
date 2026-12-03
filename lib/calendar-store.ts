import "server-only";
import { randomUUID } from "node:crypto";
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { calendarColors, calendarTimeZone, demoCalendars, type CalendarRegistry, type ContentCalendar } from "./social-calendar";
import { UserError } from "./user-store";

export function calendarMode(): "DEMO" | "GOOGLE" {
  // A saved Google connection is an explicit opt-in to the live workspace.
  // Keep new checkouts synthetic, without requiring a secret/env-file edit
  // merely to display an already verified and saved calendar connection.
  const configured = process.env.VERCEL ? !!process.env.CALENDAR_SOURCES_JSON : !process.env.K_SERVICE && existsSync(configFileFor("GOOGLE"));
  const mode = process.env.CALENDAR_MODE || (configured ? "GOOGLE" : "DEMO");
  if (mode !== "DEMO" && mode !== "GOOGLE") throw new UserError("CALENDAR_MODE must be DEMO or GOOGLE.", 503);
  return mode;
}
export function calendarStorageWritable() { return !process.env.VERCEL && !process.env.K_SERVICE; }
export function calendarId(value: unknown) {
  if (typeof value !== "string" || value !== value.trim() || value.length > 254 || !/^[a-zA-Z0-9_.@+-]+$/.test(value) || value === "primary") throw new UserError("Paste the Calendar ID from Settings and sharing → Integrate calendar. Use the ID, not a URL or secret iCal link.");
  return value;
}
export function calendarLabel(value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 120 || /[\x00-\x1f]/.test(value)) throw new UserError("Enter a calendar name of 1–120 characters.");
  return value.trim();
}
function initial(): CalendarRegistry { return { schemaVersion: 1, revision: 0, sources: calendarMode() === "DEMO" ? structuredClone(demoCalendars) : [] }; }
export function validateCalendarRegistry(value: unknown): CalendarRegistry {
  const state = value as CalendarRegistry;
  if (!state || state.schemaVersion !== 1 || !Number.isSafeInteger(state.revision) || state.revision < 0 || !Array.isArray(state.sources) || state.sources.length > 20) throw new UserError("Calendar configuration is invalid. Restore its verified configuration.", 503);
  const ids = new Set<string>(), calendars = new Set<string>();
  for (const source of state.sources) {
    if (!source || !/^[a-zA-Z0-9-]{1,80}$/.test(source.sourceId) || ids.has(source.sourceId) || calendars.has(source.calendarId) || calendarId(source.calendarId) !== source.calendarId || calendarLabel(source.displayName) !== source.displayName || !calendarColors.includes(source.color) || calendarTimeZone(source.timeZone) !== source.timeZone) throw new UserError("Calendar configuration is invalid.", 503);
    ids.add(source.sourceId); calendars.add(source.calendarId);
  }
  return state;
}
export interface CalendarRegistryStore {
  read(): CalendarRegistry;
  update(revision: unknown, change: (state: CalendarRegistry) => void): CalendarRegistry;
}
function configFileFor(mode: "DEMO" | "GOOGLE") {
  const namespace = process.env.REGISTRY_NAMESPACE || "";
  if (namespace && !/^[a-zA-Z0-9-]{1,64}$/.test(namespace)) throw new UserError("Invalid calendar storage namespace.", 503);
  return path.join(process.cwd(), ".data", `calendars-${mode.toLowerCase()}${namespace ? "-" + namespace : ""}.json`);
}
export class LocalCalendarStore implements CalendarRegistryStore {
  constructor(private readonly file = configFileFor(calendarMode())) {}
  read(): CalendarRegistry {
    try {
      const stat = lstatSync(this.file);
      if (!stat.isFile() || stat.size > 100_000) throw Error();
      return validateCalendarRegistry(JSON.parse(readFileSync(this.file, "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return initial();
      throw new UserError("Calendar configuration could not be read. Restore its verified configuration.", 503);
    }
  }
  update(revision: unknown, change: (state: CalendarRegistry) => void) {
    if (!calendarStorageWritable()) throw new UserError("Calendar connections need persistent VPS storage. This environment is read-only.", 409);
    mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    let lock: number;
    try { lock = openSync(this.file + ".lock", "wx", 0o600); }
    catch { throw new UserError("Another calendar connection change is in progress. Reload and retry.", 409); }
    let temporary: string | undefined;
    try {
      const state = this.read();
      if (revision !== state.revision) throw new UserError("Calendar connections changed. Reload before saving.", 409);
      change(state); state.revision++; validateCalendarRegistry(state);
      temporary = this.file + ".pending-" + randomUUID();
      const fd = openSync(temporary, "wx", 0o600);
      try { writeFileSync(fd, JSON.stringify(state)); fsyncSync(fd); } finally { closeSync(fd); }
      renameSync(temporary, this.file); temporary = undefined;
      return state;
    } finally {
      if (temporary) { try { unlinkSync(temporary); } catch {} }
      closeSync(lock); unlinkSync(this.file + ".lock");
    }
  }
}
export function calendarStore(): CalendarRegistryStore {
  if (process.env.K_SERVICE) throw new UserError("Cloud Run needs a durable calendar configuration adapter before use.", 503);
  if (process.env.VERCEL) {
    return {
      read() {
        try { return process.env.CALENDAR_SOURCES_JSON ? validateCalendarRegistry(JSON.parse(process.env.CALENDAR_SOURCES_JSON)) : initial(); }
        catch { throw new UserError("Hosted calendar configuration is invalid.", 503); }
      },
      update() { throw new UserError("Hosted calendar connections are read-only.", 409); },
    };
  }
  return new LocalCalendarStore();
}
export function connectCalendar(state: CalendarRegistry, source: Omit<ContentCalendar, "sourceId">) {
  if (state.sources.length >= 20) throw new UserError("Connect up to 20 calendars.");
  if (state.sources.some(item => item.calendarId === source.calendarId)) throw new UserError("This calendar is already connected.", 409);
  state.sources.push({ ...source, sourceId: randomUUID() });
}
