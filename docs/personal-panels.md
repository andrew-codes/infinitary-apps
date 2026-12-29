# Writing panels: the library, the skills, the lint, the build loop, the switch, and panels for others

Steps 3, 4 and 5 of the talk-to-personalize plan (captain-approved 2026-09-18; the plan is `infinitary-ui-plugin-system-reconcile-state-9e/ report.md`, sections 5.3, 5.5, 6 and 7).
Step 3's subject is **coherence by construction**: a panel the captain asks for is built from the app's own components, guided by the app's own design skill, and checked by a lint that names the token it should have used.
Step 4 is the build loop that produces one; Step 5 is the switch that takes them all back.

The RUNTIME is Step 2's and is documented in `docs/ui-plugins.md` ("Personal extensions"): the workspace, the compiler and its import allowlist, the frame every panel draws in, the host modules, the store, server actions, background tasks, presence and mounting.
This document is the authoring half - and, since the one plugin vehicle (the captain's locked plan of 2026-09-24, Phase A), the guide for anyone writing a panel for someone ELSE to add: "Panels for others", at the end, is what differs, and everything before it applies unchanged.

## The library is the panel library

`@infinitary/ui` is `src/renderer/src/design/index.ts`, built into the frame lib every panel loads (`scripts/frame-lib.ts`).
Firstmate 3000's names for the two modules, `@firstmate/ui` and `@firstmate/contracts`, are the same modules to the compiler (`ownHostModule`, `src/shared/codeNames.ts`), and `infinitary-env.d.ts` declares the contracts under both, so a panel written before the rename compiles and type-checks here.
The workspace's types file was `firstmate-env.d.ts` before the rename; the next seed removes it (`RETIRED_MANAGED_FILES`), since the two side by side would declare every type twice.
There is no second list to keep: **a component is available to a personal panel when it is exported from that barrel**, and nothing else moves.

Step 3 added the five looks that existed only inside the built-in frames, so a panel can build a list that reads exactly like the app's own (`src/renderer/src/design/panel/`):

| Component | What it is |
|---|---|
| `Row` | A status dot, a title, one trailing datum in mono; `word`, `depth`, `selected`, an optional click; `mark` puts a task's `TaskStatusMark` in the dot's place, centered on the dot's column |
| `FeedLine` | An event line: a dot in its kind's color, the text cut to one line, and its age in mono at the right, whole on one line |
| `MicroLabel` | The uppercase tracked label that names a region, with an optional mono count |
| `Empty` | One quiet line where a list would be |
| `Disclosure` | A region that shows only its count until it is clicked |

Their spec is the design skill's `components/panel/Panel.prompt.md`, beside the `NowPanel` and `ActivityFeed` specs they were extracted from; the skill is the rule, the components are the implementation.

FI3-1014 piece 6 added what a panel that draws tasks draws them with, so its rows read as the app's own Tasks panel and task board:

| Export | What it is |
|---|---|
| `TaskStatusMark` | The task's status mark, one shape at every size, from a reading |
| `taskStatusOf`, `taskStatusLabel` | A task's reading (`mark`, `word`, `reason`) and its words, from the task's fields |
| `waitRecordedTime` | When a started task's wait was recorded, in the person's local time |
| `NOW_GROUPS`, `NOW_GROUP_LABELS`, `nowGroupOf`, `nowGroupsOf` | The shared grouping the Tasks panel and the board name their lanes by: a task's own group, or the panel's, which keeps a working parent's live tree together |
| `focusWithRing` | Focus an element with the keyboard's ring, as the app's lists do |
| `useInPlaceReveal` | The drift a group's rows open with |
| `foldForSearch` | A task's key or title folded the way the app's own search folds it |
| `feedRelativeAge` | A feed line's age in the Activity panel's words, in the app's language (`3m`, `3 Min.`): draw it, and compare times, never its words |
| `DROP_WORDS.task` (current language), `DROP_TASK_LABEL` (English), `dropConfirmLead`, `dropPartsRefusal`, `dropReviewKeys`, `dropUnderwayLine`, `dropWaitingLine` | Drop task's question, in the task record's own sentences |
| `PanelExpandChevron` | The chevron a group or a strip opens with |

### Fields that send

A panel's frame is sandboxed with scripts alone (`FRAME_SANDBOX`), so a form's submit never fires there, and a raw `<textarea>` has no send key.
The library's fields send from the keyboard instead (the outside request #429): the panel passes what it sends as `onSend`.

| Field | Sends on | Enter |
|---|---|---|
| `Input` | Enter, ⌘Enter or Ctrl+Enter | Sends |
| `TextArea` | ⌘Enter or Ctrl+Enter | Adds a line |

⌘Enter and Ctrl+Enter send on every system, as they do from the message box.
Neither field sends on an input method's Enter, which confirms its candidate, or on a held key's repeats, which the field keeps (`sendKeyAction`, `src/renderer/src/design/core/fieldKeys.ts`).
A key the field's own `onKeyDown` prevented sends nothing, and a field with no `onSend` keeps every key as before.
`TextArea` is `Input`'s look in many lines; a card a panel opens uses the same fields.
`fieldKeys.test.ts` checks Enter and two other keys under every combination of the four modifiers, composition and repeat in both fields, and `tests/browser/library-field-send.test.tsx` presses them in Chromium.

The app's own Tasks and Activity panels are folders built on exactly this library and API (`src/panels/now/`, `src/panels/activity/`; `docs/ui-plugins.md`, "The app's own panels are ordinary folders"), so either is a working example of a panel that lists tasks or lines.

A panel may bring a stylesheet of its own: `import styles from "./board.css"` reads the file as text (the compiler's `board.css.mjs`), which the panel puts in a `<style>`; the lint reads it like any panel file, so a raw color in it is named with its token.
The workspace's `infinitary-env.d.ts` types such an import as a string.

## The skills

`resources/personal-workspace/skills/` holds the authoring skills.
`src/core/personal/workspaceSkills.ts` seeds them into the workspace's `.claude/skills/` together with **the app's own design skill**, copied whole from the self-source tree - the crewmate personalizing the app follows the same rules as the crewmate building it.
It is called from Step 2's `seedPersonalWorkspace`, so a heal rides the same commit as the managed files.

| Skill | What it teaches |
|---|---|
| `personal-panel` | The one copy of a panel's shape, imports, store, actions, cards and presence, plus what a panel is (its title is host chrome), the library, tokens only and why, one accent per panel, sentence case, mono for data, no emoji, the shapes that stay calm, where a panel's data comes from, the checks before every report (lint, place, capture), what is refused, fixing forward |
| `github-prs` | the app's own `forge.changes` read (the captain's open proposed changes, read with the captain's in-app sign-in), the checks as one status dot, the honest empty and not-signed-in states |
| `quota` | `QuotaMicroMeter` and the honesty rules (unknown is never zero, stale says its age, only a proven sign-out says "sign in again", a no-window read renders what happened) |
| `tasks-and-feed` | The row tones and the feed line, and not rebuilding the panels the app already ships |
| `usage` | The crew's tokens through the read-only `sql` view `v_usage_v1`, and the honesty rules a number must keep; its fixture is `token-watch` |
| `clock-timer-scratchpad` | The three small panels: derived state, the store (a deadline, never a countdown), calm motion |

The seed is **exact**: every boot makes the managed skill directories match their source, restoring what was deleted and removing what was added, so the rules cannot be quietly rewritten from inside.
The extensions themselves are never touched.
The captain's panel instructions are not files here: each is a standing direction scoped to the personal workspace, served to every crewmate there, once per conversation and again after a change (`primitives/standing-directions.md`).

**One home, twice enforced.**
`src/core/personal/skillText.test.ts` pins that no persona prompt and no card contract repeats a sentence of an authoring skill, AND that the skills and the workspace's own `AGENTS.md` do not repeat each other: the personal-panel skill owns a panel's mechanics and its look, and `AGENTS.md` keeps the common workspace rules and points there.
A rule written in both would drift in one.

The Lessons runbook supplies the lesson skill and its tested card parts through the third skill root, not the workspace seeder (`docs/runbooks.md`).

### The app's own data: the reads a panel declares

The plan has a personal panel read the app's own data (the task board, the feed, quota) through the read catalog (captain decision Q3).
Step 4 serves it: `manifest.json` `reads` names any of `quota.snapshot`, `tasks.board`, `feed.recent` and - since git integration PR 1.2 - `forge.changes`, the captain's open proposed changes read with the captain's in-app sign-in (`PANEL_READ_NAMES`, `src/shared/personal/manifest.ts`), the core carries the declaration on the snapshot, and `PersonalPanelBody` hands the panel a `reads` prop (`bindReads`) whose `subscribe` rides the same read executor the built-in frames use - coalesced, pushed on change - for exactly the declared names: an undeclared name, or a catalog entry the panel contract does not list, throws, so the declaration is the grant and nothing else in the catalog (Observe, repos, cards) reaches a panel.
In every build `reads` may name `knowledge.collections`, `knowledge.graph`, `knowledge.concepts`, `knowledge.findings`, `knowledge.entry`, `knowledge.directions` and `knowledge.direction` (`docs/knowledge.md`, "The browser"), which take arguments as `tasks.detail` does.
The value types a panel sees are the structural `PanelQuotaSnapshot`, `PanelTaskBoard` and `PanelFeedLine` in `src/shared/personal/contracts.ts` (so `infinitary-env.d.ts` stays self-contained), and `contracts.test.ts` pins that the wire schemas are assignable to them.
Assignable is not the same as equal, so `quota.snapshot` reaches a panel or a card through `panelQuotaSnapshot` (`src/shared/quota.ts`), which the read executor applies in a desktop window and on the phone alike and which builds `PanelQuotaSnapshot` field by field.
Each account's internal id, the identity the provider reports (an email or an organization), credits, saved resets and the sensor's machine reasons stay on the reading Settings draws, and a field later added to the reading reaches no panel until the panel contract names it.
A panel's `accountLabel` is the reading's `panelAccountLabel`, which the home lays on every reading it keeps (`stampPanelAccountLabels`, `src/core/quota/panelAccountLabels.ts`): the label the captain gave the account, or for a Claude account, whose label is the sign-in email its client reports, its place among the Claude accounts in the order Settings lists them ("Account 2"), paused ones counted.
A row the home named nothing gives a panel no account name, and `v_quota_windows_v1` and `v_usage_v1` name accounts by the same field (`docs/ui-plugins.md`, "The record, through SQL (plugin data surface, Phase B)").
A line in `v_feed_v1` or `v_task_events_v1` names a Claude account the same way: the home also lays on each reading it keeps the name of every Claude sign-in email it knows (`panelSignInNames`, `src/core/quota/panelAccountLabels.ts`), this computer's accounts by their places and then the accounts of computers that run work and those no longer listed, and the views write each such email in a line as that name.
The list never reaches a panel, since it holds the emails.
A panel's or a card's `feed.recent` and `tasks.detail` name them the same way: every frame that is not the app's own asks with `{ panel: true }` (`isAppPlugin`, `src/shared/plugins/appPlugin.ts`), and the home writes each such email anywhere in the answer, a saved fact's fills included, as that name (`panelNamed`, `src/shared/panelSignIns.ts`; `panel-read-names.md`).
The app's own Activity panel and a task's record read without it and keep the email.
The `quota` and `tasks-and-feed` skills teach the read beside the instrument and the honesty rules; their fixtures (`quota-glance`, `crew-reports`) are written on it, and the e2e feeds the quota one through the fixture seam (`INFINITARY_QUOTA_FIXTURE_DIR`).

Task panels use `PanelTaskRow.waitingCardId`, not `flags.needsYou`, for "waiting on you".
It names a reachable shown ready decision on a live task, or null (including hidden, Working and closed rows).
`PanelProject.counts.waitingOnYou` counts those tasks; `counts.needsYou` remains broader durable attention.
The generated workspace declarations carry both; update them only with `pnpm generate:personal-env`.
These are read-time projections, not stored readiness or permission to start held work.

`settings.current` reads the app settings a panel may show, by their action catalog names, `reads.subscribe("settings.current", { names }, listener)`: the music's state (on, paused, style and volume), the look and a few switches (`PanelSettingValues`).
Each catalog line has a panel value or a ground from a closed set for having none (`PANEL_SETTINGS`, `src/shared/panelSettings.ts`), and a name without a value is refused before anything is read.
It re-reads when the preferences are pushed or a catalog change leaves its `personalized` line.

`computers.resources` reads current CPU,
graphics,
memory and disk space observations for the home and each paired work computer,
including receiver-owned age or an explicit unavailable reason (`PanelComputerResources`,
`docs/helper.md`,
"Shared live readings").
A panel declares it in `reads` and calls `reads.subscribe("computers.resources", listener)`; no server module or polling background task is needed.
All subscribing screens and panels use the same core source and cache, not one sampler per panel.
A fresh reading gives a panel installed memory, the one memory-used figure, pressure on a Mac and an optional `disks` list with names and free and total bytes.
Show the figure as RAM used, and installed memory minus the figure as free.
A missing figure is unknown, never zero and never a panel's own math.
Its observation carries `graphics.busyFraction`, the share of the graphics chip in use, only from a Mac with an Apple chip; absent is unknown, never zero.
Render unknown as unavailable, never zero usage or spare capacity.
The values are physical-system facts rather than process limits or scheduling capacity, and must not be written into the panel store as live history.

`batches.list` reads each project on batched pull requests from the app's own record: its line, its open batch with the checks the batch pass last read, the changes left out and the batches that ended in the last day (`PanelBatchRepo`; `docs/forge.md`, "The Batches panel").
A panel declares it like any read; nothing in it asks where the project lives.

`tasks.detail` (FI3-1014 piece 4) reads one task in full by the id the board gave it, `reads.subscribe("tasks.detail", { id }, listener)`: its row, brief, latest report, and while Drop task applies the `dropEffects` a drop sends back as its review.
`tasks.search` (piece 7) is the app's own search over every task,
closed ones included,
`reads.subscribe("tasks.search", { query }, listener)`:
the rows it found by words anywhere in their record,
best first,
each with where the words matched (`match`),
so a panel's Find reaches done and dropped work the board no longer lists,
and the panel may open and point at what it found.
A live work row also says which of the six moves it allows now and why not (`PanelTaskRow.moves`), and whether its waiting card merges (`waitingCardMerges`); a panel that asked for `moves` makes one with `tasks.run` on the captain's click or key, and a panel that reads the board points at tasks with `point` and sees what the captain has open in `view` (`docs/ui-plugins.md`, "A panel's cards").
A row another computer runs says where (`PanelTaskRow.place`): that computer by name, where after its project ("on Mac mini"), and `outOfReach` while open or underway work's computer is out of reach (`docs/helper.md`, "Runs on").
`connecting` comes with `outOfReach` while that computer's connection is being made, and a panel reads it first.

## The lint

`src/core/plugins/pluginLint.ts`.
It **rewrites nothing**: it returns findings the author reads and fixes, which is the training signal.

| Rule | Severity | Says |
|---|---|---|
| `emoji` | refuse | Emoji never appear, in code or in a manifest title; a `StatusDot` says what a green check would |
| `external-url` | refuse | A panel loads nothing from the network; fetch in `server.ts`, render the store (a URL in `server.ts` is the point, and is allowed) |
| `host-bridge` | refuse | Extension code never reaches for `window.infinitary`, or Infinitary's `window.infinitary`; it is handed props |
| `raw-color` | warn | Names the nearest color token for a hex or rgb literal (a three-digit hex counts only where the line is about color: `#186` is a PR) |
| `raw-font-size` | warn | Names the nearest step on the type scale |
| `off-scale-radius` | warn | Names the nearest radius (3 / 6 / 10 / 16 / pill) |
| `off-scale-shadow` | warn | Names the nearest of the three shadow steps |
| `two-accents` | warn | One accent per panel; names both families it found |
| `undeclared-integration` | refuse | A literal `integrations.call`, `.on` or `.show` names a connection, action or event the manifest does not name under `integrations`, in the words the app refuses the call with (`undeclaredIntegrationMessage`) |
| `offer` | refuse | `offers` in the manifest does not parse, or names an action `server.ts` does not export, in the words the app gives for leaving it out ("What a panel offers"); a literal `actions` is read from the source, and one built another way is left to the build |
| `list-without-empty` | note | A list that renders nothing when empty reads as broken (`.tsx` only: a `.ts` helper renders nothing) |
| `raw-send-field` | note | A raw `<textarea>` has no send key, and a form's submit handler never runs in a panel's frame; both point at `Input` and `TextArea` with the panel's send as `onSend` ("Fields that send") |

Naming the nearest token needs the scale as data, which a stylesheet cannot give Node: `src/shared/designTokens.ts` mirrors it, and its test parses `src/renderer/src/design/tokens/*.css` and fails the moment the two drift.
There is one fixture directory per rule (`tests/fixtures/personal-lint/`) plus `clean/`, which must produce nothing, and a test that the fixtures cover every rule the lint can raise.

## The evidence

- **Every library component a panel may use is in the gallery.**
  `src/renderer/src/design/fixtures/UiKitGallery.test.tsx` renders every library export a panel may use, so a new one joins the gallery or fails there.
  Whether a component looks the same inside a panel and outside one is judged by eye and by the pictures a crewmate attaches, as every look is (`docs/testing.md`, "The e2e assertion contract").
  The gallery panel is registered through the same `registerPlugin` door and the same `SidePanelChrome` body region a personal panel is mounted in.
- **Each data skill has a fixture extension the e2e mounts.**
  `tests/fixtures/personal-skills/` holds one per skill, written the way that skill teaches.
  The same spec seeds them into a personal workspace and lets the REAL host compile and mount them, so a skill that taught an import the compiler refuses fails here; `src/core/plugins/personalFixtures.test.ts` runs the real lint over them and requires no findings at all.

The gallery rides the design-fixture seam, `src/renderer/src/design/fixtures/`, which is off unless the window's own `localStorage` carries `infinitary.designFixtures`.
No product path writes that key, so nothing there reaches a captain's app.

## The build loop (Step 4)

Step 4 of the plan (landed 2026-09-18, report section 5.3) is the integration: an ask becomes a panel, live, and the build ends the way any work with nothing to merge does (INF-1677).

**The door.**
Once a task of the captain's has finished and no panel of their own exists, the create-your-own-panel slot at the top of the left rail starts the ask: a click puts "Make me a panel that shows " in the message box for them to finish (`docs/first-launch.md`).
A panel whose manifest names no placement lands at the top of the left rail (`DEFAULT_PERSONAL_PLACEMENT`, `src/shared/personal/manifest.ts`), where the slot was, once its build reports ("Built apart" below), and the slot leaves while a panel of theirs exists.

**The `personal` workspace kind.**
The personal workspace is a workspace KIND, not a delivery posture (`repoKindSchema` in `src/shared/repos.ts`, `repos.kind`, migration 37; the crew-posture rationalization's Task A, 2026-09-20 - it shipped as a third `live` delivery from Step 4 until then, which made `delivery` answer two questions at once).
`delivery` now says only where a change lands, and this workspace lands none: a crewmate builds in place.
There is exactly one `personal` row, and `RepoRegistry.configure` refuses its whole policy patch with one message - delivery, autonomy and rigor are not questions it answers - while unregistering it is refused as before.
The workspace becomes a managed repo on first need (`RepoRegistry.ensurePersonal`: name `personal`, the seeder's directory, `kind: personal`, autonomy on; its `delivery` column is written `local-only` and never read), which also births its project, so a task there has a key like any other.

**Dispatch.**
`spawn_crewmate` carries `personal_ui: true` when the ask is about the user's own panels (the intent's `kind: "personal-ui"`, `SpawnIntent`); the supervisor binds it to the personal repo itself, whatever `repo_id` came with it, and `renderIntentBrief` writes NO `Delivery:` line for it and appends the workspace's facts to the fixed template: that you build in place and the host commits, the workspace path, which skill to start from and that the standing directions its turns carry, once and again on change, hold the captain's panel instructions (`personal-panel` - every crewmate's session already carries the workspace's `AGENTS.md` and lists its skills, `src/core/session/projectResources.ts`, so the brief never lists them again), the checks before reporting a panel change, and the surfaces that already exist so a change resolves to its directory.
The Lessons runbook tells the first mate to name the lesson skill and learner records in the brief, with ongoing work and requested intelligence declared as generic facts.
No rigor section is written either: rigor exists only where a change lands through a gate, so a personal task has no tier at all rather than a quick one.
`startTask` creates NO worktree for a personal task: the crewmate's cwd is the workspace, the record's `worktreeDir` and `branch` stay empty (`workspaceState: "none"`, so no close ever tries to remove one), and `resumeTask` falls back to the repo dir the same way.

**Build, live.**
A panel is a top-level folder named like a panel id that holds `panel.tsx` or `server.ts`, in the working files or in the last commit; `isPanel` (`liveWorkspace.ts`) is that one rule, and loading, the stamp, the lint, the place and the last-commit copy all read it.
Any other folder, such as `lessons/` or a folder of notes, holds records: nothing stamps, lints or copies it, and a folder with only a `manifest.json` becomes a panel when its `panel.tsx` lands.
The last commit keeps a deleted or renamed panel, or one whose entry file is mid-rewrite, attributed until the turn's commit.
`PersonalExtensions.beginLiveTask` opens a stamp window: every reconcile the watcher triggers stamps the task onto the `manifest.json` `origin.taskId` of each panel with uncommitted changes (`changedExtensionIds`), which is what lights the running dot on the panel's rail the moment the crewmate's first save lands - the Step 2 rule (`origin.taskId` names an active task) is unchanged.
A live crewmate's own write and edit tools tell the host each file they write, once its action gate lets the call run (`SessionSpec.edits`: Claude's `PreToolUse` hook, Pi's `beforeToolCall`, Antigravity's permission ask; `PersonalExtensions.wrote`), and the host keeps which live tasks wrote under each top-level folder or file.
A folder belongs first to who wrote it (`panelHolder`): the turn that is ending takes a folder it wrote, and a folder only other live tasks wrote is the newest such writer's, so no reconcile restamps it for another task.
A turn commit carries only the panels its task holds (`commitWorkspace` `panels`), so an edit to another panel that lands after it read what changed stays out too, and leaves out every other folder or file another live task wrote and it did not, a half-built folder with no `panel.tsx` yet included (`commitWorkspace` `leaveOut`).
The commit forgets the task's writes made before it read what changed, and the end of the task's session forgets the rest.
A shell command's writes are never told, and a restart forgets every write, so a folder no live task's tool wrote goes by its stamp: a panel belongs to the live task its stamp names while that task's turn is underway or its turn commit is queued, no other live task's reconcile or turn restamps it then, and another task's turn commit leaves it out.
A stamp left in the last commit by a task that is still open but idle holds nothing, so a second task revising that panel takes it.
A panel no task holds goes to the turn that is ending, else to the one live task, else to the one live task whose turn is underway (activity `running` or `starting`); with several underway it waits unstamped for a turn's end.
A folder that is not a panel yet and that no live task's tool wrote goes with whichever turn commits first.
The stamp writes a whole new manifest and renames it over the old one, and a live task's reconcile reads what changed and stamps in the write queue below, so neither a reader nor the turn's `git add` ever takes the manifest empty or partial.
The other reads of what changed - the lint and place tools, and a reconcile with no live task - can run while the host commits a turn, so they never take git's index lock, which the turn's `git add` and `git commit` need (`docs/forge.md`, "The app's own git").
Only a live crewmate holds `lint_panel`, `place_panel` and `capture_panel` (`src/core/pi/panelTools.ts`, entries of the crewmate tool spec both runtimes generate from; `CrewmateSpec.onLintPanel` / `onPlacePanel` / `onCapturePanel`, absent on every other workspace): the lint runs the real `pluginLint` over the extension's files and adds the compiler's verdict on the files as they are now; the place puts the working files on the captain's rail ("Placed on the rail", below); the capture asks the host (`HostCapabilities.capture`, Chromium's own screenshot command on a hidden copy of the panel with that copy's token theme set, which draws a fresh frame for the picture without ever showing the copy) for both themes - the draft while there is one, else the docked panel, and it says which - writes the PNGs under `crewmates/<taskId>/captures/`, and returns them as image content beside the paths.
On Linux and Windows the hidden copy draws offscreen (`webPreferences.offscreen`, at the scale of the display under the window).
A Wayland session and Windows give a hidden window no frames, so the screenshot command would never answer (outside issues #1111 and #1507).
X11 takes the same path so the Linux journeys check it, and a Windows-only test photographs a docked panel in both themes (`src/main/host/panelCapture.windows.integration.test.ts`).
The Mac draws the hidden copy as a hidden capturer.
The offscreen copy waits for its framed panels' fonts and two animation frames before the screenshot, since a picture taken as soon as its own fonts were ready could miss a framed panel's content.
A picture's steps - the reads of the live window, the copy's load, its fonts and the screenshot - share one 20-second bound (`CaptureDeadline`, `src/main/host/panelCaptureWait.ts`), and a step that outlasts it ends the capture with words naming the step that never finished.
A Pi crewmate's stop waits for its running tool, so the home's stop order ends a capture at once (`CrewTurn.stopOf`).
An interrupt, Cancel or settle aborts it before the session hears the stop.
The first mate withdraws its ask of the window, a capture taken in the same program ends its waiting step, and the tool answers that the turn was stopped (`CAPTURE_STOPPED_REASON`).
Pi's own turn cancellation still reaches no tool (`piToolOf`), and a Claude crewmate's stop never waits for a tool (`docs/claude-client.md`).

**Built apart.**
The build runs apart from the captain's rails, and the captain's panel takes the new version only when the build is ready (the captain, 2026-10-07: "it should work in isolation and flip it into my live panel only when it's ready").
Ready is the crewmate's word: `place_panel` puts its version on the captain's rail to be looked at there before the report ("Placed on the rail"), and the report's commit is the build's unit, so a turn's report keeps the new version whether or not the task then closes.
While a crewmate is building an extension, the snapshot's `extensions` carry it as its last commit holds it - compiled from a copy of that commit under `userData/cache/personal/.committed/<id>/<tree>/` (`committedTrees`, `writeCommittedTree`), which compiles to the same version as the same files in place, so the rail's panel, its server module and its store do not move as files are saved.
While any crewmate's session on the workspace is live, the rails take every panel from the last commit, or from the tree a crewmate placed, so a save landing mid-scan can never reach them; a new extension is on no rail until it is placed or committed.
A window on another computer is told of no draft and is answered none of its files (`docs/view.md`, "Panels in every window").
The working files ride the snapshot's `drafts`, each compiled and run apart: its own store slice (a copy of the panel's, taken as the build starts, so what the build writes never reaches the rails) and its own `server.ts` on that slice.
The window draws each draft out of sight at rail width in a rail's chrome (`PanelDrafts`, `[data-panel-draft]`), under `personalDraftPanelId` (`<id>.draft`), inert and hidden from assistive technology, in a frame of its own like every panel; its page reaches its own store and server through the `draft` flag of `inf:plugins:db` and `inf:plugins:invoke`, which the host sets from the mount, its cards and header asks reach nothing, and pointing and moves never count, because no click or key of the captain's is ever on it.
Until the build is placed, `capture_panel` photographs that copy, and `lint_panel` names its compile verdict, so a draft that does not compile is the crewmate's to see and never the captain's.
The report's commit ends the build: the working files are the last commit again, the rails take the new version in one push (the version already placed, when the crewmate placed it), and the draft, its server and its store go.
A build whose session is gone - the app restarted mid-build, or the task was dropped before its report - stays apart: an uncommitted manifest naming a task that has not finished keeps the rails on the last commit, with no draft running, until a later report commits the files.
A placed version goes with its session: the task's end without a report, a restart, a removal or the switch turned off takes it off the rails, back to the last commit.
An edit made by hand, with no task behind it, reaches the rails as it is saved, as in Step 2.
The supervisor's brief tells the crewmate so (`renderIntentBrief`), and the `personal-panel` skill says what the capture shows.
`personalExtensions.test.ts` ("builds apart from the rails") pins the held version, the separate server and store, the swap at the commit and the stopped build; `tests/e2e/personal-panels.spec.ts` records the rail and the draft in order through both builds.

**Placed on the rail.**
A build is looked at on the captain's own rail before it reports (INF-607): the crewmate places its version there, photographs it docked, and hears from the window whether the panel mounted and, when it did not, why.
`place_panel` (`PersonalExtensions.place`) writes the working files of the extension it names, or of every one with uncommitted changes, to a git tree through a scratch index (`workingTree` in `liveWorkspace.ts`, `GIT_INDEX_FILE`, so the workspace's own index is never touched).
For the rest of the session the rails take that tree in place of the last commit, compiled from the same committed copy a commit's tree is, and a draft whose working files are the placed tree is dropped, so the panel is drawn once, on the rail, with the running dot.
The window that answers is the one on the first mate's own computer: a window on another computer draws the captain's panels too and says what it did with each, and the first mate keeps none of that, since the rail a crewmate photographs is the one beside it (`docs/view.md`, "Panels in every window").
Beside a command the first mate's program draws no window (`docs/run.md`, "The window opened beside it"), so the window's own program takes the capture: the first mate asks it with the `capture-panel` kind of `inf:own-window:ask` (`OwnWindow.capturePanel`, `src/core/ownWindow.ts`), the window photographs the panel as it would its own (`captureDockedPanel`), and the PNG comes back in its answer, sent in parts when it is longer than a frame.
The first mate stops waiting for that answer after 30 seconds (`PANEL_CAPTURE_ANSWER_MS`), past the window's own bound, and the capture says the window gave no answer.
A capture that finds no window to look in, with none open or none beside the command, says so whatever the window last said of the panel, and a panel the window last called drawn that the capture did not find there reads as not found yet, never as off screen (`PanelBuildTools.capture`).
A window from before the `window-panel-capture` contract change is never asked, and the capture says to open it again.
That window answers for every panel it knows (`startPanelMounts`, `src/renderer/src/plugins/panelMounts.ts`), read from the records the rails draw from: the registered panels, the captain's layout, the panel's own `rail.show`, a refusal at registration (`railRefusals`: a real registration error, such as a panel of the captain's named after one of the app's whose id the app's panel already holds, kept with its words), each body's own word (`panelBodies`: imported and drawn, or stopped with the error's first line), and what each rail's room ladder did as the rail last measured it (`railFolds`, which `Rail.tsx` draws from too; `docs/ui-plugins.md`, "When a rail runs out of room").
Its states are `drawn`, `collapsed`, `folded`, `gathered`, `loading`, `stopped`, `off`, `hidden` and `refused`, each with its version, its rail and the reason (`src/shared/personal/mounts.ts`).
`folded` is a panel the rail folded to its header because it is too short for its body, and `gathered` one it gathered into its More row because it is too short even for its header; a gathered panel reads gathered whatever its collapse choice, since nothing of it is on the rail.
A body that stopped reads stopped wherever it sits, and a panel out of sight reads by where it went even before its frame drew, since a frame out of sight may not draw until it is shown again; only a panel in sight whose body has not spoken for its version reads `loading`.
A row whose state puts something on a rail also says when the rails themselves are out of sight (`away`, `RAILS_AWAY`): `folded` while they are folded away for a card that needs their room, a maximized card short of a Full card's width between them or with no panel expanded, or the main message (`foldRails`, `src/renderer/src/app/shellLayout.ts`), and `settings` while Settings is open, which folds the rails away too, out of its own centred composition.
A folded rail keeps its panels at their size, so a docked panel is still photographed, with Settings open as well.
A frame on a folded rail is out of sight and throttled, so its height report never comes and a version placed there keeps the earlier one's height; the capture sizes each auto-height frame from its own document instead (`readFrames` in `src/main/host/panelCapture.ts`), so the picture is the panel as it draws once the rails come back, and the live window is never touched.
Each panel is named by its kind - the app's own, the captain's own, or one the captain added - as well as its id, since a refused panel of the captain's and the app's panel holding its id share the id, and every reader matches both (`mountOf`).
The window sends the answer on `inf:plugins:personal:mounts` whenever it changes, and the core keeps the newest (`PanelMountsHolder`, `src/core/personal/panelMounts.ts`).
`place_panel` waits for the window's word on the version it placed, one that is no longer loading, for at most `PLACE_WAIT_MS` (10 s, the window's time to open a frame and draw the module in it, a physical limit), and answers with it, or with the window's last word and the fact that it did not answer.
`capture_panel` then photographs the docked panel, and when it is not on screen it says why in the same words; a refused panel is never photographed, since what the rail holds under its id is another panel, and a gathered one has nothing on screen to photograph.
The supervisor puts each place's answer on the task's timeline, never the feed.
What the crewmate does with an answer is its judgment, written in the `personal-panel` skill: a reason in its own files it fixes and places again, renaming a folder whose id another panel holds; a reason outside them (the captain's layout, the captain's panels switched off) it reports in plain words with `waiting_on_captain`, which keeps the task open ("Report, commit, close"), and it never moves or hides the captain's other panels; a panel folded for room or gathered into More is built and on the captain's rail, so it reports where the panel sits and never collapses, moves or hides another panel to make room.
The host holds no close of its own.
The captain can see a placed version on the captain's rail, with the running dot, before the report: that is the cost of checking it where the captain sees it.
The first mate's "your surfaces" read the same answer ("Fix forward, remove").
`personalExtensions.test.ts` ("places a build on the rail") pins the place, the wait, a refusal's words in the place and the capture, and the take-back at the task's end; `src/renderer/src/plugins/panelMounts.test.ts` pins the window's answer over the real host and reconciler; `tests/e2e/personal-panels.spec.ts` records the placed panel on the rail before the report and the window's word reaching the crewmate.

**Report, commit, close.**
A live crewmate's report (`turnComplete`) is the turn's commit: `commitTurn` stamps, lints the touched extensions (findings go on the task's timeline, never the feed), and commits the workspace under the app's identity with the report as the message - the first sentence the subject, the rest the body - and only when the tree changed.
The workspace's git writes - the seed's heal, a reconcile's stamps, a turn's commit, a removal - run one at a time (`PersonalExtensions.serialWrite`), because two turns can end together: a captain's choice queued behind a turn starts the next while the last one's commit runs, and two commits at once fail on git's index lock.
Once the commit lands, the report routes like any other report (`sortReport`, `docs/report-sort.md`); the host holds no close of its own and no exception for a personal task.
Before that report the crewmate shows what it built on a note marked answering, with no actions, which answers the captain's message (`docs/task-capture.md`, "How a message ends").
A note is not a decision, so the report wakes the first mate, which closes the verified build with `settle_task` done, why `finished` (`DoneClose`, the one close as done): the task closes `done`/`finished`, and the feed line is `built in place - <title>` (`taskFeed.ts`, keyed on `delivery.mode === "in-place"` - the task delivery's own mode, `taskDeliveryModeSchema`).
A panel the captain's words asked for about one project or several shows only in those:
the `personal-panel` skill has the crewmate name the panel's id,
the projects and those words in its report's `needs_firstmate` once it placed the panel,
and say on its note where the panel shows and that Projects in its row's ⋯ menu in Settings → Panels changes it;
the first mate sets them with the `app_change` `panel` action's `projects` before it closes the build,
and never takes projects from what a panel shows (`docs/project-focus.md`,
"Panels and the focus").
The note stays on the captain's screen after the task closes; reading it acknowledges the already-completed build's message without ending work (`docs/card-authoring.md`, "Work that closed without the captain's click").
A commit that fails closes nothing (`commitFailed`,
`src/core/orchestrator/personalCommit.ts`):
what the crewmate changed stays in the workspace uncommitted,
git's words go on the task's timeline,
and the task stays open,
its build apart from the rails.
The first mate hears git's words in a `commit-failed` wake, on any personal task, whatever card is up, and steers the crewmate or tells the captain; the crewmate's next report commits again, and routes once that commit lands; a report whose commit failed never routes, so it never reads as finished work.
A report with a captain-turn witness routes as any other: an open decision card or a declared wait on the captain keeps the task open.
It stays quiet while a card of the task is on the captain's screen; a declared wait with no card up wakes the first mate, which owes that card (`docs/report-sort.md`).
A note alone never holds the turn, and stays on the captain's screen after the task closes done.
Every other settle mode is refused on a personal task with the reason, and a crewmate card carrying a settle effect is refused at `CrewmateCards.addCrewmateCard` - there is nothing to merge, land, or discard.

**Fix forward, remove.**
The first mate's context block lists "your surfaces" in the saved layout's order (id, title, rail, position, its place in its slot, and the window's own word on its state - drawn, collapsed, folded for room, in its rail's More row, loading, stopped, off, hidden or refused, with the reason, or "no word from the window"); a follow-up resolves to the surface's id, rides a second `personal_ui` spawn naming it, and produces a second commit on the same directory.
"Remove it" is Tier A: Step 1's `personalize` tool (`src/core/pi/personalizeTool.ts`, action `remove`) has the host delete the directory and commit the removal (`PersonalExtensions.remove`), one feed line and no card.
The captain removes a panel by hand too:
Remove in its row's ⋯ menu or ⌫ on its row in Settings → Panels,
a drop on the remove zone above the message box while it is held,
or ⌫ on its chevron on the rails,
each after a question whose Cancel has focus (design skill `components/panel/Panel.prompt.md`,
"Removing a panel",
and `components/core/PanelsSettings.prompt.md`,
"Removing a row").
Every door runs the one removal, `removePanel` (`src/core/personal/panelRemoval.ts`), over `inf:plugins:remove` for the window: a panel of the captain's own leaves the workspace in one commit, an added one goes through its installer with its data, its place in the arrangement and the captain's press in it are forgotten (so a new panel under its name starts no sound before a press of its own, `docs/live-prototype-security.md` "Sound"), and the feed says which.
The app's own panels are only hidden and a runbook's panel goes with its runbook, so neither offers a Remove.

**Share.**
A panel of the captain's own also offers Share in its row's ⋯ menu in Settings → Panels, or S on the focused row, which starts the task that gets it ready for anyone to add (`docs/listing-share.md`).

A panel is not removed while a live turn is building it (`PersonalExtensions.buildingTask`): it has changes no turn committed yet and a live task's turn is underway, whose commit would take them; the answer names that task, and the window names it by its key.
A task idle between turns, waiting on the captain, or done holds nothing, since every turn ends in a commit, so its panel removes at once; an edit no turn committed goes with the panel.
`personalExtensions.test.ts` checks that rule over the building task's states, a second live task and uncommitted changes; `panelRemoveFlow.test.ts` checks every input sequence of up to six that a panel goes only after Remove in its question; `tests/e2e/panels-remove.spec.ts` walks the zone, the chevron and the row.

The whole flow is `tests/e2e/personal-panels.spec.ts`'s second half, through the mock provider: the ask, the files the mock crewmate writes with Pi's own `write` tool, the draft drawn out of sight while the rail has nothing of it, the lint and the draft's capture landing in the tool results, the place that puts the panel on the rail with the running dot and the window's word on it, the report as a feed line, the commit, persistence across a relaunch, the second ask built apart while the rail keeps the panel as it was with the running dot until its place, its capture of the placed version, its second commit, the removal, and screenshots in both themes.
Each build's place waits until the journey has read the draft (`scenarios/panelPlaceHeld.ts`), so the draft the journey promises is read before the place drops it, however slow the computer.

## Hardening (Step 5)

Step 5 of the plan (landed 2026-09-18, report section 5.5 and the section 7 Step 5 row) is the last one.
A personal panel runs as a React module in the renderer and, when it ships a `server.ts`, as a module in a process of its own with the core's privilege - the trust the app already extends to the crewmate that wrote it ("Background work runs apart", below).
Everything here exists so that trust has a way back.

**The switch is host-owned and it is one row.**
`panels` joins `appearance` and `layout` on `ShellPreferences` (`src/shared/preferences.ts`: `{ enabled, offReason }`, defaulted so a value written before Step 5 still parses), written only by `ShellPreferencesService.setPersonalPanels` - the window's control over `inf:settings:panels:set`, and the safe-mode boot.
**The first mate never writes it**: `personalize` has no action for it, and its context says where the switch is instead (below), because the switch's whole point is to be reachable when a panel is what went wrong.

**Off is the core's, not the rails'.**
`PersonalExtensions.setEnabled(false)` disposes every `server.ts` process, forgets every compiled panel, stops the watcher and pushes ONE empty snapshot - which is what unmounts the panels, through the same reconciler a removal goes through.
An in-flight rescan cannot push over that empty snapshot, and a rescan that did not change anything is silent, so a dropped or delayed filesystem event cannot emit a stale copy of the panels on the way to off.
So a background task stops ticking and a server action is unreachable, not merely hidden; the switch takes back the privilege, not the pixels.
Started off, the service does not seed the workspace, scan for runtime reconciliation or compile panels, and `lint_panel`, `place_panel` and `capture_panel` say so rather than answering blankly.
On again seeds and scans, which is the only way back.
`ShellPreferencesService.subscribe` is the wire between the two (`createServices`), so the preference and the empty snapshot land in the same tick.

**Safe mode is a marker, because a crash writes no report.**
`src/core/personal/safeMode.ts`: every launch writes `pending` into the `launch` settings row before anything a panel could reach, and clears it once the app has been up `EARLY_LAUNCH_MS` (10 s) or on a clean quit (`LaunchWatch.dispose`, called from `startCore`'s dispose).
A launch that finds the marker still set knows the previous one ended before it settled - a crash, a force quit of a wedged window, a kill: the same fact.
Two in a row (`SAFE_MODE_AFTER_CRASHES`) and the third writes the switch off with reason `safe-mode`, which is a feed line, the Settings row's own words, and a line in the first mate's context.
A safe-mode boot starts the count over.
`INFINITARY_EARLY_LAUNCH_MS` widens the window in dev/e2e only, so the crash-loop fixture kills on a signal rather than racing a slow boot.

**The reason is the point.**
An off switch with no reason reads as a setting the captain forgot.
Settings and the one boot feed line name safe mode; `panelsOffLine` also gives the reason to the first mate, points to the removal list and says only the Settings switch turns panels on.
A `personalize` refusal for an unmounted surface says the panels are off and points to the same list, without guessing what the id names.

**Removing a panel while off.**
Under Your panels in Settings → General, the off switch lists your own and added panels with Remove, including in safe mode.
The core reads top-level workspace panel folders, manifest titles and installed panel records without compiling, starting or drawing a panel.
The same confirmation and removal owners apply, and the core checks the requested panel and source against that inventory again before removal.
If the panel no longer matches the confirmation, removal is refused and the list refreshes.
Saved data and layout shared with a remaining panel stay, and the question says when the data stays.
The app's own panels and runbook panels are not in the list, and turning the switch back on loads only the panels left.
The first mate's off line points to the list.

**Observe's fourth kind.**
A mount is not a session - it has no transcript and no turns - so it is a group of its own in Observe's list ("Panels"), rows rather than selectable sessions, each carrying its state, its compiled version, what its `server.ts` exported, and the refusal that kept it off a rail.
With the switch off the group says so instead of showing nothing, which would read the same as having no panels at all.
It rides one new read (`personal.mounts` over the existing `inf:plugins:personal:list`, its value the snapshot the core already pushes) plus `shell.preferences`; no new IPC channel.
Development and alpha builds only, like the rest of Observe.

The switch uses one core channel (`inf:settings:panels:set`); the off list reads its separate inventory (`inf:plugins:off-panels`).
Both reach a paired controlling window as the captain, even when the first mate started by command and safe mode left the active panel list empty.
The captain can remove a panel through `inf:plugins:remove` before turning the others back on; the `panels-switch` action remains the captain's alone.
The words "extension" and "plugin" still reach no user surface: the control is "Your panels".

**The evidence.**
`tests/e2e/personal-panels-hardening.spec.ts` is the acceptance: the switch unmounts every fixture in exactly one pushed snapshot while the app's own panels stay, and the server action is gone with it (what the first mate's context then says is `personalizeTool.test.ts`'s); then the app is SIGKILLed twice before it settles - what a force quit of a wedged window leaves behind - and the third launch comes up with the panels off, says why in the feed and in Settings, and is one click from back on.
`safeMode.test.ts` drives the marker directly, `personalExtensions.test.ts` pins the one-tick unmount and the stopped background task, and `observe.frame.test.ts` pins the Panels group.

## Background work runs apart

A panel's background module never runs in the app's own process (INF-2205 piece B, the captain's "separate programs and isolated drawing").
`PanelRuntimes` (`src/core/panels/panelRuntimes.ts`) is the one owner of every panel's background work, whatever its source: the app's own, the captain's, or one added from elsewhere.
The source decides only whether a panel may have background work at all and the identity it runs under; how it runs, how it is watched and how it is stopped are the owner's alone.
Today only the captain's own `server.ts` is admitted: the app's own panels have none, and an added panel's tree is refused with one.
Each running panel version, on the rail (`live`) or built apart (`draft`), gets one process through `HostCapabilities.panelProcess`: a utility process in the app (`src/main/host/panelProcess.ts`), a Node fork in tests, both running `src/core/panels/panelProcess.ts`.
The owner lives in the core, so the computer that runs the home owns the background work, with a window or without one (`docs/run.md`).
A panel with no background module starts no process.
The process imports the module, keeps its module state between calls, answers actions by name and runs its background tasks on its own timers, clamped up to `MIN_BACKGROUND_INTERVAL_MS`, a run in flight skipped and a throw logged with the timer kept.

**The store answers asynchronously (panel API 2).**
`context.db` is the same slice as before, through the store's one writer (`PersonalStore`), but each call is a message the core answers, so it returns a promise (`ServerStore`, `src/shared/personal/contracts.ts`).
One ask is in flight per process: the next waits in the panel's process until the core acknowledged the last, so a panel that fires a thousand writes queues them in its own memory, never in the app's.
Its integration calls (`context.integrations`) wait the same way in a lane of their own, so a slow call to a place never holds a store write behind it; the core answers them through `IntegrationsService.forPanel`, and hands the events the manifest names to `context.integrations.on` as they arrive (`docs/integrations.md`, "How a panel reaches them").
A background task starts as its module loads, before the core records the panel.
An integration call or query that arrives during that load waits for it to end and is answered for that panel (`SliceLoads`).
Every message is JSON and at most `PANEL_MESSAGE_MAX_BYTES` (`src/core/panels/panelProtocol.ts`), refused in words past it.
A runtime that was stopped or replaced is answered nothing, so a late write never lands; a write the core acknowledged stays, whatever happens to the process after.
A `server.ts` runs only when its manifest says `"api": 2`.
One written for the store that answered at once is refused before any of it runs, with the line saying what to change (`olderServerApiLine`), and its panel still draws.
Nothing transforms saved data and nothing runs older code in the app's process: the captain's existing panels are updated by personal-workspace tasks.

## What a panel offers

A panel of the captain's own can let the first mate,
a crewmate and an Automation rule run some of its background module's actions (`offers` in `manifest.json`,
`PanelOffer` in `src/shared/personal/contracts.ts`).
Each offer has the action's `id`, a one-line `description`, `effect` (`reads` or `changes`) and `input`, a JSON Schema whose type is `object`.
The panel is then a connection like any other, and its actions follow the same rules, card and record (`docs/integrations.md`, "A panel's own actions").

`src/shared/plugins/panelOffers.ts` is the one owner of what an offer may say, for the manifest's parser, the lint and the call.
The input takes a closed set of JSON Schema keywords,
and one outside it is refused,
because the converter skips a keyword it does not know:
the call would then be checked against less than the schema says.
An offer naming an action `server.ts` does not export is left out and the panel's error says why, while its other offers stay; the lint refuses it before the build in the same words.
A tree added from elsewhere, from a runbook or from a project is refused with `offers`, since it has no background code to run them.

`OfferedPanels` (`src/core/personal/offeredPanels.ts`) lists what the panels offer now and runs one action through the panel's process with the call its page makes,
checking again,
with nothing awaited in between,
that the panel can run and still offers it.
While the panels are off, it reads the offers from the manifests on disk and runs no code, so the captain's rules stay in view and a caller hears why nothing ran.
What an action answers is fenced as data.

## Files a panel shows

Outside issue #623 asks that a panel of the captain's own show a PDF or a video, such as a report its background work fetched, without leaving the app.
A `server.ts` keeps a file with `context.files.keep(path, { name })`, and the panel's rail page or one of its cards shows it with `props.files.show(id)` in the app's own file viewer (`docs/live-prototype-security.md`, "The file viewer's frame").

**Keeping.**
`keep` answers `{ id, name, size, kind }` (`PanelKeptFile`, `src/shared/personal/contracts.ts`), or refuses in words that start `Not kept:` and say why.
`PanelKeptFiles` (`src/core/personal/panelKeptFiles.ts`) is the one writer of every panel's kept files, in a folder of its own per panel under `panel-files/` in the app's data folder.
It refuses a relative path, a link, a folder, an empty file, a file in a place closed to the files command (`isProtectedFile`, `docs/files.md`, "What is refused"), a file over 1 GB, a file whose own first bytes say no kind the viewer shows, and a PDF over the viewer's 256 MB.
It copies the file it looked at as the files command sets a file aside (`setAsideFile`, `docs/files.md`), in a process of its own, because the core holds the app's databases and closing any handle to one of their files there would drop its locks; a link swapped in after the look is refused.
It then judges the copy, never the file named: the kind, the limits and the hash all come from the bytes kept, so what it keeps is what it judged.
Each copy is named by its SHA-256 and its id is that hash's first 32 hex characters, so keeping the same bytes again keeps one copy, under the newest name, and makes it the newest.
One panel keeps at most 2 GB (`PANEL_KEPT_FILES_MAX_BYTES`): a keep past it lets that panel's oldest files go first.
The kept files travel with the panel's store that names them: a home move carries `panel-files/` and a computer that keeps a copy receives it (`RECORD_ROOTS`, `docs/devices.md`).
The ask travels its own lane, `files`, so a long copy never holds a store write behind it.
A crewmate's draft keeps into a slice of its own that no page shows, cleared when the draft ends and when the app starts.

**Showing.**
`files.show(id)` is the page's `files.show` frame action, declared only on a page of the captain's own panel with a `server.ts`, never on a draft's or an added panel's page, where it rejects.
It opens the viewer only on the captain's own click or key while the panel's frame holds the window's focus (`frameHoldsFocus`), and answers `true` once it shows the file, `false` otherwise: a call made once focus has left the panel's frame, or for an id the panel does not keep, shows nothing.
The window opens the view before anything shows (`PanelFileViewer`), and the viewer reads the file's pieces through the core's `inf:plugins:kept-file`, which answers only a file in that panel's own index; the panel's frame never loads the file and keeps `FRAME_CSP`.
The viewer has Save, which copies the file into Downloads (`inf:plugins:save-kept-file`), and Close, which gives focus back to the frame that asked.

**Letting go.**
A panel's copies go when the captain removes it, with the Settings purge, and when a draft ends.
Copies that refuse removal in a purge leave the other panels' to go, and the purge answers that refusal at its end.
Once a panel has read words of a kind the app keeps only for a while,
such as Google's 30 days,
each file it kept goes that long after it was last kept,
and every one goes with the captain's delete of those words,
as its store's keys do (`docs/integrations.md`,
"How a panel reaches them").
When each file was last kept stands in `kept-at.json` beside the index, because a move gives the copies new times on disk (`docs/saved-data/kept-file-times.md`).
A delete made while a file is still being copied takes that file too: a keep takes its time and its place in the panel's writes before it looks at the file.

## A paused panel

A `server.ts` written for a panel API this version no longer serves (`SERVED_PANEL_APIS`) is paused, not stopped (INF-2470).
The panel log ("The panel log" below) gets one line the first time each version of the file's text is refused.
The snapshot carries `paused`: the API the manifest names (1 when it names none), the APIs served, and whether the captain already asked for the update.
The panel's status mark says so ("The status mark" below), and its details hold the host's line with an Update panel button, outside the panel's code; a draft's details draw no Update panel.
Update panel (`inf:plugins:update`) tells the first mate once, as the `panel-update-asked` wake, and the first mate starts one personal-workspace task to update the panel; a second press, or a press while the panel is being built, tells no one.
Once the task that built the update closes with the panel still paused, the press is free again.
The first mate's surfaces context says which panels are paused.
The update steps for each older API have one home, the personal-panel skill's "Updating a panel written for an earlier panel API", which the refusal line names.
When the files are fixed, the next reconcile accepts the file, the line goes and the background work starts, with no Retry.
Nothing starts an update without the captain's press, and no notice is sent after an app update: the mark on the panel is the notice.

**The watch.**
The process beats every `PANEL_BEAT_MS` (250 ms) from the event loop the panel's code runs on, and starts beating before it imports the module; it sends everything else from that loop too.
So a module, action or task that never gives its loop back - a loop, a native wait - stops the beats.
A loop silent for `PANEL_SILENCE_MS` (10 s, forty missed beats) is stopped; a slow `await` keeps beating and never is.
That deadline counts from the first thing the process sends: until then it is still starting, which runs none of the panel's code and on a machine short of memory can take longer than the deadline.
A process that sends nothing within `PANEL_START_MS` (a minute) of its spawn is stopped the same way.
A gap the owner's own check also slept through - the computer asleep, or the app's own loop held - blames no panel: the watch starts over.
The deadline is not the freeze recorder's threshold (`docs/freeze-recorder.md`): that one measures the app's own main thread, this one a panel's own process.

## A stopped panel

A stop is written to the record before the process is killed (`PanelStops`, the `panel_stops` table), so an app that ends mid-stop keeps it.
Its fields follow the freeze record's incident: an `incidentId`, the wall-clock `at` as a label, how long the loop was silent on a monotonic clock, and whether the process was seen to end.
The owner kills the process, waits `PANEL_KILL_WAIT_MS` for its end, and kills it by its process id when it is still there; `termination` says whether the end was seen.
A process that ends on its own is stopped the same way, with reason `exited`, for the rest of that launch only.
An app-wide stop, such as a Linux scope stop or an out-of-memory stop of the whole app, can end the panels' processes before the app's own quit reaches them, and reads the same; so the next launch starts each `exited` panel again, and one that ends again is stopped again.
Every call waiting on it is refused with the stop's words; an unconfirmed outside effect is never replayed.

A stop is keyed by source, panel id, `live` or `draft`, and the code version stopped.
The live runtime stays stopped at any version: a reload, a reconnect or the crewmate's next save does not start it, and neither does a restart after an `unresponsive` stop.
Only the captain's Retry (`inf:plugins:retry`) or the panel's removal clears it.
A draft is stopped only at its version, so the next save is tried apart.
The snapshot carries `stopped` (why, when, and which version).
The panel's status mark says so, and its details hold the host's line with a Retry ("The status mark" below), outside the panel's code.
`lint_panel` says the panel is stopped, and its actions are refused.
Stopping is targeted: the panel's data, its drawing and every other panel stay; the `panels` switch and safe mode above remain the broad fallback.

## The status mark

What the host knows about a panel that its code cannot say is one small dot by the panel's name in the host's header, open or folded (`PanelStatusMark`, `src/renderer/src/personal/PanelStatusMark.tsx`; design skill `Panel.prompt.md`, "The status mark"): its background work stopped or paused, reads that keep failing (below), or an integration call waiting on the captain's approval card or turned down (`docs/integrations.md`, "How a panel reaches them").
Nothing above the panel's body moves it down: the frame's own line for a page that stopped answering stays where it was (`PanelStoppedLine`).
On rest and on Tab focus the mark says its most urgent line (`docs/keyboard.md`, "Facts shown on rest"), in this order: stopped, failing, waiting on you, paused, declined; its tone is the warning color for stopped or failing, the captain's for a call waiting on them, and idle for paused or declined.
A press, Enter or Space opens its details (`[data-panel-status-details]`), most urgent first, each section with the host's sentence and its one button: Retry, Ask the first mate, Ask again or Update panel; Esc or a press outside closes them and focus goes back to the mark.
A draft shows its own mark, without Update panel or Ask the first mate.
The phone draws the same mark with the same details as a popover (`docs/ios.md`, "Panels").

## Reads that keep failing

The app counts the reads of the captain's own live panels that it sees fail itself, one row per read, kept in memory (`PanelReadFailures`, `src/core/personal/panelReadFailures.ts`; the panels service's side is `PanelReadCounting`): a background job of the panel's own whose run threw, an integration action it called whose answer was refused or whose connection could not get ready, and an integration event the app looked for on its behalf and could not read.
A call waiting on the captain's approval or declined, a paused or switched-off integration, an app refusal such as an undeclared action, and paused or stopped background work are never failures: each has its own section.
Whether a panel's numbers look old is never judged: the count reads only what failed.
A panel added from elsewhere, a runbook's panel and a draft are their makers' to fix and are not counted.

A row is failing on the automation's rule for a look that keeps failing (`docs/automation.md`, "When every look fails"): at least `LOOKS_FAILING_LOOKS` failures in a row whose span, each failure counting for its read's whole cadence, reaches `LOOKS_FAILING_TICKS` of the app's tick period, an hour on the minute tick.
So an hourly job is failing at its second failed run, and a job every five minutes after an hour of failed runs.
The first read that works clears its row; new background code or a new drawing starts the panel's rows over, and a panel that leaves takes them with it.
The snapshot carries `failing` for each failing row: the read (`background` with its task, `call` with its place and action, or `event` with its place and event), the first failure's time, the tries, the newest answer cut to `PANEL_FAILING_ANSWER_MAX`, and whether the captain asked.

The first mate hears a row turn failing once (the `panel-reads-failing` wake, once per panel, code version and read), with the newest answer as words from outside, and puts up a card only when there is something to decide: a fix it can make, or a step only the captain can take, such as signing in again.
The mark's failing section says since when each read fails, that the panel still shows what it last read, and that it clears by itself, with Ask the first mate (`inf:plugins:ask-firstmate`): that tells the first mate once per row (`panel-reads-asked`), which finds the cause and starts one personal-workspace task to fix the panel's code, or names the captain's step on one card; the button then reads Asked, and the section says the first mate is looking into it.
The first mate's surfaces context lists each failing read on the panel's row: since when, the tries, whether the captain asked, and the newest answer under a key that names it words from outside.
`panelReadFailures.test.ts` pins the rule on an hourly job that hits a read limit.

## The panel log

Every panel's lines go to one file in the app's data folder, `logs/panels.log` (`AppPaths.panelLogPath`), with a window or without one (INF-2817).
An app opened from the Dock keeps none of its console, so a panel line sent there was lost: a panel whose saves were refused looked as if GitHub had stopped answering.
The file holds what a panel's code hands `context.log`, a throw its process logs, every line its process prints on either stream, and the host's own lines about panels: a stop, a paused `server.ts`, a workspace the app could not seed or watch.
A line starts with its ISO time, then `personal <id>:` for a captain's panel; a printed line says `stdout:` or `stderr:` after that, and a message of several lines keeps its later lines indented.
The panel process's spawner reads both of its streams line by line (`HostChildProcess.onOutput`, `src/main/host/panelProcess.ts`), always, so a panel that prints a lot never waits on a full pipe, and the last lines of a process that ended on its own still reach the file after its stop.
`PanelLog` (`src/core/panels/panelLog.ts`) is the one writer: it appends each line at once, makes only its own folder, and drops a line it cannot write, so the log never stops a panel or the app.
Past `PANEL_LOG_MAX_BYTES` (1 MiB) the file moves aside to `panels.old.log`, replacing the one before.
The personal-panel skill tells a crewmate building a panel where to read it.

## Panels for others (the plugin author's guide)

One plugin vehicle, Phase A (the captain's A1a-A4a; the runtime is `docs/ui-plugins.md`, "The one plugin vehicle").
A panel someone else adds is written EXACTLY like one a crewmate writes in the personal workspace: a directory with a `panel.tsx` whose default export takes `PanelProps`, built from `@infinitary/ui` and React alone, and a `manifest.json`.
The library, the skills, the tidy-up and the look above all apply.
What differs is where it runs and what it is served, and that is the host's call, never the author's.

**The manifest** is the same file with two more things a panel for others must carry: `name` (the maker, shown as the panel's attribution) and `version` (semver; an update is a new version).
A panel added from a folder on the captain's computer may leave out either one ("A folder's panel with no maker").
A panel inside a runbook, a folder its `runbook.json` lists under `panels`, carries neither: its runbook's name is its attribution and its runbook's version is its version (`docs/runbooks.md`, "Panels").
Its card views (`cards/<view>.tsx`) are checked and pinned with its panel when it is added, and a card, button or command its manifest names that the folder does not have refuses the whole folder.
The capability keys are the grant it asks for and the consent card words: `reads` (the app's own reads, `PANEL_READ_NAMES`), `sql` (published views, by their exact versioned names: `v_usage_v1`), `integrations` (each connection it uses, with its actions, events and why, listed on the card), `storage` (a byte cap under the store's own), `moves` (it queues, starts and drops the captain's tasks on the captain's click or key, in a line of its own on the card), and `actions` (the settings it may change by their action catalog names, each while the captain's click or key is in the panel, each on a line of its own on the card; `docs/ui-plugins.md`, "Changing settings").
The retired `net` and `secrets` are refused for every panel, saying to name an integration instead: a panel reaches a service outside your projects only through the captain's own connections, each action under its rule in Settings (`docs/integrations.md`, "How a panel reaches them").
There is no `server.ts`: a tree holding one is refused.
A panel in a repository's own `.infinitary/panels/` folder carries neither either: its repository is its attribution, its project's name the owner word in its header, and its commit its version (`docs/project-files.md`, "Panels").
A newer version of it that asks for more than was agreed never applies by merge; the agreed one keeps drawing and its status mark offers Allow, which asks again on the add card.
A runbook's panels are agreed on that runbook's own add card, which lists each with its grants, rather than on a card of their own; a runbook in the captain's workspace is served what its panels ask, as the captain's own panels are.

**Where it runs.**
In the frame realm: a sandboxed frame at a host of its own, loading the app's own React and `@infinitary/ui` from the shell's pinned lib (so it looks like the app), with `PanelProps` built over the bridge:

| `PanelProps` | In the captain's workspace | Added from elsewhere |
|---|---|---|
| `reads.subscribe(name, cb)` | the reads its manifest lists | the reads the captain agreed to |
| `reads.subscribe("sql", query, cb)` | its manifest's views | the views the captain agreed to |
| `store` | its slice | its slice, bound by the host - a panel names keys, never whose slice |
| `invoke` | its `server.ts` actions | rejects: no server code runs |
| `theme` | the shell's theme | the same, pushed over the bridge |
| `cards` | its cards on the stack (`docs/ui-plugins.md`, "A panel's cards"), through the card actions, at the front only while its frame holds the captain's focus | the same |
| `asks` | its header buttons' presses, with how each came (`click` or `key`), and F6 into it (`onFocus`) | the same, counted in its view state |
| `card` (a card view) | the card it draws, its data as last put up, how many times it was put up (`revision`), and the place it kept (`kept`, `keep`) | the same, its data, revision and kept place pushed as view state |
| `point`, `view` | pointing at tasks and the stack's open tasks, with `tasks.board`; `point.draft`, starting the captain's next message, whatever it reads | the same, through the actions declared for it, at work only while its frame holds the captain's focus |
| `keys` | the keys its own commands have now, by command id, drawn as this computer draws them with their `aria-keyshortcuts`, for the controls that do the same (`docs/keyboard.md`, "A panel's commands"); none in a crewmate's draft | the same, pushed as view state again whenever a key changes |
| `tasks` | its moves, when its manifest asks | the moves the captain agreed to, the same way |
| `settings` | `change` for the settings its manifest's `actions` names, while the captain's click or key is in the panel; this computer's own window only | the settings the captain agreed to, the same way |
| `integrations` | `list`, `show`, `call` and `on` over the integrations its manifest names, each action under its rule in Settings | the integrations the captain agreed to, the same way |
| `rail` (the panel itself) | whether it is collapsed, what it last kept, what it says it holds, and with `presence` `{ "code": true }` whether it shows and, off its rail, why | the same, its page running while collapsed or off its rail until it is let go, and `keep` for its next page's `kept` |

Nothing else is reachable, and the frame proves it rather than asks for it: no network (fetch, beacons, sockets, images or frames from a host), no `window.infinitary`, no parent page, no storage, no top-level navigation or popups, no `eval` or `new Function`, no module that is not its own or the lib's (`docs/live-prototype-security.md`, "The frame realm").
A panel that wedges its event loop is torn down to a quiet line with a Retry; one that throws shows "This panel stopped drawing."

**Shipping it.**
A project's panel ships by merging it into its repository's default branch, where it arrives off until the captain adds it in Settings → Panels.
The captain adds any other by talking ("add the panel from ...") from the public list ("Adding a listed one"),
an npm package (packed with its scripts never run),
a git repository (hooks off,
pinned to the commit) or a folder on the captain's Mac;
links are refused.
The app checks it exactly as it checks its own - the manifest, the import allowlist, the tidy-up's refusals, a compile - and then asks the captain once, on its own card, in the words of what the panel can read.
Nothing is added before the captain's click.
An update asks again when what it can read or do changes - moves and settings included - or when it stops naming the maker its title shows;
the captain takes it back with "remove my panel ...",
and the one switch in Settings takes every panel back at once.

**A folder's panel with no maker.**
A person's own folder is the one place a panel may come from with no `name`,
no `version` or neither. npm,
git,
a listed add and `pnpm listing:check` refuse it,
at the add and at every load of what they added.
A `name` that draws nothing, such as only spaces or zero-width characters, counts as none.
No maker is an empty value in the record and the snapshot (`by: null`), never a word standing in for one, and every reader draws it as the captain's own:
nothing follows the title in the header, on its cards, in Settings or in the remove question,
its row under Settings, Panels, Added gives only its folder and any version (`addedFromLine`, `src/shared/addedItemWords.ts`),
the feed says `added "My clock"`,
Observe says `added`,
and the first mate's surfaces list says `(added)`.
Its add card names the whole folder and says "It names no maker, so it shows as one of your own panels."
To take the maker off a panel already added, delete the `name` line and add the folder again:
the card says the new version no longer names it, even when nothing else changed, and the title changes only on the captain's click.
It is still an added panel: contained, served only what was agreed, run from its pinned copy, and refused with a `server.ts`.
Share goes by where a panel's files are, never by a missing maker, so it has none (`docs/listing-share.md`).
`src/core/plugins/folderMaker.bounded.test.ts` checks these rules on the real installer over every mix of place, `name` and `version`, and over every two updates.

**Writing and trying one.**
Write it in the personal workspace first - the build loop, `lint_panel` and `capture_panel` all work there, in the same kind of frame - then add the folder from elsewhere to see it contained: the same files, the same pixels, served only what the captain agrees to.
The one thing that works in the workspace and not contained is `invoke`: a panel for others brings no server code, so it reads its data through the reads and views it declares and keeps its own state in its store slice.

## Listing for others

A listing is one entry of the public registry,
the `registry` branch of this repository (`docs/public-ci.md`,
"The registry"):
a file that points at a panel or runbook in its author's own public GitHub repository,
whose schema `listingSchema` in `src/shared/listings.ts` owns.
It holds the id, the kind (`panel` or `runbook`), the name, a one-line description, the author's GitHub login, the repository's address and GitHub's number for it, the folder when it is not at the repository's top, the licence's SPDX name, and its versions, each a version number, a whole 40-character commit and the day it was listed.
A listing taken back keeps its file and gains `withdrawn` with a reason: `harmful`, `author` (its author took it back) or `gone` (its repository or commit is no longer there).

`pnpm listing:check` says whether a panel or runbook may be listed, outside the app:

```sh
pnpm listing:check path/to/tokyo-clock
pnpm listing:check https://github.com/octocat/panels --commit 7fd1a60b01f91b314f59955a4e4d4e80d8edf11d --folder tokyo-clock
```

It prints Pass and exits 0, or prints each refusal with its file and its fix and exits 1; a call it cannot read exits 2.
It fetches with the installer's own fetcher and judges with the installer's own `checkInstallTree` (`src/core/plugins/installTree.ts`), as a fresh app with nothing added would, so its verdict and its reason are the installer's; `src/core/plugins/listingCheck.integration.test.ts` holds the two to one answer.
The one difference is a missing `name` or `version`, which the installer takes from a person's own folder and a listing never does.
A panel's id is its folder's name, or the repository's when it is at the top.
Nothing the files hold runs.

A listing is public, so the check also refuses three things the app lets a person add for themselves (`src/core/plugins/listingScan.ts`):

- A key in a format of `KEY_FORMATS`, or the first line of any private key.
- A path in someone's home folder, `~/` included (`PUBLISHED_HOME_PATHS`, `docs/private-details.md`).
- No licence: a filled `LICENSE`, `LICENCE` or `COPYING` file, with no ending or `.md` or `.txt`, at the top of the panel's or runbook's own folder.
  A runbook takes no file without an ending, so its licence is `LICENSE.txt` or `LICENSE.md`.

The answer names the file and line and never the key or path, since it is printed in a public log.

## Adding a listed one

A person adds a listed panel or runbook by asking the first mate, or from Settings, Community ("In Community").
The app says shared and listed, and names Community, never plugin, extension or registry.

`ListingIndex` (`src/core/plugins/listingIndex.ts`) reads the public `index.json` at the first mate's computer once a day,
and again for each add, each Add it click, each look at an item's files and each window that asks for it fresh (`docs/sharing.md`, "The shared list").
The last answer stays in `cache/listings.json` in the data folder.
An index of a version this app does not know is ignored and the last answer stays;
a listing it cannot read,
or an id two listings claim,
is left out alone (`readListingIndex`,
`src/shared/listings.ts`).
A reading more than a day old still answers a search, which says so, but adds nothing, since it may miss a withdrawal.
A list that has not changed is not downloaded again: the request names the version kept, and GitHub answers that it still stands.

The first mate finds one with `app_state`'s `community.listings` read (`src/core/pi/listingSearch.ts`, "Finding one"),
each word of a listing between marks as data from outside (`docs/integrations.md`,
"Data from outside"),
each held to `listingSchema`'s length.
`install_plugin`'s own text says to search when asked to find or build one, to offer a match, and never to add one unasked.

`install_plugin` with `from: "listed"` takes a listing's id and nothing else (`src/core/plugins/listedAdd.ts`):

1. The index is asked for now, and the id resolves to its newest version: the repository, the folder and the one commit it lists.
   An id not listed or a listing withdrawn for any reason is refused.
2. An organization's `allowedInstallSources` judges that GitHub repository, as it judges any git address (`docs/managed-policy.md`, "Install sources").
3. The commit is fetched as any git add is, and refused when what came is another commit.
   Its files are kept byte for byte as committed:
   the line-ending settings,
   filters and encodings that change a checkout do not apply (`asCommitted`,
   `src/core/plugins/pluginSource.ts`),
   here and in the registry's own check.
4. The installer's own checks run, and the files must be the kind, id and version the listing names.
5. The consent card is the one every add raises.
   What it says the item reaches is read from the files, never from the index; from the listing it takes only the id, the version and the author's GitHub login, in its From row.
   A runbook's card adds that the first mate and crew will follow its guidance.
6. At Add it the index is asked for again.
   When it no longer lists that version at that commit, or withdrew the listing, nothing is added and a note says why.

A listed version never changes, so an index that names other files for the version a person already added is refused too.
The feed, the card and Settings name the author's GitHub login, never the name the files claim.
An item added by its listing takes a newer version after its repository is renamed, since GitHub's number for the repository stays; the same id over another repository is refused.
The record keeps the listing's id, version, author, repository number and folder (`plugins.listing_json`, `docs/saved-data/plugin-listing.md`).

### Finding one

One search in the core answers every window and the first mate (`searchListed`, `src/core/plugins/listingSearch.ts`), so the same words find the same items in the same order everywhere.
It takes words, a kind and a place to continue from over `inf:settings:listings:find`, and answers how many are shared and found of each kind and 20 rows, or the first six of each kind.
A row is the item's newest version with how it stands here: added, blocked, the person's own, or the newer version Update takes.
No window receives the whole list, so it may hold thousands of items.

- With no words, the item first listed latest comes first.
  A new version never moves an item up.
- With words, an item is found when it holds every one of them, in its name, line, author or id.
  Those holding them in the name come first, then those that need the line, then those that need the author or id; the newest settles a tie.
- When nothing holds every word, those holding the most of them follow instead.

An answer's `next` is its last row's own place in that order, never a count of rows,
so a reader who continues after the list was read again misses and repeats nothing that stayed as it was.

A key typed is answered from the list as last read; opening the page, Try again and a closed share task ask for the newest first, and the first mate's read when the kept one is a day old.
Nothing counts or keeps what is searched for.

A window from before this search, and the phone apps' page, still get the whole list over `inf:settings:listings:get`.
The phone finds in the rows it holds and lists them by name (`sharedItems`, `communityWords.ts`).

### In Community

Settings, Community is four tabs (`src/renderer/src/settings/CommunityTab.tsx`):

- **Find** (`CommunityLists.tsx`) is one search field over a list of runbooks and a list of panels,
  each opening on its six newest.
  Once either holds more than six, All, Runbooks and Panels under the field choose a kind, which stays while words are typed.
  A list's last button says Show all with its total and opens that kind alone, 20 rows at a time, each next page continuing from the last row (`useFound.ts`).
  A row says the item's name, author, version and one line, with Add.
  In place of Add, the person's own listed item says Mine, an added one says Added, and an added one with a newer version listed offers Update.
  The rest of the row opens the item's page ("An item's page").
- **Added** (`CommunityAdded.tsx`) is every runbook and panel added from elsewhere,
  with the lines and buttons its row has in Settings,
  Runbooks and Settings,
  Panels ("Updates and withdrawals"),
  which stay.
  The name of one added by its listing opens the item's page.
  Its address opens the page of the files at the commit added, or the folder as it is now for one added some other way than by its listing; a source that is not on GitHub is plain text.
- **Mine** (`CommunityMine.tsx`) is every runbook and panel the person made, shared or not (`docs/listing-share.md`, "Mine").
  The name of one the list holds, taken back or not, opens its page.
- **GitHub, Discord and X** is the project's own pages (`docs/release-notes.md`, "The star ask").

Community opens on Find, and then on the tab last used until the window closes (`communityTabs.ts`); nothing is saved.
A landing on a row or list shows the tab that draws it first, since a hidden row takes no focus.
Settings, Runbooks and Settings, Panels each hold one row that opens Community at its list in Find (`CommunityDoor.tsx`).
Find and Mine draw one reading (`useCommunity.ts`), so an item never stands differently in the two.

`communityLists` (`src/core/plugins/communityLists.ts`) answers the window over three channels, at the first mate's computer whichever window asks:

- `inf:settings:listings:find` gives a page of rows ("Finding one").
- `inf:settings:listings:look` gives what an item's page shows: what its files at the listed commit hold ("What an item holds"),
  and beside it `about`, what the list says of the item: its row, its versions with their days, a withdrawal, and the same author's other items.
  The files are fetched into a folder of their own that goes once they are read, so looking adds, stages and asks nothing.
- `inf:settings:listings:add` is the install the first mate's `install_plugin` runs,
  so it raises the same consent card, which comes forward in the window that asked.
  When nothing can be added it answers why (`LISTED_REFUSALS`), and the row says it.

A place the organization blocks is never fetched, to look or to add: its row reads Blocked by your organization, with no Add.
Out of reach, the rows of the last answer stay, with how long ago it was read.
A window whose first mate's computer is known, from its welcome, to run a version without these answers says to update it there, and draws no list;
one that has not heard that computer yet says the list is out of reach.
A computer with these answers and not yet Added's and Mine's keeps Find, and those two tabs say to update it there (`communityTabsNeedUpdateThere`).

### An item's page

A shared item opens on a page of its own over the four tabs (`CommunityItem.tsx`).
It says what the item holds, then the versions with the day each was shared, the license and the repository, then the author's other items, newest first.
Add, Update, Mine, Added or Blocked by your organization stands at its top as it does in Find's row (`useListedStands`, `ListedStands.tsx`).
The repository link opens the listed commit's folder,
and Report opens the issue form with the item and version filled in (`listingReportPage`,
`src/shared/releaseTracking.ts`).

The tabs stay drawn and hidden under the page, so Back and Escape return to the row it was opened from, at the same scroll, with the words typed and the rows read still there.
One of the author's other items opens in the page's place, and Back still returns to that first row.
A landing on a row or list closes the page.

An item that was taken back says so, with no Add, and its files are not fetched.
Files that cannot be fetched or used say why, with Try again, and the list's own facts still show.
Everything an author wrote is drawn as text.
A first mate's computer from before item pages answers a runbook's files and a panel's reach alone:
the page shows those, and the version, license and repository its row knew.

The iPhone,
iPad and Android apps have the same page without an item's details;
their Runbooks page updates and removes an added runbook,
and an added panel's Update and Remove stay in a window (`docs/ios.md`,
"Community").

### What an item holds

A runbook's page reads `inside`, which `runbookOutline` (`src/core/runbooks/outline.ts`) takes from the checked files as `Runbooks` serves them, never from what the author or the listing says of them:

- when the first mate uses it, the line its guide index serves (`guideMoment`), for a runbook with a guide and no `projects`, which keep a guide out of that index;
- which crewmates get its sections and skills, from each section's selector and the runbook's `projects` and `files` (`crewReachWords.ts`).
  A task must meet every condition on a line, and a selector this window has no words for is shown as the runbook writes it;
- its skills, each with its front matter's line and its text;
- its card parts, its panels' titles, and the built-in that adding it turns off.

A skill is a folder directly in the skills folder that holds a `SKILL.md`,
a card part is an HTML file in the parts folder or in a skill's folder,
and a panel folder named twice is one panel.
The public list counts by the same rule.
Every file is listed too, each opening as text.
The page says the runbook runs nothing, or that its panels do, in its consent card's words.

A panel's page shows what it reads, uses, moves, changes and keeps, in its consent card's words.

### What is checked across cases

Two rules are checked across cases against the real installer, the order of what is found against the real search, and what a page says is inside against the runbook as served.
`src/core/plugins/listedAdd.bounded.test.ts` runs every mix of what the index and the repository say at the ask and at the click:
an add never keeps files from a commit other than the one the index lists for that version,
and a look shows only that commit's files and changes nothing.
`src/core/plugins/listedAdd.property.test.ts` tries generated listing words:
no index text changes what a card says an item reaches.
`src/core/plugins/listingSearch.property.test.ts` tries generated lists, words and changes between two pages:
reading on page by page never loses or repeats an item that stayed as it was,
a new version never moves an item among the newest,
and every item found stands where its words put it.
`src/core/runbooks/outline.property.test.ts` writes generated runbooks to disk and reads each twice, for its page and as an added runbook:
the guide's line, the skills with their text, the panels, and the sections and skills each generated task's crewmate gets are the same in both.
`tests/e2e/listed-adds.spec.ts` drives the whole path through the first mate and `tests/e2e/community-lists.spec.ts` through Community, each from another computer's window too.

## Updates and withdrawals

What a read of the public list says of an item already added is kept on that item's own record (`plugins.listing_state_json`,
`src/core/plugins/listingState.ts`),
so it holds across a restart and with no network.
`AddedListings` (`src/core/plugins/addedListings.ts`) hears every read of the index, and the last kept answer again at each start.
A listing over another repository, or one the index does not hold, says nothing of the item; an index without the version added is older than the add, so nothing in it is newer.

| The list says | What happens |
| --- | --- |
| A newer version | Update on the row and one Activity line for that version, never a card or an update by itself |
| Withdrawn as harmful | The copy serves nothing from that read on, and one card says why with Remove and Turn back on |
| Withdrawn by its author, or gone | A quiet line on the row; the copy keeps serving |

Update on the row (`inf:settings:added:update`), or asking the first mate, is the listed add above at the newest version, with every one of its checks.
A runbook always asks, and its card shows each changed file before and after (`src/core/plugins/changedFiles.ts`).
A file that is not text, is over 16 KB, or no longer fits the 96 KB one card shows is named with a link to it at the listed commit, never left off.
A panel asks only when its reach changes, on the card its first add raised.
An update of a listed runbook leaves its switch as its owner set it.

A stopped item is kept from serving beside one the organization's policy blocks: its panel leaves the rail, its guidance and skills reach nobody, and a built-in it replaced serves in its place.
Its files and what its owner agreed to stay as they were.
The stop holds, whatever the list says next, until its owner presses Turn back on, on the card or the row (`inf:settings:added:turn-on`); its switch, the first mate and another add of it are refused.
Turned back on, it stays on while the list still calls it harmful; once a read no longer does, a later harmful mark stops it again.

Settings, Community's Added holds every one of them together ("In Community").
Settings,
Panels lists added panels under Added,
and Settings,
Runbooks shows the same on an added runbook's row:
author,
source and version,
what the list last said,
Update or Turn back on,
and Remove.
The phones' Runbooks page shows the runbook's part in the same words (`addedLines`, `src/renderer/src/settings/phonePages.ts`).
Items added by an address, a package or a folder show who made them when they name it, their source and version with Remove; nothing is read about them, and they update as before.

`src/core/plugins/listedUpdates.bounded.test.ts` checks three rules on the real installer, panel host and runbooks.
An update never widens what an item reaches without a card naming the new reach: every change between two reads a panel or a runbook's panel may declare.
A withdrawal only pauses, never changing a file, and a paused item serves nothing until turned back on: every run of three among nine events.
`tests/e2e/listed-updates.spec.ts` drives the whole path, across a restart and from another computer's window.

## Notes moved from AGENTS.md

Moved verbatim from `AGENTS.md` on 2026-09-24; `docs/README.md` lists this page.

- The build loop (talk-to-personalize Step 4, `docs/personal-panels.md` "The build loop"): the personal workspace is a workspace KIND (`repos.kind: personal`, `repoKindSchema`, migration 37 - the crew-posture rationalization's Task A, 2026-09-20, lifted it out of `delivery`, where it had been a third `live` posture) - `RepoRegistry.ensurePersonal` registers the workspace as repo `personal` on first need (`kind: personal`, autonomy on, its own project; its `delivery` column is written `local-only` and never read) and refuses its WHOLE policy patch with one message, and refuses to unregister it.
  A `spawn_crewmate` with `personal_ui: true` (intent `kind: "personal-ui"`) is bound to it by the host whatever repo_id came along; `renderIntentBrief` writes no `Delivery:` line for it and appends the in-place sentence, the workspace path, what to read first, the checks before every report and the existing surfaces, and `deriveRigor` stamps no tier (rigor exists only where a change lands through a gate).
  A personal task has NO worktree (`worktreeDir`/`branch` empty, cwd = the workspace; `resumeTask` falls back the same way), holds `lint_panel`/`place_panel`/`capture_panel` (`src/core/pi/panelTools.ts`, entries of the crewmate tool spec both runtimes generate from, `docs/claude-client.md`; `CrewmateSpec.onLintPanel`/`onPlacePanel`/`onCapturePanel`, absent elsewhere), and every settle mode but `finished` and any settle-effect card is refused on it.
  `PersonalExtensions.beginLiveTask` stamps the task onto `manifest.json` `origin.taskId` of every extension with uncommitted changes on each reconcile (the running dot follows the first save; `src/core/personal/liveWorkspace.ts` is the git plumbing), and the rails keep the last commit, or the tree the crewmate placed, while the working files run apart as a draft ("Built apart", "Placed on the rail"); a report on a personal task is the commit (`commitTurn`: stamp, lint to the timeline, commit under the app identity with the report as subject+body, only when the tree changed), and once it lands the report routes as any other; the first mate closes the verified build with `settle_task` done, why `finished` (`done`/`finished`, feed line `built in place - <title>` (`TaskDelivery.mode: "in-place"`)); a commit that fails routes nothing and wakes the first mate (`commit-failed`); a note alone does not hold the turn and stays after the done close.
  The capture is `HostCapabilities.capture`: Chromium's `Page.captureScreenshot` on a hidden themed copy of the docked panel, drawn offscreen except on the Mac.
  The screenshot draws a fresh frame before it copies one, the live window's theme is never written, and each picture has one 20-second bound.
  The PNGs go under `crewmates/<taskId>/captures/`.
  The panel's own drawing is in its frame, so the copy reads each frame's markup and CSS inside that frame and sets it back as a script-free frame of the same size.
  App data reaches a panel only through declared reads: `manifest.reads` ⊆ `PANEL_READ_NAMES` (`quota.snapshot`, `tasks.board`, `feed.recent`), served by `bindReads` over the read executor as `PanelProps.reads`; undeclared throws.
  Step 1's `personalize remove` deletes and commits and refuses while a personal task is building the extension; the words extension/plugin still reach no user surface.
  `tests/e2e/personal-panels.spec.ts`'s second half is the binding flow through the mock provider.
- Personal panels, the authoring half (talk-to-personalize Step 3, `docs/personal-panels.md`): the app's design library IS the panel library, so Step 3 adds a component by exporting it from `src/renderer/src/design/index.ts` and nothing else moves (Step 2's `hostModules.ts` publishes that namespace as `@infinitary/ui`).
  It gained the five frame-era looks as components - `design/panel/`: Row, FeedLine, MicroLabel, Empty, Disclosure - spec'd in the design skill's `components/panel/Panel.prompt.md`.
  The authoring skills are `resources/personal-workspace/skills/` (`personal-panel`, plus one per data source) and are seeded into the workspace's `.claude/skills/` together with the app's OWN design skill, copied whole and self-healed EXACTLY (`src/core/personal/workspaceSkills.ts`, called from the workspace seeder): an app-owned skill a crewmate edits is restored, and `captain/` and the extensions are never touched.
  The skills are the one home of the authoring rules - `skillText.test.ts` pins that no persona prompt and not the workspace's own `AGENTS.md` repeats a sentence of them, the same structural pin the card contract has.
  `pluginLint` (`src/core/plugins/pluginLint.ts`) refuses emoji (in code and in a manifest title), an external URL in panel code and a direct `window.infinitary`; warns naming the NEAREST token on a raw color, type size, radius or shadow and on a second accent family (the scale is `src/shared/designTokens.ts`, kept in sync with the token CSS by its own test); notes a list with no empty state; and rewrites nothing.
  Evidence: `tests/fixtures/personal-skills/` is one real extension per data skill, compiled and mounted by the real host in `tests/e2e/ui-kit-panel.spec.ts` and lint-clean in `personalFixtures.test.ts`.
  The gallery seam (`design/fixtures/`) is off unless the window's own localStorage carries `infinitary.designFixtures`.
- Hardening the personal panels (talk-to-personalize Step 5, the last; `docs/personal-panels.md` "Hardening"): the host-owned switch is one preference row, `panels` on `ShellPreferences` (`{ enabled, offReason }`), written ONLY by `ShellPreferencesService.setPersonalPanels` - the Settings control over `inf:settings:panels:set`, and the safe-mode boot.
  The first mate never writes it (`personalize` has no action for it) and its context says where it is instead, because the switch exists for when a panel is what went wrong.
  Off is the CORE's, never the rails': `PersonalExtensions.setEnabled(false)` disposes every `server.ts` process, forgets every compiled panel, stops the watcher, and pushes ONE empty snapshot - so a background task stops ticking and a server action is unreachable, not merely hidden - and started off the service does not seed, scan for runtime reconciliation or compile; `ShellPreferencesService.subscribe` is the wire, so the preference and the unmount land in the same tick.
  Safe mode is a marker, because a crash writes no report (`src/core/personal/safeMode.ts`): every launch writes `pending` into the `launch` settings row before anything a panel could reach and clears it after `EARLY_LAUNCH_MS` (10s) or on a clean quit (`LaunchWatch.dispose`, from `startCore`'s dispose); two launches that never settled and the third writes the switch off with reason `safe-mode`, which is a feed line, the Settings row's words, and a context line - then starts the count over.
  `INFINITARY_EARLY_LAUNCH_MS` widens the window in dev/e2e only.
  The reason always travels (`panelsOffLine`): an off switch with no reason reads as a setting the captain forgot.
  Observe gained the fourth kind for it.
  `tests/e2e/personal-panels-hardening.spec.ts` is the acceptance, and its crash fixture is a real SIGKILL before the settle, not a stubbed counter.
