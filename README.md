# Agency Command Center

**Current deployment and development workflow:** [GitHub → VPS deployment guide](DEPLOYMENT_WORKFLOW.md). The deployment branch is `feature/integrations-apply-workflow`; future releases come from exact Git commits, not copies from a development computer. Earlier MVP notes below describe their original scope; the current proposal implementation is documented in [the proposal workflow](PROPOSAL_WORKFLOW.md).

**Users and personal accounts:** see [User management](USER_MANAGEMENT.md) for Admin/BD/HR/Social media permissions, one-time temporary-password handoff, forced first-login password changes, self-service profiles/photos and the authoritative private VPS account file. Vercel and Cloud Run accounts remain read-only until a durable store is implemented. Automatic backups are not configured.

**Content calendar:** see [Calendar setup](CALENDAR.md) to display several shared Google Calendars, scheduled posts and captions. A synthetic three-calendar demo works without credentials. Share each real calendar with the existing Sheets service-account email, grant event-detail read access, enable Google Calendar API and connect its Calendar ID from the dashboard. Admin and the Calendar-only Social media role can view the schedule.

**Dashboard-managed prompts and job conversations:** see [Writing workspace](WRITING_WORKSPACE.md) for per-profile/stage settings, editable skills, exact prompt snapshots, proposal revisions and manually pasted client messages with draft-only replies/follow-ups. SQLite currently stores Local Chat; proposal histories/settings remain private persistent files, not source code or Sheet writes.

Proposal drafting, selected case-study evidence, limitations and job-linked revision chat are documented in [Proposal workflow](PROPOSAL_WORKFLOW.md). These are on-demand actions; ordinary dashboard reads do not call AI or write source Sheets.

The read-only project/demo Sheet, linked Drive case studies, and per-job Automatic / Choose projects controls are documented in [Project catalog](PROJECT_CATALOG.md). Access/Login/Password columns are excluded from body reads.

A read-only agency operations dashboard built with Next.js App Router, TypeScript, Tailwind CSS and a shadcn-style Radix button. The local demo needs no Google account, credentials, production sheet exports, AI service or database.

codex --sandbox workspace-write --ask-for-approval on-request

## Launch locally (PowerShell)

Use Node.js 22.13 or newer (Node 24 LTS recommended) and npm. The app was also verified on the existing Node 20.9 installation, which produces an engine warning for a lint dependency.

```powershell
cd F:\work\Products\TEDashboard
npm install
Copy-Item .env.example .env.local
npm run dev
```

If you already have an .env.local file, edit it instead of overwriting it. Open **http://127.0.0.1:3000**. Both dev and production start scripts bind to localhost. API routes also reject non-loopback Host headers; network deployment requires a reviewed trusted-origin configuration alongside infrastructure access controls.

The default DEMO mode immediately displays six fictional employees in three departments and 90 synthetic attendance records in September/October 2026. October is inserted above September and reorders the employee columns. The demo's approved sample mapping defines P = Present, A = Absent, L = Leave; these are examples, not real attendance policy. Missing records display a dash and do not imply absence.

Navigation: Overview, People / Employees, People / Attendance, Data Sources. Finance, BD and Development are placeholders. The attendance month picker initially selects the newest available month.

## Data Sources walkthrough

1. Open Data Sources. In demo mode use spreadsheet ID `synthetic-agency-demo`.
2. **Test connection & load tabs** reads metadata. Select one or more tabs and choose Employees or Attendance. Tabs already registered cannot be added twice; remove a demo source first if you want to exercise adding it again.
3. **Inspect Structure** reads metadata and bounded values. It shows the latest detected headers, month anchors, section boundaries, confidence/review warnings and raw preview. **Compare Structure** shows the diff and the previous approved baseline. These actions never write to Sheets.
4. **Configure Mapping** lets you edit source name/category and basic field names. The JSON editor also configures explicit aliases and status mappings. After changing field names, use **Inspect with draft mapping**.
5. **Preview mapping** parses current values without changing the published mapping. Resolve all warnings, then **Publish mapping**. The server requires a matching preview and checks all bounded values, the current mapping revision, inspection and employee identity context again before approval. The previous revision is retained.
6. **Refresh data** fetches values using the published mapping and replaces cached records only if parsing succeeds. The global **Refresh source data** button refreshes all published sources, employees before attendance. Navigation reuses a shared real-data snapshot instead of re-reading Sheets on each tab.

A failed inspection retains the previous inspection, approved mapping and last-good records. Failed refreshes display an error with the last successful refresh timestamp and keep last-good records. Failed attempts are throttled for 60 seconds; manual refresh bypasses the TTL. Category changes clear that source's current records and require fresh inspection and approval.

Inspection detects structure with deterministic rules, not AI. Each monthly attendance section finds its own Date header and employee columns. Historical months are not addressed by absolute row numbers. Duplicate anchors, missing headers, invalid dates, unlabeled values, duplicate records, unknown statuses and ambiguous identities require review.

## Supported MVP layouts

