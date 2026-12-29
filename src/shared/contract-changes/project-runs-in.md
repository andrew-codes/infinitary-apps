# Where a project's crew commands run

- A project has `runsIn`: null for a working copy, or the container runtime (`docker`, `podman`, `container`) that holds a container for each task.
- `inf:repos:configure` takes `runsIn`; an older home refuses the field, so a window draws the row only for a project whose view carries it.
- `inf:session:open` takes `runsIn`: the computer opens the task's container before its conversation, or refuses the open.
- The home never sends such a task to a computer without this change, and says that computer must be updated.
- `inf:working-copy:prepare` and `inf:working-copy:move-in` take `runsIn`, sent only to a computer with this change: it checks that runtime first, and makes the task's working copy a clone of its own.
- `inf:working-copy:prepare` may answer `preparation-failed` with `runtime`, what that runtime said of itself, so the home words the refusal with the computer's name.
- The required programs of a placement reading may name `container-runtime.docker`, `container-runtime.podman` or `container-runtime.container`: a computer answers `available` for one only when it can hold a container now. An older computer finds no program of that name, and answers so.
