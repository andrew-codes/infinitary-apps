Settings → Projects' one list box ends with one small secondary Button with a plus, “Add project”.
Pressing it opens the choices in place under it, keeps focus on it and turns `aria-expanded`; pressing it again closes them.
Before the first project they stand open, since there is nothing else to do there.
The choices are a wrapping row of small secondary pill Buttons, “Folder on this computer”, one “Folder on {computer}” per computer that runs work, one “{host name} repo” per ForgesView.hosts, “New project”, and “Migrate a kunchenguid/firstmate setup”.
No host or sign-in is required.
The personal workspace is never a choice.
“Migrate a kunchenguid/firstmate setup” opens the system folder picker on the first mate's own computer and goes home with the migration ask and chosen folder path drafted in the message box (Cancel changes nothing); on a view it goes home and drafts the words alone.
It sends nothing, is refused with its reason on the button while the message box is held, and is omitted from a project's Add a repository row.
Under the pills a labeled "Task key" field, then the projects folder's line (`ProjectsFolder.prompt.md`): a mono Input the height of a small Button, just wide enough for its placeholder "From its name".
It keeps only letters and digits, in capitals, at most four, and the next project added from this row - folder, repo or new project - takes it.
While it holds a key, a quiet line under the row says "Tasks in the next project you add are numbered INF-1, INF-2 and so on."
An added project empties it; a refusal, such as a key another project has, keeps it for correcting, and typing in it again clears the refusal.

When any account is limited to selected projects, a quiet labeled checklist under the pills lists those accounts, each unchecked.
The checklist stays above the active form so a choice is reachable before any add button in that form, and before opening the system picker if adding a folder.
A new project can use the checked limited accounts as well as accounts on All projects; duplicate adds and Add a repository leave account settings alone.

Folder opens the system picker immediately, links in place and opens the resulting project's page, with the confirmation in its panel (`ProjectPage.prompt.md`).
A plain folder is initialized and the quiet status below says so.
“Folder on {computer}” opens a form below the row like Repo's, with a mono path field labeled “The folder's path on {computer}”, a quiet line under it, “Adding it copies the folder into your projects folder with every branch, tag and change not yet committed.
Files git ignores stay on {computer}, and the folder there stays as it is.”, and an Add folder button.
The path is checked on that computer, and its refusal shows as the quiet status; an added copy says “Added {name}: its folder on {computer} is copied into your projects folder, and the folder there stays as it is.”
A window on that computer shows “Folder on this computer” in that pill's place, which opens its own system picker and copies the folder it picks the same way.
Duplicate additions open the existing project's page, saying it is already added.
A repo whose folder a removed project left in the projects folder links that folder instead of cloning a second copy, and the confirmation says so: "Added {name}.
Its folder was still in your projects folder, so that folder is linked instead of cloned again."
Repo and New project buttons reveal forms below the same row, separated by a hairline; switching forms clears refusal/status.
Forms use labeled Input and small Buttons, never a modal: a modal is for consent alone (`components/core/ConsentDialog.prompt.md`).
Add project, or in a project's Add a repository a ghost Close, hides the form without cancelling an addition.

A signed-in host lists “Your {host name} repos”, newest first, with “Find a repo” and an Add button per row (or “added” for existing projects).
Below: “Or paste a {host name} link”.
Without sign-in, the host selector offers a small secondary Sign in to <host> button above the link field; it opens Integrations with that host's form ready.
Link accepts only this host; other hosts are added by asking the first mate.
New project has Name and Start project.
New projects merge on this computer, as a quiet line says; the projects folder's line above names where they go.
Pending additions say “Adding...”; refusal and success are polite live text under the control.
Settings may close while setup continues.
Adding never wakes the first mate.
On a project's page, the same form is Add a repository's, inside the Repositories panel, with no Task key field (`ProjectRepositories.prompt.md`).
