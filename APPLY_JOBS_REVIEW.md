# Apply Jobs review checkpoint

Updated: 30 November 2026. Branch: `feature/integrations-apply-workflow`. Changes are local; no commit, push or Vercel deployment was performed in this pass.

## VPS deployment preflight — awaiting SSH host verification

**Superseded:** the user confirmed the host key and deployment proceeded. See the [current VPS deployment checkpoint](VPS_DEPLOYMENT.md) for the live HTTPS address, verification results and remaining CLI sign-in step. The notes below preserve the initial preflight history.

- Requested target: `ubuntu@37.27.14.2`, default SSH port 22. The SSH handshake succeeds, but this Mac has no known-hosts entry. Authentication has not been attempted past server identity verification. No remote files, services, firewall rules or other projects have been changed. Repository access and remote resources are not yet verified.
- Server presented ED25519 fingerprint: `SHA256:Mj6KiwTHqIlRgQ5WzQRFUB5gLxwaQ35ZIFUuUw5KW6A`. Awaiting the user's confirmation against the provider console or another trusted connection before accepting this host key. Do not disable host-key verification.
- Local production hardening completed: a non-Vercel production server no longer bypasses dashboard authentication for CLI chat. MCP's unauthenticated local-development fallback no longer applies in production. Development remains loopback-only; Vercel's existing OAuth path is unchanged. Infrastructure protection is still required before network exposure.
- Verification: **88 tests passed**, repository-wide ESLint and TypeScript passed. Added coverage for unauthenticated VPS chat/run routes, authenticated access, production MCP rejection and preserved development behavior. The full suite used the approved temporary-localhost-server permission.
- Changed files for this preflight: [middleware](middleware.ts), [MCP authorization](app/api/mcp/route.ts), [authentication tests](tests/auth.test.ts), and this checkpoint.
- Next: verify the SSH identity; inspect existing project folders/services/resources/ports and repository access; deploy the tested local changes without touching other projects; configure a supervised single-process service and protected access; have the user authenticate the official CLI directly on the VPS if needed (never copy CLI OAuth tokens); verify an end-to-end job draft. No deployment is claimed complete.

## Queue-error recovery follow-up

- Incident: creating job `2127277306651013712` saved its brief, then `GET /api/integrations/routines` returned HTTP 500 with an unexpected-end-of-JSON error in the development server. The frontend awaited this refresh before calling the writer, so the job stayed queued with zero attempts. It was not processing for those ten minutes.
- Fix: start the writer independently of status polling. Failed start requests are reconciled only if no writer is active; no automatic retry can duplicate a surviving run. Preflight/workspace errors become saved per-job failures rather than stranded queue entries.
- Local status now distinguishes **Not started**, a live **Drafting** process, active-batch waiting, and **Interrupted** work after a server restart. The queue is labeled **Drafting & issues**, and each pending job shows attempts and last-attempt time. Start/retry, cancel-waiting and stop-live-writer controls are job-linked. Cancellation and retries preserve existing results and other jobs.
- Writer ownership and metadata locks are shared across route modules and development reloads in the same Node process. This remains a single-process local runner, not distributed execution. Hosted MCP queue handling is unchanged.
- Retried the original saved job via its dashboard **Start drafting** button. It produced a 141-word / 799-character cover letter for **AI/CLAUDE Integration and Teaching**, saved on the first writer attempt. The prior CRM proposal remains saved. Nothing was submitted to Upwork.
- Follow-up verification: **87 tests passed**, including refresh-500 isolation, stalled-refresh isolation, no automatic duplicate retry, live stop/recovery guards, orphaned-running detection, job-scoped cancellation, and durable workspace failure/retry. ESLint and TypeScript passed. The localhost gateway test required the approved socket-enabled rerun.
- Reload verification reopened the same 799-character saved cover letter with **Mark reviewed** available, **Proposals 2**, and **Drafting & issues 0**. Saved proposal, screening-answer and research-note sections were all present in the result package. No extra writer attempt was triggered by reloading.
- Changed files in this follow-up: [Apply Jobs UI](components/apply-jobs.tsx), [client orchestration](lib/proposal-client.ts), [writer ownership/status](lib/proposal-execution.ts), [workflow types](lib/proposal-workflow.ts), [metadata locks](lib/proposal-routine.ts), [routine API](app/api/integrations/routines/route.ts), [runner/recovery API](app/api/integrations/routines/run/route.ts), [client regression tests](tests/proposal-client.test.ts), [flow regression tests](tests/proposal-flow.test.ts), [README](README.md), and this report.

## Completed

