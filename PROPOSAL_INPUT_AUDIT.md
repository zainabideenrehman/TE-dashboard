# Proposal input corrections and review guide

The prior writer used Markdown rules and selected project excerpts, but real saved briefs often contained only titles, skills and discovery/client metrics. The source parser omitted description/question columns, and the restricted CLI could not open the job URL. Word ceilings of 250/100 and imported stock-template instructions further limited substance. Removing all writing instructions would not solve missing job input.

## Corrections

- The parser retains `Job Description`, `Description` and `Screening Questions` if the source Sheet contains them. It never writes the Sheet.
- **Full listing & AI input** accepts the whole pasted job page, verified screening questions and owner context. Overrides persist privately by exact job/profile, with conflict-safe saves.
- Missing full descriptions prevent CLI generation. A URL/title is not treated as listing access.
- **Preview initial AI input** makes no AI call and shows the assembled input, actual included skill names, external projects, readable case-document counts, warnings and word ceiling. The saved version's exact prompt remains the authoritative record of its run.
- Bundled portfolio studies/index are removed from the active writing configuration and retrieval path. Previous settings are archived; existing drafts are untouched. External Sheet/Drive evidence is the only project-proof source. Custom skills remain editable.
- Fresh word ceilings are 350 standard / 250 small fixed-budget. Untouched original 250/100 defaults are upgraded once; custom saved settings are preserved. Limits are ceilings, not targets. Current instructions override legacy stock templates and require addressing actual job requirements with supported proof.
- Changing the canonical listing starts a clean CLI context rather than resuming stale assumptions. Ordinary revisions can continue the same job's current session. Saved drafts, conversation and version history remain intact.

## Owner flow

1. Choose the job/profile. Paste the full page and exact questions, then Save full listing.
2. Choose 1–3 supported external projects, or inspect automatic suggestions.
3. Preview the initial input and resolve missing descriptions or evidence warnings.
4. Create the proposal. Review requirements, identity, public proof links, commercial terms and separate answers/notes.
5. Save edits and use the job conversation for precise feedback. Inspect actual prompt snapshots in version history.

Edit general voice, stage prompts, profile facts, enabled skills and word ceilings in **Writing settings**. Maintain case-study facts/links in the external catalog, not a duplicated portfolio inside the skills library.

The restricted CLI still cannot read Upwork listings/profiles, inherit browser context or submit anything. If questions are not known, mark them unverified; never invent them. YouTube links are not video transcription. Model phrasing/quality can vary; deterministic input capture and tests are not a guarantee of identical AI answers.

## Verification and files

Regression coverage includes real-field parsing, blocked metadata-only generation, no-AI preview, full-page preservation through repeated revisions, provider session continuity/reset, job/profile isolation, settings migration and existing proposal/conversation safeguards. The opt-in [live quality check](scripts/proposal-quality-smoke.mjs) creates one explicitly synthetic job, draft and revision using approved external catalog evidence; it never writes source Sheets or submits to Upwork.

Printable four-page guide with flow diagram: [HTML source](docs/proposal-writing-flow.html). The exported PDF is delivered separately with the completed milestone. Main implementation: [intake validation](lib/proposal-intake.ts), [private intake store](lib/proposal-intake-store.ts), [context API](app/api/integrations/proposal-context/route.ts), [job input UI](components/proposal-input.tsx), [writer](lib/proposal-writer.ts), [external-only evidence](lib/project-proposal-knowledge.ts), [writing settings](lib/writing-settings.ts), [source parser](lib/upwork-knowledge.ts), and [regression tests](tests/writing-workspace.test.ts).
