# UI/UX review — December 2026

This milestone aligns the dashboard with the internal CRM's restrained light surfaces, navy text, teal accents and focused login. It uses the existing approved logo; it adds no external font service or asset dependency.

## Review the workflow

1. Open Upwork BD → Apply Jobs. Search, change the discovery window and sort, then open a job.
2. **Job brief** puts budget, hire rate, client spend and fit first. Available source fields remain accessible; blank field groups no longer fill the page.
3. **AI setup** holds the complete listing, screening questions, owner instructions, input preview and project selection. Save before generating. A missing listing routes here before an AI request or queue is started.
4. **Proposal** is the focused cover-letter editor, with word count, copy/download, Save draft and Mark reviewed. **Answers** and **Notes & files** keep other material out of client-facing copy.
5. **AI & versions** holds revision chat, client-message drafts, evidence, draft checks, prompt snapshots and restore controls. Refine with AI links directly to it. Evidence/checks are collapsed initially.
6. On a narrow screen, opening a job moves focus and scroll position to its workspace; Back to jobs returns both to the list. The mobile menu exposes the same navigation. Upwork navigation stays on one locally scrollable row rather than pushing jobs below several wrapped rows. The full page should not scroll horizontally; wide data tables and job tabs scroll within their own areas. Writer selection uses a readable mobile-size control beneath the profile selector.

The shared sidebar, source timestamp disclosure, typography, focus treatment, controls and panels apply to Overview, People, Data Sources, Integrations and AI chat. Chat now keeps the dashboard navigation and places CLI status below its two-column workspace rather than squeezing the conversation between two sidebars. Deep-linked Upwork views show an opening state while resolving the URL instead of flashing the default analytics view and empty metrics.

## Safety and verification

- Existing job/profile identity, unsaved-edit protection, input preflight, version restore, review state, authentication and read-only source behavior are retained.
- No real proposal generation, submission, client messaging, source edit or CLI sign-in is required for this visual verification.
- Lint, TypeScript and the complete regression suite cover the implementation; workspace tests additionally cover new/legacy deep links, invalid pane fallback and draft-required sections.
- Browser checks cover focused editor visibility, setup/conversation separation, unsaved profile-switch cancellation, password reveal, mobile navigation and list/detail behavior. Production delivery still requires the exact Git revision, health and authenticated smoke checks described in the [deployment guide](../DEPLOYMENT_WORKFLOW.md).

## Changed source groups

- Foundation: [global styles](../app/globals.css), [shared button](../components/ui/button.tsx).
- Navigation: [dashboard](../components/dashboard.tsx), [shell styles](../components/dashboard.module.css), [chat](../components/chat-workspace.tsx), [chat route](../app/chat/page.tsx), [integrations](../components/integrations.tsx).
- Login: [sign-in styling](../app/login/login.module.css); the authentication handler is unchanged.
- Upwork: [workspace](../components/apply-jobs.tsx), [workspace styling](../components/apply-jobs.module.css), [stable view definitions](../lib/apply-workspace.ts), [input](../components/proposal-input.tsx), [input styling](../components/proposal-input.module.css), [studio](../components/proposal-studio.tsx), [studio styling](../components/proposal-studio.module.css), [project styling](../components/project-picker.module.css), [writing settings styling](../components/writing-settings.module.css), [validation guidance](../lib/proposal-intake.ts).
- Regression: [workspace tests](../tests/apply-workspace.test.ts).