- A dedicated job-centered Apply Jobs workspace, separate from analytics and Integrations. A single job list opens the matching brief/proposal/answers/notes/files panel.
- ZAIN/HASSAN-specific draft matching by exact job identity, not title or the first batch result. Saved work stays available beyond the discovery date window and when the source job is no longer loaded.
- Last-24-hours discovery, wider date windows, search, fit/newest sorting, pagination, budget, hire rate, client spend, payment verification, competition and full source-field inspection.
- One-click local CLI generation, batches of up to 25 jobs, per-job queued/running/draft/reviewed/failed states, failed-job retries, duplicate prevention, cancellation and recovery of interrupted runs.
- Exact per-job editing, save/review, copy, download, attachment upload/download and unsaved-navigation warnings. Saving or reviewing never submits an application or spends Connects.
- Legacy plain-text cover letters render correctly before answer/research headings. Internal research and screening answers remain separate from client-facing copy.
- Shared rules plus at most two relevant case studies per local run, bounded to 80,000 characters. Old proposals and initiative notes are excluded. Restricted runs cannot claim external research they did not perform.
- Local proposal storage no longer depends on a production Blob token. Vercel retains its MCP/Blob method. An explicit hosted-draft import never overwrites local routines or modifies hosted originals.
- MCP result writes validate exact job membership, update job status and cannot overwrite saved drafts. Completed routines no longer remain in the pending MCP list.
- The obsolete API-key drafting implementation was removed and replaced by the shared routine preparation path; the old implementation is recoverable from Git. There are no direct model-API calls in the application implementation.
- Responsive job-list/detail navigation, compact collapsible mobile navigation, and independent opening of saved drafts while Google Sheets refreshes.

## Verification

- Full regression suite: **81 passed, 0 failed**. The existing localhost gateway test required permission outside the socket-restricted sandbox; the permitted rerun passed.
- TypeScript and repository-wide ESLint: passed.
- Browser fixture checks: 12 passed, covering exact second-job results, answer/note separation, cancelled unsaved profile switching, save/review, independent profiles, single/bulk generation, applied-job creation guards and reopening saved work. Fixtures did not modify live Sheets or proposals.
- Responsive checks at effective CSS widths 320, 390 and 1440: no page-level horizontal overflow; mobile job/detail navigation worked.
- Real local run: Codex reported “Logged in using ChatGPT.” The dashboard generated a ZAIN draft for **Software Architect to Build a Custom CRM with Claude Code + Twilio**, job `2127107759862982534`, and saved its own proposal/result mapping. The draft cites the supplied JobTrekPro case study and records evidence gaps in research notes. A page reload reopened the same 963-character cover letter in approximately four seconds while source refresh was independent. Nothing was submitted.
- A production build was not run against the active development output directory; lint, type checking, regression tests, browser checks and the real CLI generation were used for this local review milestone.
- The long-running Next.js development process was restarted. A fresh review tab reopened the same 963-character saved draft after restart. Use the fresh tab if an older browser tab retains a stale development loading screen.

## Review steps

1. Open `http://127.0.0.1:3000/bd/upwork?view=apply`.
2. Choose **ZAIN → Proposals → Software Architect to Build a Custom CRM with Claude Code + Twilio → View proposal**.
3. Inspect Proposal, Screening answers, and Notes & files. Empty answers are explicitly pending verification; the source did not provide the exact questions.
4. Edit and save, switch to another job and back, and verify the saved copy stays attached to this job. Mark reviewed only after verifying claims, scope and questions.
5. Switch to HASSAN to confirm the ZAIN draft is not reused. Each profile can hold its own draft of the same opportunity.
6. Try a single new job, or select a small batch. Watch In progress, stop/retry if needed, then open the resulting drafts from their jobs. These operations consume the chosen CLI subscription's normal usage limits.
7. On a narrow screen, use Back to jobs and the collapsed workspace menu.

## Remaining external setup and limits

- **Earlier hosted draft import is blocked by Vercel Blob 403 Forbidden.** Both public-compatible and authenticated SDK reads were denied. No hosted data was deleted or changed. Confirm the deployed store and its current read/write-token access, then retry **Import hosted drafts**. Local generation/review is independent and working.
- **Claude is installed but not signed in.** Run `claude login` on this computer to use that engine. Codex is signed in and was live-tested.
- Full Upwork listing access, exact screening questions, approved demo-link sharing and ZAIN-specific positioning still require verification. The restricted CLI does not browse Upwork, fetch messages or submit bids. The draft deliberately flags these gaps.
- Vercel still uses a connected MCP client to process prepared routines; it does not run a user's local CLI or automatically initiate a subscription conversation. No new deployment was performed.

## Files in this milestone

- Workspace and navigation: [Apply Jobs](components/apply-jobs.tsx), [styles](components/apply-jobs.module.css), [job view helpers](lib/apply-jobs-view.ts), [dashboard shell](components/dashboard.tsx), [Upwork navigation](components/upwork-analytics.tsx), [Integrations](components/integrations.tsx).
- Proposal workflow: [types/parsing](lib/proposal-workflow.ts), [routine metadata](lib/proposal-routine.ts), [storage/import](lib/proposal-storage.ts), [knowledge selection](lib/proposal-knowledge.ts).
- Server boundaries: [routine API](app/api/integrations/routines/route.ts), [CLI runner](app/api/integrations/routines/run/route.ts), [attachments](app/api/integrations/routines/attachments/route.ts), [MCP](app/api/mcp/route.ts), [compatibility proposal endpoint](app/api/integrations/proposals/route.ts). The unused API-key provider implementation was removed.
- Regression coverage: [job view](tests/apply-jobs-view.test.ts), [workflow parsing](tests/proposal-workflow.test.ts), [full proposal flow](tests/proposal-flow.test.ts), [knowledge retrieval](tests/proposal-knowledge.test.ts), [routine creation](tests/proposal-routine.test.ts), [route execution](tests/proposal-routines-route.test.ts).
- Setup/verification: [README](README.md), [environment example](.env.example), [test discovery](package.json), [private runtime-file exclusions](.gitignore).

Existing unrelated changes, login work, credentials and source mappings were preserved.
