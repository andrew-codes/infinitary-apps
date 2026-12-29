# A command that starts late in its shell

A command's answer waits for the disk ([architecture](../architecture.md), "An answer waits for the disk"),
so an operation is given a quarter of a second at the least,
however late in its shell it starts (`LATE_ANSWER_MS`, `src/core/axi/channel.ts`).
Without it,
a command that starts in its shell's last moments would be put by for that wait alone,
and the task's next command would read its answer back instead of running.
That covers a disk that keeps up:
on an overloaded one the wait can take seconds,
and a late command is still put by.
Going past the shell's limit is safe:
a shell whose command reached the app waits for its answer up to one limit more ([a shell's limit](../axi-commands.md#a-shells-limit)).
