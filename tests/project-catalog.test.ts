import test from "node:test";
import assert from "node:assert/strict";
import { defaultMapping, type Grid, type Registry } from "../lib/domain";
import { createGoogleClient, type GoogleReadApi } from "../lib/sheets";
import { parseProjectCatalog, rankProjects, selectCatalogProjects, validateProjectSelection } from "../lib/project-catalog";
import { executeAction, refresh, validateMapping, type Dependencies } from "../lib/service";
import { readProjectCatalog } from "../lib/project-catalog-service";

const id = "synthetic-project-catalog";
const header = ["Project", "Password", "Access", "Demo Link", "Case Study File", "One-liner", "Vertical", "Login"];
const grid = (): Grid => [header, ["Signal Shop", "must-not-read", "must-not-read", "https://youtube.com/watch?v=synthetic", "https://drive.google.com/file/d/syntheticFileABC/view", "Stripe subscriptions and webhook reliability", "Shopify", "must-not-read"], ["Voice Desk", "must-not-read", "must-not-read", "", "", "Voice AI customer service", "Telephony", "must-not-read"]];

test("catalog parser consumes only approved fields, preserves links, rows and stable identities", () => {
  const parsed = parseProjectCatalog(grid(), id, "Updated Demos");
  assert.equal(parsed.projectCatalog?.length, 2);
  assert.doesNotMatch(JSON.stringify(parsed), /must-not-read|Password|Login|Access/);
  const project = parsed.projectCatalog![0];
  assert.equal(project.source.row, 2); assert.equal(project.demoUrls.length, 1);
  const inserted = grid(); inserted.splice(1, 0, ["New project", "", "", "", "", "", "", ""]);
  assert.equal(parseProjectCatalog(inserted, id, "Updated Demos").projectCatalog![1].projectId, project.projectId);
  const duplicate = grid(); duplicate.push([...duplicate[1]]);
  const repeats = parseProjectCatalog(duplicate, id, "Updated Demos").projectCatalog!.filter(project => project.name === "Signal Shop");
  assert.equal(repeats.length, 2); assert.notEqual(repeats[0].projectId, repeats[1].projectId);
  assert.ok(repeats.every(project => project.issues.some(issue => /not merged/.test(issue))));
});

test("safe Sheets adapter reads labels first and never requests credential body ranges, including smart chips", async () => {
  const requests: string[][] = [];
  let moved = false, metadataReads = 0;
  const api: GoogleReadApi = { spreadsheets: {
    async get(params) {
      if (!params.ranges) { metadataReads++; return { data: { sheets: [{ properties: { sheetId: 1, title: "Updated Demos", sheetType: "GRID", gridProperties: { rowCount: 3, columnCount: 8 } } }] } }; }
      requests.push(params.ranges);
      assert.deepEqual(params.ranges, ["'Updated Demos'!A1:A3", "'Updated Demos'!D1:D3", "'Updated Demos'!E1:E3", "'Updated Demos'!F1:F3", "'Updated Demos'!G1:G3"]);
      return { data: { sheets: [{ properties: { sheetId: 1, title: "Updated Demos" }, data: [0, 3, 4, 5, 6].map(column => ({ startRow: 0, startColumn: column, rowData: [{ values: [{ formattedValue: moved && column === 3 ? "Password" : header[column] }] }, { values: [{ formattedValue: grid()[1][column], ...(column === 4 ? { chipRuns: [{ chip: { richLinkProperties: { uri: "https://docs.google.com/document/d/syntheticDocABC/edit" } } }] } : {}) }] }] })) }] } };
    }, values: { async get(params) { assert.equal(params.range, "'Updated Demos'!A1:AZ1"); return { data: { values: [header] } }; } },
  } };
  const client = createGoogleClient(async () => api);
  const safe = await client.projectCatalogGrid!(id, "Updated Demos");
  assert.equal(requests.length, 1);
  assert.doesNotMatch(JSON.stringify(safe), /must-not-read|Password|Login|Access/);
  assert.match(safe[1][4], /syntheticDocABC/);
  const fresh = (await client.tabs(id))[0], readsBefore = metadataReads;
  await client.projectCatalogGrid!(id, "Updated Demos", fresh);
  assert.equal(metadataReads, readsBefore, "Reuse only this operation's fresh identity-checked metadata; no duplicate metadata request");
  await assert.rejects(client.projectCatalogGrid!(id, "Updated Demos", { ...fresh, name: "Different tab" }), /does not match/);
  moved = true;
  await assert.rejects(client.projectCatalogGrid!(id, "Updated Demos"), /columns moved/);
  await assert.rejects(client.projectCatalogGrid!(id, "Credentials"), /excluded/);
});

