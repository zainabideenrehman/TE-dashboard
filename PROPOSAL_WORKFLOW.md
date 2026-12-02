# Proposal writing and revision workflow

**Current extension:** [Writing workspace](WRITING_WORKSPACE.md) adds dashboard-managed prompts/skills and job conversations. The release/test counts later in this document describe the earlier baseline, not the current deployment. Imported instructions are now seeded once into private settings, rather than reread from repository files on each run. Follow the linked guide for current behavior and storage.

## What changed

The old writer loaded Markdown from the proposal folder, applied simple keyword scoring, and sent shared rules plus at most two studies. It did not save its selection manifest, discarded the proposal's CLI session ID, and had no revision chat. A project URL being present in the repository did not ensure it appeared in the cover letter.

The strengthened workflow adds job-focused retrieval, mandatory anchor priority, explicit named-proof instructions, a saved evidence manifest, visible draft checks, job-specific CLI session continuation, and recoverable revision history.

## Where work happens

| Dashboard server | Official AI CLI |
| --- | --- |
| Saves the selected job and profile, without writing the source Sheet | Owns subscription sign-in; the dashboard never reads OAuth credentials |
| Ranks approved catalog metadata deterministically against the actual job, or accepts explicit project choices | Reads selected project evidence/excerpts and writing instructions |
| Selects up to two automatic suggestions or one–three manual projects and builds a bounded knowledge pack | Performs brief-based discovery, drafts the cover letter and supplied screening answers |
| Records exact source filenames, selection reasons, documented URLs and knowledge fingerprint | Returns separate Proposal, Screening answers and Research notes sections |
| Saves output, versions, feedback and job-scoped CLI session metadata | Continues that same job's session for revisions when available |
| Detects stale drafts and protects concurrent human edits | Must not invent research, claims, prices, demos or missing questions |

This remains the official `codex exec` / `claude -p` subprocess implementation, not a new public backend or a persistent app-server migration. Codex uses its read-only sandbox; the VPS shell tool remains disabled. No API keys, copied OAuth tokens, subscription-browser automation, or source-Sheet writes are introduced.

## Exactly what is sent

Initial generation includes:

1. The saved job brief, including available description, skills, budget, client signals and screening questions.
2. The selected submission identity, with a guard against attributing Hassan's personal credentials to ZAIN.
3. The Markdown workflow commands for proposals and screening answers; repository agent instructions; voice, discovery, vertical and portfolio-index references.
4. Up to two automatic project suggestions or one–three manual projects, with selected Drive/repository evidence. Large documents are excerpted, not described as full-document review. The entire portfolio and historical proposals are not included.
5. A deterministic evidence manifest and output/safety requirements.

The shell helper that creates manual proposal folders is **not executed or sent as code**. The Markdown commands are instructions included in the prompt, not shell commands. Account handoff files, environment configuration, keys, private chat history, arbitrary repository files, and unrelated proposals are not included. Uploaded attachments remain review assets; their binary contents are not automatically read by the writer.

For a revision, the current saved cover letter, answers, internal notes and the new feedback are included. The exact job-specific CLI session is resumed where available; never `--last` or another job's session. If that session already received an identical knowledge-pack fingerprint, its full source material is reused rather than repeated. Changed sources, changed selection or a different model require sending the knowledge again.

## Corpus and limitations

The supplied corpus currently contains **26 case studies**. The parser confirms **15 distinct project/App Store URLs across 14 projects** in explicit URL fields. Addresses mentioned elsewhere are not automatically treated as approved portfolio links. These are repository-documented links, not a live availability check or universal permission to share with every prospect. Good Food is confidential. Atarim is referenced as a desired anchor but its case study is absent. Several other projects have no public URL or a missing Android/demo link. Never guess these links.

ZAIN-specific personal credentials have not yet been independently documented. Shared agency work can be positioned as Tech Emulsion experience, without asserting that ZAIN personally implemented Hassan's work or holds Hassan's ratings.

No external browsing, Upwork MCP access, client-message reading or live company research is available in the restricted CLI writer. Research notes must distinguish facts from inference and disclose missing information. Exact screening questions must be supplied; they are not inferred from a title or inaccessible listing.

The repository portfolio remains a fallback. The new read-only Sheet catalog, Drive readers and per-job project picker are described in [Project catalog](PROJECT_CATALOG.md). Its source documents are read only for selected projects; unavailable materials and unwatched videos are explicitly disclosed.

## Review and revise in the app

