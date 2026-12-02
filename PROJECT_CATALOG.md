# Project catalog and proposal evidence

## Using it

Open **Upwork BD → Apply Jobs**, select a job and find **Project evidence** in its job workspace (or open its Proposal pane).

- **Manual selection only for new writing.** Former automatic suggestions used weighted catalog keyword overlap, not verified relevance. They are paused; the app does not silently choose projects or use bundled portfolio fallback.
- **Choose projects** shows the full searchable catalog. Select one, two or three projects for that job/profile. Only those projects are supplied as proof; the model must not substitute unrelated portfolio projects. Bulk generation keeps separate choices for each job.
- **Create proposal** stores the choices with that job's routine. Only selected compact saved summaries are supplied. **Proof behind this proposal** records summary revision/status, original source metadata, public links and warnings; historical manifests remain unchanged.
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

The complete canonical job description/questions come first, followed by one shared playbook, optional submitting-profile facts/guidance and the manually chosen proof cards (maximum 4,000 characters each). Imported command files, relative repository links, unselected projects and full provenance JSON are not pasted into the model input. Normal browsing makes no AI calls.

Prepare/edit summaries in **Writing settings → Project summary library**. Source preparation reads at most two eligible documents per chosen project and creates a conservative deterministic extract, explicitly draft/unreviewed. It is not AI-written or a verification of implemented work. Review and edit confirmed scope, capabilities and limitations, then save as reviewed. Each saved card retains extraction/edit timestamps, catalog source date, source fingerprints and archived previous revisions. No original source file is edited. Missing cards can be prepared during explicit generation/preview, but existing cards are reused without rereading long documents. Refresh source material explicitly after document updates; changed catalog links/dates or failed reads mark stale cards. Drive modification timestamps are not currently supplied, so silent document edits cannot be detected until refresh.

The private evidence manifest retains original document names/URLs, source characters read, truncation and warnings. These are audit metadata, not raw document text sent to the model. Full source documents remain available through the catalog. Private Drive links are not client-facing attachments. Confidential project identity and public URLs are withheld until suitable anonymous proof is approved.

YouTube/demo URLs are supplied as documented references: **videos are not watched or transcribed**. A project with no readable study is labeled metadata-only; access errors never become fabricated case-study claims. Ordinary dashboard reads do not invoke AI. Model generation and revisions still use the official subscription CLI on the VPS/local machine; the existing Vercel MCP method is unchanged.

## Persistence and delivery

Source mappings and normalized catalog metadata live in the private source registry. Raw Drive text is cached in bounded server memory, not committed. Compact summaries and earlier summary revisions persist under the existing private proposal mount with optimistic edit conflicts and source-failure fallback. Chosen project IDs live with each job/profile's routine; draft versions retain their original manifests and prompt snapshots. See [writing workspace](WRITING_WORKSPACE.md) and [deployment guide](DEPLOYMENT_WORKFLOW.md).

Code changes follow the same feature-branch Git deployment. Source registration is an explicit runtime configuration action; updating code never overwrites an existing registry or another project's service.
