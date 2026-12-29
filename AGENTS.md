# Project agent memory

Keep principles, rules no check enforces, and pointers here; feature behavior lives in code and `docs/`.

## What this project is

Infinitary is an Electron desktop app with iPhone, iPad and Android companions: a first mate and crew run on the person’s own computer and model subscriptions.
No Infinitary account is needed, and the person’s work never passes through us readable, except a shared link’s preview they saw before sending it (`docs/phone-push.md`, `docs/sharing.md`, `docs/card-links.md`).
Vision and interaction: `.claude/skills/infinitary-design/readme.md`.

## Principles (captain; the record is `docs/principles.md`)

- **Hide the machinery.** Expose as few concepts as possible beyond the first mate and settings.
- **Subscriptions run through Pi**; Claude, Antigravity and Cursor (through Grok Build, crew only) are the three exceptions (`docs/principles.md`, `docs/antigravity-client.md`).
- **Phone-only features need the captain’s prior approval; phone accessibility work waits for the captain’s ask** (`docs/principles.md`).
- **Phone changes edit both apps together**, or the story names which needs no edit and why (`docs/principles.md`).
- **Change the center crew animation together on desktop, iOS and Android** (`docs/principles.md`).
- **Every feature works from the keyboard** (`docs/keyboard.md`, "A new feature").
- **Reuse the primitives you already have**: read `primitives/README.md` before adding behavior.
- **Put ambiguous judgments in agent instructions.** Code is for closed, typed facts and never parses what a person meant.
- **Build the agent's reach, never its verdicts.** Hard-code only held typed facts, effect consent and physical limits; refusals say what passes (`docs/delivery-rigor.md`, `docs/agents-reach.md`).
- **A test runs on the Mac only when it needs a Mac.**
- **Integrations reach every surface the same way** (`docs/integrations.md`).
- **Cover every setup or name the reason for excluding it; write rules about what every computer keeps once** (`docs/principles.md`, `docs/helper.md`, "A new feature").
- **Assume nobody visits the first mate's computer**: give the captain full control from another computer's Infinitary window (`docs/principles.md`, 2026-12-20).
- **Only a click updates the home first; other computers and apps only catch up** (`docs/principles.md`).
- **The captain decides and grants permission; the fleet does the work, every mechanical step included** (`docs/principles.md`, `docs/required-actions.md`).

## Rules no check will stop you from breaking

