---
name: runbooks
description: Create or customize lasting guidance or a skill for the first mate or every crewmate, as a personal runbook.
---

# Your own runbooks

Work in this personal workspace's `runbooks/<id>/` folder.
A skill for just one project belongs in that project's own skills, not here.
Never edit a built-in or the app's files.
To customize a built-in, ask the first mate to use `app_change runbook-copy` first, with a new id and name; then edit the returned personal path.
A copy starts off and names the built-in in `replaces`; ask the first mate to turn it on when the captain wants the changed guidance to take effect.
Turning it on switches the named built-in off.

## Make a new runbook

Choose an unused lowercase id with words joined by hyphens.
Never overwrite an existing folder or identity.
Create `runbooks/<id>/runbook.json` with a name, description, author and version.
Only declare the sections or folders this request needs.
For example, guidance for the first mate and a skill available to every crewmate:

```json
{
  "id": "plain-release-notes",
  "name": "Plain release notes",
  "description": "Write release notes in plain words.",
  "author": "You",
  "version": "1.0.0",
  "firstmate": "guide.md",
  "firstmateWhen": "before it drafts or reviews release notes.",
  "skills": "skills"
}
```

Write the lasting instruction in `guide.md` as Markdown.
The first mate is served one line naming the guide and reads it whole when its moment comes, so `firstmateWhen` says that moment in a few words: the situation in which the guide applies, never what it says.
Without it, the line shows the description instead.
A crew instruction instead uses `"crew": { "file": "crew.md" }`.
Both sections may exist; omit a section that has nothing to say.
For a skill, create `skills/<skill-name>/SKILL.md` with Agent Skills frontmatter (`name` and `description`) and its instructions.
The description tells a crewmate when to open the skill.
A skills folder is available on demand to every crewmate in the runbook's reach, independently of the crew section's selectors.
Project skills win a shared skill name, then opted-in personal skills, then runbook skills; choose a distinct name when needed.

An optional `crew.when` narrows the crew section using arrays of known facts: `kind`, `place` (`project` or `personal`), `delivery`, `care`, `backend`, `project` (project ids), or `sideEffect` (`[true]` for a task whose only job is an outside action that waits on work).
Each provided selector must match; omit selectors for unrestricted reach.
An empty array matches nothing.
An optional top-level `projects` array restricts the whole runbook, including skills, to those project ids.
An optional top-level `files` array of file name patterns, such as `["*.sql", "migrations/**"]`, restricts the crew sections and skills to projects that hold a matching file; a project of ten files or fewer always counts, and files under `docs`, `tests`, `testdata`, `fixtures`, `vendor`, `third_party`, `node_modules` and `.github` never do.
A crew section for reviewers may name `changes` in its `when`, patterns of the same kind, such as `"when": { "kind": ["review"], "changes": ["*.sql"] }`: a review is then served it only while the change it reads touches a matching file.
A pattern matches in any folder; `*` stays inside one name, `**` stands for any number of folders, and none starts or ends with a slash.
Use them when the guidance is about one kind of file, so other projects and reviews pay nothing for it.
Never narrow the reach when the captain asked for every crewmate.
A runbook may also name a `parts` folder for HTML parts and pictures.
Use only plain Markdown, text, JSON, HTML, CSS and picture files, with no symbolic links, executable source or paths outside the runbook; the one exception is a panel folder listed in `panels`, below, which holds a panel's own source.
Do not install a panel just because a runbook carries parts.

## Show panels while the runbook is on

A runbook may list panel folders in `panels`, such as `"panels": ["batches"]` for `runbooks/<id>/batches/`.
Each folder is a panel written as the `personal-panel` skill says, with a `manifest.json` and `panel.tsx`, and no `server.ts`: a runbook's panel runs no code of its own in the app.
While the runbook is on, its panels show on the rails as `<id>-<folder>`, or under the built-in's id for a copy that names `replaces`; turning it off takes them away.
Keep panel folders apart from the guidance, skills and parts folders.

## Bring automations while the runbook is on

A runbook may hold a `rules` folder of pairs: `rules/<key>.json` with a `name` and a `when`, and `rules/<key>.md` with the prompt, as a project's `.infinitary/rules` files are written.
`when` is `{"kind": "every", "minutes": 60}`, `{"kind": "daily", "times": ["09:00"]}`, `{"kind": "weekly", "days": ["monday"], "times": ["09:00"]}` or `{"kind": "once"}`, with an optional `timeZone`, and a once rule with no `at` runs as soon as the runbook is turned on.
While the runbook is on, each pair is an automation turned on in Settings → Automation, saying it comes with the runbook, which the person may pause but not edit or delete; turning the runbook off removes them.
Write only rules the captain asked for, and keep a rule that needs their repository or their choices in the guide instead, as a step where the first mate plans it with them and ties the rule it makes to the runbook.

## Name branches, commits and pull requests

To change the naming defaults, copy the built-in Commit and PR naming runbook and edit the copy’s `guide.md`.
Describe each convention in words. For example: “Start a commit subject with its issue key, use the same subject for the squash commit, and give the pull request a plain-language title.”
Agents use the guide where the destination repository’s instructions and applicable standing directions leave room.
Older manifests still load, but their `naming` fields (`pattern`, `message`, `compose` and `footer`) have no effect. Move any convention you want to keep into the guide.

## Check what reaches the crew

Parse the manifest, check its declared files and folders exist inside the runbook, and read the final guidance and skill back.
A new personal runbook is on when the app next reads it, because the captain asked for it; it appears under Yours in Settings → Runbooks.
Only when the captain wants it to start off, as an experiment to try later, add `"startsOff": true` to the manifest; it then stays off until they ask the first mate to turn it on.
No install or extra activation is needed for a new personal folder, and its files are not replaced by app updates.
An invalid folder shows its reason under Yours and supplies no guidance until repaired.
The first mate's guide line changes at its next idle boundary, and it reads the guide's current text whenever that moment comes; new crew conversations receive their selected guidance and skills.
Existing crew conversations do not change mid-turn.
Report what you created, its reach, and what you checked; the host commits workspace changes.
