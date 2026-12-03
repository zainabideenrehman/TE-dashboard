# Social media content calendar

The **Calendar** workspace displays scheduled posts from several Google Calendars in one month view. Select a date to read post titles, descriptions, locations and times; filter calendars separately and choose a display time zone. Recurring events are expanded by Google, all-day end dates are exclusive, and timed events use the selected time zone. The dashboard never creates, edits or deletes Google events and does not publish social posts. Make scheduling changes in Google Calendar.

**Admin** can view calendars and manage dashboard connections. The **Social media** role has Calendar and its own Account settings only. BD and HR permissions stay unchanged. Every connected calendar is visible to all Admin and Social media accounts; individual calendar assignments are not implemented. Connect dedicated content calendars rather than a personal calendar containing unrelated appointments.

## Share your three calendars

You can create Agency, Team profile and My profile calendars under the same Google account. Share **each calendar separately** with the same Google Cloud **service-account email** already used for Sheets (usually ending in `iam.gserviceaccount.com`). This is the backend identity, not a staff dashboard login email. Sharing with the social media person's Google account alone does not grant the dashboard access.

1. In Google Calendar on a computer, open the calendar's **Settings and sharing**.
2. Under **Shared with** / **Share with specific people**, add the service-account email and grant **See all event details** (some versions call it **See event details**). Free/busy access cannot provide post titles or descriptions. The dashboard needs no editing or sharing-management permission. Keep scheduled content events at default calendar visibility; Google may hide details of events explicitly marked Private from a reader.
3. Under **Integrate calendar**, copy **Calendar ID**. A secondary calendar commonly ends in `@group.calendar.google.com`. Use the ID, not a public URL or the secret iCal address.
4. Repeat for all three calendars. They may belong to the same account or different owners, provided each is shared with the backend identity.
5. An operator enables **Google Calendar API** in the existing Google Cloud project and sets `CALENDAR_MODE=GOOGLE` through the protected runtime configuration workflow. Restart/redeploy only this application as appropriate. This is an operator configuration action, not a change to Google OAuth or dashboard login.
6. An Admin opens **Calendar → Manage calendars**, pastes each ID, chooses a dashboard name/color, selects **Inspect calendar**, reviews the result and explicitly selects **Connect calendar**.

Sharing does not automatically insert a calendar into the service account's CalendarList, so this integration uses explicit IDs and does not request calendar-list write permission. Domain-wide delegation and impersonation are not required for explicitly shared calendars. A Workspace administrator may need to allow external calendar sharing for the service account; organizational policy can restrict details even when the sharing UI offers more access. Do not make calendars public as a workaround.

Create each scheduled post as a Google Calendar event: put the post name/platform in the title, caption/creative notes in the description, and the intended publication date/time on the event. The dashboard shows Google’s returned details as plain text. It does not infer approval or publication status, and omits attendees, organizer emails, reminders, conferencing and private extended properties from the API response.

## Authentication and read-only API boundary

The official Google Node client authenticates server-side with the same configured identity as Sheets: local ADC / `GOOGLE_APPLICATION_CREDENTIALS`, the protected `GOOGLE_SERVICE_ACCOUNT_JSON` runtime variable, or an assigned workload identity where supported. No key, OAuth cache or access token is exposed to the browser.

Calendar requests use only `https://www.googleapis.com/auth/calendar.readonly`. Sheets requests continue to use only `https://www.googleapis.com/auth/spreadsheets.readonly`. The Calendar adapter exposes only `calendars.get` and `events.list`; it never inserts calendar subscriptions, changes ACLs, or writes events. No AI calls or new dashboard Google login are involved.

Both middleware and Calendar route handlers enforce role access, first-login password changes and session validity. Handlers recheck access after uploads and asynchronous reads. Admin connection writes require an exact same-origin request, current registry revision and a verified calendar. Disconnecting removes the dashboard connection; it does not change Google sharing or delete a Google calendar.

## Demo, persistence and cache

New checkouts default to the synthetic demo, independently of Sheets mode. It supplies three clearly labeled fictional calendars and 15 posts for the requested month, with no credentials or Google calls. The demo IDs are `demo-agency`, `demo-team`, and `demo-personal`; an Admin can disconnect/reconnect these to exercise the workflow. Demo and Google configurations use separate files. When `CALENDAR_MODE` is unset, an existing saved Google calendar configuration selects the live workspace automatically (or `CALENDAR_SOURCES_JSON` on Vercel). An explicit `CALENDAR_MODE=DEMO` or `GOOGLE` overrides that selection. Disconnecting the last real calendar leaves an empty Google configuration; it does not restore fictional posts.

On the persistent VPS, connection metadata is stored under the existing private data mount as `.data/calendars-demo[-REGISTRY_NAMESPACE].json` or `.data/calendars-google[-REGISTRY_NAMESPACE].json`. The metadata contains IDs, names, colors, calendar time zones and a revision, never event records or credentials. Writes use a lock, optimistic revision checks, fsync and atomic replacement. Keep this private state outside Git and image snapshots. Like managed users, an unexpected process termination during a write can require an operator to inspect a stale lock before retrying; automatic recovery/backups are not implemented.

The `CalendarRegistryStore` interface leaves room for a durable adapter. Local disk is not safe on Cloud Run, so that runtime is blocked until an adapter is implemented. Vercel reads optional `CALENDAR_SOURCES_JSON` metadata with the same `{schemaVersion:1,revision,sources:[...]}` shape and keeps connection writes read-only. Empty Google configuration shows an empty state. VPS configuration does not synchronize to Vercel.

Events are cached only in server process memory for **60 seconds**, bounded to 120 source/month/time-zone entries, with deduplicated requests. The browser uses private/no-store requests, polls once per minute while visible, checks again on visibility/account changes, and aborts obsolete month requests. Manual Refresh forces a read. A temporary API failure retains last-good events and shows the last successful timestamp plus a source error; access-denied/not-found responses discard the cached events for that calendar. A restart loses the event cache and fetches again. Shared multi-instance cache and push notifications are later work.

Limits: 20 connected calendars, a 42-day month grid, 15-second Google request timeout, bounded pagination/10,000 events per calendar window, and no partial results when that bound is exceeded. Use dedicated content calendars. Previous/next-month cells can be selected; navigating to another month fetches its window.

## Verification

Synthetic tests cover permissions, temporary-password setup, managed role persistence, revocation, same-origin/admin management, revision conflicts, malformed configuration, date/time-zone boundaries, all-day exclusivity, recurring-event query flags, pagination, cache expiry/fallback and connection removal during an in-flight read. Google API clients are mocked. Production sharing and Google API enablement require an authorized live connection check after calendar owners complete the steps above.

References: [Google Calendar sharing](https://support.google.com/calendar/answer/37082), [Calendar API sharing and visibility](https://developers.google.com/workspace/calendar/api/concepts/sharing), [read-only scopes](https://developers.google.com/workspace/calendar/api/auth), [events.list](https://developers.google.com/workspace/calendar/api/v3/reference/events/list).
