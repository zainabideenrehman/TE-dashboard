import "server-only";
import { CalendarReadError, googleCalendarReader, type CalendarReader } from "./calendar-google";
import { calendarMode, calendarStorageWritable, calendarStore, type CalendarRegistryStore } from "./calendar-store";
import { calendarWindow, demoCalendarEvents, demoCalendars, eventDays, normalizeCalendarEvent, type CalendarEvent, type CalendarSnapshot, type ContentCalendar } from "./social-calendar";

type CacheEntry = { at: number; events: CalendarEvent[]; error?: string; stale: boolean; lastRefresh?: string };
export function createCalendarService(reader: CalendarReader, now: () => number = Date.now) {
  const cache = new Map<string, CacheEntry>(), pending = new Map<string, Promise<CacheEntry>>();
  async function sourceEvents(source: ContentCalendar, month: string, timeZone: string, force: boolean) {
    const key = JSON.stringify([source.sourceId, source.calendarId, month, timeZone]);
    const previous = cache.get(key);
    if (!force && previous && now() - previous.at < 60_000) return previous;
    const active = pending.get(key); if (active) return active;
    const task = (async () => {
      let entry: CacheEntry;
      try {
        const raw = await reader.events(source.calendarId, calendarWindow(month), timeZone);
        const events = [...new Map(raw.map(event => normalizeCalendarEvent(event, source.sourceId)).filter((event): event is CalendarEvent => !!event && eventDays(event, month, timeZone).length > 0).map(event => [event.id, event])).values()];
        entry = { at: now(), lastRefresh: new Date(now()).toISOString(), events, stale: false };
      } catch (error) {
        const retained = error instanceof CalendarReadError && error.discardCache ? undefined : previous;
        entry = { at: now(), events: retained?.events || [], lastRefresh: retained?.lastRefresh, stale: !!retained?.lastRefresh, error: error instanceof CalendarReadError ? error.message : "Calendar refresh failed. Please retry." };
      }
      if (cache.size >= 120) cache.delete(cache.keys().next().value!);
      cache.set(key, entry); return entry;
    })().finally(() => { pending.delete(key); });
    pending.set(key, task); return task;
  }
  return {
    async read(store: CalendarRegistryStore, month: string, timeZone: string, force = false): Promise<CalendarSnapshot> {
      const state = store.read(), mode = calendarMode();
      const results = await Promise.all(state.sources.map(async source => {
        const entry: CacheEntry = mode === "DEMO" ? { at: now(), events: demoCalendarEvents(source, month), stale: false, lastRefresh: new Date(now()).toISOString() } : await sourceEvents(source, month, timeZone, force);
        return { source: { ...source, stale: entry.stale, lastRefresh: entry.lastRefresh, error: entry.error }, events: entry.events };
      }));
      // Removing a connection while a read is pending must not return its events.
      const current = store.read(), ids = new Set(current.sources.map(source => source.sourceId));
      const visible = results.filter(result => ids.has(result.source.sourceId));
      return { mode, month, timeZone, revision: current.revision, configurationReadOnly: !calendarStorageWritable(), sources: visible.map(result => result.source), events: visible.flatMap(result => result.events).sort((a, b) => a.start.localeCompare(b.start)) };
    },
  };
}
const shared = globalThis as typeof globalThis & { contentCalendarServices?: Map<string, ReturnType<typeof createCalendarService>> };
export function calendarService() {
  const services = shared.contentCalendarServices ||= new Map();
  const key = JSON.stringify([process.cwd(), process.env.REGISTRY_NAMESPACE, calendarMode()]);
  if (!services.has(key)) services.set(key, createCalendarService(googleCalendarReader()));
  return services.get(key)!;
}
export async function inspectCalendar(id: string, reader: CalendarReader = googleCalendarReader()) {
  if (calendarMode() === "DEMO") {
    const source = demoCalendars.find(source => source.calendarId === id);
    if (!source) throw new CalendarReadError("Use demo-agency, demo-team or demo-personal in the synthetic demo.");
    return { summary: source.displayName, timeZone: source.timeZone };
  }
  return reader.metadata(id);
}
export function readCalendar(month: string, timeZone: string, force = false) { return calendarService().read(calendarStore(), month, timeZone, force); }