**Employees:** one header row with configurable field names; rows below it contain employee records. The name column is required. Email, department and employment status may be absent (department becomes Unassigned and employment status Unknown). Employee IDs must be unique across sources.

If a sheet has no ID column, leave the ID mapping blank and explicitly map each exact employee name to an internal ID using `aliases`, for example:

```json
{
  "id": "",
  "name": "Full Name",
  "department": "Department",
  "email": "",
  "status": "",
  "aliases": { "Alex Smith": "EMP-100" },
  "statuses": {}
}
```

Two employees with the same name cannot be distinguished through a single name alias; add stable IDs to the source layout. The app never generates identities from names.

**Attendance:** an optional English month/year heading such as October 2026; then Date in the first column, followed by employee IDs or recognizable names in subsequent columns. Dates must be ISO YYYY-MM-DD. Repeat the header independently for each month. Employee columns may move, be added, or vary between months. Explicit header aliases resolve names to stable IDs. Unknown or ambiguous matches block publication/refresh. Exact employee IDs take precedence over name matches.

Status mappings are explicit case-sensitive source-token-to-display-status dictionaries. Newly added Google sources start with **no attendance status rules**. Supply reviewed rules before publishing. Formulas are read as their formatted results; locale-specific dates, merged employee headers, transposed layouts and non-English month headings need a new deterministic parser adapter.

## Connect real Google Sheets

1. Enable the Google Sheets API in your Google Cloud project.
2. Create/reuse a dedicated service account. Share each operational spreadsheet to its email as **Viewer**.
3. Set `DATA_MODE=GOOGLE` and optionally `GOOGLE_CLOUD_PROJECT_ID` in .env.local. Restart the server. Google mode has its own empty registry; it does not inherit demo records.
4. For local service-account key authentication, save the service account's downloaded JSON key **outside this repository**, for example C:/secure/agency-reader.json. Add its absolute path to .env.local:

   ```dotenv
   DATA_MODE=GOOGLE
   CONFIG_STORAGE=local
   GOOGLE_APPLICATION_CREDENTIALS=C:/secure/agency-reader.json
   ```

   Use your actual key-file path. Forward slashes work on Windows. Keep the existing GOOGLE_CLOUD_PROJECT_ID setting if configured. Restart with npm run dev after changing the environment. The server reads the key automatically; no gcloud installation, interactive login or impersonation setup is required for this method. Do not paste the key contents into .env.local or the dashboard, and never commit the JSON key.

   ADC remains an alternative: omit GOOGLE_APPLICATION_CREDENTIALS and configure local ADC, or use an assigned service account on Cloud Run. A plain user ADC login uses your developer identity rather than the service account and requires the correct Sheets scope. Production Cloud Run must use its assigned identity rather than a deployed key file.

5. Add the Sheet URL/ID, load tabs, inspect, map, preview, publish and refresh.

The backend uses the official googleapis client and requests only
`https://www.googleapis.com/auth/spreadsheets.readonly`. Only read requests for tab metadata, bounded values, and approved employee-name formatting are implemented. There is no Sheets write API, browser credential delivery or dashboard Google OAuth.

Credential/password/secret and salary/payroll/finance tabs are excluded from selection and value reads. Metadata requests retrieve only tab properties. Connect operational spreadsheets only; the app cannot determine sensitive content from an innocuous tab name.

The Google adapter uses a 15-second request timeout and conservatively refuses tabs whose allocated grid exceeds **3,000 rows or 52 columns**, so reads cannot silently truncate older months. Inspection's visual sample is at most 40 rows by 20 columns. Use an appropriately sized operational tab for MVP; increasing the bounds or supporting larger sources needs a reviewed paging strategy.

Connection failures explain ADC, Viewer sharing/API enablement, missing tabs and quota errors. No production credentials were used during verification.

## Storage and cache

`RegistryStore` in lib/store.ts defines the persistence boundary. Development uses atomic JSON replacement under the gitignored .data folder, with in-process serialized updates:

- .data/registry-demo.json
- .data/registry-google.json

It stores local configuration, previous mapping revisions, bounded inspection snapshots and a last-good parsed cache. Sheets remain the business-record source of truth; edits to the app never update Sheets. An older starter .data/registry.json is left untouched and is not automatically migrated.

The dashboard uses cache-first reads. `/api/dashboard` GET only reads the saved registry snapshot: it never calls Google, updates timestamps or writes state. A memory-only browser cache shares that result across Next.js page navigation and deduplicates concurrent initial requests. No business records are saved in browser localStorage, IndexedDB, a service worker or the HTTP cache. A hard reload reads the VPS's saved snapshot again, not Sheets.

On a first uncached load, the browser explicitly requests a full source sync. With existing data, it displays the last-good snapshot immediately. Automatic source sync runs at most once per 24 hours while the app is in use (checked on navigation, daily expiry and returning to a visible tab), not on each tab or every minute. It is an awaited HTTP request that can continue across client navigation, not an untracked background job. A failed source attempt retains its last-good records and successful timestamp and delays the next automatic attempt for 24 hours; use manual Refresh to retry sooner. The **Refresh source data** button explicitly forces a full sync regardless of age. Overlapping global sync requests share one task within the single app process. Individual Data Sources refresh actions still force just that source.

