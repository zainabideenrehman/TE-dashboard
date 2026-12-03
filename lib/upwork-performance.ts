import type { UpworkProposal } from "./domain";

export const applicationReportingStart = "2026-10-01";

// A reporting boundary, not a source-data deletion. Undated rows cannot be
// assigned to the new operating period and remain in Data Sources for review.
export function applicationReportingRows(records: UpworkProposal[]) {
  return records.filter(record => {
    const date = record.submittedDate;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < applicationReportingStart) return false;
    const parsed = new Date(date + "T00:00:00Z");
    return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === date;
  });
}

export function applicationJobStatus(record: UpworkProposal) {
  return record.jobStatus?.trim() || record.details?.["Job status"]?.trim() || "";
}

export function recordedResponseTime(record: UpworkProposal) {
  const value = (record.clientResponseTime ?? record.details?.["Client Response Time"] ?? "").trim();
  return /^(?:|[-–—]|n\/?a|not recorded|unknown)$/i.test(value) ? undefined : value;
}

// Only explicit durations can enter averages. A clock time, calendar date,
// approximate note or range does not establish elapsed response time.
export function responseMinutes(raw: string): number | undefined {
  const value = raw.trim().replace(/^after\s+/i, "");
  const unit = /(\d+(?:\.\d+)?)\s*(days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b/gi;
  const parts = [...value.matchAll(unit)];
  if (!parts.length || value.replace(unit, "").replace(/\band\b|[\s,]/gi, "")) return undefined;
  const minutes = parts.reduce((sum, part) => sum + Number(part[1]) * (/^d/i.test(part[2]) ? 1440 : /^h/i.test(part[2]) ? 60 : /^s/i.test(part[2]) ? 1 / 60 : 1), 0);
  return Number.isFinite(minutes) ? minutes : undefined;
}

export function responseTimeStats(records: UpworkProposal[]) {
  const marked = records.flatMap(record => {
    const value = recordedResponseTime(record);
    return value === undefined ? [] : [value];
  });
  const minutes = marked.flatMap(value => {
    const duration = responseMinutes(value);
    return duration === undefined ? [] : [duration];
  }).sort((a, b) => a - b);
  const counts = new Map<string, number>();
  for (const label of marked) counts.set(label, (counts.get(label) || 0) + 1);
  return {
    responseTimeRecorded: marked.length,
    responseTimeParsed: minutes.length,
    meanResponseMinutes: minutes.length ? minutes.reduce((a, b) => a + b, 0) / minutes.length : undefined,
    medianResponseMinutes: minutes.length ? (minutes[Math.floor((minutes.length - 1) / 2)] + minutes[Math.floor(minutes.length / 2)]) / 2 : undefined,
    responseTimeBreakdown: [...counts].map(([label, count]) => ({ label, count, minutes: responseMinutes(label) })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
  };
}

export function formatResponseMinutes(value: number | undefined) {
  if (value === undefined) return "—";
  if (value < 1) return `${Number((value * 60).toFixed(1))} sec`;
  if (value < 60) return `${Number(value.toFixed(1))} min`;
  if (value < 1440) return `${Number((value / 60).toFixed(1))} hr`;
  return `${Number((value / 1440).toFixed(1))} days`;
}
