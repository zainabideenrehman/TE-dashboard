import "server-only";
import type { GoogleCalendarEvent } from "./social-calendar";

export const calendarReadScope = "https://www.googleapis.com/auth/calendar.readonly";
export type CalendarMetadata = { summary: string; timeZone: string };
export interface CalendarReader {
  metadata(calendarId: string): Promise<CalendarMetadata>;
  events(calendarId: string, window: { timeMin: string; timeMax: string }, timeZone: string): Promise<GoogleCalendarEvent[]>;
}
export interface CalendarReadApi {
  calendars: { get(params: { calendarId: string; fields: string }, options: { timeout: number }): Promise<{ data: { summary?: string | null; timeZone?: string | null } }> };
  events: { list(params: { calendarId: string; timeMin: string; timeMax: string; timeZone: string; singleEvents: boolean; showDeleted: boolean; orderBy: string; maxResults: number; pageToken?: string; fields: string }, options: { timeout: number }): Promise<{ data: { items?: GoogleCalendarEvent[]; nextPageToken?: string | null } }> };
}
export class CalendarReadError extends Error { constructor(message: string, public discardCache = false) { super(message); } }
function failure(error: unknown): CalendarReadError {
  const value = error as { code?: number; response?: { status?: number } };
  const code = value.response?.status || value.code;
  if (code === 403 || code === 404) return new CalendarReadError("Calendar access unavailable. Check its ID, service-account sharing and Calendar API enablement.", true);
  if (code === 429) return new CalendarReadError("Google Calendar quota reached. Please try again shortly.");
  return error instanceof CalendarReadError ? error : new CalendarReadError("Calendar could not be read. Check the server identity, Calendar API and sharing permissions.");
}
export function createCalendarReader(api: () => Promise<CalendarReadApi>): CalendarReader {
  return {
    async metadata(calendarId) {
      try {
        const { data } = await (await api()).calendars.get({ calendarId, fields: "summary,timeZone" }, { timeout: 15_000 });
        return { summary: data.summary?.slice(0, 120) || "Content calendar", timeZone: data.timeZone || "UTC" };
      } catch (error) { throw failure(error); }
    },
    async events(calendarId, window, timeZone) {
      try {
        const client = await api(), events: GoogleCalendarEvent[] = [];
        let pageToken: string | undefined;
        const tokens = new Set<string>();
        do {
          const { data } = await client.events.list({ calendarId, ...window, timeZone, singleEvents: true, showDeleted: false, orderBy: "startTime", maxResults: 1000, pageToken, fields: "nextPageToken,items(id,status,summary,description,location,htmlLink,start(date,dateTime),end(date,dateTime))" }, { timeout: 15_000 });
          events.push(...(data.items || []));
          pageToken = data.nextPageToken || undefined;
          if (events.length > 10_000 || (pageToken && (tokens.has(pageToken) || tokens.size >= 10))) throw new CalendarReadError("This date range contains too many events. Use a dedicated content calendar.");
          if (pageToken) tokens.add(pageToken);
        } while (pageToken);
        return events;
      } catch (error) { throw failure(error); }
    },
  };
}
export function googleCalendarReader(): CalendarReader {
  let service: Promise<CalendarReadApi> | undefined;
  return createCalendarReader(() => service ||= (async () => {
    const { google } = await import("googleapis");
    const auth = new google.auth.GoogleAuth({ ...(process.env.GOOGLE_SERVICE_ACCOUNT_JSON ? { credentials: JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON) } : {}), scopes: [calendarReadScope] });
    return google.calendar({ version: "v3", auth }) as unknown as CalendarReadApi;
  })());
}
