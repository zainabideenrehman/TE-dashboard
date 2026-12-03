"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { CalendarDays, Check, ChevronLeft, ChevronRight, ExternalLink, Link2, LoaderCircle, Plus, RefreshCw, X } from "lucide-react";
import { addDays, calendarColors, dateInZone, eventDays, monthDays, type CalendarColor, type CalendarEvent, type CalendarSnapshot } from "@/lib/social-calendar";
import { userSettingsErrorMessage, userSettingsRequest } from "./account-settings";
import styles from "./content-calendar.module.css";

type Inspection = { calendarId: string; summary: string; timeZone: string };
const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
function monthLabel(month: string) { return new Date(`${month}-15T12:00:00Z`).toLocaleDateString("en", { month: "long", year: "numeric", timeZone: "UTC" }); }
function dayLabel(day: string) { return new Date(`${day}T12:00:00Z`).toLocaleDateString("en", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }); }
function eventTime(event: CalendarEvent, timeZone: string) {
  if (event.allDay) return "All day";
  const format = new Intl.DateTimeFormat("en", { timeZone, hour: "numeric", minute: "2-digit" });
  return `${format.format(new Date(event.start))} – ${format.format(new Date(event.end))}`;
}
export function ContentCalendar({ canManage }: { canManage: boolean }) {
  const [timeZone, setTimeZone] = useState("UTC");
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [selected, setSelected] = useState(() => new Date().toISOString().slice(0, 10));
  const [snapshot, setSnapshot] = useState<CalendarSnapshot>();
  const [loading, setLoading] = useState(true), [error, setError] = useState("");
  const [hidden, setHidden] = useState<string[]>([]);
  const [manage, setManage] = useState(false), [id, setId] = useState(""), [label, setLabel] = useState("");
  const [color, setColor] = useState<CalendarColor>("violet"), [inspection, setInspection] = useState<Inspection>();
  const [saving, setSaving] = useState(false), [connectionError, setConnectionError] = useState("");
  const [removing, setRemoving] = useState<string>();
  const sequence = useRef(0), controller = useRef<AbortController | null>(null);
  useEffect(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const today = dateInZone(Date.now(), zone);
    setTimeZone(zone); setMonth(today.slice(0, 7)); setSelected(today);
  }, []);
  const load = useCallback(async (force = false, clear = false) => {
    controller.current?.abort();
    const abort = new AbortController(); controller.current = abort;
    const current = ++sequence.current;
    setLoading(true); setError("");
    if (clear) setSnapshot(undefined);
    try {
      const query = new URLSearchParams({ month, timeZone });
      const result = await userSettingsRequest<CalendarSnapshot>(`/api/calendar?${query}`, { signal: abort.signal, ...(force ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "refresh" }) } : {}) });
      if (current === sequence.current && !abort.signal.aborted) setSnapshot(result);
    } catch (cause) {
      if (current === sequence.current && !abort.signal.aborted) { setSnapshot(undefined); setError(userSettingsErrorMessage(cause)); }
    } finally { if (current === sequence.current && !abort.signal.aborted) setLoading(false); }
  }, [month, timeZone]);
  useEffect(() => {
    void load(false, true);
    const visible = () => { if (document.visibilityState === "visible") void load(false, true); };
    const accountChanged = () => { void load(false, true); };
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 60_000);
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("workspace-account-changed", accountChanged);
    return () => { controller.current?.abort(); window.clearInterval(timer); document.removeEventListener("visibilitychange", visible); window.removeEventListener("workspace-account-changed", accountChanged); };
  }, [load]);
  const today = dateInZone(Date.now(), timeZone);
  const days = monthDays(month);
  const sources = snapshot?.sources || [];
  const events = (snapshot?.events || []).filter(event => !hidden.includes(event.sourceId));
  const byDay = new Map(days.map(day => [day, [] as CalendarEvent[]]));
  for (const event of events) for (const day of eventDays(event, month, timeZone)) byDay.get(day)?.push(event);
  const selectedEvents = byDay.get(selected) || [];
  function navigate(delta: number) {
    const date = new Date(`${month}-15T12:00:00Z`); date.setUTCMonth(date.getUTCMonth() + delta);
    const next = date.toISOString().slice(0, 7);
    if (next < "2000-01" || next > "2100-12") return;
    setSnapshot(undefined); setMonth(next); setSelected(next === today.slice(0, 7) ? today : `${next}-01`);
  }
  async function inspect(event: FormEvent) {
    event.preventDefault(); setSaving(true); setConnectionError(""); setInspection(undefined);
    try {
      const result = await userSettingsRequest<Inspection>("/api/calendar/sources", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "inspect", calendarId: id.trim() }) });
      setInspection(result); if (!label.trim()) setLabel(result.summary);
    } catch (cause) { setConnectionError(userSettingsErrorMessage(cause)); }
    finally { setSaving(false); }
  }
  async function connect() {
    if (!inspection || !snapshot) return;
    setSaving(true); setConnectionError("");
    try {
      await userSettingsRequest("/api/calendar/sources", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "connect", calendarId: inspection.calendarId, displayName: label.trim(), color, revision: snapshot.revision }) });
      setInspection(undefined); setId(""); setLabel(""); await load(false, true);
    } catch (cause) { setConnectionError(userSettingsErrorMessage(cause)); }
    finally { setSaving(false); }
  }
  async function disconnect() {
    if (!snapshot || !removing) return;
    setSaving(true); setConnectionError("");
    try {
      await userSettingsRequest("/api/calendar/sources", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sourceId: removing, revision: snapshot.revision }) });
      setRemoving(undefined); await load(false, true);
    } catch (cause) { setConnectionError(userSettingsErrorMessage(cause)); }
    finally { setSaving(false); }
  }
  const zones = [...new Set([timeZone, "Asia/Karachi", "UTC", "Europe/London", "America/New_York", "America/Los_Angeles"])];
  return <section className={styles.workspace} aria-labelledby="content-calendar-title">
    <header className={styles.header}>
      <div><p className={styles.eyebrow}>SOCIAL MEDIA</p><h1 id="content-calendar-title">Content calendar</h1><p className={styles.subtitle}>A clear view of what’s going out, and when.</p></div>
      <div className={styles.actions}>
        <button className={styles.button} disabled={loading} onClick={() => void load(true)}><RefreshCw size={15} className={loading ? styles.spin : ""} />{loading ? "Refreshing…" : "Refresh"}</button>
        {canManage && <button className={styles.primary} onClick={() => setManage(!manage)} aria-expanded={manage} aria-controls="calendar-connections"><Plus size={16} />Manage calendars</button>}
      </div>
    </header>
    {snapshot?.mode === "DEMO" && <div className={styles.demo}><span className={styles.demoDot} /><strong>Synthetic demo</strong><span>Fictional posts across three calendars. Connect Google calendars after setup.</span></div>}
    {error && <div className={styles.error} role="alert">{error} <button onClick={() => void load()} className={styles.textButton}>Retry</button></div>}
    {canManage && manage && <section id="calendar-connections" className={styles.connections} aria-labelledby="calendar-connections-title">
      <div className={styles.connectionHeading}><div><h2 id="calendar-connections-title">Connected calendars</h2><p>Share each calendar with the Sheets service-account email using “See all event details”. Then paste its Calendar ID below.</p></div><button className={styles.iconButton} aria-label="Close calendar connections" onClick={() => setManage(false)}><X size={18} /></button></div>
      <p className={styles.hint}>Find the ID in Google Calendar → Settings and sharing → Integrate calendar → Calendar ID. Enable Google Calendar API in the same Cloud project. All connected calendars are visible to Admin and Social media users.</p>
      {snapshot?.mode === "DEMO" && <p className={styles.hint}>Demo mode uses demo-agency, demo-team and demo-personal. Ask the dashboard operator to enable the Google Calendar connection for real calendars.</p>}
      {snapshot?.configurationReadOnly ? <p className={styles.error}>Calendar connections are read-only in this environment. Manage connections on the persistent VPS.</p> : <>
        <div className={styles.connectionList}>{sources.map(source => <div className={styles.connectionRow} key={source.sourceId}>
          <span data-color={source.color} className={styles.dot} /><div><strong>{source.displayName}</strong><small>{source.calendarId}</small></div>
          {removing === source.sourceId ? <span className={styles.actions}><span>Disconnect from dashboard?</span><button className={styles.textButton} disabled={saving} onClick={() => void disconnect()}>Confirm</button><button className={styles.textButton} disabled={saving} onClick={() => setRemoving(undefined)}>Cancel</button></span> : <button className={styles.textButton} disabled={saving} onClick={() => setRemoving(source.sourceId)}>Disconnect</button>}
        </div>)}</div>
        <form className={styles.connectForm} onSubmit={inspect}>
          <label>Calendar ID<input value={id} onChange={event => { setId(event.target.value); setInspection(undefined); }} placeholder="…@group.calendar.google.com" required maxLength={254} disabled={saving} /></label>
          <label>Display name<input value={label} onChange={event => setLabel(event.target.value)} placeholder="Agency" maxLength={120} disabled={saving} /></label>
          <label>Color<select value={color} onChange={event => setColor(event.target.value as CalendarColor)} disabled={saving}>{calendarColors.map(color => <option key={color} value={color}>{color[0].toUpperCase() + color.slice(1)}</option>)}</select></label>
          <button className={styles.button} type="submit" disabled={saving || !id.trim() || !snapshot}><Link2 size={15} />{saving ? "Checking…" : "Inspect calendar"}</button>
        </form>
        {inspection && <div className={styles.preview}><Check size={18} /><div><strong>{inspection.summary}</strong><p>Calendar is accessible · {inspection.timeZone}. Connect it as “{label || inspection.summary}”?</p></div><button className={styles.primary} disabled={saving || !label.trim()} onClick={() => void connect()}>Connect calendar</button></div>}
      </>}
      {connectionError && <p className={styles.error} role="alert">{connectionError} <button className={styles.textButton} onClick={() => void load()}>Reload connections</button></p>}
    </section>}
    <div className={styles.layout}>
      <aside className={styles.sidebar} aria-label="Calendar filters">
        <div className={styles.miniIcon}><CalendarDays size={22} /></div><h2>Your calendars</h2><p className={styles.hint}>Choose which schedules to show.</p>
        <div className={styles.filters}>{sources.map(source => <label key={source.sourceId} className={styles.filter}>
          <input type="checkbox" checked={!hidden.includes(source.sourceId)} onChange={event => setHidden(current => event.target.checked ? current.filter(id => id !== source.sourceId) : [...current, source.sourceId])} />
          <span data-color={source.color} className={styles.dot} /><span>{source.displayName}<small>{source.error ? source.stale ? "Saved data · refresh failed" : "Unable to load" : "Connected"}</small></span>
        </label>)}</div>
        {!loading && !sources.length && <p className={styles.hint}>No calendars connected yet.{canManage ? " Open Manage calendars to connect one." : " Ask an admin to connect your content calendars."}</p>}
        <label className={styles.zone}>Display time zone<select value={timeZone} onChange={event => { setSnapshot(undefined); setTimeZone(event.target.value); }}>{zones.map(zone => <option key={zone} value={zone}>{zone.replaceAll("_", " ")}</option>)}</select></label>
        <div className={styles.readonly}><strong>Planned in Google Calendar</strong><p>Update post titles, captions and dates in Google Calendar. This dashboard displays the schedule.</p></div>
      </aside>
      <div className={styles.main}>
        <div className={styles.toolbar}><div className={styles.monthControls}><h2>{monthLabel(month)}</h2><button className={styles.iconButton} aria-label="Previous month" onClick={() => navigate(-1)} disabled={month === "2000-01"}><ChevronLeft size={18} /></button><button className={styles.iconButton} aria-label="Next month" onClick={() => navigate(1)} disabled={month === "2100-12"}><ChevronRight size={18} /></button><button className={styles.button} onClick={() => { setSnapshot(undefined); setMonth(today.slice(0, 7)); setSelected(today); if (month === today.slice(0, 7)) void load(); }}>Today</button></div><span className={styles.total}>{events.length} scheduled {events.length === 1 ? "post" : "posts"}</span></div>
        {loading && !snapshot && <p className={styles.loading} role="status"><LoaderCircle size={16} className={styles.spin} />Loading your schedule…</p>}
        <div className={styles.grid} role="group" aria-label={monthLabel(month)}>
          {weekdays.map(day => <div className={styles.weekday} key={day}>{day}</div>)}
          {days.map(day => { const posts = byDay.get(day) || []; return <button key={day} className={styles.day} data-muted={!day.startsWith(month)} data-selected={day === selected} aria-pressed={day === selected} aria-label={`${dayLabel(day)}, ${posts.length} ${posts.length === 1 ? "post" : "posts"}`} onClick={() => setSelected(day)}>
            <span className={styles.dayNumber} data-today={day === today}>{Number(day.slice(-2))}</span>
            <span className={styles.dayEvents}>{posts.slice(0, 3).map(event => { const source = sources.find(source => source.sourceId === event.sourceId); return <span className={styles.chip} data-color={source?.color} key={event.id}><span className={styles.chipTime}>{event.allDay ? "All day" : new Date(event.start).toLocaleTimeString("en", { timeZone, hour: "numeric", minute: "2-digit" })}</span><span>{event.title}</span></span>; })}{posts.length > 3 && <span className={styles.more}>+{posts.length - 3} more</span>}</span>
          </button>; })}
        </div>
        <section className={styles.agenda} aria-live="polite" aria-labelledby="selected-day-heading">
          <div className={styles.agendaHeading}><div><p className={styles.eyebrow}>DAILY SCHEDULE</p><h2 id="selected-day-heading">{dayLabel(selected)}</h2></div><span className={styles.total}>{selectedEvents.length} {selectedEvents.length === 1 ? "post" : "posts"}</span></div>
          {!selectedEvents.length && <div className={styles.empty}><CalendarDays size={24} /><div><strong>{loading ? "Loading this day…" : "Nothing scheduled for this day"}</strong><p>{hidden.length ? "Try enabling more calendars or choose another date." : "Select another date to see planned posts and their details."}</p></div></div>}
          {selectedEvents.map(event => { const source = sources.find(source => source.sourceId === event.sourceId); return <article className={styles.post} key={event.id}>
            <div className={styles.postMeta}><span className={styles.tag} data-color={source?.color}>{source?.displayName}</span><span>{eventTime(event, timeZone)}</span>{(event.allDay ? addDays(event.end, -1) > event.start : dateInZone(event.end, timeZone) !== dateInZone(event.start, timeZone)) && <span>Spans multiple days</span>}</div>
            <h3>{event.title}</h3>{event.description && <p className={styles.description}>{event.description}</p>}{event.location && <p className={styles.hint}>{event.location}</p>}
            {event.url && <a className={styles.eventLink} href={event.url} target="_blank" rel="noopener noreferrer">Open in Google Calendar<ExternalLink size={13} /></a>}
          </article>; })}
        </section>
        <div className={styles.refreshInfo}>{sources.some(source => source.stale) ? "Showing the last successful refresh for calendars with an error." : "Read-only schedule · updates every minute while this page is open."}{sources.map(source => source.error ? <p key={source.sourceId} role="status">{source.displayName}: {source.error}</p> : null)}{sources.some(source => source.lastRefresh) && <span>Last refreshed {new Date(Math.min(...sources.flatMap(source => source.lastRefresh ? [Date.parse(source.lastRefresh)] : []))).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>}</div>
      </div>
    </div>
  </section>;
}
