import test from "node:test";
import assert from "node:assert/strict";
import { calendarMonth, calendarTimeZone, calendarWindow, dateInZone, demoCalendarEvents, demoCalendars, eventDays, monthDays, normalizeCalendarEvent, type CalendarRegistry } from "../lib/social-calendar";
import { CalendarReadError, calendarReadScope, createCalendarReader, type CalendarReader, type CalendarReadApi } from "../lib/calendar-google";
import { createCalendarService } from "../lib/calendar-service";

test("calendar dates validate real months and zones, and the month grid starts Monday", () => {
  assert.equal(calendarMonth("2026-12"), "2026-12");
  for (const value of [null, "2026-13", "2026-1", "1999-12", "2101-01", "2026-12-01"]) assert.throws(() => calendarMonth(value));
  assert.equal(calendarTimeZone("Asia/Karachi"), "Asia/Karachi");
  assert.throws(() => calendarTimeZone("../../outside"));
  const days = monthDays("2026-12");
  assert.equal(days.length, 42); assert.equal(days[0], "2026-11-30"); assert.equal(days[41], "2027-01-10");
  assert.equal(new Date(days[0]).getUTCDay(), 1);
  assert.equal(calendarWindow("2026-12").timeMin, "2026-11-28T12:00:00.000Z");
  assert.equal(dateInZone("2026-12-01T22:00:00Z", "Asia/Karachi"), "2026-12-02");
});
test("event normalization omits private API fields, cancelled/malformed events, unsafe links and active HTML", () => {
  const input = { id: "event-1", summary: "<b>A post</b>", description: '<a href="javascript:bad()">Caption &amp; details</a>', start: { date: "2026-12-03" }, end: { date: "2026-12-04" }, htmlLink: "javascript:alert(1)", attendees: [{ email: "private@example.test" }] };
  const result = normalizeCalendarEvent(input, "agency")!;
  assert.equal(result.title, "A post"); assert.equal(result.description, "Caption & details"); assert.equal(result.url, undefined);
  assert.equal(JSON.stringify(result).includes("private@example.test"), false);
  for (const value of [{ ...input, status: "cancelled" }, { ...input, id: null }, { ...input, start: { date: "2026-02-30" } }, { ...input, end: { date: "2026-12-03" } }, { ...input, start: { dateTime: "2026-12-03T10:00:00" }, end: { dateTime: "2026-12-03T11:00:00" } }]) assert.equal(normalizeCalendarEvent(value, "agency"), undefined);
  assert.equal(normalizeCalendarEvent({ ...input, htmlLink: "https://calendar.google.com/calendar/event?eid=synthetic" }, "agency")!.url?.startsWith("https://"), true);
});
test("all-day ends are exclusive, timed events respect display zones, DST and midnight boundaries", () => {
  const multi = normalizeCalendarEvent({ id: "all", start: { date: "2026-12-03" }, end: { date: "2026-12-06" } }, "agency")!;
  assert.deepEqual(eventDays(multi, "2026-12", "America/Los_Angeles"), ["2026-12-03", "2026-12-04", "2026-12-05"]);
  const midnight = normalizeCalendarEvent({ id: "midnight", start: { dateTime: "2026-12-03T23:00:00Z" }, end: { dateTime: "2026-12-04T00:00:00Z" } }, "agency")!;
  assert.deepEqual(eventDays(midnight, "2026-12", "UTC"), ["2026-12-03"]);
  assert.deepEqual(eventDays(midnight, "2026-12", "Asia/Karachi"), ["2026-12-04"]);
  const dst = normalizeCalendarEvent({ id: "dst", start: { dateTime: "2026-11-01T01:30:00-04:00" }, end: { dateTime: "2026-11-01T01:30:00-05:00" } }, "agency")!;
  assert.deepEqual(eventDays(dst, "2026-11", "America/New_York"), ["2026-11-01"]);
});
test("the three demo schedules use fictional posts and stay separate across requested months", () => {
  for (const source of demoCalendars) {
    const events = demoCalendarEvents(source, "2026-12");
    assert.equal(events.length, 5); assert.ok(events.every(event => event.sourceId === source.sourceId && event.description.includes("SYNTHETIC DEMO") && event.start.startsWith("2026-12")));
  }
});
test("Google reader uses read-only calls, expands recurring events, follows pages and bounds pagination", async () => {
  const calls: Parameters<CalendarReadApi["events"]["list"]>[0][] = [];
  const api: CalendarReadApi = {
    calendars: { async get(params) { assert.equal(params.calendarId, "agency@example.test"); return { data: { summary: "Agency", timeZone: "Asia/Karachi" } }; } },
    events: { async list(params, options) { calls.push(params); assert.equal(options.timeout, 15_000); return { data: { items: [{ id: String(calls.length) }], ...(calls.length === 1 ? { nextPageToken: "next" } : {}) } }; } },
  };
  const reader = createCalendarReader(async () => api);
  assert.deepEqual(await reader.metadata("agency@example.test"), { summary: "Agency", timeZone: "Asia/Karachi" });
  assert.equal((await reader.events("agency@example.test", calendarWindow("2026-12"), "UTC")).length, 2);
  assert.equal(calls[0].singleEvents, true); assert.equal(calls[0].showDeleted, false); assert.equal(calls[1].pageToken, "next");
  assert.equal(calls[0].fields.includes("attendees"), false); assert.equal(calendarReadScope, "https://www.googleapis.com/auth/calendar.readonly");
  api.events.list = async () => ({ data: { nextPageToken: "loop" } });
  await assert.rejects(reader.events("agency@example.test", calendarWindow("2026-12"), "UTC"), /too many events/);
  api.calendars.get = async () => { throw { code: 403, message: "SYNTHETIC_SECRET" }; };
  await assert.rejects(reader.metadata("agency@example.test"), error => error instanceof CalendarReadError && error.discardCache && !error.message.includes("SYNTHETIC_SECRET"));
});
test("60-second cache deduplicates reads, retains last-good on transport errors and clears it on access denial", async () => {
  const mode = process.env.CALENDAR_MODE; process.env.CALENDAR_MODE = "GOOGLE";
  try {
    let now = Date.parse("2026-12-01T00:00:00Z"), calls = 0, fail: Error | undefined;
    const reader: CalendarReader = { async metadata() { throw Error("unused"); }, async events() { calls++; if (fail) throw fail; return [{ id: "one", summary: "Post", start: { date: "2026-12-03" }, end: { date: "2026-12-04" } }]; } };
    const state: CalendarRegistry = { schemaVersion: 1, revision: 1, sources: [demoCalendars[0]] };
    const store = { read: () => structuredClone(state), update: () => state };
    const service = createCalendarService(reader, () => now);
    const [first, second] = await Promise.all([service.read(store, "2026-12", "UTC"), service.read(store, "2026-12", "UTC")]);
    assert.equal(calls, 1); assert.deepEqual(first.events, second.events);
    await service.read(store, "2026-12", "UTC"); assert.equal(calls, 1);
    now += 60_001; fail = new CalendarReadError("Offline");
    const stale = await service.read(store, "2026-12", "UTC"); assert.equal(stale.events.length, 1); assert.equal(stale.sources[0].stale, true); assert.equal(stale.sources[0].lastRefresh, first.sources[0].lastRefresh);
    fail = new CalendarReadError("No access", true);
    const denied = await service.read(store, "2026-12", "UTC", true); assert.equal(denied.events.length, 0); assert.equal(denied.sources[0].lastRefresh, undefined);
  } finally { if (mode === undefined) delete process.env.CALENDAR_MODE; else process.env.CALENDAR_MODE = mode; }
});
test("disconnecting during a Google read removes that calendar and its events from the response", async () => {
  const mode = process.env.CALENDAR_MODE; process.env.CALENDAR_MODE = "GOOGLE";
  try {
    const state: CalendarRegistry = { schemaVersion: 1, revision: 1, sources: [demoCalendars[0]] };
    let finish!: (events: []) => void;
    const reader: CalendarReader = { async metadata() { throw Error("unused"); }, events: () => new Promise(resolve => { finish = resolve; }) };
    const pending = createCalendarService(reader).read({ read: () => structuredClone(state), update: () => state }, "2026-12", "UTC");
    state.sources = []; state.revision++; finish([]);
    const result = await pending; assert.deepEqual(result.sources, []); assert.deepEqual(result.events, []); assert.equal(result.revision, 2);
  } finally { if (mode === undefined) delete process.env.CALENDAR_MODE; else process.env.CALENDAR_MODE = mode; }
});
