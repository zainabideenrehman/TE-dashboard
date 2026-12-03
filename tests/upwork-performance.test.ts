import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { defaultMapping, type Grid, type UpworkProposal } from "../lib/domain";
import { appliedDate, appliedJobsMapping } from "../lib/upwork-applied";
import { parseUpwork, upworkAnalytics, upworkTimeline } from "../lib/upwork";
import { applicationJobStatus, applicationReportingRows, applicationReportingStart, formatResponseMinutes, recordedResponseTime, responseMinutes, responseTimeStats } from "../lib/upwork-performance";
import { discoveryRows, discoveryStats } from "../lib/upwork-discovery";
import { createGoogleClient, type GoogleReadApi } from "../lib/sheets";

function record(change: Partial<UpworkProposal> = {}): UpworkProposal {
  return { recordId: "synthetic", title: "Synthetic application", submittedDate: "2026-12-01", owner: "Demo bidder", profile: "ZAIN", rawStage: "", source: { spreadsheetId: "synthetic", tab: "Applied", row: 2 }, ...change };
}

function decemberFixture(): Grid {
  const header = Array.from({ length: 48 }, () => "");
  for (const [column, name] of Object.entries({ 0: "  Applied Date", 1: "Jobs/ Proposal Links", 3: "Proposal/Invite", 4: "Profile", 5: "Connects", 6: "Boosted Connects", 30: "Time", 31: "Day", 34: "Boosted", 35: "Video Interview", 36: "Applied By", 37: "Viewed", 38: "Started Interviews", 39: "Messaged", 40: "Client Response Time", 41: "Call", 42: "Hired", 43: "Interviews", 44: "Result", 45: "Claude Link", 46: "Not in Relevant jobs sheet", 47: "status" })) header[Number(column)] = name;
  const rows = Array.from({ length: 15 }, (_, i) => {
    const row = Array.from({ length: 48 }, () => "");
    Object.assign(row, { 0: i < 7 ? "12/1/2026" : "12/2/2026", 1: `Synthetic December job ${i}`, 3: "Proposal", 4: "ZAIN", 5: "10", 31: i < 7 ? "Tue, Dec 1" : "Wed, Dec 2", 36: "Demo bidder", 47: i % 2 ? "Active" : "Hired" });
    return row;
  });
  Object.assign(rows[0], { 37: "Yes", 38: "yes", 39: "Yes", 40: "After 30 minutes", 41: "Held", 42: "Yes", 43: "999", 44: "Still Open" });
  rows[1][42] = "No";
  return [header, ...rows];
}

test("December month-first dates and ambiguous numeric anchors agree with the full Day value", () => {
  for (const [raw, expected] of [["Tue, Dec 1", "2026-12-01"], ["Wed, December 2nd", "2026-12-02"], ["1 Dec", "2026-12-01"], ["December 2, 2025", "2025-12-02"]]) assert.equal(appliedDate(raw, 2026), expected);
  assert.equal(appliedDate("12/1/2026", 2026, "Tue, Dec 1"), "2026-12-01");
  assert.equal(appliedDate("1/12/2026", 2026, "Tue, Dec 1"), "2026-12-01");
  assert.equal(appliedDate("12/2/2026", 2026, "Wed, Dec 2"), "2026-12-02");
  assert.equal(appliedDate("12/1/2026", 2026), undefined);
  assert.equal(appliedDate("12/1/2026", 2026, "Dec 2026"), undefined);
  assert.equal(appliedDate("12/1/2026", 2026, "Dec 1, 2025"), undefined);
  assert.equal(appliedDate("Feb 30", 2026), undefined);
  assert.equal(appliedDate("Dec 2026", 2026), undefined);
});

