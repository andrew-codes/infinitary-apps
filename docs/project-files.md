# Project files

A repository can keep automation rules, runbooks, panels and some of its own settings beside its code, in a `.infinitary` folder at its root.
The app reads that folder as committed on the repository's default branch, turns each rule in it into an automation of the project the repository is in, and lays the settings over the repository's own.
A rule runs, and a setting applies, only as the captain approved it: by merging the change that wrote it, or by an Apply in Settings.
While a working branch is set, a merged change applies once it reaches the default branch, and waits for Apply if it gets there in one squashed commit.
Everything the app grants stays in the app; a file can declare a rule but never turn it on, approve it or widen what it may do.

## The folder

```
.infinitary/
  settings.json         the repository's scope, rigor, requireChecks, workingBranch and ownPlaceCommands
  rules/
    outside-intake.json  the rule's name and when it runs
    outside-intake.md    its prompt, as the first mate gets it
  runbooks/
    release/             one runbook of the project, by its folder's name
      runbook.json       its manifest
      firstmate.md       and the files the manifest names
  panels/
    deploys/             one panel of the project, by its folder's name
      manifest.json      its manifest
      panel.tsx          and its code
```

A rule is a pair: `rules/<key>.json` and `rules/<key>.md`, where the file name is the rule's key.
A key is lowercase words joined by hyphens, at most 64 characters.
The JSON file takes `name` and `when`, and an optional `$schema`:

```json
{
  "$schema": "https://docs.getinfinitary.com/schemas/project-rule.schema.json",
  "name": "Outside intake",
  "when": { "kind": "daily", "times": ["09:00"], "timeZone": "America/New_York" }
}
```

`when` is one of every schedule Setup offers except events: `every` with `minutes`, `daily` with `times` and an optional `timeZone`, `weekly` with `days` too, and `once` with an `at` that names its offset.
A daily or weekly rule without a time zone runs in the time zone of the computer that runs the first mate.
The repeating floor is the app's: a rule may not run more often than every 15 minutes, and two times of one day stay 15 minutes apart.
Each file holds at most 64 KB of UTF-8 text.

The schema the app parses these files with lives in `src/shared/projectFiles.ts`.
Its JSON Schemas for editors are rendered from it into `docs-site/public/schemas/` (`node scripts/generate-project-file-schemas.ts`, checked by `pnpm check`), so the docs site publishes them at `https://docs.getinfinitary.com/schemas/project-rule.schema.json` and `project-settings.schema.json`.

## Settings

`settings.json` may set four of its own repository's settings, each optional, and an optional `$schema`:

```json
{
  "$schema": "https://docs.getinfinitary.com/schemas/project-settings.schema.json",
  "scope": "The harbour tide tables and their website.",
  "rigor": "reviewed",
  "requireChecks": true,
  "workingBranch": "staging",
  "ownPlaceCommands": ["pnpm check:changed", "pnpm test:repeats"]
}
```

- `scope`: what work belongs in the repository, as the first mate reads it; at most 4,000 characters.
- `rigor`: its standing rigor, `quick`, `standard` or `reviewed` (Quick, Default or Careful), which new tasks in it take.
- `requireChecks`: Require pull request checks; `false` reads as the record that the repository runs none, so its changes merge without waiting for checks.
- `workingBranch`: its Working branch, the branch new work starts from, is brought up to date with, and is offered onto (`docs/forge.md`, "The working branch"); a git branch name of at most 250 characters.
  The file itself is still read from the default branch, and the name is not checked against where the project lives until work starts from it, which a missing branch refuses.

It may also list `ownPlaceCommands`: the commands that take their own place in a computer's load line, each the program and its leading arguments.
The list is no setting the app lays over its own, so Settings shows nothing for it and no Apply waits on it: only `infinitary-load-axi run` reads it, from the working copy it runs in, and starts a listed command at once, with no hold (`docs/heavy-runs.md`, "A listed command").
An app from before the list reads a file naming it as faulty and keeps the settings it last applied.

The settings stay with their repository, as in the app: in a project of two repositories, one file sets only its own.
A key the file names wins over the app's own saved value, which stays beneath it unchanged: removing the key returns the app's value.
A key the file leaves out keeps the app's value, which stays editable in Settings and through `project-settings`.
The registry lays the applied file's values over the repository's saved row (`RepoRegistry.viewOf`, `src/core/workspace/repoFileSettings.ts`), so every reader of a repository, from a new task's rigor to the first mate's context, gets the value in effect.
The applied settings are kept as `repos.file_settings_json` with their commit and are written only by `ProjectFileRules` through `RepoRegistry.applyFileSettings`.

