# A command that does not answer leaves its turn

A first mate's turn was held for 20 minutes by one batch start that did not answer, was cut, was told the model had run out of time, and ran the same command again into the same wait, while the captain's messages waited unread.
INF-17426's report found the hold, and INF-17436 builds its fix C: a command with no answer after two minutes answers that it is still running, its result arrives later as a wake, a command still running is never run twice because its first answer was late, and a cut turn names the command it waited on.

What the first mate is now told:

- A command with no answer after two minutes answers that it is still running, that its answer arrives as a message, not to run it again or say it worked or failed before then, and to go on with other work or end the turn. The words are that answer's alone.
- The same call made while the command runs answers that nothing was run and how long it has run. Made after it finished and before its message was read, it carries the finished answer or refusal, and the message is taken back. The words are those answers' alone.
- A `command-answered` wake carries the late answer or refusal, the command, what it was called with and how long it took. After the app closed on a running command, the same wake says its answer is lost and to check what took effect before running it again. The words are the wake's alone.
- A command line that met a command still running, or that has run two minutes, names the commands it did not run. The words are that answer's alone.
- The `turn-resumed` line after a time limit's cut adds "while it waited on your command <name>" when the turn waited on one. The words are the wake's alone.

The first mate's fixed context does not grow: no prompt text, tool name, description or parameter changes.
No served sentence is removed.
