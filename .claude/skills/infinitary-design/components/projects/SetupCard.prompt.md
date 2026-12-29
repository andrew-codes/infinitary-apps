The setup card: the first mate proposes a project, and the captain checks it, sets it up and adds it (captain's direction A on FI3-1531, building the card agreed on FI3-291).
The first mate may propose at any time - on the captain's message, after a crewmate's report, or on its own judgment - and every project it adds comes through this card, typed asks included.
Settings' own Add project (`AddProject.prompt.md`) adds at once and never shows it.

**Contributing from a fork.**
After adding an owned fork, an app-written card asks whether changes contribute to the original project or stay in the fork.
Its buttons read "Contribute to original", "Keep changes in my fork" and "Not now".
Neither destination is inferred from the fork relationship.
Settings → Projects adds a "Target project" row with the "Original project" and "My fork" grouped pills, using the existing row, focus and keyboard treatment.
The row explains that the choice sends changes upstream or keeps them in the fork.
When a sign-in cannot push and no owned fork exists, an app-written card asks "Make your fork of …?", with "Make my fork" and "Not now".
It explains that Infinitary asks once for this project and leaves merging to its maintainers.
The contribution's story is a note, headed "Waiting for the maintainers", with no merge or queue action.
It keeps the upstream change link and follows the maintainers' review, merge or closure.

**Who writes it.**
The app writes the card from what it checked, never the first mate, so the button does exactly what the card says.
It is a host card: the Attention chip with "first mate" as its meta, no reply field, and its id comes from the project, so asking again for the same project revises the one card.
A project already on the list gets no card.

**Adding a repository to a project.**
When the first mate names an existing project by its task key, the card adds a repository to that project instead (`ProjectRepositories.prompt.md`).
Its title asks "Add harbor-ledger-api to Harbor Ledger?", its facts name the Project as "Harbor Ledger · HBL" in place of a Task key, and its button reads "Add repository".
Its settings are the repository's own, as on any setup card.

**What it says.**
When the first mate's single-project proposal carries `work` (INF-9573 part 2, changing FI3-1532's open-settings layout), the card leads with the work:
- The title names the work: "{work} in a new project?" for a new project, "{work} in {name}?" for a folder (or a removed project's left folder, or joining an existing project), and "{work} in a clone of {name}?" for a clone.
- The first sentence says "Start adds {name} to your projects, and a crewmate begins the work.
  Nothing changes until you click Start."
  (or names the repository, project and key when joining an existing project).
- The fact strip follows as below.
- The five setting rows fold under one disclosure, "Suggested settings · {delivery} · {asks first or merges on its own} · {care}", which opens to the same rows.
- The primary button reads "Start" beside ghost "Not now".

When a single-project proposal carries no `work` (or comes from a dropped folder), the card keeps its open layout:
- The title asks "Add dotfiles-private as a project?", with the name the project will get.
- The first sentence: "Your first mate asks to add **dotfiles-private** to your projects.
  Nothing changes until you click Add project."
- The five setting rows show open below the facts, and the primary button reads "Add project" ("Add repository" when joining an existing project).

A fact strip follows (`.inf-facts`): "From" with the clone's address in mono and "On this computer" saying "Cloned into your projects folder"; for a new project "From: A new project" and "Started in your projects folder"; for a folder, "Folder" with its path in mono, "From" with its remote when it has one, and "Linked where it is" when there is nothing to choose.
A folder on another computer that runs work shows "Folder" with its path there in mono, "Computer" with that computer's name, "From" with its remote when it has one, and "On this computer" saying "Copied into your projects folder", and offers no fresh clone.
It adds one sentence for a git folder: "Adding it copies the folder from {computer} into your projects folder: every branch and tag, and the files changed since the last commit.
Files git ignores, such as .env, stay there.
The folder on {computer} stays as it is and gets none of the crew's work."
A folder without git takes instead: "Adding it copies the folder from {computer} into your projects folder, its files as the copy's first commit.
Only files its .gitignore names stay there.
The folder on {computer} stays as it is and gets none of the crew's work."
An origin that is a folder on that computer adds: "Its origin, {address}, is a folder on {computer}, so the copy keeps it as the remote {remote} and starts with Local merge."
When the first mate named the project's task key, the strip ends with "Task key" and the key in mono, such as `INF`; with none it says nothing of keys, and the app derives one from the name.
A plain folder adds one sentence: "It has no git yet, so adding it starts git in that folder with an empty first commit."
A project whose folder a removal left in the projects folder reads as that folder, linked where it is, whether its address or its folder was asked for, and adds one sentence: "Its folder is still in your projects folder, so adding it links that folder instead of cloning a second copy."
It offers no fresh clone, since a clone would link that same folder.

**Its rows.**
The settings read as a project's settings in Settings → Projects read (`ProjectPage`): a hairline above each row, the question on the left in `--fg-1`, the control on the right.
In order, as the approved sketch drew them:
1. "How it lands on this computer", only for a folder that also lives somewhere else: "Link the folder where it is" (selected) or "Clone a fresh copy into your projects folder".
2. "Runs on", when the project has a remote: one select with "Automatic", "This computer", then "Your computers" and "As another user", as `devices/RunsOn.prompt.md` lists them.
3. "Where changes go": "Pull requests", "Batched pull requests" or "Local merge".
4. "Ask before merging": "Asks first" or "Merges on its own".
5. "Care": "Quick", "Default" or "Careful".

Where changes go offers what Settings would offer the project: a project kept only on this computer offers Local merge alone, and Batched pull requests shows only where the project's host takes a batch pull request and Batched pull requests is turned on in Runbooks, which is when the first mate may suggest it.
Each arrives with the first mate's suggestion selected, or today's default where it suggested nothing: pull requests for a project with a remote and local merge otherwise, asks first, Default care, Automatic for a project with a remote and this computer otherwise.
The rows are plain native radios and a select, so they work from the keyboard like any card question; the name is not edited on the card.

**Its buttons.**
A ghost "Not now" and a primary "Add project", the default.
Add project sets the project up with the rows as they stand - before any task starts there - and the first mate hears once that it was added and starts the work the card named.
Not now declines the offer without adding a project, and the first mate hears that once too.
The shared minus only puts the card aside; its offer remains pending and the first mate receives no setup outcome.
A setup that fails says so in one feed line, "Could not add dotfiles-private: …", and the first mate offers the way out, such as signing in to GitHub.

**Adding several projects on one card.**
When the first mate proposes 2 to 24 projects at once, the host writes one batch setup card under an id made from the set: "Add N projects?".
Its opening paragraph explains that the captain can untick any project to skip or open a row to change its settings, and that nothing changes until they click "Add projects".
Each project is a row separated by a hairline: a checkbox that arrives ticked, the project's name in bold beside its mono source (remote address, folder path, or "A new project"), an optional muted one-line note beneath it, and a disclosure ("Suggested: Pull requests · Asks first · Careful") that opens to the same fact strip and five native setting rows with the first mate's suggestions selected.
The checkbox sits outside the disclosure's summary so Space toggles inclusion without opening or closing the row, and Tab moves cleanly across checkboxes, disclosures and controls.
The footer offers ghost "Not now" (declining the whole set) and primary default "Add projects", which sets up each ticked row in order so one row's failure never stops the others, and reports every row's outcome to the first mate once.
A single proposal, or a batch with only one project not already on the list, keeps the single setup card unchanged.
