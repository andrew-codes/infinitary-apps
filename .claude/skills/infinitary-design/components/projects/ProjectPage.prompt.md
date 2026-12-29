Each project in Settings → Projects opens a page of its own, which replaces the list inside the Projects tab while it is open (the captain asked for it once the settings inline in an open row had grown too many to read and use).

**The list.**
The Projects list box holds one line per project, each a button the width of the box: the project's name, then, in quiet mono words, the same words a project's line has always said (only what is set differently from a new project, `docs/fleet.md` in the app), then a chevron pointing right at the line's end.
A project of several names itself in the UI font, followed by its task key and how many repositories it holds: "Harbor Ledger  HBL · 2 repositories".
A project of one names itself in mono, as its repository is named.
No line opens in place.
Pressing a line, or Enter or Space on it, opens its page with focus on Back.
One Add project button stays at the foot of the list box and opens the choices and the projects folder's line in place (`AddProject.prompt.md`, `ProjectsFolder.prompt.md`).

**The page, top to bottom.**
The settings follow the project's name at once.
1. Back: a small ghost Button with a chevron pointing left and the word "Projects", pulled into the gutter so its words line up with the page.
2. The heading: the project's name at `--text-md`, weight 500, then in quiet mono words its task key and its count of repositories, "HBL · 2 repositories".
   In a project of one, Add a repository, a small secondary Button, ends the heading's line.
3. One framed panel, the list box's own `--bg-1`, hairline and `--radius-m`, holding the settings.

A row is its name with an info mark beside it (`core/InfoMark.prompt.md`) that says what the setting does, and its control at the end.
What a person must read before acting stays in the open under the name: a check turned off and since when, a paused batch, a review rule the host has, a value a project file sets, and how to move a folder.

**The whole project's rows.**
A project of one has them among its settings: Tags, Accounts and Integrations end Tasks, and Name is in Details, renaming the project and its repository together, in mono.
A project of several has them in the last tab, Whole project: Name, which names the project alone and says each repository keeps its own name, then Tags, Accounts and Integrations.

**Tags.**
The project's tags, alphabetical: each row names the tag at `--text-sm`, weight 500, with how many tasks carry it in quiet mono words beside it, its description under it in `--fg-3`, and small ghost Edit and Remove at its end, their names saying which tag.
Add a tag, a small secondary Button, ends the rows.
With no tags and no form open, the row is Tags with an info mark that says what a tag is for and that Suggest tags asks the first mate, who answers on a card; Suggest tags, a small secondary Button, leads Add a tag at its end, and while the main message is held one quiet `--text-xs` `--fg-3` line says why.
Edit and Add a tag open a form in the row's place: the name, then which tasks qualify, each an Input, then a small secondary Save and a ghost Cancel; Escape puts the row back without leaving the page.
Remove turns its row into one question naming how many tasks lose the tag, with Cancel focused and a danger Remove, as `RemoveProject.prompt.md`'s question.
Under Add a tag, once the project has a tag, a quiet `--text-xs` `--fg-3` line says whether Tag tasks automatically checks each new task against these tags and which model answers, or that it is off in Settings → Intelligence.
While it is on, Check existing tasks follows at `--text-sm`, weight 500: a select of which tasks (open tasks; open tasks and those done in the last 7 days; every task), a small secondary Start, and under them a quiet line saying how many requests that choice makes, one per task, and who answers them; Start is disabled when every one of those tasks is already checked.
While a check runs, the same place says in quiet mono words how many tasks it has checked of how many, with a small ghost Stop; while another project's check runs, it names that project instead of offering Start.
After a tag is added or its description changed, the title names that tag and the check asks only it, with a ghost Not now beside Start that returns it to every tag.

**The tabs of several repositories.**
With several repositories, or while a second is being added, the panel's top edge is a strip of tabs, one per repository, drawn like the tabs on a task card: the repository's name in mono at `--text-sm`, `--fg-3`, and the chosen tab in `--fg-1` with a 2px `--accent` line under it, sitting on the strip's hairline.
After the repositories comes Whole project, in the UI font, and after the tabs Add a repository, drawn the same way with a plus; it is pressed in while its form is open.
A project of one has no strip, since it has nothing to switch between.
A strip too long for one line wraps onto a second, so no name is cut short.
The strip stays at the top of the Settings view while the page scrolls, on a solid fill also where the boxes are see-through, so the chosen repository is named beside whichever setting is being changed.
The strip of tabs is one Tab stop, the chosen tab: ← and → move between tabs, wrapping round, Home and End go to the ends, and Enter or Space chooses one; Tab goes on to Add a repository.
Find a setting lists each project of several as “{project}, whole project”, found by the project's name, its name row or its tags, and opens that tab with focus on it.

Under a repository's tab, and on the page of a project of one, sit the repository's settings, each group under its uppercase micro label:
- **Changes**: Where changes go with its notes, Target project, the held batch panel (it says who has the hold, tinted only while the next step is not the crew's, with Try again and Send back folded under Answer it yourself while a repair or a rule has it), When a batch starts on a batched project, Require pull request checks, Ask before merging, Show a note when work merges on its own (its info mark says what on and off each do; not on a personal workspace), Decision cards (Ask me, Recommend defaults or Decide automatically; not on a personal workspace), and Rigor.
- **Tasks**: Runs on (`components/devices/RunsOn.prompt.md`), Runs in (`components/devices/RunsIn.prompt.md`; not on a personal workspace) and Cost limit (`CostLimit.prompt.md`); the label shows only when one of them does.
- **Details**: Scope, Folder, Where it lives and Save details, plus the repository's own Name in a project of several.
  Then the Move row (`MoveRepository.prompt.md`) and the Remove row, whose titles name their repository (`RemoveProject.prompt.md`).
  Every setting shows under the same conditions, with the same words and the same saving, as it did in the open row.

**Adding a repository.**
Add a repository shows the strip and `AddProject.prompt.md`'s form for a repository inside the panel, in place of the settings, with a ghost Cancel under it that brings the settings back.
After adding, the new repository's tab is chosen and focused, and the panel says "Added harbor-ledger-api to Harbor Ledger." above its settings.

**A newly added project.**
A project added from Add project opens its page, with Add project's confirmation ("Added launch-site.", "Started git in it", "already added") in the panel, since the form is no longer in view.

**Integrations.**
Once any connection is limited by Use on, the whole project's rows end with a read-only Integrations row after its Accounts row: its info mark says these are the limited connections this project's work may reach and that Use on changes in Settings → Integrations, and its detail at `--text-sm` `--fg-1` lists their names ("Work notes"), or says "None.
Its work reaches only connections on All projects."
With every connection on All projects the row is absent.

**The personal workspace.**
Its page has Back, the heading and one box with its read-only rows, with the same info marks, and no tabs or Add a repository, since it takes no repository.

**Leaving.**
Escape on a page goes back to the list, with focus on that project's line; Back does the same.
Escape on the list closes Settings.
Leaving Settings and coming back shows the list; no key opens a project's page but the search of Find a setting.
Removing a project's last repository goes back to the list.
