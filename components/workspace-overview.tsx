"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowUpRight, BriefcaseBusiness, Building2, CheckCircle2, Clock3, Database, RefreshCw, Send, ShieldCheck, TriangleAlert, Users } from "lucide-react";
import type { Source } from "@/lib/domain";
import { overviewStats, overviewUserStats, type OverviewActivity } from "@/lib/overview";
import { applicationReportingStart } from "@/lib/upwork-performance";
import { isUserRole, type PublicUser } from "@/lib/user-roles";
import { EmployeeAvatar } from "./employee-media";

const count = (value: number) => value.toLocaleString("en-US");
const pktFormat = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Karachi", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const linkClass = "inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-900";

function PktTime({ value }: { value: string }) {
  return <time dateTime={value}>{pktFormat.format(new Date(value))} PKT</time>;
}

function Metric({ title, value, icon, children }: { title: string; value: ReactNode; icon: ReactNode; children: ReactNode }) {
  return <section className="panel min-w-0">
    <div className="flex items-start justify-between gap-3">
      <h2 className="!text-xs !font-medium !tracking-normal text-slate-600">{title}</h2>
      <span className="rounded-lg bg-teal-50 p-2 text-teal-700" aria-hidden="true">{icon}</span>
    </div>
    <p className="mt-2 text-4xl font-semibold tracking-tight text-slate-900 tabular-nums">{value}</p>
    <div className="mt-3 text-xs leading-relaxed text-slate-500">{children}</div>
  </section>;
}

function ActivityMetric({ title, stats, icon }: { title: string; stats: OverviewActivity; icon: ReactNode }) {
  const measurable = stats.available && (stats.timestamped > 0 || (stats.total === 0 && stats.unresolvedDates === 0));
  return <Metric title={`${title} · last 24h`} value={measurable ? count(stats.last24h) : "—"} icon={icon}>
    <p>{!stats.available ? "No cached source data available." : measurable ? "Valid recorded timestamps only." : "Rolling count unavailable without valid times."}</p>
    {stats.available && <p className="mt-2 border-t border-slate-100 pt-2">
      <strong className="font-semibold text-slate-700">{count(stats.dateOnlyToday)} dated today (PKT)</strong> without a valid time; excluded from 24h.
    </p>}
    {stats.unresolvedDates > 0 && <p className="mt-1 text-amber-800">{count(stats.unresolvedDates)} unresolved {stats.unresolvedDates === 1 ? "date" : "dates"} excluded.</p>}
  </Metric>;
}

type UserSummary = ReturnType<typeof overviewUserStats>;
type UserState = { loading: boolean; summary: UserSummary | null; error: string };

function UserSummaryPanel() {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<UserState>({ loading: true, summary: null, error: "" });
  useEffect(() => {
    const controller = new AbortController();
    setState({ loading: true, summary: null, error: "" });
    void (async () => {
      try {
        const response = await fetch("/api/users", { method: "GET", credentials: "same-origin", cache: "no-store", signal: controller.signal });
        if (!response.ok) throw Error(response.status === 401 ? "Sign in again to view user accounts."
          : response.status === 403 ? "User summaries require admin access." : "User summary could not be loaded.");
        const body = await response.json();
        if (!Array.isArray(body.users) || !body.users.every((user: Partial<PublicUser> | null) => user && isUserRole(user.role) && typeof user.active === "boolean")) throw Error("User summary returned an invalid response.");
        if (!controller.signal.aborted) setState({ loading: false, summary: overviewUserStats(body.users), error: "" });
      } catch (error) {
        if (!controller.signal.aborted) setState({ loading: false, summary: null, error: error instanceof Error ? error.message : "User summary could not be loaded." });
      }
    })();
    return () => controller.abort();
  }, [revision]);
  return <section className="panel min-w-0" aria-labelledby="overview-users" aria-busy={state.loading}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 id="overview-users" className="flex items-center gap-2"><ShieldCheck size={18} className="text-teal-700" aria-hidden="true" />Workspace access</h2>
        <p className="mt-1 text-xs text-slate-500">Admin-only user management</p></div>
      <Link href="/users" className={linkClass}>Manage users <ArrowUpRight size={14} aria-hidden="true" /></Link>
    </div>
    {state.loading ? <p className="mt-7 text-sm text-slate-500" role="status">Loading user summary…</p>
      : state.error ? <p className="mt-5 rounded-lg bg-amber-50 p-3 text-sm text-amber-900" role="alert">{state.error}</p>
      : state.summary && <>
        <dl className="mt-6 grid grid-cols-2 gap-3">
          <div className="rounded-xl bg-teal-50 p-4"><dt className="text-xs text-teal-800">Active accounts</dt><dd className="mt-1 text-3xl font-semibold text-teal-950 tabular-nums">{count(state.summary.active)}</dd></div>
          <div className="rounded-xl bg-slate-50 p-4"><dt className="text-xs text-slate-600">Disabled accounts</dt><dd className="mt-1 text-3xl font-semibold text-slate-800 tabular-nums">{count(state.summary.disabled)}</dd></div>
        </dl>
        <div className="mt-5 grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-5 gap-y-3 text-xs tabular-nums" role="table" aria-label="Accounts by role">
          <div className="contents" role="row"><span role="columnheader" className="text-slate-500">Role</span><span role="columnheader" className="text-right text-slate-500">Active</span><span role="columnheader" className="text-right text-slate-500">Disabled</span></div>
          {state.summary.roles.map(role => <div key={role.role} className="contents" role="row"><span role="rowheader" className="font-medium text-slate-700">{role.label}</span><span role="cell" className="text-right font-semibold text-teal-800">{count(role.active)}</span><span role="cell" className="text-right text-slate-600">{count(role.disabled)}</span></div>)}
        </div>
        {state.summary.total === 0 && <p className="mt-4 text-xs text-slate-500">No managed user accounts are configured.</p>}
      </>}
    <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4 text-xs text-slate-500">
      <span>Dashboard accounts are separate from employee records.</span>
      <button type="button" disabled={state.loading} onClick={() => setRevision(value => value + 1)} className="inline-flex items-center gap-1 font-medium text-teal-700 disabled:opacity-50">
        <RefreshCw size={12} aria-hidden="true" />{state.error ? "Retry user summary" : "Reload users"}
      </button>
    </div>
  </section>;
}

