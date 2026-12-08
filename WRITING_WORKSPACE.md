# Dashboard-managed writing workspace

**Focused proposal workflow (2026-12-03):** proposals now use one dashboard playbook, optional profile details and manually selected compact project summaries. Imported Markdown commands are archived, not prompt attachments. Full listing text remains required and is placed before the guidance and proof. Historical proposals and exact snapshots are unchanged. See also [input audit](PROPOSAL_INPUT_AUDIT.md) and the printable [flow guide](docs/proposal-writing-flow.html).

## Where to review

Admin and BD users open **Upwork BD → Apply Jobs** for job briefs, proposals, answers and drafts. There is no separate Workspace sidebar tab or page.

Open **Upwork BD → Writing settings**. This controls the private CLI writer on the VPS and on local development machines. The existing Vercel MCP workflow is retained unchanged; this milestone does not automatically inject these settings into a separate ChatGPT conversation through MCP.

- **Shared proposal guidance:** one editable playbook distinguishes broad hiring, defined builds and specific fixes instead of forcing a single opening.
- **Optional profile details:** separate **ZAIN / HASSAN** facts and extra proposal guidance, a direct/consultative/technical voice and cover-letter word ceilings. Empty facts mean no personal claims, not a missing-setup error.
- **Project summary library:** prepare, edit and review compact project proof cards. Source extraction makes no AI call; it creates an explicitly unreviewed, literal extract, not a verified delivery claim. Save supported capabilities and exclusions before marking reviewed.
- Save explicitly. Conflicting saves return an error instead of overwriting another tab. Historical settings can be loaded into the editor and published as a new revision. Existing drafts and their recorded inputs never change merely because settings change.
- The one-time focused-policy migration archives the prior full configuration and installs the consolidated playbook. Existing facts, custom profile guidance and word limits are retained. Legacy Markdown documents and later-stage prompts stay in a collapsed, read-only archive. They are not appended to new initial/revision requests. The current action alone is sent; reply/follow-up actions retain their own stage prompts.

The fixed application rules for authentication, identity, confidentiality, restricted tools, separated output, and human review remain visible but not editable. Prompts are writing instructions, not executable code. Do not paste secrets into them.

## Projects and exact input

Use the per-job picker to choose **one–three projects manually**. Former suggestions were weighted catalog keyword matches, not verified relevance; automatic selection is paused for new writing. The Sheet/Drive catalog remains read-only. Only saved compact proof cards are sent, not raw case-study documents, imported commands, the entire catalog or video contents. Public links are not evidence of a live website check or a watched video. Each card has revision, extraction/edit dates, a catalog source date, source hashes, review status and warnings. Source documents remain unchanged. Existing cards are reused until an explicit source refresh; a changed catalog date/link or failed refresh marks the card stale. Unannounced remote document edits require an explicit refresh to discover them.

Every new CLI response records its writing revision, sources and exact sent text, including message framing. Open the job's **AI & versions → Job conversation → Sent to AI** next to its response; version history also retains input access. Writer identity and fresh/resumed status are recorded for new runs. A resumed run additionally retains earlier job-only CLI context; the snapshot is the new input, not an export of the provider's system prompt or private reasoning. Legacy snapshots remain unchanged and explicitly disclose unknown session context.

The job workspace separates **Job brief**, **AI setup** (full listing, preview and project choices), **Proposal**, **Answers**, **Notes & files**, and **AI & versions** (conversation, evidence and history). Switching these views does not discard edits. Leaving the job/profile or Upwork view still asks before discarding unsaved content. Saved drafts remain linked to their exact job and profile; URLs using the older brief/proposal/answers/notes names still work.

### Jobs found outside the discovery cycle

In **Apply Jobs**, choose **Create manual job**, enter the real job title and HTTPS Upwork job URL, then open **AI setup**. Paste and save the full listing/questions, choose relevant projects, and create the proposal using the same writer, answers, notes, attachments, revisions and copy controls as a Sheet job. Creation itself makes no AI request and does not fetch the URL or update Sheets. The reusable job stays at the top of Opportunities regardless of the discovery date window; it is drafted individually rather than included in Sheet batches.

There is **one shared manual job across both submitting profiles and all BD/admin users**. Its work persists across reloads/deployments until replaced. Creating another asks for explicit confirmation and permanently removes the previous manual job's saved listings for both profiles, routines, cover letters, answers, notes, attachments, conversation, prompt snapshots and version journals. Copy anything needed to Upwork first. Replacement is blocked while that job has an active proposal/revision/message writer; it never stops the writer automatically. Stale tabs cannot recreate the removed job's input or routine, and concurrent replacements require a fresh review of the current job.

