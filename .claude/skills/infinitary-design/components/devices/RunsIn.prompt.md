Whether a project's crew runs its commands in a working copy or in a local container.

**Runs in** stands right under Runs on (`RunsOn.prompt.md`) in the Tasks group of a project's page in Settings → Projects.
Runs on names the computer; Runs in names the place on that computer.
The personal workspace has no such row.

The title "Runs in", the description "Where its crewmates run their commands.
In a container, commands reach the network and the task’s own copy and folders, not the computer’s other files.
The container app must be installed and running on each computer that runs its tasks, or they do not start.
Tasks already started keep what they have.", and one native select, the same as Runs on.
It lists "Working copy", the default, then the group "Local container" with "Docker", "Podman" and "Apple container".
A value this build does not know stays shown as a disabled option, never as a working copy.

When Runs on names one computer, each container app that cannot hold a task there carries why after a middle dot, the way Runs on marks a computer: "Docker · not installed", "Podman · not running", or "Docker · not on Windows yet".
A ready app carries nothing, and a marked one can still be chosen, since the app may be installed or started later.
With Automatic, or a computer that is out of reach, gone or older than the read, no app is marked.
The marks are what the computer said when the page opened or Runs on changed, so one can be a moment old; each start checks again.
A start that finds none says which app, on which computer, and what to do.

Collapsed, a project in a container adds "commands in Docker" after its other words.
A working copy adds nothing.

Never sandbox, secure or isolated: the row says what commands reach, and promises no more.