// Dashboard mounts this section only for admins; /api/users enforces the same
// permission server-side. Source reads and refresh actions belong to Dashboard.
export function WorkspaceOverview({ sources }: { sources: Source[] }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const update = () => setNow(Date.now());
    update();
    const timer = window.setInterval(update, 60_000); // Local clock only; no polling.
    return () => window.clearInterval(timer);
  }, []);
  const stats = useMemo(() => overviewStats(sources, now ?? 0), [sources, now]);
  if (now === null) return <div className="panel text-sm text-slate-500" role="status">Preparing overview…</div>;
  return <div className="space-y-6">
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
      <p className="inline-flex items-center gap-1.5"><Clock3 size={13} aria-hidden="true" />As of <PktTime value={stats.asOf} /></p>
      <Link href="/bd/upwork" className={linkClass}>Open Upwork BD <ArrowUpRight size={14} aria-hidden="true" /></Link>
    </div>
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Metric title="Active employees" value={count(stats.activeEmployees)} icon={<Users size={18} />}>
        <p>Active employment status in published employee sources. Matching stable IDs count once.</p>
        <Link href="/people/employees" className={`${linkClass} mt-2`}>Employee directory <ArrowUpRight size={12} aria-hidden="true" /></Link>
      </Metric>
      <Metric title="Departments with active staff" value={count(stats.departmentCount)} icon={<Building2 size={18} />}>
        <p>Departments represented by your active team.</p>
        {stats.departments.some(department => !department.departmentId) && <p className="mt-2">Unassigned staff appear separately below.</p>}
      </Metric>
      <ActivityMetric title="Relevant jobs" stats={stats.jobs} icon={<BriefcaseBusiness size={18} />} />
      <ActivityMetric title="Applications" stats={stats.applications} icon={<Send size={18} />} />
    </div>
    <p className="!mt-3 text-xs leading-relaxed text-slate-500">Upwork activity uses saved data from {applicationReportingStart} onward. The 24-hour window ends at the time above; date-only counts use today’s PKT calendar date.</p>

    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <section className="panel min-w-0" aria-labelledby="overview-departments">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 id="overview-departments">Your active team</h2><p className="mt-1 text-xs text-slate-500">Department distribution · active employees only</p></div><span className="badge">{count(stats.activeEmployees)} active</span></div>
        {stats.employeeConflicts.length > 0 && <p className="mt-4 rounded-lg bg-amber-50 p-3 text-xs text-amber-900" role="status">
          {count(stats.employeeConflicts.length)} employee {stats.employeeConflicts.length === 1 ? "ID has" : "IDs have"} conflicting department or status values and {stats.employeeConflicts.length === 1 ? "is" : "are"} excluded from employee and department totals. <Link href="/data-sources" className="font-semibold underline">Review employee sources</Link>.
        </p>}
        {stats.departments.length === 0 ? <p className="mt-8 text-sm text-slate-500">No active employees in the published source data.</p> : <ul className="mt-6 space-y-5" aria-label="Active employees by department">
          {stats.departments.map(department => <li key={department.departmentId}>
            <div className="mb-2 flex items-baseline justify-between gap-3 text-sm"><span className="min-w-0 break-words font-medium text-slate-700">{department.label}</span>
              <span className="shrink-0 text-xs tabular-nums"><strong className="font-semibold text-slate-800">{count(department.count)}</strong><span className="ml-3 text-slate-500">{Math.round(department.share * 100)}%</span></span></div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden="true"><div className="h-full rounded-full bg-teal-600" style={{ width: `${department.share * 100}%` }} /></div>
            <div className="mt-3 flex items-center -space-x-1.5">{sources.flatMap(source => source.data?.employees || []).filter(person => person.employmentStatus.toLowerCase() === "active" && person.departmentId === department.departmentId).slice(0, 6).map(person => <Link href="/people/employees" key={person.employeeId} title={person.name} aria-label={`View ${person.name} in the employee directory`} className="rounded-full ring-2 ring-white"><EmployeeAvatar employee={person} size={30} /></Link>)}{department.count > 6 && <span className="!ml-3 text-xs text-slate-500">+{department.count - 6}</span>}</div>
          </li>)}
        </ul>}
      </section>
      <UserSummaryPanel />
    </div>

    <section className="panel min-w-0" aria-labelledby="overview-sources">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 id="overview-sources" className="flex items-center gap-2"><Database size={18} className="text-teal-700" aria-hidden="true" />Source health</h2>
          <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-500">Cached source data refreshes daily or when you use Refresh source data. A failed refresh keeps the last-good data and its original refresh time.</p></div>
        <Link href="/data-sources" className={linkClass}>Manage sources <ArrowUpRight size={14} aria-hidden="true" /></Link>
      </div>
      <div className="mt-5 flex flex-wrap gap-2 text-xs">
        <span className="rounded-md bg-teal-50 px-3 py-1.5 text-teal-800">{count(stats.sources.cached)} / {count(stats.sources.published)} published sources cached</span>
        {stats.sources.alerts > 0 && <span className="inline-flex items-center gap-1.5 rounded-md bg-amber-50 px-3 py-1.5 text-amber-900"><TriangleAlert size={12} aria-hidden="true" />{count(stats.sources.alerts)} with errors</span>}
        {stats.sources.waiting > 0 && <span className="rounded-md bg-slate-100 px-3 py-1.5 text-slate-600">{count(stats.sources.waiting)} awaiting data</span>}
        {stats.sources.unpublished > 0 && <span className="rounded-md bg-slate-100 px-3 py-1.5 text-slate-600">{count(stats.sources.unpublished)} unpublished</span>}
      </div>
      <p className="mt-3 text-xs text-slate-500">{stats.sources.oldestRefresh ? <>Oldest last-good refresh: <PktTime value={stats.sources.oldestRefresh} /></> : "No successful refresh time recorded for cached published sources."}</p>
      {stats.sources.entries.length === 0 ? <p className="mt-5 text-sm text-slate-500">No sources configured. Add a source to populate your overview.</p> : <ul className="mt-5 divide-y divide-slate-100 border-t border-slate-100">
        {stats.sources.entries.map(source => <li key={source.sourceId} className="py-4 last:pb-0">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0"><p className="break-words text-sm font-medium text-slate-800">{source.name}</p><p className="mt-0.5 break-words text-xs text-slate-500">{source.tabName}</p></div>
            <span className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs ${source.issues.length ? "bg-amber-50 text-amber-900" : source.hasData ? "bg-teal-50 text-teal-800" : "bg-slate-100 text-slate-600"}`}>
              {source.issues.length ? <TriangleAlert size={12} aria-hidden="true" /> : source.hasData ? <CheckCircle2 size={12} aria-hidden="true" /> : <Clock3 size={12} aria-hidden="true" />}{source.status}{source.issues.length > 0 && " · error"}
            </span>
          </div>
          <p className="mt-2 text-xs text-slate-500">Last successful refresh: {source.lastRefresh ? <PktTime value={source.lastRefresh} /> : "Not recorded"}</p>
          {source.issues.length > 0 && <ul className="mt-2 space-y-1 rounded-lg bg-amber-50 p-3 text-xs text-amber-900" aria-label={`${source.name} errors`}>
            {source.issues.map((issue, index) => <li key={index} className="break-words">{issue}</li>)}
          </ul>}
        </li>)}
      </ul>}
    </section>
  </div>;
}
