---
title: Project files
description: Keep a repository's automations, runbooks, panels and some of its settings beside its code, in a .infinitary folder, so everyone who works on it shares them.
---

A repository can keep some of its own settings, its automations, its runbooks and its panels beside its code, in a `.infinitary` folder at its top.
Everyone who adds the repository to Infinitary then shares its settings, automations, runbooks and panels, and a change to them is reviewed and merged like any other change.
Infinitary reads the folder only from the repository's default branch, so an edit on another branch, or one not yet committed, changes nothing.
A file can describe a setting, an automation, a runbook or a panel, but never approve anything for you: a new automation, runbook or panel waits for you to turn it on.

## The folder

```
.infinitary/
  settings.json
  rules/
    weekly-tidy.json
    weekly-tidy.md
  runbooks/
    release/
      runbook.json
      firstmate.md
  panels/
    deploys/
      manifest.json
      panel.tsx
```

- `settings.json` sets the repository's own settings.
- Each automation is a pair of files in `rules`: a `.json` file with its name and when it runs, and a `.md` file with its prompt.
- Each folder in `runbooks` is one runbook for the project.
- Each folder in `panels` is one panel for the project.

Infinitary reads no other file in the folder, and names any other file it finds there on the project's page.
Every file is optional, and each file outside `runbooks` and `panels` holds at most 64 KB of text.

## Settings

`settings.json` can set four of the settings on a project's page in **Settings → Projects**.
Each one is optional:

```json
{
  "$schema": "https://docs.getinfinitary.com/schemas/project-settings.schema.json",
  "scope": "The website and its blog.",
  "rigor": "reviewed",
  "requireChecks": true,
  "workingBranch": "staging"
}
```

- `scope` is the project's **Scope**: what work belongs in it, as your first mate reads it, in at most 4,000 characters.
- `rigor` is its **Rigor**: `quick`, `standard` or `reviewed`, for **Quick**, **Default** or **Careful**.
  New tasks in the project start at this rigor.
- `requireChecks` is **Require pull request checks**.
  `false` says the repository runs no checks on its pull requests, so its changes merge without waiting for checks.
- `workingBranch` is its **Working branch**: the branch new work starts from and goes into.
  The file itself is still read from the default branch.

A setting the file names shows on the project's page with the file and the version it came from, and changes only in the file.
A setting the file leaves out stays yours to change in Settings, and removing a setting from the file brings back the value Settings kept.
In a project of several repositories, each repository's file sets only its own settings.

## Automations

Each automation is two files with the same name, its key: lowercase letters and numbers in words joined by hyphens, such as `weekly-tidy`, at most 64 characters.

`rules/weekly-tidy.json` gives its name, at most 80 characters, and when it runs:

```json
{
  "$schema": "https://docs.getinfinitary.com/schemas/project-rule.schema.json",
  "name": "Weekly tidy",
  "when": {
    "kind": "weekly",
    "days": ["monday"],
    "times": ["09:00"],
    "timeZone": "Europe/Berlin"
  }
}
```

`rules/weekly-tidy.md` is its prompt, as your first mate gets it:

```md
List the tasks in this project that waited over a week.
Say which ones to drop.
```

`when` takes one of four kinds, the same schedules as **Setup** offers except **When something happens**:

| Kind | Fields | Example |
| --- | --- | --- |
| `every` | `minutes`, at least 15 | `{ "kind": "every", "minutes": 60 }` |
| `daily` | `times`, and an optional `timeZone` | `{ "kind": "daily", "times": ["09:00", "17:30"] }` |
| `weekly` | `days`, `times`, and an optional `timeZone` | `{ "kind": "weekly", "days": ["monday", "thursday"], "times": ["08:00"] }` |
| `once` | `at`, a date and time with its offset | `{ "kind": "once", "at": "2027-03-01T09:00:00+01:00" }` |

- Times are on a 24-hour clock, such as `"17:30"`, and two times of one day are at least 15 minutes apart.
- Days are written in English and lowercase, from `"sunday"` to `"saturday"`.
- `timeZone` is a name such as `"America/New_York"`.
  Without one, a daily or weekly automation runs in the time zone of the computer where your first mate lives.

