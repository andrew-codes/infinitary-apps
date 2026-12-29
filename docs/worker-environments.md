# Worker environments

Infinitary drafts an open standard for the places an agent orchestrator's workers run: containers, virtual machines and cloud sandboxes.
The standard's own text is `worker-environments/README.md`, and it speaks to every orchestrator, not to this app.
This page owns how the app holds to it.
A project can keep its crew's commands in a local container (below, "In the app"); virtual machines and cloud sandboxes have no place in the app yet.

## What is where

- `worker-environments/schemas/`: one JSON schema for each part, which the drivers, the host and the kit all read through `lib/schema.ts`.
- `worker-environments/lib/`:
  the protocol's types and rules,
  both ends of the serve and exec faces,
  the outside half of carried services,
  and what an orchestrator does over the exec face alone:
  files inside (`files.ts`),
  git's address for a repository inside (`git.ts`) and a worker's journal (`journal.ts`).
- `worker-environments/helpers/`: the scripts an orchestrator copies inside, in shell and one in Perl, for the journal, for a carried service and for one connection to a port inside.
- `worker-environments/drivers/container/`: the driver for the `docker`, `podman` and Apple `container` command lines.
- `worker-environments/kit/`: the checks that run against any driver.
- `src/core/environments/driverHost.ts`: the one way the app's code reaches a driver.
- `src/core/environments/taskEnvironments.ts`: the containers of one computer's tasks.
- `src/core/workspace/insideCopy.ts`: a working copy that lives inside, and its mirror here.
- `src/core/environments/taskFiles.ts`: the task's folders that live inside.
- `src/core/pi/insideTools.ts`: a Pi session's file tools on files inside.

Plain Node starts the driver and the kit from their TypeScript, so everything under `worker-environments/` imports with `.ts` endings and uses no package.
Nothing there imports the app.

## The driver host

A driver is a separate program that the person may not have from us, so the host holds the standard's six rules itself and trusts no answer:

- It adds the owner to every spec, and refuses to read, run in or destroy an environment of another owner.
- It asks a driver once for an id, however many callers ask at the same time, and refuses another spec under that id.
- It refuses what the driver's own capabilities say it cannot honor, before asking.
- It compares each new environment with its spec, field by field, and destroys one that is less than was asked.
- It destroys an environment again when its create was still on its way, and never starts that id after.
- It refuses a paid environment without a lease that outlives the driver.

Every rejection is an `EnvironmentError`, whose failure says whether it is the provider's, the request's or the task's.
A driver that ended is started again for the next call.
The host never repeats a request on its own, because a repeat is the caller's choice and create is safe to repeat.

## What the container driver remembers

A container that is gone cannot say that it was destroyed, so the driver keeps a small folder for each id:
a claim with the id's owner and spec digest, and marks that are written once and never change.
Destroy writes its mark before it looks for the container, and create looks for the mark after its container exists and before it starts it.
Whichever comes first, one of the two sees the other.

The container's first process keeps the lease, so it runs out with nothing alive outside.
A container whose lease ran out is not started again.

A runtime's client leaves its command running when the client ends, so the exec face marks each command's processes with a variable and ends every process that carries it.

A runtime inside a virtual machine can mount an empty folder in place of one it was not given.
The driver puts a file with a random name in a shared workspace, looks for it inside, removes it, and refuses the workspace when it was not there.

## In the app

**Runs in**,
on a project's page in Settings → Projects (design skill `components/devices/RunsIn`) or set by the first mate on the captain's words (`app_change` `project-settings`),
is a working copy,
the default,
or a local container on Docker,
Podman or Apple `container`.
A repository's `.infinitary/settings.json` never sets it, and one that names it is refused (`docs/project-files.md`).
A task settles its own in the write that begins its start (`TaskStarts.claimForDispatch`),
and `runsInOf` in `src/core/tasks/taskRunsIn.ts` is the one reader,
so a later change of the setting moves no started task.
Each container app not installed or not running on the project's chosen computer is marked in the list.
The window asks `inf:computers:container-apps`, the home answers for itself or asks that computer (`containerAppsOf`), and Automatic or a computer that cannot say marks nothing.
A mark refuses nothing: each start reads the app again.
The personal workspace, a folder repair and a reader of unsafe data never have a container.

