# The app's commands beside a container

A crewmate whose commands run in a container is served `app_command` (`containedCrewSpec`, `src/core/axi/crewCommandTool.ts`), since no launcher, key or port of the app is inside.
A protected run with a secret (`infinitary-secrets-axi check` and `inject`) is taken, since its program starts inside (`docs/secrets.md`, "In a task's environment").
A line that starts a program on the computer is refused by name:
a program's script,
a run in the line of heavy runs and a job kept after its task (`docs/worker-environments.md`,
"What is inside and what stays out").

Where the task's working copy is inside too, a file a line names is brought from the container before the command runs,
and what the command wrote in the task's folders is put there after it (`TaskFiles`, `docs/worker-environments.md`,
"The copy inside").