Infinitary lists each automation in **Settings → Automation** with the file and the version it came from.
A new one starts as a draft and runs only once you turn it on, as for any automation (see [Turn it on](/automation/#turn-it-on)).
**Setup** shows its name, times and prompt but does not edit them: change its files instead.
You can still pause and resume it.
To delete it, remove both files from the default branch.

## Runbooks

Each folder in `runbooks`, such as `runbooks/release/`, is a runbook for the project the repository is in.
It is written like any runbook you make (see [Make your own](/runbooks/#make-your-own)): a `runbook.json` whose `id` is the folder's name, and the files it names.
A runbook folder holds at most 400 files and 8 MB.
A repository brings at most 20 runbooks.

A runbook from a repository guides only its own project, so its `runbook.json` may not name `wakes`, `offers`, `startsOff`, `projects` or `naming`.
It may name a built-in runbook in `replaces`: while yours is on, that built-in guides nobody in this project, and still guides your other projects.
Panels it names show in this project while the runbook is on, and its card names what each one reads and does.

A new runbook arrives off and guides nobody.
Turn it on in **Settings → Runbooks**, under **From your projects**, and choose **Add it** on the card that names the repository, the version, what it reaches and any built-in it turns off.
Infinitary keeps a copy of that version, and only the copy guides anyone: your first mate, and the crew of this project's tasks.

## Panels

Each folder in `panels`, such as `panels/deploys/`, is a panel for the project the repository is in.
It holds a `manifest.json` and a `panel.tsx`, as any added panel does, with no `name` or `version`, since the repository is its maker and each commit a version.
A panel folder may not hold a `server.ts`: a panel from a project runs no code of its own in Infinitary, and the folder is named on the project's page.
A repository brings at most 20 panels, and a folder's name is lowercase words joined by hyphens.

A new panel arrives off and shows nowhere.
Turn it on in **Settings → Panels**, under **From your projects**, and choose **Add it** on the card that names the repository, the version, and what the panel reads, which services it reaches, whether it moves tasks and which settings it changes.
Infinitary keeps a copy of that version, shows it only in this project, and keeps what you agreed to.
See [Panels from your projects](/panels/#panels-from-your-projects) for how it shows.

## When a change takes effect

- A change Infinitary merged takes effect once it is on the default branch, whether you clicked its merge card or it merged on its own, as your project's settings or a direction allow.
  If it reaches the default branch from your working branch in one squashed commit, it waits for **Apply** instead.
  It also waits for **Apply** if the project's host merged a push made after the merge was approved.
- Any other change waits, such as one merged by someone else outside Infinitary, or pushed straight to the default branch.
  The project's page, or the automation's page, shows **Before**, **After** and **Apply**, and keeps what you approved until you choose **Apply**.
- When you add a repository whose folder already sets something, its settings wait for **Apply**, its automations arrive as drafts and its runbooks arrive off.
- A runbook follows the same rule: a change waiting for you shows each changed file under **From your projects** in **Settings → Runbooks**, with **Before**, **After** and **Apply**, and the version you added keeps guiding until you choose **Apply**.
- A panel follows the same rule, as long as the new version reads and does no more than you agreed to.
  A version that asks for more never takes effect by a merge: the version you added keeps showing, its dot says a newer version asks for more, and **Allow** there or in **Settings → Panels** shows the card again.
- Moving a repository to another project turns its runbooks and panels off there until you add them again, and removing the repository stops them at once and deletes its panels' saved data.

Before you merge a change to the folder, its merge card says what merging does, such as "Merging sets this repository's rigor to Careful."

## What stays in Settings

A file can never turn an automation on, approve work, or widen what anyone may do.
Tags, **Where changes go**, **Ask before merging**, **Show a note when work merges on its own**, **Decision cards**, the cost limit, secrets, the computer a project runs on, and **Runs in** stay in Settings.
A file that names one of these is not used, and the project's page names the setting it tried to set.

## When a file has a problem

A file Infinitary cannot use, such as one that is not valid JSON, names a setting it does not know, has an automation file without its partner, has an empty prompt or runs more often than every 15 minutes, is named on the project's page in **Settings → Projects**, with the version Infinitary read.
Your first mate also tells you on a note, once for each version with a problem.
A problem holds back only its own file: an automation keeps its last applied version, the settings keep theirs, and everything else in the folder still applies.

## Check a file as you write it

An editor that understands JSON Schema, such as Visual Studio Code, checks a file and suggests its fields when the file names its schema in `$schema`:

- `https://docs.getinfinitary.com/schemas/project-settings.schema.json` for `settings.json`
- `https://docs.getinfinitary.com/schemas/project-rule.schema.json` for each automation's `.json` file
- `https://docs.getinfinitary.com/schemas/project-runbook.schema.json` for each runbook's `runbook.json`

## Next

- [Projects](/projects/): add a project and choose how its changes are merged.
- [Automation](/automation/): run a prompt on a schedule.