They take effect by the rule in "Which text runs": a read takes the file's settings only when every commit since the applied one that changed `settings.json` landed through a merge that counts as the captain's, and otherwise the change waits for Apply.
A repository's first read applies a file that sets nothing at once, and a file that sets something waits for Apply, as a repository joining the app brings its file as a change the captain did not merge.
While a recorded no-checks finding would change Require pull request checks, a file that sets it keeps its value: the record is neither written nor ended.
A faulty `settings.json` keeps the settings last applied and clears a waiting change.
Each applied or waiting change is an Activity line on the project.
A push that leaves a waiting change's settings as they were moves the commit Apply takes to the new head, and Settings reads it again, with no further line.

## What stays in the app

A file that names anything the app grants is refused by name, as is any key its schema does not take.
The granted names include turning a rule on (`enabled`, `state`), the captain's authority, autonomy, asking before merging, a cost limit, standing answers, directions, secrets, permissions, the computer it runs on, folders and addresses, and the project (`PROJECT_FILE_GRANTS`).
A rule belongs to the project of the repository whose file declares it, so a file names no project.
Tags,
delivery,
Ask before merging,
Show a note when work merges on its own,
Decision cards,
the cost limit,
the folder,
the computer,
Runs in,
the address,
the name and the key stay in the app;
`settings.json` takes no `tags` key,
and one makes the file faulty by name.

## Reading the files

`ProjectFileRules` (`src/core/projectFiles/projectFileRules.ts`) reads every registered repository's folder in its folder on the computer that runs the first mate.
It reads git's object store at the default branch's commit (`git ls-tree`, `git cat-file`), never the checked-out files, so uncommitted edits and other branches never reach a rule.
It reads at start, once a minute when the default branch moved, and before each run of one of a repository's rules, fetching the default branch first.
A read that fetches nothing first reads, with no git, the files the git folder keeps those refs in and the identity of its `packed-refs`, and keeps the last commit while they are unchanged (`ProjectFilesHeads`), since the whole read takes five to eight gits and on Linux each git start holds the main thread 10 to 30 ms.
Once one changed, it lists the refs the default branch's commit is read from in one git, reads origin's `HEAD` from its file in the git folder, and keeps the last commit while both are unchanged, as when git packs its refs and no ref moves.
A default branch the checked-out branch decides is read whole each time, and so is one in a repository whose refs git keeps in a reftable unless origin's `HEAD` names a branch origin has; a reftable folder's read always lists its refs in one git; a change to the repository's remotes alone, with no ref moving, is read at the next read that fetches first or finds a ref moved.
A read runs in the background and never holds up the Scheduler's tick: a due file rule waits for a read of its repository that fetched first since it came due (`SchedulerOptions.fileRuleReady`), then runs, with what it last applied when the fetch failed.
A repository whose folder or default branch cannot be read changes nothing: its rules keep what they last applied.
The personal workspace has no project files.

Every write goes through the Scheduler, the rules' one writer (`Scheduler.adoptFileRule`, `applyFileRule`, `retireFileRule` and `followRepository`).
A file rule's row keeps its repository, key and the commit whose text it runs (`schedules.source_repo`, `source_key`, `source_commit`), and each run keeps the commit it ran (`schedule_runs.source_commit`).

## Which text runs

A new rule arrives turned off, as a draft with no captain behind it, and runs only once the captain turns it on in Settings or asks the first mate to.
Turning it on stamps the captain's authority, as for any draft.
A draft follows its file: each read gives it the file's text.

