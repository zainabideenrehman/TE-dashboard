# Dashboard-managed writing workspace

**Current input corrections:** see [full-page intake, external-only evidence and review flow](PROPOSAL_INPUT_AUDIT.md). Bundled portfolio studies/index are retired. New untouched defaults use 350 / 250-word ceilings, and actual listing text is required before CLI generation. The printable [flow guide](docs/proposal-writing-flow.html) shows the complete path.

## Where to review

Open **Upwork BD → Writing settings**. This controls the private CLI writer on the VPS and on local development machines. The existing Vercel MCP workflow is retained unchanged; this milestone does not automatically inject these settings into a separate ChatGPT conversation through MCP.

- Edit the shared writing prompt and separate **ZAIN / HASSAN** approved profile facts.
- Each profile has four independent prompts: **Initial proposal**, **Proposal revision**, **Client reply**, and **Follow-up**. Set standard and small fixed-budget cover-letter word limits.
- Inspect and edit the imported Markdown documents under **Skills & imported knowledge**. Enable a document for particular profiles/stages, or add a custom writing skill.
- Save explicitly. Conflicting saves return an error instead of overwriting another tab. Historical settings can be loaded into the editor and published as a new revision. Existing drafts and their recorded inputs never change merely because settings change.
- Repository instructions are imported **once**, on first use. Subsequent repository changes do not silently replace saved writing settings. Loom/magnet/sheet commands start disabled because they are not part of ordinary proposal drafting.

The fixed application rules for authentication, identity, confidentiality, restricted tools, separated output, and human review remain visible but not editable. Prompts are writing instructions, not executable code. Do not paste secrets into them.

## Projects and exact input

Use the existing per-job project picker to choose **one–three projects**, or keep automatic suggestions. The read-only Sheet/Drive catalog remains authoritative for those projects. Only selected case-study evidence and relevant bounded excerpts are sent, not the whole folder, all historical proposals, or video contents. Documented links are not evidence of a live website check or a watched video.

Every new CLI-generated proposal/revision records its configuration revision, selected skills and sources, and exact text argument passed to the CLI, including its message framing. Open the job's **AI & versions → Version history → View exact prompt**. Reply/follow-up drafts also have **View exact prompt**. A resumed run additionally uses its earlier, job-only CLI session context; the snapshot is the new input, not an export of the CLI's internal conversation or provider system prompt. Legacy drafts without captured inputs report that fact; the app cannot reconstruct them exactly.

The job workspace separates **Job brief**, **AI setup** (full listing, preview and project choices), **Proposal**, **Answers**, **Notes & files**, and **AI & versions** (conversation, evidence and history). Switching these views does not discard edits. Leaving the job/profile or Upwork view still asks before discarding unsaved content. Saved drafts remain linked to their exact job and profile; URLs using the older brief/proposal/answers/notes names still work.

Skill/evidence input is bounded, and oversized final prompts fail clearly rather than silently dropping conversation context. Current bounds include 100 documents, 1.5 million configuration characters, 100,000 knowledge characters and 120,000 UTF-8 bytes for the assembled CLI prompt. Selected case-study retrieval keeps its existing 80,000-character evidence budget. A very large conversation can require a later summarization/archive feature; no automatic summary is fabricated.

## The job conversation

Open **Apply Jobs → Proposals → View proposal**. The **Job conversation** belongs to that exact job and submitting profile.

1. Review/edit the cover letter, screening answers, internal research, selected proof and attachments.
2. Choose **Revise proposal**, enter feedback, and generate another complete version. Concurrent human changes win; an AI candidate remains recoverable in history.
3. After submitting outside this app, optionally use **Mark as submitted externally**. This records your confirmation locally and moves the job to Applied in the workspace. It does **not** submit to Upwork, spend Connects, verify a receipt, or write/change the source Sheet or analytics totals.
4. Choose **Add client message** and paste actual client text. This saves context without invoking AI. Choose **Draft reply** to use the saved proposal, research, selected projects, profile/stage instructions and conversation. A reply requires a real pasted client message.
5. Choose **Draft follow-up** when appropriate. It cannot invent a client response, elapsed time, submission receipt, deadline or progress.
6. Edit/copy a reply or follow-up draft. Prior saved message text is retained. The main proposal is never replaced by a message draft, and nothing is sent automatically.

Both providers can use these saved instructions through the existing official CLI adapter. Continuing a provider resumes only that job's exact session where available; switching providers sends the saved context instead. Usage failures and Stop preserve the last saved proposal and conversation. In-flight AI actions share the dashboard's deployment drain protection. Do not assume a saved draft or manual status is an Upwork submission receipt.

## Persistence and boundaries

The existing SQLite database currently stores **Local Chat** conversations, messages and CLI session IDs. This milestone does **not** migrate proposal state into SQLite.

- Local/VPS writing configuration: `PROPOSAL_KNOWLEDGE_DIR/proposals/writing-settings.json`, with prior configurations in `writing-settings-revision-N.json`.
- Each routine retains its brief, current proposal and private per-job `history-<hash>.json` containing proposal versions, prompt snapshots, research, conversation messages and message edit history. Attachments keep their existing per-job storage.
- VPS: all of this lives in the existing persistent **shared/proposals** mount, outside Git and the immutable application image. Local configuration is not synchronized to VPS just by pushing source code.
- Vercel configuration uses private Blob objects with conditional ETag saves. It is separate state, not a copy of the VPS settings.
- Sheets remain read-only sources for jobs, applied-job records and authoritative business statuses. Normal browsing never invokes AI.

Atomic file replacement and process-local locks support the current single-process private dashboard. They are not a transactional, multi-instance inbox or guaranteed submission outbox. Before automated submission/message sync, use durable job/profile identifiers, SQLite transactions and migrations, idempotency keys, attempt/receipt records and deduplicated external message IDs. Do not duplicate or replace Sheet reporting unnecessarily. Upwork capabilities, authorization, attachment support and send/read-state behavior must first be verified against the actual MCP integration.

Backups are separate operator work: off-server automated backups are not configured. A persistent volume is not a backup. Never commit private settings, proposal histories, SQLite files, credentials or CLI authentication caches.

## Verification

The mocked CLI tests verify actual captured input arguments, settings revision history/conflicts, profile/stage isolation, repeated proposal revisions, actual-client-message requirements, draft-only replies/follow-ups, preservation of the main proposal, message edit conflicts and production authentication. They make no subscription requests and take no Upwork or Sheet-write actions. Production deployment runs the full lint, typecheck, test and Docker build pipeline followed by authenticated reads.

Implementation: [configuration types](lib/writing-config.ts), [private settings store](lib/writing-settings.ts), [settings API](app/api/integrations/writing/route.ts), [settings UI](components/writing-settings.tsx), [CLI prompt assembly](lib/proposal-writer.ts), [job thread helpers](lib/proposal-thread.ts), [thread API](app/api/integrations/routines/thread/route.ts), [proposal studio](components/proposal-studio.tsx), and [workflow regression tests](tests/writing-workspace.test.ts).