test("current 48-column layout restores both December days and keeps job status separate from our outcomes", () => {
  const parsed = parseUpwork(decemberFixture(), { ...defaultMapping, upwork: appliedJobsMapping }, "synthetic", "Applied").upwork!;
  const timeline = upworkTimeline(applicationReportingRows(parsed), "Day", "2026-12-01", "2026-12-02", "2026-12-03");
  assert.deepEqual(timeline.map(row => [row.date, row.proposals]), [["2026-12-01", 7], ["2026-12-02", 8]]);
  assert.ok(parsed.every(row => !row.issues?.some(issue => /date unresolved/i.test(issue))));
  assert.equal(parsed[0].source.row, 2);
  assert.equal(parsed[0].jobStatus, "Hired");
  assert.equal(parsed[0].clientResponseTime, "After 30 minutes");
  assert.equal(parsed[0].details?.Interviews, "999");
  const stats = upworkAnalytics(parsed, "2026-12-03");
  assert.deepEqual([stats.viewed, stats.replies, stats.interviews, stats.calls, stats.wins], [1, 1, 1, 1, 1]);
  assert.equal(stats.medianResponseMinutes, 30);
  assert.equal(stats.responseTimeRecorded, 1);
  assert.equal(parsed.filter(row => applicationJobStatus(row) === "Hired").length, 8, "Listing hires must not become our eight hires");
  const shifted = parseUpwork([[], ["Dec 2026"], ...decemberFixture()], { ...defaultMapping, upwork: appliedJobsMapping }, "synthetic", "Applied").upwork!;
  assert.deepEqual(shifted.map(row => row.submittedDate), parsed.map(row => row.submittedDate));
  assert.equal(shifted[0].source.row, 4);
});

test("application reporting always starts in October without mutating or deleting source history", () => {
  const source = [record({ submittedDate: "2025-12-01" }), record({ submittedDate: "2026-09-30" }), record({ submittedDate: "" }), record({ submittedDate: "2026-02-30" }), record({ submittedDate: "2026-10-01" }), record({ submittedDate: "2026-12-02" })];
  assert.equal(applicationReportingStart, "2026-10-01");
  assert.deepEqual(applicationReportingRows(source).map(row => row.submittedDate), ["2026-10-01", "2026-12-02"]);
  assert.equal(source.length, 6);
  const selected = applicationReportingRows(source);
  assert.equal(upworkAnalytics(selected, "2026-12-03").proposals, 2);
  assert.equal(upworkTimeline(selected, "Day", applicationReportingStart, "2026-12-03", "2026-12-03").reduce((sum, row) => sum + row.proposals, 0), 2);
});

test("our explicit Yes and No outcomes are independent, take priority and agree across analytics and discovery", () => {
  const hired = record({ jobStatus: "Active", flags: { hired: true } });
  const stats = upworkAnalytics([hired], "2026-12-03");
  assert.equal(stats.wins, 1); assert.equal(stats.hireEvidence, true);
  assert.deepEqual([stats.replies, stats.interviews, stats.calls], [0, 0, 0]);
  const negative = record({ stage: "Won", flags: { hired: false, replied: false, interviewed: false, called: false } });
  assert.equal(upworkAnalytics([negative], "2026-12-03").wins, 0);
  const client = record({ jobStatus: "Hired", details: { "current Interviewing": "12", Interviews: "999", "Last Viewed": "2 hours ago" } });
  const unknown = upworkAnalytics([client], "2026-12-03");
  assert.deepEqual([unknown.viewed, unknown.replies, unknown.interviews, unknown.calls, unknown.wins], [0, 0, 0, 0, 0]);
  assert.equal(unknown.hireEvidence, false); assert.equal(unknown.callsCoverage, 0);
  const rows = discoveryRows([{ recordId: "synthetic-job", kind: "relevant-jobs", fields: { "Job ID": "012345", "Discovered At": "2026-12-01", "Job URL": "https://www.upwork.com/jobs/~012345" }, source: hired.source, issues: [] }], [{ ...hired, jobUrl: "https://www.upwork.com/jobs/~012345" }], "2026-12-03");
  assert.equal(discoveryStats(rows).hires, 1);
});

