---
title: Projects
description: How to add a project to Infinitary, put several repositories in one, give it tags, focus the window on one, choose how its changes are merged, and remove it.
---

A project is what your crew works on: one repository, or several that belong together, such as an app and its service.
A repository is a folder of your own, kept with git.
Every task belongs to a project, and every task key starts with its project's key, such as `WEB-12`.
Your projects are listed in **Settings → Projects**, and pressing a project's line opens its page.

## Add a project

You can add a project in two ways.

- **Ask your first mate.**
  Say which project to work on, for example "Clone the project at" followed by its link, or ask for work to start in a new project.
  When your ask names work to do, the setup card leads with that work, folds the suggested settings into one line, and starts when you press **Start**.
  When there is no work to start yet, the card names the project and its settings, and nothing is added until you press **Add project**.
- **Add it yourself.**
  Open **Settings → Projects** and press **Add project** at the foot of the list.

**Add project** opens a row of four buttons:

1. **Folder on this computer** adds a folder you already have on the computer where your first mate lives.
   On a computer that controls your first mate, it names that computer, such as **Folder on Mac mini**, and takes the folder's path there.
   If the folder does not use git yet, Infinitary starts git there with an empty first commit.
   For each other computer that runs work for your first mate, the row also has a button such as **Folder on Studio Mac**: type the folder's path there, and Infinitary copies the folder into your projects folder with every branch, tag and change not yet committed.
   Files git ignores, such as `.env`, stay behind, and the folder on that computer stays as it is and gets none of your crew's work; in a window on that computer, **Folder on this computer** makes the same copy from its folder picker.
   For a folder that does not use git, its files arrive as the copy's first commit, and only files its `.gitignore` names stay behind.
2. **GitHub repo**, **GitLab repo** or **Bitbucket repo** clones a project from where it lives.
   Pick it from **Your GitHub repos**, use **Find a repo** to search, or paste its link.
   With many repos, some may not be checked, and the list says so; paste a link to add one that is missing.
3. **New project** starts an empty project with the name you type.
4. **Migrate a kunchenguid/firstmate setup** opens the folder picker on your first mate's computer and drafts a migration ask with that folder's path in the message box without sending it (or drafts the words alone from another computer); see [Moving from kunchenguid/firstmate](/from-firstmate/).

A cloned or new project goes into your projects folder.
The line **New projects go in** shows that folder, and **Choose folder** changes it.
Projects you already added never move when you change it.

**Task key** is optional.
Type up to four letters or digits, and the next project's tasks are numbered with it.
Leave it empty, and Infinitary makes a key from the project's name.

For a project on another host, ask your first mate.

If any accounts are limited to selected projects, **Add project** lists them with unchecked boxes. Tick only the accounts this new project may use. Accounts set to **All projects** already include it.

## Your GitHub, GitLab or Bitbucket sign-in

To clone a project and offer its changes, Infinitary uses your sign-in to GitHub, GitLab or Bitbucket.

If you are not signed in when you press **GitHub repo**, **GitLab repo** or **Bitbucket repo**, the row shows **Sign in to GitHub**, **Sign in to GitLab** or **Sign in to Bitbucket** instead of your projects.
That button opens **Settings → Integrations**, where your sign-ins live; see [Integrations](/integrations/).
For GitHub, you enter a code on GitHub's page in your browser.
For GitLab, you can sign in in your browser or paste a key, on gitlab.com or on your own GitLab server.
For Bitbucket, you make an API token on your Atlassian account and paste it, for projects on bitbucket.org.
The key form names the scopes to tick on Atlassian's page.
For your own Bitbucket Data Center server, version 8.19 or newer, you enter its address and paste an HTTP access token with Project read and Repository write permissions.
A Data Center project's changes are offered as pull requests, and the merge goes in only at the version you approved: if someone pushes in the meantime, nothing is merged and the task says so.
A Data Center project can also choose batched pull requests, and your crew can read and write on the server, contribute through your fork, and wake on new comments on its pull request and on a failed check on its main branch.
A Data Center server keeps no check logs, runs or release files of its own: its checks come from another service, and each one links to where its log is.
Your Bitbucket projects are listed from the workspaces you belong to; with many, some may not be checked, and the list says so.
A Bitbucket project's changes are offered as pull requests, as on GitHub and GitLab; a project you added before this works the same way from its next task.
A Bitbucket pull request's description carries the story as text, and its pictures stay on the card.
A Bitbucket project can also choose batched pull requests, and its merges follow the strategies and merge queue its main branch has on bitbucket.org.
On a Bitbucket project your crew can also read the project's pipelines and a step's log, put a release file in its Downloads, and wake on new comments on its pull request, as on GitHub and GitLab; Bitbucket offers no download of a pipeline's artifacts.
Your sign-in stays on the computer where your first mate lives.