A rule that is on, or paused, takes new text at a read only when every commit since the text it runs that changed its two files landed through a merge that counts as the captain's.
Every merge the app makes counts as the captain's, whoever sent it: the captain's merge card click, his words to the first mate, the project's autonomy or a standing merge direction, as he granted each (`ChangeReceipt.approved`, `src/core/projectFiles/captainMerges.ts`).
It counts only when the host put in a version its approval covers: the approved head, or one an accepted repair carried the approval to (`MergeAuthorization.lineage`); for a merge with no kept approval, or a reviewed pull request, the version the app sent.
A merge whose host put in a push made after that version, as a host whose merge names no version may, waits, and so does one the app found already made on the host, even of the approved version: `ChangeReceipt.approved` is false for both.
A merge the app sent whose answer never came is its own when a later read finds it made at the version it sent, whether that read follows the request, a later try or a later run, and counts as any merge it sent does; one found made at another version waits (`mergeResult`, `src/core/storage/mergeReceipt.ts`).
A merge the host's own merge queue made of the version a kept approval handed to it is the app's own too, until a read finds the host took it out of the queue, after which the app sends nothing unasked; one made after that removal, or at another version, waits (`mergeResult`).
A merge commit lands each commit it brings in; a squash or a batch lands its one commit.
In a project that lives only on the computer, a local merge lands every commit between where the default branch stood and where it left it, a fast-forward included: its receipt names both commits (`ChangeReceipt.from`, `src/core/orchestrator/localLandReceipt.ts`).
On a plain Git host, the merge's push lands every commit between where the host's default branch stood just before the push and the head it sent: the merge approval's receipt names both commits (`MergeAnswer.from`, `MergeAuthorization.receipt.from`).
On GitHub, a rebase merge lands every commit it wrote onto the default branch: the app reads where the default branch stood before it from the repository's activity, so the receipt names both commits, for the task's own pull request and a reviewed one alike (`MergeAnswer.from`, `MergeReview.receipt.from`).
The app counts the rewritten suffix ending at that merge only when the subjects and file changes match the nonempty commits of the sent version in order; a preceding push in the same activity range does not count.
When GitHub does not list that merge within about two seconds, or the source commits are unavailable or do not match, only the merge's last commit counts, and a change an earlier commit made waits for Apply.
On GitLab, a merge without squash under the project's fast-forward merge method moves the default branch straight to the merge request's head: the receipt names that head and the start of the diff version GitLab merged, so every commit of that version counts, for the task's own merge request and a reviewed one alike (`MergeAnswer.from`, `MergeReview.receipt.from`).
When GitLab's answer names no diff version for the merged head, only the head counts.
A change merged outside the app, by someone else on the project's host, by hand before the app's merge, or pushed straight to the default branch, waits: Settings shows Before, After and Apply, and the rule runs its last applied text until the captain applies it.
A merge the app sent with no kept approval, which the host's own merge queue took, is not one: the queue's merge of the version handed to it counts as any merge the app sent does, and one made at another version waits (`TaskDelivery.handedToQueue`, `mergeResult`).
A default branch rewritten so it no longer holds the commit a rule runs also waits for Apply.
A change that removes a rule's files deletes a draft at once and otherwise waits for Apply, which deletes the rule.
A merge the app reads back from the host, after the host answered it as still merging or its answer was lost, names the commits the host's reading names: on GitLab, a merge request merged by the project's fast-forward merge method without squash names the head it left the default branch at and the start of the diff version GitLab merged (`ForgePull.mergedFrom`, `MergeReview.receipt.from`).
When such a merge counts as the captain's, every commit of that version counts; one the app found already made keeps the start on its receipt and still waits (`changeOutcome`).

Changed text is a new revision of the rule, and a delivery not yet handed to the first mate is taken back, as for an edit in Setup.
No read turns a rule on, pauses it or stamps the captain's authority; only a merge that counts as the captain's, or Apply, stamps it.

## Apply

Apply in Settings → Automation, or on the phone's rule page, sends `inf:automation:apply` with the rule and the commit of the change it showed (`automation-apply` in the catalog, the captain's alone).
Apply in Settings → Projects, on the repository's page, sends `inf:repos:apply-file-settings` with the repository and the commit of the settings change it showed (`project-file-apply`, the captain's alone).
The app reads the repository again and refuses when the waiting change is no longer at that commit, so Apply never takes text the captain did not see.
A repository's reads and its Applies of runbooks and panels take turns (`ProjectFileRules.applyInTurn`):
a read that comes due while an Apply replaces a kept copy starts after it,
so no read shows the change just applied as waiting again.

## Faults

A file that cannot be read, is not text, is not valid JSON, names a grant, holds a key its schema does not take, or holds an invalid value is a fault named by its path.
A rule file with no partner, an empty prompt, a key that is not lowercase words, a schedule under the floor, a time zone that does not exist, or a changed `once` time that has passed is a fault too.
A key of lowercase words longer than 64 characters is the same fault, whose words name the limit and say a shorter name passes (`badRuleKeyOf`).
Any other file in the folder is named as one the app does not read.

A fault holds back only what it declares: a rule file holds back its own rule, `settings.json` holds back the settings, and the rest stays applied.
Whatever is held back keeps its last applied version.
Settings → Projects names each fault and the commit read, on the project's page.
The first mate hears once per default-branch commit that holds faults (the `project-files-faulty` wake) and tells the captain on a note.

## Runbooks