test("response-time stats use only explicit elapsed durations and retain non-duration notes without inferring messages", () => {
  for (const [raw, minutes] of [["After 30 minutes", 30], ["2 hours and 30 minutes", 150], ["3 days", 4320], ["30 seconds", 0.5], ["0 min", 0]] as const) assert.equal(responseMinutes(raw), minutes);
  for (const raw of ["10:38 PM", "6th Feb 2025", "12:05 AM 26th March", "1-2 hours", "about 3 days", "-4 hours", "", "N/A"]) assert.equal(responseMinutes(raw), undefined);
  const records = ["After 30 minutes", "90 minutes", "10:38 PM", "-", ""].map(clientResponseTime => record({ clientResponseTime }));
  const stats = upworkAnalytics(records, "2026-12-03");
  assert.equal(stats.responseTimeRecorded, 3); assert.equal(stats.responseTimeParsed, 2);
  assert.equal(stats.medianResponseMinutes, 60); assert.equal(stats.meanResponseMinutes, 60);
  assert.equal(stats.replies, 0); assert.equal(stats.replyEvidence, false);
  assert.equal(stats.responseTimeBreakdown.find(row => row.label === "10:38 PM")?.minutes, undefined);
  assert.equal(recordedResponseTime(record({ details: { "Client Response Time": "After 3 days" } })), "After 3 days", "Older saved snapshots remain readable");
  assert.equal(responseTimeStats([]).medianResponseMinutes, undefined);
  assert.equal(formatResponseMinutes(undefined), "—"); assert.equal(formatResponseMinutes(90), "1.5 hr");
});

test("outcome UI includes calls, true hire coverage and response-time source limitations", () => {
  const stats = upworkAnalytics([record({ flags: { hired: true, called: true }, clientResponseTime: "10:38 PM" })], "2026-12-03");
  const source = readFileSync(new URL("../components/upwork-performance.tsx", import.meta.url), "utf8");
  assert.match(source, /Our calls/); assert.match(source, /Our hires/);
  assert.match(source, /stats\.callsCoverage/); assert.match(source, /responseTimeBreakdown/);
  assert.match(source, /Not calculable/);
  const buckets = upworkTimeline([record({ flags: { called: true } })], "Day", "2026-12-01", "2026-12-02", "2026-12-03");
  assert.deepEqual(buckets.map(row => row.calls), [1, 0]);
  assert.equal(stats.callsCoverage, 1);
  const workspace = readFileSync(new URL("../components/upwork-analytics.tsx", import.meta.url), "utf8");
  assert.match(workspace, /applicationReportingRows\(sourceRecords\)/);
  assert.match(workspace, /setStart\(applicationReportingStart\)/);
  assert.match(workspace, /<th>Job status<\/th>/);
  assert.match(workspace, /<th>Client response time<\/th>/);
});

test("Applied Jobs approved bound reaches AV status but not the trailing duplicate Profile and Expertise", async () => {
  const ranges: string[] = [];
  const api = { spreadsheets: { values: { async get(params: { range: string }) { ranges.push(params.range); return { data: { values: decemberFixture() } }; } } } } as unknown as GoogleReadApi;
  const client = createGoogleClient(async () => api);
  const grid = await client.grid("synthetic", "Applied", 1, 48, { id: 1, name: "Applied", rowCount: 937, columnCount: 61 });
  assert.deepEqual(ranges, ["'Applied'!A1:AV3000"]);
  assert.equal(grid[0][47], "status");
  assert.equal(grid[0][48], undefined);
  const duplicate = decemberFixture(); duplicate[0][46] = "Job status";
  assert.throws(() => parseUpwork(duplicate, { ...defaultMapping, upwork: appliedJobsMapping }, "synthetic", "Applied"), /Ambiguous job status/);
});
