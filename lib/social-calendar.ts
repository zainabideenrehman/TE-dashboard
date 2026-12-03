export const calendarColors = ["violet", "blue", "emerald", "amber", "rose"] as const;
export type CalendarColor = typeof calendarColors[number];
export type ContentCalendar = { sourceId: string; calendarId: string; displayName: string; color: CalendarColor; timeZone: string };
export type CalendarRegistry = { schemaVersion: 1; revision: number; sources: ContentCalendar[] };
export type CalendarEvent = {
  id: string; sourceId: string; title: string; description: string; location: string;
  start: string; end: string; allDay: boolean; url?: string;
};
export type CalendarSourceStatus = ContentCalendar & { lastRefresh?: string; stale: boolean; error?: string };
export type CalendarSnapshot = {
  mode: "DEMO" | "GOOGLE"; month: string; timeZone: string; revision: number;
  sources: CalendarSourceStatus[]; events: CalendarEvent[]; configurationReadOnly: boolean;
};
export type GoogleCalendarEvent = {
  id?: string | null; status?: string | null; summary?: string | null; description?: string | null;
  location?: string | null; htmlLink?: string | null;
  start?: { date?: string | null; dateTime?: string | null } | null;
  end?: { date?: string | null; dateTime?: string | null } | null;
};
export function validDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}
export function calendarMonth(value: unknown) {
  if (typeof value !== "string" || !/^(20\d{2}|2100)-(0[1-9]|1[0-2])$/.test(value)) throw Error("Choose a month between 2000 and 2100.");
  return value;
}
export function calendarTimeZone(value: unknown): string {
  if (typeof value !== "string" || value.length > 80) throw Error("Choose a valid time zone.");
  try { return new Intl.DateTimeFormat("en", { timeZone: value }).resolvedOptions().timeZone; }
  catch { throw Error("Choose a valid time zone."); }
}
export function dateInZone(time: string | number | Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(time));
  return `${parts.find(p => p.type === "year")!.value}-${parts.find(p => p.type === "month")!.value}-${parts.find(p => p.type === "day")!.value}`;
}
export function addDays(date: string, days: number) { return new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10); }
export function monthDays(month: string) {
  const first = calendarMonth(month) + "-01";
  const weekday = (new Date(first).getUTCDay() + 6) % 7;
  const start = addDays(first, -weekday);
  return Array.from({ length: 42 }, (_, index) => addDays(start, index));
}
export function calendarWindow(month: string) {
  const days = monthDays(month);
  // Padding covers every IANA zone; final display uses eventDays in the chosen zone.
  return { timeMin: new Date(Date.parse(days[0]) - 36 * 3_600_000).toISOString(), timeMax: new Date(Date.parse(addDays(days[41], 1)) + 36 * 3_600_000).toISOString() };
}
export function eventDays(event: CalendarEvent, month: string, timeZone: string) {
  const start = event.allDay ? event.start : dateInZone(event.start, timeZone);
  const end = event.allDay ? addDays(event.end, -1) : dateInZone(Date.parse(event.end) - 1, timeZone);
  return monthDays(month).filter(date => date >= start && date <= end);
}
function plainText(value: string | null | undefined, max: number) {
  return (value || "").slice(0, max * 2).replace(/<[^>]*>/g, " ").replace(/&(?:nbsp|amp|lt|gt|quot|#39);/g, entity => ({ "&nbsp;": " ", "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" })[entity] || entity).trim().slice(0, max);
}
export function normalizeCalendarEvent(raw: GoogleCalendarEvent, sourceId: string): CalendarEvent | undefined {
  if (!raw.id || raw.id.length > 1024 || raw.status === "cancelled") return;
  const allDay = !!raw.start?.date;
  const start = allDay ? raw.start?.date : raw.start?.dateTime;
  const end = allDay ? raw.end?.date : raw.end?.dateTime;
  if (!start || !end) return;
  if (allDay ? !validDate(start) || !validDate(end) || end <= start : !/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(start) || !/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(end) || !Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end)) || Date.parse(end) <= Date.parse(start)) return;
  let url: string | undefined;
  try { const parsed = new URL(raw.htmlLink || ""); if (parsed.protocol === "https:" && !parsed.username && !parsed.password) url = parsed.href; } catch {}
  return { id: `${sourceId}:${raw.id}`, sourceId, title: plainText(raw.summary, 300) || "Untitled post", description: plainText(raw.description, 8000), location: plainText(raw.location, 1000), start, end, allDay, ...(url ? { url } : {}) };
}
export const demoCalendars: ContentCalendar[] = [
  { sourceId: "demo-agency", calendarId: "demo-agency", displayName: "Agency", color: "violet", timeZone: "Asia/Karachi" },
  { sourceId: "demo-team", calendarId: "demo-team", displayName: "Team profile", color: "blue", timeZone: "Asia/Karachi" },
  { sourceId: "demo-personal", calendarId: "demo-personal", displayName: "My profile", color: "emerald", timeZone: "Asia/Karachi" },
];
export function demoCalendarEvents(source: ContentCalendar, month: string): CalendarEvent[] {
  const index = demoCalendars.findIndex(calendar => calendar.calendarId === source.calendarId);
  if (index < 0) return [];
  const titles = [
    ["LinkedIn · How we build better products", "Instagram · Meet the team", "LinkedIn · A client success story", "Instagram · Behind the scenes", "LinkedIn · This month at the agency"],
    ["LinkedIn · A lesson from our latest project", "LinkedIn · Design process walkthrough", "Instagram · A day in the studio", "LinkedIn · Three things we learned", "LinkedIn · Community spotlight"],
    ["LinkedIn · My week in product", "LinkedIn · A founder's perspective", "Instagram · Notes from the road", "LinkedIn · Building with purpose", "LinkedIn · Monthly reflections"],
  ];
  return titles[index].map((title, offset) => {
    const day = `${month}-${String(3 + offset * 5 + index).padStart(2, "0")}`;
    return { id: `${source.sourceId}:${month}:${offset}`, sourceId: source.sourceId, title,
      description: "SYNTHETIC DEMO POST\n\nReview the caption and creative with the social media team before the scheduled date. Real post details will come from the Google Calendar event description.", location: "", allDay: offset === 2,
      start: offset === 2 ? day : `${day}T${index === 1 ? "14" : "10"}:00:00+05:00`, end: offset === 2 ? addDays(day, 1) : `${day}T${index === 1 ? "14" : "10"}:30:00+05:00` };
  });
}