### What is inside and what stays out

Only the crew's commands run inside.
The conversation, the model, the file tools, the app's own commands and every key stay on the computer.
The files are the computer's own, in folders the container shares, unless the task's copy is inside (below, "The copy inside").

- **Every command enters one way.**
  `TaskEnvironments` writes `enter/<task>` in the app's own folder, which stands in for `bash`: `enter -c <command>` runs the command inside.
  Pi's bash tool, the Claude client's shell wrapper, a page start and the task's stops all run it.
  A session whose container cannot open does not open (`containedOpen`), so no command falls back to the computer.
- **Variables.**
  Only the names in `CROSSES` cross: the commit name, and git's own settings.
- **The Claude client's files.**
  Its wrapper records the working folder in a file in the task's temporary folder, which is shared, so `cd` carries to the next command.
  Its snapshot of the person's shell is in a folder that is not shared, so the wrapper goes on without it: aliases, functions and `PATH` inside are the image's own.
- **The app's commands** come through one tool, `app_command`, since no key or launcher is inside.
  A protected run with a secret starts inside too (`docs/secrets.md`, "In a task's environment").
  Those that start a program on the computer are refused by name there: a program script, a run in the line of heavy runs and a job kept after the task.
- **Git** reaches the code host over an exec stream.
  A relay listens on loopback inside,
  and `gitCarrier` on the computer adds the task's key and passes each connection to the app's git endpoint,
  so nothing inside reads a key and the computer opens no port.
  The relay needs `perl` or BusyBox's `nc` in the image; an image with neither is refused by name.
- **The browser** of the task reads loopback as the container's: a page started inside opens, and one on the computer's own loopback does not.
- **Antigravity** runs its commands itself, so such a project refuses its crewmates by name and routing leaves its models out.

### What it is made from

The image is Debian with Node, git and Python, or the `image` of the project's own `devcontainer.json`, whose `hostRequirements` give the size.
Nothing else of that file is read, since a pull request can change it.
The network is open.

Its folders are the task's clone and the task's evidence, temporary, card body, hand-over and source card folders, each at its own path, and at its real path too where a link leads to it.
The task's own folder is never shared, and neither are its sessions.

The container's processors and memory are counted once in the computer's line of heavy runs, as it starts, so a full computer can make it wait.
The line marks that place as a container, so an open container never reads as a command its task still runs.
While it waits, its own computer takes the resource readings the line needs, whenever nothing else there asks for one.
No command inside waits in that line (`docs/heavy-runs.md`).

### The task's clone

A git worktree keeps its objects and settings in the project's folder, which a container would then need whole.
So the task gets a clone at the place its working copy would have (`src/core/workspace/taskClone.ts`),
with a note beside it,
`<folder>.clone.json`,
naming the task,
the project's folder and the branch.
`syncTaskClone` brings the clone's commits to the project's repository after each turn,
before each app command,
and before a merge,
a move or a cleanup reads them;
the app fetches,
and the container never writes to the project.

- Git refuses to bring commits to a branch the person has checked out in the project's folder; the commits then wait in the clone.
- A person can commit to the task's branch in the project's folder, which a worktree's checkout would have kept from them.
  That branch is then left as it stands, the clone's own commits go on a ref of the task's (`refs/infinitary/clone/<task>/`), and the task's timeline names the branch.
  The clone gets the project's tip as `refs/infinitary/project-branch`, and the answer to each of the app's commands tells the crewmate to merge it (`containedOpen`).
  A merge, a move and a sync from another computer refuse until the clone's branch holds those commits (`bringTaskBranch`).
  The app replaces the project's branch only where its tip is one the clone brought before, by a list kept beside its settings (`broughtTips`), or one the clone's branch holds.
- Of the project's remotes the clone has only their addresses, and what they fetch and push, and of its branches what they follow.
  A sign-in in any of them, a remote's name included, stays out.