- **Antigravity.** Follow the [harness rule](docs/antigravity-client.md#googles-terms) when changing anything that may affect Antigravity.
- **Signing.** Never package with release `electron-builder.yml`; leave `pnpm dev`, `pnpm codesign:local` and `pnpm package:mac` to the person (`docs/local-code-signing.md`, "In a crewmate's working copy").
- **Sign-ins.** No real Claude sign-in or home folders in tests or probes; use `tests/e2e/launch.ts` (`docs/e2e-contracts.md`, `docs/claude-client.md`) and follow the [lab-copy safeguards](docs/testing.md#copying-a-real-record-for-a-lab-run).
- **Tests.** Get the captain’s approval before weakening, skipping or deleting existing tests; never run the full journey suite locally, call an edited test a flake or crash an app on purpose on a Mac someone uses (`docs/testing.md`, "A crash on purpose").
- **Pictures.** Photograph changed views before the first edit and after; show old and new rule wording side by side (`docs/testing.md`, "Capturing pictures of a change").
- **Architecture.** Escalate contradictions with recorded decisions as `needs-decision` (`docs/architecture.md` §14).
- **Vision.** Align with `STRATEGY.md`; edit it only on the captain’s deliberate ask or approval.
- **Served text.** Served text and automatic host behavior speak for every project, never this repository’s setup (`docs/orchestrator-contract.md`, "What the served text may name").
- **Seams.** Every child process gets its environment from `hostEnv()`, every `ModelRuntime` comes from `src/core/pi/modelRuntime.ts` and every model session from a `SessionFactory`. Never spawn a path inside app.asar; never read `~/.pi`.
- **Saved sessions and failures.** Nothing prunes a session (`docs/task-retention.md`). A provider-failed turn stays a `turn_failed` event, and `src/shared/authFailure.ts` alone classifies sign-in failures (`docs/firstmate-runaway-hardening.md`).
- **Test rows.** Seed task rows through `seedTask`, never raw SQL (`docs/e2e-contracts.md`); a migration test that reverses a column a published view reads drops the views first (`docs/ui-plugins.md`).
- **One owner.** Find the store’s sole writer before writing (`primitives/`, `docs/architecture.md`). When fixing one reader to match another, move the rule into one owner every reader calls and check that all readers agree (`docs/principles.md`, line 80).
- **Docs.** Describe current behavior in present tense; keep records of work out of commits (`docs/README.md`).

## Every change

1. Use `infinitary-design` tokens and extend the skill before inventing rules.
2. Put every user-facing word in the catalog in all languages, following the vocabulary (`docs/i18n.md`, "Translating"). Text served to a model stays English.
3. Add a release note for visible work or a reasoned exclusion for internal work in `release-notes/changes/`; follow the docs-site coverage rules (`docs/release-notes.md`, "The ledger").
4. Use the generator, never hand-edit generated files (`docs/testing.md`).
5. A push's proof is its branch check's code checks on GitHub (`Branch push · Code checks (Linux)`), never a local run; run `pnpm check:quick` before each push except a conflict repair on a batch or practice version (`docs/testing.md`, "A conflict repair's gate").
6. An edited test file needs three passing runs with no retries: unit files in the branch check (locally only those `pnpm test:repeats` names), journeys and phone parts as `docs/testing.md`, "What a task branch requests", says, once at the final version.
   A conflict repair, such as a rebuild the batch line asks for, takes its own gate instead: before running anything, read `docs/testing.md`, "A conflict repair's gate", and run only what it names.
7. This project merges in batches: a change is a task's pushed branch with no pull request of its own (`docs/testing.md`, "The swept batch").
8. Commit subjects are `type(scope): summary` (`CONTRIBUTING.md`). Final reports carry Intent, What changed, Verified, Risk, Not done (`docs/delivery-rigor.md`).
9. Label each piece on plans, merge cards and reports: repo rule (our repositories only) or app change (all users).
   For outside issues or pull requests, lead those with the outside request; a fix's squash message carries `Outside-issue: #N` (`docs/outside-intake.md`, "The outside request first").

## Where the ground truth lives

Find subsystem owners in `docs/README.md` and reusable contracts in `primitives/README.md`.

| Topic | Read first |
| --- | --- |
| Tests, CI, what a branch requests | `docs/testing.md`, `docs/test-cohorts.md` |
| A journey or its stand-ins | `docs/e2e-contracts.md`; `docs/testing.md`, "A journey's own scenarios" |
| Delivery, rigor, holds, named limits | `docs/delivery-rigor.md`, `docs/agents-reach.md` |
| Layout, fences, sharp edges already paid for | `docs/architecture.md` |
| An IPC channel or a core shape | `docs/contract.md`, `src/shared/contract-changes/README.md` |
| What the first mate or a crewmate is told | `docs/orchestrator-contract.md`, `src/core/prompts/contract-revisions/README.md` |
| The prompt, the first mate agent, card lint, whose-turn sort, routing, `src/renderer/src/cards/` | `docs/replay-harness.md` (run the replay gate before pushing) |
| Accounts, sign-ins, quota, the Claude client | `docs/quota.md`, `docs/claude-client.md`, `docs/architecture.md` §16 |
| Where the project lives, pull requests, batches | `docs/forge.md` |
| A release, an alpha, signing, packaging | `docs/alpha.md`, `docs/local-code-signing.md`, `tests/release-contract.test.ts` |
| A failing main or a held batch | `docs/testing.md`, "A main repair's priority label" and "A held batch's repair" |
| The iPhone, iPad and Android apps | `docs/ios.md`, `docs/android.md` |
| Saved data and where state lives | `docs/saved-data-compatibility.md` |
| The license and outside contributions | `LICENSE`, `NOTICE`, `CONTRIBUTING.md`, `docs/sharing.md` |

## Maintaining this file

Keep only the captain’s principles, pointers to ground truth and rules whose violation costs something before a check or page can help.
Feature behavior and CI details belong in code, owner pages and check messages.
Say each rule once in one sentence; replace before adding.
Trim past 1,200 words; `pnpm check` refuses past 1,500 (`docs/testing.md`, "The size check on AGENTS.md").