The timestamp banner shows the oldest successful source refresh and any source failures. Full historical attendance, application outcomes and analytics stay in the snapshot; recent-date filters never truncate the stored data or historical totals. The first/daily/manual sync deliberately reconciles full approved sheet ranges, including older edited outcomes, rather than assuming row positions or freezing historical months. The existing 60-second low-level refresh throttle remains for other callers; it is no longer the dashboard's navigation freshness policy. There is no cron, fixed-time unattended daily sync or shared multi-instance cache. A Vercel cold instance still needs a source sync because its snapshot is process-local; the VPS persists it across restarts in its private data mount. `REGISTRY_NAMESPACE` optionally isolates development/test registries within .data; the HTTP smoke test uses a temporary namespace.

**Local disk is not safe persistence on Cloud Run.** The app refuses to use this adapter when K_SERVICE is set. A Firestore implementation is deferred: implement RegistryStore transactions for metadata/configuration only, and separate raw inspection samples and parsed business records into an appropriately protected cache. Do not store business records in the production metadata registry.

## Checks and production build

```powershell
npm run lint
npm run typecheck
npm test
npm run build
npm run test:smoke
npm audit
npm start
```

Parser tests cover month insertion/movement and reordered employee columns, explicit aliases, ambiguity, malformed sections and unmapped statuses. Integration tests use a mocked read-only Google API, mocked outages, and an isolated local JSON store. They exercise approval enforcement, stale previews beyond the sample, revision retention, TTL/manual refresh, inspection failure, last-good fallback and persistence. The HTTP smoke test starts the built app on a temporary localhost port, exercises the real routes and source workflow in demo mode, and removes only its temporary registry.

## Deployment checklist and deliberate limitations

Before exposing any employee data or management endpoint:

- Implement and test a durable metadata-only Firestore RegistryStore adapter and protected data cache. Local Cloud Run disk cannot be used.
- Attach the dedicated service account as the Cloud Run service identity; do not deploy a credential key or set GOOGLE_APPLICATION_CREDENTIALS on Cloud Run.
- Enforce access through reviewed network/infrastructure controls and fail-closed dashboard authentication. The existing VPS HTTPS login is owner-approved for any client IP; keep private APIs authenticated and backend publishing on loopback. A service account authenticates Sheets access, not dashboard visitors. See [User management](USER_MANAGEMENT.md).
- Enforce the read-only Sheets scope and Viewer sharing. Keep credentials, salary and finance sources excluded.
- Define retention/access rules for inspection snapshots and cache records; review backup and source-removal handling.
- Review actual attendance layouts and status policies, then validate parsers against representative non-sensitive fixtures.
- Add shared cache/concurrency controls before running multiple instances; re-review framework dependencies and deployment configuration.

No deployment is performed by this milestone. Salary/finance, BD, Development integration, Grokbot, Slack, AI/LLM calls, dashboard OAuth/login, multi-instance cache and real HR policy calculations are deliberately deferred.