test("ordinary bounded reads reuse freshly inspected metadata without bypassing bounds", async () => {
  let metadataReads = 0, bodyReads = 0;
  const api: GoogleReadApi = { spreadsheets: { async get() { metadataReads++; return { data: { sheets: [{ properties: { sheetId: 1, title: "Employees", sheetType: "GRID", gridProperties: { rowCount: 3, columnCount: 5 } } }] } }; }, values: { async get() { bodyReads++; return { data: { values: [["Employee ID", "Name"], ["synthetic", "Demo Person"]] } }; } } } };
  const client = createGoogleClient(async () => api), fresh = (await client.tabs(id))[0];
  await client.grid(id, "Employees", undefined, undefined, fresh);
  assert.equal(metadataReads, 1); assert.equal(bodyReads, 1);
  await assert.rejects(client.grid(id, "Employees", undefined, undefined, { ...fresh, columnCount: 100 }), /52 columns/);
  await assert.rejects(client.grid(id, "Employees", undefined, undefined, { ...fresh, name: "Wrong" }), /does not match/);
  assert.equal(bodyReads, 1, "Identity and allocation guards still run before reading body cells");
});

test("project source requires inspect/preview/publish, refreshes read-only and retains last-good on failure", async () => {
  let registry: Registry = { sources: [] }, fail = false;
  const safeGrid = grid().map(row => row.map((value, column) => [1, 2, 7].includes(column) ? "" : value));
  const deps: Dependencies = { store: { async read() { return structuredClone(registry); }, async update(change) { const next = structuredClone(registry); await change(next); registry = next; return structuredClone(registry); } }, client: { async tabs() { return [{ id: 1, name: "Updated Demos" }]; }, async grid() { throw Error("Unsafe whole-tab reader must never be used."); }, async projectCatalogGrid() { if (fail) throw Error("Synthetic source outage"); return structuredClone(safeGrid); } } };
  await executeAction({ action: "add", spreadsheetId: id, tabIds: [1], dataType: "project-catalog" }, deps);
  const sourceId = registry.sources[0].sourceId;
  assert.equal((await readProjectCatalog(deps)).projects.length, 0);
  const mapping = { ...defaultMapping, projectCatalog: { version: 1 as const } };
  await executeAction({ action: "inspect", sourceId, mapping }, deps);
  await assert.rejects(executeAction({ action: "publish", sourceId, mapping }, deps), /Preview/);
  const preview = await executeAction({ action: "preview", sourceId, mapping }, deps) as { projectCatalog: unknown[] };
  assert.equal(preview.projectCatalog.length, 2);
  await executeAction({ action: "publish", sourceId, mapping }, deps);
  await refresh(sourceId, true, deps);
  assert.equal((await readProjectCatalog(deps)).projects.length, 2);
  fail = true; await refresh(sourceId, true, deps);
  const lastGood = await readProjectCatalog(deps);
  assert.equal(lastGood.projects.length, 2); assert.match(lastGood.warnings.join(" "), /last-good/);
  assert.doesNotMatch(JSON.stringify(registry), /must-not-read/);
  assert.throws(() => validateMapping({ ...mapping, projectCatalog: { version: 2 } }), /reviewed version/);
});

test("project suggestions are deterministic and manual picks are exact, bounded to three and not silently substituted", () => {
  const entries = parseProjectCatalog(grid(), id, "Updated Demos").projectCatalog!;
  assert.equal(rankProjects("Stripe Shopify webhook bug", entries)[0].project.name, "Signal Shop");
  const choice = validateProjectSelection({ mode: "manual", projectIds: [entries[1].projectId] });
  assert.equal(selectCatalogProjects("Stripe Shopify webhook bug", entries, choice)[0].project.name, "Voice Desk");
  assert.deepEqual(validateProjectSelection({ mode: "manual", projectIds: [] }), { mode: "manual", projectIds: [] });
  assert.deepEqual(validateProjectSelection(undefined), { mode: "manual", projectIds: [] });
  assert.throws(() => validateProjectSelection({ mode: "manual", projectIds: ["catalog:1", "catalog:2", "catalog:3", "catalog:4"] }), /one and three/);
  assert.throws(() => selectCatalogProjects("x", entries, { mode: "manual", projectIds: ["catalog:missing"] }), /missing/);
});