If a sign-in stops working, a card asks you to sign in again.
Work that needs it waits until you do.

### An organization that blocks Infinitary

A GitHub organization can limit which apps open its private projects, and GitHub hides them from Infinitary until the organization approves it.
When GitHub names the organization, **Add project** and your first mate name it too, and a task that cannot start waits on a card that names it.
There are two ways on:

- One of the organization's owners approves Infinitary on GitHub's page for it, which the card links to.
  A member can ask them to on the same page.
- You choose **Use GitHub CLI** in **Settings → Integrations**, on the computer where the task runs.
  Infinitary asks GitHub CLI for its sign-in only once you choose it.

If the organization asks for its single sign-on instead, the card links to that page on GitHub.
The task starts by itself once GitHub opens the project.

### Several accounts on one host

You can sign in to GitHub, GitLab, GitHub Enterprise or Bitbucket with more than one account, and each project uses exactly one of them for everything: cloning, pushing, its pull requests and the name its commits carry.
With two or more accounts on a host, **Add project** has an **Account** choice that lists that account's projects, and a project's page in **Settings → Projects** has an **Account** setting.
A pasted link, an added folder or a changed address uses the account that can open it, or the one of those that can push; when that leaves more than one, choose one under **Account** and add it again.
Projects you added before the second account keep the account they used.
If a project's account is signed out or loses access, its tasks wait on a card that names the account and the computer, and never use another account.

In **Settings → Integrations**, press **Change** on **Commits as**, under a sign-in in a computer's group, to set the name and email for new task commits on that computer.
Choose **Use Git’s settings** to keep the default.
When neither names anyone, new commits carry the private commit address GitHub or GitLab gives your account, which links them to you without showing your email; **Commits as** shows it.
On a GitHub Enterprise Server that address may not link to your account.
This changes neither your sign-in nor past commits.

## Several repositories in one project

A project starts with one repository and can hold more.
Its page has a tab for each, then **Whole project** for what they share.

You can add a repository to a project in two ways.

- **Ask your first mate.**
  Say which project the repository joins.
  Your first mate brings you a card, and nothing is added until you press **Add repository** on it.
- **Add it yourself.**
  Press **Add a repository**, after the last tab, and choose a folder, a repo to clone or **New repository**, as you do for a project.

The repository's tasks take the project's task key.
Each task works in one repository, and the task's **Info** tab names it beside the project.
Each repository keeps its own settings, such as **Where changes go**, **Ask before merging** and **Rigor**: choose its tab to change them.
A project of several repositories has a name of its own, which **Name** in the **Project** box changes.

## Move a repository to another project

A repository can move to another project, or to a project of its own.

- **Ask your first mate.**
  When you name the exact move, it happens at once.
  When your first mate suggests one, a card shows where each repository goes and which tasks follow, and nothing moves until you press **Apply move**.
- **Move it yourself.**
  On the repository's tab, choose a project on the line that offers to move it, press **Move**, and press **Move** again to confirm.

The repository keeps its name, its folder and its settings.
Its tasks go with it, and every task keeps its key.
A project left with no repository leaves the list: the rest of its tasks, its tags and its automations join the other project, and its key is never used again.
To combine two projects, move the repositories of one into the other.

## Move a project's folder

A project can follow its folder to a new place on the computer where your first mate lives.

1. Move or rename the folder yourself first.
   Changing it in Settings never moves files.
2. Open the project in **Settings → Projects** and type the new place in **Folder**.
3. Press **Save details**.