Google setup references: [local ADC and impersonation](https://docs.cloud.google.com/docs/authentication/set-up-adc-local-dev-environment), [Sheets read-only scope](https://developers.google.com/workspace/sheets/api/scopes).

## Employee names marked as left

For the Employee Details source, the user-approved rule is: a fully struck-through employee name means the employee has Left. Enable **Struck-through employee names mean Left** in its mapping, inspect with the draft, preview, and publish. This is opt-in per source through nameStrikethroughMeansLeft; it is not an attendance rule and is off by default for other sources.

The server reads effective formatting and rich-text runs only from the mapped name column, within the same bounded read-only Sheets scope. A fully struck-through name overrides the employment-status column to Left. Unstruck names retain the source's explicit employment status. Partial strikethrough, mismatched name/format snapshots and unavailable formatting require review or preserve last-good records. Preview approvals include formatting, so a formatting-only change invalidates a pending preview.

Former employees retain their stable IDs and attendance history. The employee directory displays Left clearly and can be filtered by employment status; the overview separately reports the number of Left employees. Moving rows does not change the rule or employee IDs. See Google's [cell formatting and rich-text API documentation](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/cells).

## Employee profiles and adding new employees

Employee portraits appear in the directory, profile header, attendance calendar/day details, employee picker, leave/coverage tables and overview team groups. Signed-in accounts without an uploaded avatar can use a uniquely email-linked employee portrait; ambiguous email matches keep initials. Uploaded account photos retain precedence.

Admins connect Drive under **Employees → Photos & documents**. Paste the shared photo folder URL/ID, choose **Inspect & preview**, review the matches and **Save connection & matches**. An optional document folder matches CV/Performance PDF filenames from the published employee source; an optional shared PDF adds **Open latest PDF**. Individual photo/CV choices can be reviewed explicitly. No Google source files are uploaded, changed or made public.

Matching uses the exact Sheet filename (including opaque Slack filenames), then a full employee-ID/name filename for photos. It never uses first names, fuzzy matching or face recognition. Duplicate filenames and files matching several employees require review; missing pictures show initials. Only direct children of the approved folder are read, with at most 500 eligible image/PDF files. Folders and files with credential/finance names are excluded; spreadsheet contents are never accessed by this reader.

Enable Drive API in the existing Google project and share the folder/files with the existing service account as Viewer. The separate server-side `drive.readonly` scope does not change the Sheets `spreadsheets.readonly` scope. Photos are bounded to 8 MB/32 megapixels and re-encoded as 384 px WebP portraits with embedded metadata removed. A 60-second bounded process cache reduces reads; **Refresh employee photos** explicitly rechecks the folder. PDF responses are bounded to 20 MB and fetch current Drive content for each open. Protected same-origin responses use `private, no-store`; credentials and upstream access tokens never reach the browser. Admin/HR permissions and the read-only HR review gateway retain their data boundaries.

Folder IDs and explicit file choices persist in gitignored `.data/employee-media-<mode>[-namespace].json`, in the existing VPS data mount. Atomic saves and revision checks protect configuration; images/PDFs are not stored in Git or copied into releases. Vercel may read an immutable `EMPLOYEE_MEDIA_CONFIG_JSON` configuration; Cloud Run requires a durable metadata adapter before use. A code deployment never overwrites private media configuration. Existing source documents and linked CVs remain unchanged.

In People / Employees, click an employee name or **View profile** to see additional mapped personal, education and employment details. The Employee Details mapping includes 17 extra source columns: father name, contact number, degree subject, graduation year, university, CGPA, CNIC, designation, birth/joining/exit dates, permanent/current addresses, picture, performance, CV and the source's tenure value. Bank, salary, finance and credential fields remain excluded. Data stays read-only; blank source cells display a dash.

Web links exposed by Sheets as plain values, cell hyperlinks or rich-text links are clickable in the profile. Embedded pictures or Office drawing objects are not extracted by this MVP. No external image is fetched automatically just by opening the employee directory.

New employee IDs require approval:

1. Add the new employee row to the existing employee sheet with a unique full name and its normal details. No internal-ID column needs to be added to the sheet.
2. In Data Sources, choose **Review new employees** for the employee source. The app proposes stable IDs, preserves existing IDs and retired aliases, and blocks duplicate or incomplete names. This prepares a draft only.
3. Review the proposed names/IDs, click **Preview mapping**, then **Publish mapping** to approve. Refresh data if needed; the directory also refreshes published sources on its next request.
4. Future value changes use the approved mapping and ordinary refresh. New unmapped names retain the last-good directory until their IDs are approved. Renaming an existing employee requires mapping the new name to the existing ID; it must not be approved as a second person accidentally.

Additional profile columns are configured by profileFields in the published mapping. Changing or removing mapped headers requires inspection and mapping review. These settings use the same explicit preview/publication checks as the other mappings.
# Attendance text mapping

The attendance page shows active employees, daily source text/times/notes, pending blank markings and annual leave balances. Text attendance mappings configure `attendance: { mode: "text", firstRow: 28, allowances: { "stable-employee-id": { year: 2026, days: 15 } } }`. Allowances are reviewed configuration, not automatically inferred from joining dates. Current reviewed usage is LEAVE + ABSENT + 0.5 × HALF DAY/HALFDAY. Colours and arrival thresholds do not determine classifications.

Attendance reads start at the configured first row; skipped rows are padded only in memory to retain original cell coordinates. Each month discovers its own Date header and employee columns. Unmatched names appear as explicit review items and do not prevent confirmed employees from displaying. Unmatched employees show incomplete coverage rather than zero usage. Structural failures retain last-good data. Publish mappings through inspect, preview and publish before refreshing.

After changing source code, restart any running production server to load the new build, or stop it and run `npm run dev` for local development. An already running production server continues executing its previous compiled parser.



### Attendance calendar (2026-10-30)

People / Attendance has Month and Week views, individual employee/department filters, category colours, and day details. Pending is hidden by default; use the category selector to review genuine elapsed blank source cells. Future and known pre-joining blanks are excluded from Pending counts. Missing records remain missing. Times and notes are shown as written, with no inferred lateness or approval.

Leave cards and the per-employee table show leave taken, half days, absence deductions, allowances and remaining balances through today in Asia/Karachi. Coverage and blank counts are expandable. Recorded public holidays are separate, source-only dates. Balances reflect available source coverage.

`npm start` serves the last production build; editing source does not update it. Stop that process and run `npm run dev` for current source, or rebuild before using `npm start`. Do not build over a running production server's `.next` directory.


Attendance display clarification (2026-10-30): Saturday/Sunday blank cells display as Weekend for all employees. Shared bank-holiday labels recorded for Javed apply to other existing blank employee records on that date, independent of employee filtering. Explicit attendance markings and pre-joining dates take precedence. Source records remain unchanged. Clock entries after 09:30 display orange as Late; after 10:00 display red as Severely late, with the original time retained. These user-approved display rules supersede the earlier explicit-text-only time rule. Approval is still never inferred from source colours.


### Share the local app for HR review

A temporary Cloudflare Quick Tunnel can share the app while it stays on this computer. Authentication happens at Cloudflare's edge with an email one-time PIN; this is not a Google Sheets login or application OAuth integration. Only the exact emails in gitignored `.data/hr-review-config.json` are allowed. Cloudflare Quick Tunnels are temporary development/review endpoints, not production hosting.

Prerequisites: dashboard running on `127.0.0.1:3000`; official Cloudflare Windows executable at `.data/tools/cloudflared.exe` with `--allowed-mail` support (verified with 2026.10.6); private config `{"allowedEmails":["hr@example.com","owner@example.com"]}`. Do not run an unprotected tunnel directly to port 3000.

In a separate terminal, run `npm run share:hr`. It starts a loopback-only review gateway on port 3100 and an email-restricted Cloudflare tunnel to that gateway. Share the printed HTTPS URL plus `/people/attendance`. Keep the computer awake, internet connected, dashboard running, and sharing process running. Visitors enter an allowed email and its verification code. The temporary URL changes when sharing restarts. Press Ctrl+C in the sharing terminal to stop the tunnel and gateway; the dashboard stays running. Current session URL/process IDs are in gitignored `.data/hr-review-session.json`.

The review gateway serves Overview, Employees, Attendance and static assets. It rejects all write methods, Data Sources, unknown API routes and debugger/websocket routes. The dashboard API response excludes source mappings/aliases, inspections and revision history while retaining allowances, normalized business records, timestamps and cell provenance needed for review. The app hides Data Sources when the gateway marks the response as review-only. This presentation is backed by the gateway's route/method enforcement. Local administrator access on port 3000 is unchanged; no service-account key is shared. Cloudflare email authentication must remain enabled for the entire tunnel.

Verification includes gateway integration tests for blocked writes/paths, sanitized payloads, preserved attendance data, and stripped forwarded authentication headers. Public unauthenticated access must redirect to the Cloudflare login gate rather than return app data. Interactive email/PIN login should be checked by the intended reviewer; automated verification does not send login emails.


HR tunnel login troubleshooting: an expired broker assertion can produce Forbidden before a request reaches the local gateway; refreshing that POST-only login callback produces Bad Request. Start again from the original review URL in a fresh/private window and request a fresh email code. Check the host computer's clock against a reliable time source: the local tunnel validates short-lived authentication tokens. Do not weaken email authentication or permit callback routes through the app gateway to work around this. Windows Time may need administrator approval to enable/synchronize; NTP can be unavailable on the local network.
# Upwork bidder reporting

Numeric display preference: missing numeric values and unavailable rates display as `0` / `0%` throughout the Upwork views. Internal missing values, evidence/coverage counts and unscored classification are preserved; missing inputs are not inserted into averages. Standalone month/year dividers such as `Nov 26` in Jobs/ Proposal Links are excluded from application records and totals, and reset the inherited date anchor for the next month. Actual job rows with application evidence are retained even if their title resembles a month label.

The Upwork page also has **Keyword Search** and **Relevant Jobs** views. Each is registered independently as an Upwork BD source using the matching draft layout in Data Sources, then inspected, previewed, published and refreshed. Keyword Search shows enabled/disabled settings, search context, vertical, priority, latest run status/errors and latest recorded counters. Relevant Jobs shows the discovery pipeline, keyword matches, recorded fit scores, decisions, application flags and operational details. Filters and source-row details are available in both views. Exact Upwork job URL identifiers match discovered jobs to the existing application log; titles do not establish identity and pipeline records do not inflate application totals.

Keyword last-run counters are not daily totals or a historical run log, and multiple keywords can discover the same job. Blank scores/counters/outcomes remain unknown; scores are displayed from the sheet without automated rescoring or bid decisions. Source timestamps are displayed as recorded in record details. Connection references are excluded; the requested job budget and client commercial metadata are allowed, with no employee salary or finance sources. Reads are bounded to A:S for Keyword Search and A:BG for Relevant Jobs. Explicit Block Date/Block Shift headings carry down to subsequent jobs with anchor-row provenance; overnight labels remain intact. Block and Soft Hold filters preserve the recorded classifications. Essential header changes/duplicate IDs fail safely and preserve last-good data; missing optional headers remain blank. Header-only sources can be empty. No search execution, scraping, bidding, source writes or changes to enabled settings are performed.

The default **Discovery analytics** view provides Daily pulse, Weekly / WoW, Keyword lab, Soft Hold monitor, Apply outcomes, Progression, and Quality / ops using connected records only. Select a 7/14/30-day window and end date. Discovered At drives discovery calendars in PKT; Block Date is not a substitute. ISO timestamps with an offset are converted to PKT; ISO timestamps without a zone are interpreted as PKT. Invalid/ambiguous dates are excluded and counted in operational health. Weeks start Monday. This week is partial, while last week is complete. Empty calendar periods mean no recorded rows.

Live discovery timestamps also accept the sheet's explicit `M/D/YYYY h:mm[:ss] AM/PM PKT` format (for example `11/3/2026 12:19 PM PKT`). The PKT suffix and US calendar order are required for this numeric timestamp format; unlabelled numeric dates are not guessed.

Application matching prefers Job ID (including the numeric ID extracted from an Upwork job URL), then normalized job URL. Dated application volume counts Applied Jobs rows plus unmatched Relevant jobs marked Applied with a valid Applied At. An undated positive mark contributes to discovery-cohort conversion, never to a daily count. Conversion divides matched/marked positives by the discovery cohort; missing application evidence stays unknown, and a cohort with no evidence has no conversion rate. Multiple applications to one job remain application rows but count that discovered job once for conversion. Source/keyword attribution can overlap. Notification shares refer to selected discovery cohorts. Scores, score bands and component/outcome averages use recorded values only; no qualifying decisions are inferred. Budget bands separate currencies and job types. Bid averages accept only plain numeric values and display recorded units; inspect source details before interpreting mixed monetary units. Draft/submitted proposal comparison remains a hook until source columns exist.

For local production mode, run `npm run build` in this repository and then `npm run start`. Start requires a completed `.next/BUILD_ID` here; a build in an isolated verification folder does not prepare the main project. For development, use `npm run dev`.

Open `/bd/upwork` locally for the application log, job links and source-row details; bidder/profile filters; daily, Monday-based weekly and monthly activity; period changes; our recorded views, messages, interviews, calls and hires; separate Connects and Boosted Connects; and targeting comparisons. Applications & performance includes only applications submitted on or after **October 1, 2026**, the owner-confirmed start of consistent tracking. Clearing filters never restores older rows, and undated records remain in source management for review rather than inflating this reporting period. This is a display/reporting boundary: source Sheets, the full saved snapshot, proposal drafts and version history are not deleted. Apply Jobs initially filters new opportunities to the last 24 hours. All views share the saved snapshot described above. Source Sheets are not re-read on tab navigation. Proposal execution status remains separately refreshed so an active draft can finish without reloading Sheets. No unattended schedule or external report delivery is configured.

Applied Jobs uses recognizable headings and date anchors rather than fixed data rows, including the leading-space `  Applied Date` header. The user confirmed 2026 for dates without a year. Both `Tue, Dec 1` and `1 Dec` are accepted. A complete named Day value can resolve an ambiguous numeric anchor such as `12/1/2026`; a bare ambiguous number without corroborating evidence remains unresolved. Operational reads are bounded to **A:AV**, including the new `status` column while excluding the trailing duplicate Profile/Expertise columns. The listing's Job status (for example Active or Hired) is displayed and filtered separately from our recorded Result and our outcome flags; it never implies that we won. Mapping changes require inspection, preview and local publication. Source spreadsheets remain read-only.

Owner clarification (2026-12-03): Viewed, Started Interviews, Messaged, Client Response Time, Call and the Hired column beside Call are **our application outcomes**, not client-wide candidate activity. Explicit Yes/No markings take priority; a missing message/interview/hire marking may fall back to the corresponding recorded result or dated outcome. A hire does not synthesize a view, message, interview or call. Client-wide current Interviewing, Interviews and Last Viewed values remain source details, not our conversion counts. Calls and response-time coverage appear in performance alongside the other outcomes. Average/median response time use only explicit durations such as `After 30 minutes` or `3 days`; clock times, dates, ranges and ambiguous notes remain visible without a guessed duration or invented message flag.

Missing bidder, connects and outcome markings remain unknown. Rates represent recorded positive outcomes divided by all selected opportunities, including invitations unless filtered to Proposal. They are incomplete when outcomes are missing. Empty periods mean no logged rows, not independently verified inactivity. Partial periods are labelled. Historical cohorts show current outcomes; there is no historical outcome snapshot or reconstructed transition date. No monetary/ROI calculations are included. The HR review tunnel excludes Upwork data and routes.

# Vercel live deployment

The hosted deployment reads live Google Sheets using server-only `GOOGLE_SERVICE_ACCOUNT_JSON` credentials and the existing read-only Sheets scope. Never upload `key/`, `.env.local`, or `.data/` as source. `.vercelignore` excludes these even for CLI uploads. Keep Vercel Authentication on all deployments while configuring app accounts. Once production login and unauthenticated API denial have been verified, use Standard Protection to allow production visitors to use dashboard accounts while keeping preview deployments protected.

Dashboard access uses approved email/password accounts, without Google OAuth, public registration, or a Vercel account requirement. On Vercel, run `node scripts/configure-accounts.mjs email1@example.com email2@example.com --publish` to generate individual random passwords and publish only scrypt hashes and a session signing secret as sensitive production variables. The gitignored `.data/dashboard-accounts.json` contains the legacy owner handoff credentials: share each password privately with its account holder. This script reuses the existing file on rerun. Vercel bootstrap accounts remain read-only: rotating their salt/hash or removing an entry requires republishing and redeploying. Rotate the session secret to invalidate all sessions. No email delivery or MFA is configured.

On the persistent VPS, use **Users** for account creation, roles, disable/delete and password resets, and **Account** for your own name, password and photo. Managed temporary passwords are returned once, stored only as hashes and expire after 72 hours; users must replace them with a 12–128-character password before accessing their workspace. After the first mutation, the private `.data/dashboard-users[-REGISTRY_NAMESPACE].json` is authoritative; republishing environment hashes does not overwrite it. Invalid explicit bootstrap configuration still disables authentication. See [User management](USER_MANAGEMENT.md) for exact persistence, last-ready-admin safeguards, private photo storage and recovery limitations.

Set `DASHBOARD_USERS_JSON` to an array of `{email,salt,hash}` entries (lowercase emails, 16-byte hex salts, 64-byte hex scrypt hashes; optional `name` and `role`, default Admin) and `DASHBOARD_SESSION_SECRET` to a random secret of at least 32 characters. The browser receives only an HttpOnly, SameSite=Strict, Secure production session cookie expiring after eight hours. Middleware protects pages and the API also verifies sessions independently. Production fails closed when valid account configuration is unavailable. Local development has a personal Admin context on loopback without requiring sign-in; sign in explicitly to use a personal account. Local production builds require accounts and accept the exact loopback origin used in the browser. The login endpoint has bounded per-instance account throttling (five attempts per 15 minutes); it is not a distributed limiter. Configure infrastructure rate limiting for `/api/auth/login` for shared production deployments. Never disable preview protection or deploy production account secrets to previews.

Set `DATA_MODE=GOOGLE`, `DASHBOARD_ORIGIN` to the exact HTTPS production origin, and `SOURCE_REGISTRY_JSON` to a registry containing only approved source IDs, spreadsheet/tab IDs, display names, parser, mapping versions, mappings and empty revision arrays. Store the credential and registry variables as sensitive environment values. Do not include parsed records, inspection previews, timestamps or error snapshots. Configuration is durable as a deployment environment snapshot; the hosted source-management page permits refresh only. Review and preview mapping changes locally, publish there, then replace the hosted registry variable and redeploy. The local mapping revision history remains local.

For local bootstrap/sign-in, an existing `.data/dashboard-accounts.json` generated by the account setup script is used automatically when `DASHBOARD_USERS_JSON` is unset or blank. There is no need to copy its credentials into `.env.local`. Legacy plaintext handoff passwords are never returned to the browser or imported into managed state. Explicit nonblank environment account configuration takes precedence, including an empty account array that disables login, and Vercel never uses this local fallback. If no local bootstrap file exists, create it with `node scripts/configure-accounts.mjs owner@example.com` and keep the file private and gitignored. Once a managed user file exists on a writable runtime, it supplies the current users and hashes; the bootstrap configuration still must remain valid.

To repair malformed local authentication environment settings, run `node scripts/configure-accounts.mjs --local`. This reuses the existing handoff accounts, writes properly quoted password hashes and the signing secret into `.env.local`, preserves other environment settings, and does not change passwords or publish to Vercel. Next.js development mode reloads the environment file; restart a local production server after running the command.

Hosted parsed records and last-good data live only in process memory, with daily dashboard sync and serialized updates. A cold start or new instance needs Sheets again; if Sheets is unavailable then, that instance cannot recover the previous instance's last-good data. No shared or persistent business-data cache is provided on Vercel. Firestore-backed editable metadata and a protected shared cache remain future work. Each configured source is read only from its approved operational tab; credential, salary and finance tabs remain excluded. Alternate deployment hosts are intentionally rejected by the API until the configured origin is changed.

# Local CLI chat

The `/chat` workspace is local-only. It does not call `api.openai.com` or `api.anthropic.com`, handle OAuth tokens, or deploy to Vercel. The backend starts the locally installed Claude Code and OpenAI Codex CLIs, which own their existing login sessions. Conversation history is stored in `.data/chat.sqlite`; each conversation gets an empty directory under `workspaces/`.

Install and authenticate the CLIs in the same terminal environment used to run this app:

```bash
claude --version
claude login
codex --version
codex login
```

Then run:

```bash
npm install
npm run dev
```

Open `http://127.0.0.1:3000/chat`. The dashboard keeps its existing Vercel MCP/routine integration; the CLI chat route returns disabled whenever `VERCEL=1`.

The app invokes Claude with `claude -p ... --output-format stream-json --verbose --permission-mode plan` and, by default, `--tools ""`. It invokes Codex with `codex exec --json --sandbox read-only ...`. If a locally installed CLI has different flags, run `claude --help` or `codex exec --help`, then set `CLAUDE_BIN`, `CODEX_BIN`, or adjust the command builder in `lib/local-cli.ts` before using it. The status panel reports missing binaries, login failures, usage limits, and process crashes.

Codex job writing (initial proposals, revisions, client replies and follow-ups) explicitly uses `gpt-6.2-sol` with `--config 'model_reasoning_effort="ultra"'`, including resumed sessions. This model/effort pair is supported by the pinned VPS CLI and was verified against its authenticated model catalog. Ultra can take longer and use more subscription allowance; it does not guarantee a better draft. General chat continues to use the CLI's own model and reasoning settings. Claude keeps its existing command.

## Apply Jobs: job-to-proposal workflow

Open `/bd/upwork?view=apply`. This workspace is separate from analytics and Integrations.

1. Choose ZAIN or HASSAN, then inspect an opportunity's budget, hiring rate, total spend, competition, fit and original Sheet fields. The default window is the last 24 hours; widen it without changing the Sheet.
2. Click **Create proposal** once. Locally this prepares the job brief and immediately runs the selected authenticated CLI. Select up to 25 jobs to draft a batch. On Vercel it prepares a routine for the existing MCP client; the dashboard cannot initiate a ChatGPT subscription conversation remotely.
3. Use **Drafting & issues** for waiting, drafting and failed jobs. Local status is checked against the actual writer: **Not started** means the brief is saved but no process is working on it; **Drafting** means a live writer; **Interrupted** means a saved running state no longer has a writer (for example after a server restart). The job shows its attempt count and last-attempt time. Use **Start drafting** / **Retry this job**, or **Cancel waiting job**. Completed drafts are retained. **Stop drafting** terminates the active local writer and stops remaining jobs in that batch. The default per-job timeout is 900 seconds (`PROPOSAL_RUN_TIMEOUT_MS`, maximum 900 seconds); the VPS Compose configuration also sets this deadline so an older runtime value cannot cut Ultra runs off after three minutes. Local environment overrides can still shorten the deadline.
4. Open **Proposals**, or **View proposal** on the job itself. Cover letter, screening answers, research notes and attachments belong to that exact job and selected profile—not the first result in a batch. Saved jobs stay visible after leaving the discovery window or disappearing from a Sheet.
5. Edit and **Save draft**, then **Mark reviewed** when ready. Navigation warns before discarding unsaved edits. Copy sends only the cover letter to the clipboard; download includes the review package. Attachments are scoped by routine/job, maximum 10 MB each. Review never submits to Upwork or spends Connects.

Approved repository rules, voice, discovery format, screening instructions and portfolio references seed the dashboard's private Writing settings once. Future CLI generations use the saved profile/stage settings and enabled skills. Deterministic retrieval selects up to two automatic suggestions or one–three explicitly selected catalog projects, with an 80,000-character evidence bound; old proposals and internal initiative notes are excluded. CLI OAuth credentials are never extracted or read by the app. The CLIs retain authentication. Restricted runs do not browse Upwork or other websites, so missing listing text, screening questions and external research remain pending verification. ZAIN must not inherit Hassan's personal credentials or claims.

Local proposal files live under `proposal-knowledge/proposals/` (or `PROPOSAL_KNOWLEDGE_DIR/proposals/`). Vercel continues using Blob. Merely having a Blob token in a local environment does not redirect local drafts to production. **Import hosted drafts** explicitly copies earlier hosted routines and attachments into local storage, never overwriting an existing local routine or changing hosted originals. A 403 on import means the hosted store denied reading; local drafting remains available. Resolve the store/token access before importing again. Back up local proposal files; they are not synchronized to Vercel automatically.

The compatibility proposal endpoint prepares the same job-bound routine; it no longer calls a model API. Normal analytics and Sheet refreshes never invoke AI. Source Sheets remain read-only, and there is no automatic Upwork submission or message fetching in this milestone.

Status refresh is observational, not a prerequisite for starting the CLI. A refresh HTTP 500 cannot prevent a prepared job from starting. If the run request itself fails, the dashboard reconciles unfinished jobs only when no local writer is active; it never automatically retries a possibly active generation. Local writer ownership and metadata locks are shared across route modules and development reloads within one Node process. They are not distributed locks: local CLI execution must remain single-process, not a multi-replica service. Vercel's MCP queue is unchanged and is not classified as an interrupted local writer.

Run `npm run lint`, `npm run typecheck`, and `npm test`. The test script discovers every `tests/*.test.ts` and `tests/*.test.mjs`, including proposal isolation, retry, cancellation, legacy parsing, knowledge selection, and MCP writer guards. The localhost gateway test requires permission to bind a temporary loopback port.

## Private VPS with subscription CLIs

The complete existing app can run in one isolated container on a durable, access-protected VPS; it does not require a separate backend. See the [VPS deployment guide](deploy/vps/README.md) for runtime-only secrets, persistent volumes, the single-process restriction, restricted HTTPS ingress, official CLI sign-in and smoke checks. Production chat requires dashboard login and production MCP no longer inherits the anonymous development fallback. Keep Vercel's existing MCP deployment unchanged. Do not expose the app publicly or copy CLI authentication from another machine.