Open **Upwork BD → Apply Jobs → Proposals → View proposal**.

- **Proof behind this proposal:** selected projects, ranking reasons, documented links, missing evidence and exact prompt-source filenames.
- **Draft checks:** missing proof/link, word ceiling, placeholder leakage, basic voice-rule punctuation and missing screening prompts. These are deterministic warnings, not a factual-quality guarantee.
- **Refine with AI:** save human edits first, type feedback and click Revise proposal. The new cover letter, answers and notes stay attached to the same job/profile.
- **Version history:** original, generated, manual and AI revisions are retained. Restore loads a version into the editor; Save draft explicitly commits it.
- **Stop:** cancels the active writer and preserves the saved draft. Usage-limit errors do not trigger automatic retries.

Existing drafts are kept. Older drafts without manifests are labeled Legacy draft; requesting a revision records current evidence. A revision resets review status to Draft. If a person edits the saved draft during a model run, the AI result is retained as a separate candidate instead of overwriting those edits. Nothing submits to Upwork or spends Connects.

## Verification and changed files

- Full regression suite: **101 tests passed**, including synthetic CLI generation, repeated revisions, exact-session resume, stale-save rejection, concurrent human edit protection, cancellation, usage failures, job/profile isolation, production origin enforcement and knowledge-budget tests.
- TypeScript and ESLint passed. Production build and live VPS verification are recorded below.
- Browser inspection confirmed the proof panel, legacy fallback, revision composer and version-history controls on an existing saved job without modifying it.

Implementation: [knowledge selection](lib/proposal-knowledge.ts), [writer and prompts](lib/proposal-writer.ts), [quality checks](lib/proposal-quality.ts), [history persistence](lib/proposal-history.ts), [storage](lib/proposal-storage.ts), [generation route](app/api/integrations/routines/run/route.ts), [revision route](app/api/integrations/routines/revisions/route.ts), [save route](app/api/integrations/routines/route.ts), [proposal studio](components/proposal-studio.tsx), [studio styles](components/proposal-studio.module.css), [Apply Jobs](components/apply-jobs.tsx), [Apply styles](components/apply-jobs.module.css), [revision tests](tests/proposal-revisions.test.ts), [selection tests](tests/proposal-knowledge.test.ts), [flow regression diagnostics](tests/proposal-flow.test.ts), [opt-in VPS verification](scripts/proposal-studio-smoke.mjs), and this guide/README.

## VPS release verification

Deployed the isolated production image on 2026-12-01. Compilation, production lint/type checks and static generation passed. The original dashboard image is retained as `te-dashboard:rollback-20261201`; existing proposal files were backed up in the dashboard's private state directory before replacing only its container. Nginx, other project code, other Docker containers and PM2 services were not restarted or changed for this release.

The real signed-in Codex CLI generated a **151-word** proposal for **[Verification only] Funnel checkout reliability**, with FunnelStudio and Checkout+ selected from the 26-study catalog. A second request resumed the job session and produced a **115-word** revised proposal, retained the documented FunnelStudio URL and separate screening answer, and saved **two versions**. The final deterministic checks returned no warnings. This is a synthetic job, not a real prospect; no Upwork submission or source-Sheet write occurred.

[Review the live verification job](https://37.27.14.2:8443/bd/upwork?view=apply&profile=ZAIN&job=verification%3A2948f541-a77a-4ff1-9999-b8b55a920a2b&pane=proposal).

The initial revision smoke check exposed a diagnostic-client issue, not an application-origin defect: Node's built-in fetch dropped a custom Host header when connecting over loopback. The corrected verification helper uses core HTTP to preserve the real proxy Host and Origin; the production origin guard was not weakened. Its optional existing-routine argument accepts only explicitly labeled synthetic verification jobs. Without that argument the opt-in helper creates one new verification job and uses the subscription for an initial generation and revision.

Final image: `sha256:0dc33186d37d5dda0c0da037968d96edf5ea09223efae1a500ba3c1358a8da5c`. The final dashboard-only recreation retained Codex login and saved drafts; authenticated checks returned 200, unauthenticated API checks returned 401, and all nine Google sources had no refresh errors (2,279 relevant jobs at that snapshot). The dashboard is healthy with zero automatic restarts and retains the 1.5 GiB / 1.5 CPU runtime caps. Existing containers kept their IDs and uptimes; all four PM2 apps stayed online with unchanged restart counts. Public HTTPS login returned 200 with the pinned certificate verified.