Its open tasks come with it, with their commits and the edits they have not committed yet, and a crewmate in the middle of its work goes on.
Name the folder that moved, not another copy of the project: when the folder does not hold a started task's work, Infinitary names that task and changes nothing.

## Tags

Each project keeps its own list of tags, such as bug, feature or idea.
A tag has a name and a description that says which tasks qualify.
Tags help you find and group tasks, and nothing else in Infinitary acts on a tag.

A project's page lists its tags under **Tags**, each with how many tasks carry it.

- **Suggest tags**, shown while a project has no tags, asks your first mate, which reads the project's tasks and answers with one card of suggested tags that you can change by reply.
- **Add a tag** asks for the tag's name and which tasks qualify.
- **Edit** changes a tag's name or description.
  A renamed tag stays on the tasks that carry it.
- **Remove** takes the tag off every task that carries it, after one question that says how many.

You can also ask your first mate to add, change or remove a project's tags.
A task that moves to another project loses its tags, unless its whole project joined that one.
To tag a task and to find tasks by tag, see [Tasks and crewmates](/tasks-and-crewmates/#tags).

## Working copies

Your crew never works in your project's folder directly.
Each crewmate works in its own working copy of your project, on its own branch.
Your files stay as they are until you merge a change.

On the project's page in **Settings → Projects**, **Runs in** chooses where your crew runs its commands: **Working copy**, which is the default, or a local container on **Docker**, **Podman** or **Apple container**.
In a container, commands reach the network and the task's own copy and folders, not your computer's other files.
Install the container app yourself and keep it running on each computer that runs the project's tasks, or those tasks do not start.
Antigravity runs its commands on the computer itself, so it takes no tasks in such a project.
A task that has started stays where it is when you change this.

## Focus on one project

With two projects or more, the top bar shows a project pill.
Press it, or press ⇧⌘P (Ctrl+Shift+P on Linux and Windows), to open a row of your projects.
Each pill counts the tasks that wait on you, the crew working now and the tasks that sit idle under Working, such as one waiting for its checks.
Pick a project to focus the window on it.

While a project is in focus:

- The Tasks panel and the task board show only that project's tasks.
- Activity shows only the lines about that project, and the lines about no task.
- Cards about other projects wait until the focus changes.
  Nothing is closed, and every project still sends notifications.
- The lines above the message box and [the whole conversation](/the-first-mate/#the-whole-conversation) show only that project's messages and cards, and the ones about no project.
- A short line beside the pill says how many tasks wait on you elsewhere, such as "2 waiting elsewhere".
- Your first mate hears the focus with each message you send.
  Unless you name another project, it puts new work in that project, and its answers and its actions on many tasks cover only that project and say what they left out.

To see where one project's work runs without focusing, point at a crewmate in the middle of the window, or tap it on your phone.
While its summary is open, every crewmate of another project dims to a quarter of its light, on every computer, and nobody moves.
Close the summary and the light goes back.

Every task key in a card's head, its words, its title and thread, a task's page, the Activity panel and Settings has a project part, such as `WEB` in `WEB-12`: point at it to see that project's counts and repositories.

Press the **×** beside the pill (**Show all projects**), or pick **All projects** in the row, to see everything again.
Infinitary remembers your focus when you restart it.

On your iPhone or iPad, tap **Filter** at the right of the top bar to focus the phone on one project.
The phone keeps its own focus for each computer, apart from the one on your computer.
While it is on, a row under the top bar names the project; tap its **×** to see every project again.
As on your computer, cards about other projects wait off **Home** until you pick their project or **All projects**; tap a card's notification to see it anyway.

## How changes reach your project

Open a project in **Settings → Projects** to choose how its finished work is merged.

**Working branch** names the branch new work starts from, is brought up to date with, and is offered onto.
The project's folder is brought up to date on that branch after a merge.
A paired computer is asked to update before new work in that project starts there.
Leave it empty to use the project's default branch.
A name that is not a branch where the project lives is refused, and work does not start from another branch instead.
A pull request you aim at a different branch stays aimed there.
When you name a branch for one piece of work, that task starts from it and its change goes into it.
That change opens its own pull request and merges alone when you approve it, even when the project merges in batches.
The task's details and its merge card name that branch.
**Where changes go** offers:

- **pull requests**: each change is offered as a pull request on GitHub, GitLab or Bitbucket.
- **batched pull requests**: your approved changes are combined into one batch pull request, one commit for each change, and merged once its checks pass.
- **local merge**: the change is merged into the project on the computer where your first mate lives, with no pull request.

A project that lives only on the computer where your first mate lives offers **local merge** alone.

When a change is ready, its crewmate brings you a merge card.
The card's button says what it does, such as **Merge the pull request**, **Merge the branch** or **Merge in the next batch**.
If the checks are still running, the button reads **Merge when checks pass**, and Infinitary merges once they pass.

On a project with batched pull requests, the **Batches** panel lets you run its batches by hand, and your first mate does the same when you ask.
**Start now** starts the waiting batch before the wait between batches ends.
**Pause** holds new batches, even past that wait and after a restart, until you press **Resume**.
These buttons work the same in Infinitary's window on another computer that controls your first mate.
**Stop** closes the batch being checked after asking: its changes go back to the front of the line, keep their approval, and wait paused until you start them.
Its checks still running where the project lives are cancelled, except on Bitbucket Data Center, whose checks another service runs.
**Try again** appears first on a held batch when a setting blocks the merge, no repair is working on it, or nothing is moving it (its repair stopped, no check runs and no fix is on its way), combining the batch again and running every check over.
When nothing is moving a held batch, your first mate hears about it once and gets it moving: it nudges the repair, tries the batch again, or tells you what stops it.
A batch waits for the checks its own pull request runs, even when each change's own branch ran none.
When a batch waits two hours with no check started, your first mate hears about it once and offers a way out, such as turning off **Require pull request checks** for a project whose pull requests run no checks.
Once a batch's checks pass, the **Batches** panel says **merging** instead of **checking**.
If the merge fails where the project lives, such as during an outage there, Infinitary tries again at each look, and the batch's details say how many tries failed and the last answer it got.
When a batch whose checks passed has still not merged half an hour later, your first mate hears about it once and tells you the way out that fits, such as waiting, stopping the batch and starting it again, or merging it yourself where the project lives.
While a repair is working or a fix waits for your approval, the **Batches** panel shows status only (with **Review the fix** or **Open its card** when a card waits on you), and by-hand overrides stay in **Settings → Projects** under **Step in yourself**.
The panel says what is happening, such as **repairing 14m** or **needs you 14m**, who has the next step and the repair's latest report, and shows its checks bar only while checks are running.
Under its changes waiting, one line counts how many fit the next batch, are rebuilding, wait on a repair, wait for another change they are built on (named by its key) or are not checked yet, and names a held batch's fix waiting there, so the counts add up to the changes waiting.
That line also says how many clash with another change or with the branch your work goes into, can't join as approved, are being tried now, or changed since you approved them.
Each change's result shows as soon as its own try ends, and stays until its next try ends.
The counts stay through a restart and after a batch merges: the line then ends with how long ago the check ran, such as **checked 8m ago**, until a new check replaces it.
While a held batch's checks run again with its fix, that line counts the waiting changes against the run's version, marked **on early run**, and asks no change to rebuild until that run becomes the batch's version; with no such run, it says how many wait for the batch's repair.
Its details card, from the panel's header button or a batch's row, which opens it on that batch, says which check failed first and how many more did, who is fixing it and with which fix, and how each waiting change fits the next batch, including when checked against a held batch's snapshot without mixing waiting work into its repair.
**Checks** and **Changes** fold under it with their counts, and its longer lists show five rows until you ask for the rest.

When your project's checks write its generated files again on a batch (the files its `.gitattributes` marks `linguist-generated`), a change that clashes with the batch only in such files still goes in.
Those files keep the batch's copy, the batch writes them again, and the batch pull request's description names them.

**Ask before merging** decides who merges.
It is on for a new project.
When a crewmate offers a merge, the decision model checks your standing directions against the card and the list of changed files, not the diff.
It also reads the card's risk drawing, so a direction can name its ratings, such as "merge a change rated low on everything without asking" or "ask me first about any change rated high on Undo"; a rating the crewmate left out never counts as low.
It first reads what each direction itself says about merging, so a direction about how work is done, such as the order of your screenshots, approves no merge.
If a direction that lets changes merge without you covers this change, the app merges the offered version and shows you which direction it followed.
If your directions say to ask, or forbid the app to merge this change, the merge waits for your click.
A direction that forbids some merges, such as "never merge billing changes yourself", holds them in a project that merges on its own too, and a change also waits there when the decision model cannot tell whether that direction covers it.
When a repair changes work you already approved, such as a held batch's fix rebuilt on newer work, its new merge card is checked against your directions the same way, so a fix they cover still merges without your click.
When no direction decides, the project setting applies.
Your first mate can also set a task to merge on its own as it starts, when one of your directions names that kind of work, such as the fix for a held batch; its merge card still waits for your click when that direction does not say changes may merge without you or says to ask about the change, its risk ratings do not meet that direction, the decision model has no clear reading of that direction, or another direction forbids the merge; once the card is up, a later change to that direction does not stop the merge, but a new direction that forbids it does.
When you add or change a direction while a merge one of them approved still waits, the decision model reads that same version again: the merge goes on if a direction still permits it, and otherwise waits for you, with the task saying which direction changed.
Turn it off, and work that passes the checks may merge without asking you.

**Show a note when work merges on its own** is on for every project.
On, work that merges without your click leaves you a note about what changed.
Off, it leaves none: the merge shows in **Activity**, and its task's record keeps the note.
Anything that fails or needs you still comes as a card, and so does a note the crewmate says you must read.

**Merges need a review** turns on by itself when the project's rules, or its first pull request, show that a merge waits for a person's review, and you can turn it on or off yourself.
While it is on, each pull request opens as a draft, and **Send for review** on its merge card marks it ready for review.
Where the project's host refuses drafts, the pull request does not open until you turn this off.

With this setting off, a task can still send its existing draft for review without approving a merge.

**Decision cards** decides who answers a crewmate's decision cards in this repository.
**Ask me**, the default, waits for you on every card.
**Recommend defaults** still waits for you, with each card's recommended answers already picked, so one press of its suggested choice accepts them.
**Decide automatically** takes each card's suggested choice and recommended answers at once, and a note shows what was decided; reply under it to change course.
Merging, secrets, spending, sign-ins and other consents always ask you.
To set it for one task alone, ask your first mate.

**Rigor** sets how thoroughly work is checked: **Quick**, **Default** or **Careful**.
A pull request's description holds the change's story with no hidden lines.
On GitHub, a **Careful** change ends it with a review record, hidden from the page, only when the project's checks read one.

**Disclose AI assistance** is on for a project whose changes go through pull requests.
When a crewmate reviews someone else's pull request, the comment it posts opens with a line saying an Infinitary crewmate wrote it.
Change the line and press **Save**, or turn the switch off to leave it out.

## Settings from a project's files

A repository can set its own **Scope**, **Rigor**, **Require pull request checks** and **Working branch** in `.infinitary/settings.json` on its default branch, so everyone who works on it shares them.
A setting the file names shows on the project's page with the file and the version it came from, and changes only in the file.
A change Infinitary did not merge waits for **Apply** on the project's page.
See [Project files](/project-files/) for each setting, an example and what stays in Settings.

## The accounts a project uses

Once an account is limited with **Use on**, a project's page in **Settings → Projects** shows an **Accounts** line: the accounts its work may run on, on the computer where your first mate lives and on your other computers.
To change it, open the account's menu in **Settings → Intelligence** and choose **Use on**; see [Choose which account does what](/subscriptions-and-quota/#choose-which-account-does-what).
If no account may run the project, its work waits until one does.

## Remove a project

1. Open the project in **Settings → Projects**.
2. Press **Remove** on its last line.
3. Press **Remove** again to confirm.

Removing takes the project off the list.
Its folder and its finished tasks stay.
Adding it again uses the folder it left in your projects folder instead of cloning a second copy, and the project starts over with default settings.
If the project still has tasks, Infinitary names them, and you finish or drop them first.

In a project of several repositories, **Remove** takes away the repository whose tab is chosen, and the project keeps the others.

## Next

- [Tasks and crewmates](/tasks-and-crewmates/)
- [Cards and decisions](/cards-and-decisions/)
