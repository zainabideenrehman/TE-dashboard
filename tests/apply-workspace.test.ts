import test from "node:test";
import assert from "node:assert/strict";
import { jobPane, jobPanes, showsDraftEditor } from "../lib/apply-workspace";

test("job workspace keeps existing deep links and gives setup and AI their own views", () => {
  for (const pane of ["brief", "proposal", "answers", "notes", "inputs", "conversation"] as const) assert.equal(jobPane(pane), pane);
  assert.equal(jobPane(null), "brief");
  assert.equal(jobPane("untrusted-view"), "brief");
  assert.equal(new Set(jobPanes.map(pane => pane.id)).size, jobPanes.length);
});

test("setup and brief never expose the draft editor; answers, notes and AI require saved work", () => {
  assert.equal(showsDraftEditor("brief"), false);
  assert.equal(showsDraftEditor("inputs"), false);
  for (const pane of ["proposal", "answers", "notes", "conversation"] as const) assert.equal(showsDraftEditor(pane), true);
  assert.deepEqual(jobPanes.filter(pane => pane.needsDraft).map(pane => pane.id), ["answers", "notes", "conversation"]);
});
