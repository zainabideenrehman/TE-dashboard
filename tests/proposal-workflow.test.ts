import test from "node:test";
import assert from "node:assert/strict";
import { parseProposalResult, serializeProposalResult } from "../lib/proposal-workflow";
import { usesBlobStorage } from "../lib/proposal-storage";

test("legacy cover letters before answers and research remain visible", () => {
  const parsed = parseProposalResult("# Proposal result\r\n\r\nHello, here is my approach.\r\n\r\n## Screening answers\r\n### Question 1\r\nPending verification\r\n\r\n## Research notes\r\nInternal notes\r\n\r\n## Human review\r\nDo not submit.");
  assert.deepEqual(parsed, { proposal: "Hello, here is my approach.", screeningAnswers: "### Question 1\nPending verification", researchNotes: "Internal notes" });
  assert.equal(parseProposalResult("Plain cover letter").proposal, "Plain cover letter");
  assert.equal(parseProposalResult("# Proposal result\n\nPlain cover letter").proposal, "Plain cover letter");
  assert.equal(parseProposalResult("## Research notes\nNotes only").proposal, "");
});

test("structured proposal round trip keeps client copy separate from internal notes", () => {
  const result = { proposal: "Hello client", screeningAnswers: "### Question\nAnswer", researchNotes: "Private research" };
  assert.deepEqual(parseProposalResult(serializeProposalResult(result)), result);
  assert.equal(parseProposalResult("Ignore this preamble\n## Proposal\nActual cover letter\n## Research notes\nInternal").proposal, "Actual cover letter");
});

test("local proposal storage ignores hosted Blob credentials while Vercel retains Blob storage", () => {
  const original = { vercel: process.env.VERCEL, token: process.env.BLOB_READ_WRITE_TOKEN };
  try {
    delete process.env.VERCEL;
    process.env.BLOB_READ_WRITE_TOKEN = "synthetic-not-a-real-token";
    assert.equal(usesBlobStorage(), false);
    process.env.VERCEL = "1";
    assert.equal(usesBlobStorage(), true);
  } finally {
    if (original.vercel === undefined) delete process.env.VERCEL; else process.env.VERCEL = original.vercel;
    if (original.token === undefined) delete process.env.BLOB_READ_WRITE_TOKEN; else process.env.BLOB_READ_WRITE_TOKEN = original.token;
  }
});