Manual identities remain separate when the same URL later appears in Sheets. Replacement removes only manual work; Sheet jobs, their proposals, shared writing settings and project summaries are retained. The slot lives in private `proposals/manual-job.json`; its routine folders start with `manual-<slot-id>_`. A temporary cleanup marker allows a later authorized creation to finish deletion after an interrupted replacement. Manual routines are excluded from historical hosted imports. The existing process-local locking model applies; shared multi-instance mutation requires a future transactional store.

Proof cards are capped at 4,000 characters each; at most three are selected. The 120,000 UTF-8-byte final CLI limit remains enforced without silently dropping job text. The complete full listing and questions are preserved, while spreadsheet score breakdowns, sync fields, raw Drive references and bulky provenance JSON stay outside the model message. Audit provenance remains saved with the version. Long conversations may still require a future explicit archive/checkpoint feature; they are not silently truncated.

## The job conversation

Open **Apply Jobs → Proposals → View proposal**. The **Job conversation** belongs to that exact job and submitting profile.

1. Review/edit the cover letter, screening answers, internal research, selected proof and attachments.
2. Choose **Revise proposal**, enter feedback, and generate another complete version. Concurrent human changes win; an AI candidate remains recoverable in history.
3. After submitting outside this app, optionally use **Mark as submitted externally**. This records your confirmation locally and moves the job to Applied in the workspace. It does **not** submit to Upwork, spend Connects, verify a receipt, or write/change the source Sheet or analytics totals.
4. Choose **Add client message** and paste actual client text. This saves context without invoking AI. Choose **Draft reply** to use the saved proposal, research, selected projects, profile/stage instructions and conversation. A reply requires a real pasted client message.
5. Choose **Draft follow-up** when appropriate. It cannot invent a client response, elapsed time, submission receipt, deadline or progress.
6. Edit/copy a reply or follow-up draft. Prior saved message text is retained. The main proposal is never replaced by a message draft, and nothing is sent automatically.

Both providers use the same focused instructions through the official CLI adapter. Resumption requires the same job, provider, focused-policy session and unchanged writing/evidence fingerprint. Changing the listing, settings, chosen cards or provider starts fresh, using the canonical saved proposal for revisions. Older bulky-context sessions are not resumed. Usage failures and Stop preserve saved work. Do not treat any draft or manual status as an Upwork submission receipt.

## Persistence and boundaries

The existing SQLite database currently stores **Local Chat** conversations, messages and CLI session IDs. This milestone does **not** migrate proposal state into SQLite.

- Local/VPS writing configuration: `PROPOSAL_KNOWLEDGE_DIR/proposals/writing-settings.json`, with prior configurations in `writing-settings-revision-N.json`.
- Each routine retains its brief, current proposal and private per-job `history-<hash>.json` containing proposal versions, prompt snapshots, research, conversation messages and message edit history. Attachments keep their existing per-job storage.
- Versioned project summaries use `project-summary-<hash>.json` and `project-summary-<hash>-revision-N.json` in the same private proposal root. They are never committed, uploaded to source Drive or erased by image replacement. Summaries have optimistic revision checks; failed source refreshes retain last-good content and original source dates.
- VPS: all of this lives in the existing persistent **shared/proposals** mount, outside Git and the immutable application image. Local configuration is not synchronized to VPS just by pushing source code.
- Vercel configuration uses private Blob objects with conditional ETag saves. It is separate state, not a copy of the VPS settings.
- Sheets remain read-only sources for jobs, applied-job records and authoritative business statuses. Normal browsing never invokes AI.

Atomic file replacement and process-local locks support the current single-process private dashboard. They are not a transactional, multi-instance inbox or guaranteed submission outbox. Before automated submission/message sync, use durable job/profile identifiers, SQLite transactions and migrations, idempotency keys, attempt/receipt records and deduplicated external message IDs. Do not duplicate or replace Sheet reporting unnecessarily. Upwork capabilities, authorization, attachment support and send/read-state behavior must first be verified against the actual MCP integration.

Backups are separate operator work: off-server automated backups are not configured. A persistent volume is not a backup. Never commit private settings, proposal histories, SQLite files, credentials or CLI authentication caches.

## Verification

The mocked CLI tests verify actual captured input arguments, settings revision history/conflicts, profile/stage isolation, repeated proposal revisions, actual-client-message requirements, draft-only replies/follow-ups, preservation of the main proposal, message edit conflicts and production authentication. They make no subscription requests and take no Upwork or Sheet-write actions. Production deployment runs the full lint, typecheck, test and Docker build pipeline followed by authenticated reads.

Implementation: [configuration types](lib/writing-config.ts), [private settings store](lib/writing-settings.ts), [settings API](app/api/integrations/writing/route.ts), [settings UI](components/writing-settings.tsx), [CLI prompt assembly](lib/proposal-writer.ts), [job thread helpers](lib/proposal-thread.ts), [thread API](app/api/integrations/routines/thread/route.ts), [proposal studio](components/proposal-studio.tsx), and [workflow regression tests](tests/writing-workspace.test.ts).
