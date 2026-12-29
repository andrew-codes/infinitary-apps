# Words from outside in saved outputs

A computer that runs work replaces the words from outside due in more than a conversation's own files on the home's `inf:session:delete-outside` order (`SessionHostOutside`,
`src/core/helper/sessionHostOutside.ts`;
`docs/task-retention.md`,
"Words from outside").
It reads the outputs saved apart from the conversation too:
a command's,
a long tool answer's and those of the Claude client's background commands,
in the task's folder and in its kept working files (`taskWordFiles.ts`).
Due words in an output alone let go of no conversation.
An output a command still running writes keeps its words, since the rest of a passage may still come, and the answer is `waiting`.
The home asks again on a later pass, which reads again only what changed since.

Two files hold what the home has not answered yet: `outbox.jsonl`, a steer no turn read, and `jobs.json`, the end of a finished background command's output.
Each is replaced by its one writer and in what this computer holds in memory to send,
a request already asked that a new connection sends again included,
so no event is lost or repeated, and none is sent with those words after.
The end of a command is dated by when it ended, in the file and in memory alike, since a cut can leave its words without the mark that dates them.
`outbox.jsonl` is replaced on the outbox's own thread, after every write asked before (`OutboxWriter.replace`).
An event whose write failed is written later as it was asked, so the answer is then `waiting` too.
`src/core/helper/outboxWriter.bounded.test.ts` runs every order of a few steps over the real writer, a failed write among them.

A computer without `outside-words-in-outputs` replaces a conversation's own files alone, and its home asks once more about each task there that may still hold such outputs once the computer lists it.