Each folder under `.infinitary/runbooks/` is one runbook for the project the repository is in, read whole from the default branch by `src/core/projectFiles/runbookFolders.ts`.
Its `runbook.json` takes the bundle's manifest (docs/runbooks.md) with its `id` equal to the folder's name; its author is the repository and its version the commit.
It may not declare `wakes`, `offers`, `startsOff`, `projects` or `naming`: each is refused by name, as a fault.
`replaces` may name only a built-in runbook, which it turns off for its own project's tasks while it is on.
A manifest naming `panels` lists folders inside the runbook's own folder, each checked and shown as a project's panel is ("Panels").
A folder holds at most 400 files and 8 MB, of plain files only; its 64 KB cap per file does not apply.
A repository brings at most 20 runbooks (`PROJECT_RUNBOOK_FOLDERS`), those already added first and then by name, since each is written to the data folder before anyone adds it; every folder past that is a fault.
A folder's name is lowercase words joined by hyphens, and a folder or file whose name leaves the folder it is in is a fault and is never written.
The editor's schema is published at `https://docs.getinfinitary.com/schemas/project-runbook.schema.json`.

A runbook arrives off and serves nothing.
Turning it on in Settings → Runbooks, or the first mate's `app_change runbook`, puts up the host's add card, which names the repository and commit (From), what it reaches (Reaches) and any built-in it turns off for the project (Turns off).
The captain's Add it copies the version the card showed into the data folder (`<userData>/project-runbooks/`, written only by `ProjectRunbooks`), and only that kept copy serves.
A version that landed since the card went up is not the one it adds.
The card outlives a restart of the app, so what it showed is saved beside the switches; a card out of date adds nothing and says so in the feed.

A later version replaces the kept copy at once only when every commit that touched the runbook's folder since the kept one landed through a merge that counts as the captain's, the rules' own rule ("Which text runs").
Any other change waits for Apply in Settings → Runbooks, which shows each changed file Before and After; the kept copy serves meanwhile, and Apply is refused when the change moved since.
The phone's Runbooks page shows the same text beside its Apply, and the first mate's `app_state` names the changed files without it.
A change that landed while the add card was up is judged the same way at the next look, since Add it adds the version the card showed.
A removed folder of a runbook that is on waits for Apply the same way, and Apply turns it off; one that is off goes at once.
A faulty version holds back only its own runbook, whose kept copy keeps serving, and the fault shows with the others.

A project's runbook serves after every built-in, added and personal runbook, and only to tasks of its own project: its crew sections and skills, its card sections and reader offers.
The first mate's guide index lists it last, naming its project.
A computer that runs work gets the same text and skills inside the task when it lists the `project-runbooks` contract change; an older one takes no turn of such a task until it updates.
An administrator's `disableRepositorySkills`, the home's or the task's computer's, serves none, and each row says why (docs/managed-policy.md).

## Panels

Each folder under `.infinitary/panels/` is one panel for the project the repository is in, read whole from the default branch by `ProjectPanels` (`src/core/projectFiles/projectPanels.ts`), the one writer of `<userData>/project-panels/`.
It is checked as an added panel is (docs/ui-plugins.md), from its own `manifest.json` and code, and needs no `name` or `version`: its author is the repository and its version the commit.
A tree holding `server.ts` is refused by name, since a panel from a project's folder may not run code of its own in the app, and so is any other refusal the panel check names; each shows as a fault of the folder.
A folder's name is lowercase words joined by hyphens, at most 39 characters, and a repository brings at most 20 panel folders, those already added first and then by name, with the same per-folder caps as a runbook's.

A panel arrives off and draws nothing until the captain adds it; each version a read finds is checked and built into the panel cache to name its faults, and none of it runs.
Turning it on in Settings → Panels,
under From your projects,
puts up the host's add card,
whose title says the panel is from the project,
never by it,
and which names the repository and commit (From) and what it reads,
which integrations it calls,
which task moves it makes and which settings it changes.
The captain's Add it copies the version the card showed into the data folder and records those grants; only that kept copy draws, and its first add sets it to show in its own project only (`panelProjects`, docs/personal-panels.md).
Its id on the rails joins its folder's name and a mark of its repository and its path there, so two panels of one name, in two repositories or two places in one, never clash with each other or with a panel of the captain's own.
Its saved data and settings are keyed by its repository and folder, so they stay across a new version and across the panel being turned off and on.

A later version within the agreed grants follows the runbooks' rule ("Runbooks"): it replaces the kept copy at once when every commit that touched its folder since the kept one landed through a merge that counts as the captain's, and otherwise waits for Apply in Settings → Panels.
A version that asks to read or do more than was agreed never replaces the kept copy by any merge.
The kept copy draws on, its status mark on the rail says a newer version asks for more, and Allow there or in Settings → Panels puts up the add card naming the new grants; Add it draws the new version and records them.
A faulty version holds back only its own panel, whose kept copy keeps drawing.
A removed folder of a panel that is on waits for Apply, and Apply removes it; one that is off goes at once.