- The project's own git hooks are not copied, and the person's Git configuration, with the hooks it sets, stays outside the container.
- The app reads a clone by git settings of its own (`src/core/workspace/cloneSettings.ts`).
  A command inside can write the clone's `.git/config`, and git starts the filters, text converters, external diffs, file watchers and SSH commands such a file names.
  So the settings the clone was made with stay in `.clone-settings/<task>` beside the working copies,
  which no container is given,
  and every git the app starts in the clone names that folder as its common one,
  the Claude client's own reads included.
  A setting a crewmate saves in its clone is read by its own git inside and never by the app's.
  A repository checked out inside the clone, such as a submodule, is asked by itself with plain settings, since the outer git would start one that reads the inner settings (`cloneCommands.ts`).
- Git writes an index, a ref and a ref's log through a link, and a command inside can leave one.
  So the app reads and writes nothing in a clone whose git folder has a link where git writes (`ownGitDir`, `refuseLinksWithin`),
  and its own indexes are in the kept settings' folder (`withScratchIndex`).
  It looks before each command, so a link made while a command runs is not caught.
- Dependencies are not installed ahead: what the computer installs can be wrong for the container's system, so the crewmate installs them inside.

### The copy inside

A task's working copy is in one of the standard's two places.
`shared` is the one above: the clone's folder appears inside, and it is what a task gets wherever its driver can share a folder.
`inside` shares no folder at all, for an environment that is not on this computer's disk.
`TaskEnvironments` takes it where the driver cannot share, and every runtime the app offers today can,
so for now only the stand-in `INFINITARY_WORKSPACE_INSIDE=1` of a development build puts a task there.

A Claude session needs `shared`, since its client's own file tools work where the client runs.
Where a driver cannot share, such a session is refused by the field's name, `workspace.mode`;
where it can, a task that was inside has its work brought out and gets a container that shares.

- **The copy and its mirror.**
  The copy inside is at the same path as the clone here, so one path means one file to the crewmate, the app and git.
  The clone becomes a mirror in which no command runs, and everything the app reads of a task's work it reads there, as it does any clone's.
  `enterInside` lays the clone down inside with its commits, branches, saved work and uncommitted edits.
  `environment.json` says so with `entered` only once that has ended, and until then the clone is the copy that counts, so an entry cut short starts over.
- **Git carries the work both ways**, over the driver's exec stream (`gitAddress`).
  `syncTaskClone` first makes the mirror what the copy is (`bringOut`), then brings its commits to the project as it does any clone's.
  The app fetches and nothing inside pushes, so the inside names no ref the app did not ask for, and no hook or setting of the copy is read here.
- **A Pi session's file tools** read, write, list and search inside through the exec face.
  Only the folders of the skills the session was given are read on the computer, and none of them can be written.
- **The task's folders** are inside too, at the same paths, and `TaskFiles` keeps the two sides alike around each of the app's commands.
  Evidence, card bodies, the hand-over and the source cards come here whole.
  Of the temporary folder, and of files git ignores in the copy, only what a command names comes, since they can be large.
  What the command wrote goes inside after it.
  A crossing that fails is said in the command's answer, with why.
  Left out with no word are links and what lies behind them, files in a git folder, names with a line break, and the names past 2,000 in one command.
- **A close** runs the stops, brings the work and the folders out, and then destroys the container.
  Work that cannot be read keeps both the container and its record, and the next sweep tries again.
  So does a single file or folder that git inside has no right to read, and the close's failure names it.
  What git can read is saved as at any close, but the clone stays with the container, a move to another computer waits, and only a discard lets that file go.
- **A container that stopped** holds the only copy, so it is started again (`environment/start`), never replaced.
  One that is gone is made again from the mirror, which is as new as the last app command or turn.
  Only the driver's own word that there is no such environment counts as gone; a runtime that does not answer does not.

What does not come back with the work:

- A git repository made inside the copy, such as a submodule's checkout, comes as the commit it is at, not its files.
- Staging, hooks, settings and a half-finished merge or rebase stay in the copy, and are lost if it is made again.
- An edit a person makes in the mirror's folder is replaced at the next reading.

A conversation stays on the computer, so nothing of the app's speaks through the journal yet: the standard's kit and its bounded check do.

