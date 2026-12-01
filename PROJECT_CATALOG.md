# Project catalog and proposal evidence

## Using it

Open **Upwork BD → Apply Jobs**, select a job and find **Project evidence** in its job workspace (or open its Proposal pane).

- **Automatic** ranks the approved catalog deterministically against that job and suggests up to two matching projects. The model writes from that evidence; no extra AI request is made to rank the list. If nothing matches, the existing repository portfolio remains the fallback.
- **Choose projects** shows the full searchable catalog. Select one, two or three projects for that job/profile. Only those projects are supplied as proof; the model must not substitute unrelated portfolio projects. Bulk generation keeps separate choices for each job.
- **Create proposal** stores the choices with that job's routine. **Proof behind this proposal** records the actual selected projects, source documents, demo links, excerpts and warnings used, not just the current picker setting.
- On an existing draft, changing choices does not rewrite it. Save human edits, then use **Refine with AI** to create a revision with the new choices. Versions and the original evidence manifests remain in private proposal history. A failed revision preserves the existing draft.

This remains a human-review workflow. It does not submit to Upwork, spend Connects, browse listings or fetch missing screening questions.

## Source setup

Use **Data Sources → Add source → Project catalog / case studies**. Paste the approved Sheet URL, select its project tab, inspect, preview, explicitly publish and refresh. It uses the same registry/revision/60-second cache/last-good lifecycle as other sources. The source is not usable for proposals until its mapping is published. Vercel remains configuration-read-only: export only reviewed registry configuration via the existing hosted deployment process, never parsed business data.

The fixed version-1 mapping expects row-1 labels. Supported labels are Project, Client, ICP, Vertical, One-liner, Demo Link, Link, Case Study File, Technical Case Study File, Case Study Updated Date, Year, Why we won, Category and Status. Duplicate approved headers fail closed. Duplicate project names remain separate source rows with warnings; they are not silently merged. Incomplete rows remain visible but do not authorize invented claims.

Safety matters: the reader fetches only row-1 labels first, then requests body cells individually for approved columns. **Access, Login, Password and unknown columns are not requested or cached.** Credential/finance/payroll tabs are excluded. The adapter reads Google smart-chip URLs as well as normal hyperlinks. It is bounded to 3,000 rows / 52 allocated columns; a larger allocated tab fails with an explicit message rather than reading unsafe or partial ranges. Sheet/tab identity and headers are checked before accepting data.

For an operator using the dashboard runtime environment, this helper performs the same API actions over loopback, without printing credentials or source contents:

```sh
node scripts/setup-project-catalog.mjs --spreadsheet <spreadsheet-id> --tab-id <gid>
# Review the preview and Data Sources, then explicitly publish:
node scripts/setup-project-catalog.mjs --spreadsheet <spreadsheet-id> --tab-id <gid> --publish
```

The first command registers an unpublished source and saves its inspection/preview; it is not a source-Sheet write. On the VPS run it inside the dashboard container, where the existing private runtime environment is available. The helper creates only a short-lived in-memory dashboard session, never reads CLI authentication, and accepts only an HTTP loopback destination. No new API keys or service account are needed.

## Drive access and content

Share the case-study files or their parent folder with the **same service-account email** used for the Sheet, as **Viewer**, and enable Google Drive API in that account's Cloud project. Sheet reads keep the `spreadsheets.readonly` scope. A separate server-side Drive client requests `drive.readonly` to read shared case-study documents; it has no write methods. Restrict what the service-account identity can access. No dashboard Google OAuth is introduced.

Only the selected projects' explicit `drive.google.com` / `docs.google.com` document links are read, at most two documents per project. A supplied folder is listed once (100 metadata entries maximum), only files matching that project name are considered, ambiguous matches are rejected, and subfolders are not traversed. Arbitrary website/demo URLs are never fetched. Native Google Docs are exported as text; Markdown and plain text files are read directly. PDF and DOCX are explicitly unsupported until a reviewed text-extraction adapter is added.

Reads have time, size and cache limits. Credential-like sections/assignments, private keys, recognized tokens and signed URLs are deterministically redacted before caching/output; this is a safeguard, not a guarantee of exhaustive secret detection. Keep case studies free of secrets. Files named for credentials, passwords, login, secrets, finance, payroll or salary are never downloaded. Source spreadsheets are never read through Drive.

## What the writer receives

The saved job brief and selected identity, the repository's approved writing commands/rules, the chosen project metadata, and relevant excerpts from its business/technical case studies form a bounded **80,000-character** knowledge pack. Exact-name matching may add an existing repository study; duplicate catalog names do not auto-merge with repository evidence. Other case studies, historical proposals, credentials and arbitrary repository files are not included as proof. The shared portfolio index remains a writing reference, not permission to use unselected projects.

At most 60,000 characters per Drive document are retained for retrieval. Relevant paragraphs are selected within a fair per-project budget and labeled as excerpts. The saved manifest records document names, source URLs, characters supplied, truncation and missing/stale/redaction warnings. Private Drive source links are not client-facing attachments. Confidential project names/client URLs are suppressed from client-facing proof, not asserted as publicly approved.

YouTube/demo URLs are supplied as documented references: **videos are not watched or transcribed**. A project with no readable study is labeled metadata-only; access errors never become fabricated case-study claims. Ordinary dashboard reads do not invoke AI. Model generation and revisions still use the official subscription CLI on the VPS/local machine; the existing Vercel MCP method is unchanged.

## Persistence and delivery

Source mappings and normalized catalog metadata live in the private source registry. Drive text is cached in bounded server memory, not committed to Git. Chosen project IDs live with each job/profile's private routine metadata. Draft versions retain their evidence manifests and revision history in the existing private proposal storage. See [proposal workflow](PROPOSAL_WORKFLOW.md) and [deployment guide](DEPLOYMENT_WORKFLOW.md).

Code changes follow the same feature-branch Git deployment. Source registration is an explicit runtime configuration action; updating code never overwrites an existing registry or another project's service.