A project's panel draws only while its repository is in the project it was added in.
The panels switch in Settings → General and safe mode take project panels away with the rest, and the list of panels not shown names each one with its project.
An administrator's `disableRepositorySkills` shows none, and Settings → Panels says why (docs/managed-policy.md).
The phone's Panels tab draws a project's panel as the computer does, with its project's name as the owner word in its header, and its status mark's Allow sends `inf:plugins:allow` to the computer.

A panel a project runbook lists is added with its runbook: the runbook's add card names the panel's reads and grants beside the runbook's, and Add it records both.
It draws while its runbook is on, in that project; a later version of the runbook whose panels ask for more never applies by merge, and its Allow puts the runbook's add card up again while the runbook's kept copy serves.

## Projects and moves

A file rule belongs to the project its repository is in.
A repository moved to another project takes its rules along, and the move card counts them in a sentence of their own that says they arrive turned off (`moveImpact`).
They arrive turned off with no captain behind them, as a repository joining a project brings its rules, and keep their history; the captain turns each on again in its new project.
A repository taken off the app retires its rules with their history.
A repository joining the app brings its rules turned off, each waiting for the captain to turn it on.
Its runbooks follow it the same way: a move forgets each one's switch and kept copy, so it arrives off in the new project and its add card asks again, and the move card and the setup card count them.
An add card still up names the project it was raised in, so it goes with the move and its Add it adds nothing.
A repository taken off the app stops its runbooks at once, their copies and switches gone, with one feed line.
Its panels follow too: a move leaves each one's saved data and puts it back to offered, off, in the new project, the move card and the setup card count them, and a repository taken off the app takes its panels off the rails at once and clears their saved data and kept copies.

## In Settings and on the phone

Settings → Projects shows each setting a repository's file sets as from the file, with the commit it was applied at, reads it without a control to change it, and says to change the file on the default branch.
A setting the file leaves out keeps its control.
A waiting change to `settings.json` shows on the repository's page with each setting it changes, Before and After (a removed key's After is the app's own value), and Apply.
`project-settings` refuses a change to a value the file sets, naming the file and the keys.
The phone's project page reads a file-set rigor as fixed, with the same line.

Settings → Automation lists file rules with the others.
A file rule's Setup names its file and commit ("From `<repository>/.infinitary/rules/<key>.md` at `<commit>`"), reads its name, times and prompt without editing them, and says to change the files on the default branch.
Its History names, under each run's details, the file and commit that run took its text from.
`automation-edit` and Save refuse a change to a file rule's name, schedule, prompt or project, naming its files, and `automation-delete` and `cancel_schedule` refuse to delete it; pausing and resuming work as for any rule.
A computer or phone on a build from before file rules does not see them, and its save of one is refused (`src/core/connection/automationCompatibility.ts`).
A window on a build from before the file's `workingBranch` reads the repository without it in the file's settings and without a waiting change that moves it, and shows the branch in effect in its own field; a computer that runs work leaves its merge-card line out for such a home (`src/core/connection/projectFileCompatibility.ts`).
The phone's rule page shows the source line, the waiting change and Apply.

## On a merge card

The merge card's host strip says what merging does to the repository's rules, one sentence each, from the paths the change touches under `.infinitary/`, such as "Merging changes the Outside intake rule's prompt."
A change to `settings.json` says what it does to each setting, such as "Merging sets this repository's rigor to Careful.", "Merging sets this repository's working branch to staging." or "Merging returns this repository's scope to the one saved in the app.", and names only the file when either version is faulty.
A change to a runbook's folder says what it does to that runbook: "Merging adds the Release runbook to Harbour; it arrives off.", "Merging changes the Release runbook's first-mate guide." or "Merging removes the Release runbook."
A change to a panel's folder says the same of that panel: "Merging adds the Deploys panel to Harbour; it arrives off.", "Merging changes the Deploys panel; a version that asks to read or do more waits for your Allow." or "Merging removes the Deploys panel."
The paths and settings are read with the change's lines (`WorkspaceService.changeLines`,
`projectFolderChanges`),
so a change built on another task's approved version names only what its own commits do to the rules;
that task's own merge card names the rest.

## What the first mate hears

The first mate's prompt for a file rule's run names the repository, the file and the commit it was declared at.
`automation.list` gives each file rule its `source` and any waiting change (`pending`), and `files` lists each repository's faults.
The scope, rigor and working branch the first mate reads for a repository are those in effect; `project-settings`'s current value adds `fileSettings`, what the file sets and any waiting change.