### Where it ends

A container is not a promise of safety from hostile code.
The app reads the clone with the computer's own git, but by the settings it kept,
so a program the clone's settings name is never started on the computer.
Files written inside are also the ones a person opens, builds or merges later.

### Its life

One task has one container, made as its conversation opens and found again after a restart from `environment.json` in the task's folder.
One that stopped, as with its computer, is replaced, unless the copy is inside it: the clone and the folders stay, and only what a command installed is lost.
A close runs the stops registered inside there,
then destroys that container and no other;
a runtime that does not answer keeps the record,
and `sweep` destroys what a closed task left once it answers.
The owner in each container's labels is a hash of the profile's folder, so two profiles on one computer never touch each other's.

A computer whose runtime is missing or stopped refuses the start in words that say what to do, before anything is made.
Automatic asks each computer for the runtime as a required program (`runtimeTool`), and an older Infinitary answers that it has none.
A Windows computer has no container, since its folders have no such path inside.
A task that moves to another computer runs the stops registered inside, destroys its container and opens a new one there.
When the home itself moves onto a computer that already ran its tasks,
those tasks open new containers,
and the first mate's next start destroys the ones that computer's service had opened (`endJoinedContainers`).
A computer its home removed, and a first mate that steps down for one that took over, destroy every container they made (`endEveryContainer`),
since no task closes them there any more.
A runtime that does not answer leaves the removal unfinished, and its next try asks again;
a step-down goes on without it, and logs that they stay.
A command the app starts for a task, such as a page's saved start, fails while the task's container is not open, and never runs on the computer instead.

## The kit on every change

`worker-environments.yml` runs the kit on Docker and Podman for each change to the standard, the host, a driver or the app's use of them (`docs/testing/own-files-checks.md`).
GitHub's Macs cannot start a virtual machine, so a change to the container driver or the kit also runs it on Apple `container`, on a Mac whose `container` service is running:

```sh
node worker-environments/kit/run.ts -- node "$PWD/worker-environments/drivers/container/main.ts" --runtime container
```

The kit makes its environments under an owner of its own, and destroys them when it ends.

### The container journey

The same workflow runs `tests/containers/task-container.spec.ts` on Docker and on Podman:
the real app opens a crewmate's container, its command, commit, push, page and stop run inside, and closing its task removes that container and no other.
`tests/containers/placed-container.spec.ts` does the same with the app as another computer that runs work:
Claude's client works in a container there, the task's commit comes home as it closes, and a runtime that does not answer there refuses the task by that computer's name.
`tests/containers/secret-run.spec.ts` asks Secrets for a run that starts inside:
the program there receives a stand-in value, and nothing the crewmate or the saved data reads holds it.
`tests/containers/moved-container.spec.ts` moves a task's work from one such app to another and back,
then closes it:
each stop runs in the container it was registered in,
and no container stays behind.
`tests/containers/inside-container.spec.ts` has the copy inside a container that shares no folder:
an edit the crewmate's file tools make there comes back as a commit on the task's base, and its evidence as the task closes.
The journey suite's machines have no container runtime, so it has a configuration of its own, and `INFINITARY_CONTAINER_RUNTIME` names the runtime.
A change to the container driver also runs it on Apple `container`, after `pnpm build`:

```sh
INFINITARY_CONTAINER_RUNTIME=container pnpm exec playwright test -c playwright.containers.config.ts
```

### Every order

The rules that must hold in every order of events are bounded checks:
`tests/worker-environments/` drives the real container driver over a runtime kept in memory,
and `src/core/environments/driverHost.bounded.test.ts` the real host over a careless driver.
`tests/helpers/everyOrder.ts` lets one waiting step through at a time and tries every choice.
The driver's checks let the actors run between choices only until their promise jobs are done (`settle: "microtasks"`), since the memory runtime answers through promises alone.

Two rules of the exec stream are bounded checks on real shells in the same folder:
bytes written inside read back the same (`files.bounded.test.ts`),
and a journal replays in order with no gap and no duplicate, wherever the stream drops (`journal.bounded.test.ts`).
