# Completed-operation repetition

Repetition observation counts exact completed operations, not whether work is useful.
For calls that failed, INF-1996's accepted three-total choice holds: the original result plus two unchanged repeats sends one possible-repetition wake directly to the first mate through the lifecycle router and durable inbox.
For calls that worked, the wake waits for ten identical completions (INF-6091 finding 4): three identical working reads or polls are usually ordinary work, and alerts at three woke the first mate for nothing.
A work computer that does not say whether its calls failed keeps the count of three.
`REPETITION_WAKE_AT` in `TaskRepetitionStore` holds these counts.
The first mate judges the evidence against the original task: prescribed repeated tests, rereads and polling may be legitimate, and steering or interruption stays within the original scope.
There is no automatic interruption, no-edit judgment, spending cap or quiet-time delay.

## Source and identity

The work-side session owner follows the original durable transcript through `followCompletions`, for Pi and Claude alike, before deriving compact facts for delivery.
Pi persists messages after notifying display listeners, so observation runs after that notification rather than trying to recover arguments or pictures from display events.
Claude refreshes its existing incremental transcript copy before observation.
Observation runs after each session event except a streamed piece of a reply or its thinking: a piece adds no line to the transcript, and the tool event, next request start or turn end after it reads the line it closed.
Reading once per piece would read the transcript and write the adjunct below for every few words.
`visitSessionDelta` in the existing session reader visits only appended whole lines and retains only a copy of an incomplete current line, not accumulated history.
A first activation checkpoints completed existing history without scanning it; later activations recover the uncheckpointed suffix.
An incomplete or unavailable source supplies no positive repetition evidence.
What a source that cannot be read on does to the task's others is in "A stuck conversation".

`SessionCompletionStore` owns the derived `completions.sqlite` adjunct in the task root, outside the copied session-record folder, including its source cursors, in-flight argument digests and pending compact observations.
Its database is on the database thread (`src/core/storage/sqliteThread.ts`), and so are its reads of the transcript, at most 1 MiB a read, and the follower's other looks at the disk: no commit and no read holds the main thread, which only splits and parses the lines the thread hands back.
The store keeps the adjunct's rows in memory, read once when it opens, and reads only those.
Each scan commits every whole source line it read in one transaction, each line with its byte position, affected in-flight pairing and pending observation, and hands an observation on only once that transaction is kept.
A failed write makes the store read the adjunct again before its next call; a source activated again in the same run starts where its first activation did, so a lost first checkpoint does not skip the lines written after it.
A previously checkpointed source is rejected before content fingerprinting.
A conversation's file name is its stable stream identity, so moving the task folder rebinds its location without recounting the kept recovery copy.
If the existing deletion owner replaces a transcript, observation anchors at its new end and discards incomplete pairing, without replaying the rewritten content or inventing new completions.
The source's call and record references stay available for inspection, while transport identifiers and timestamps are excluded from content identity.

`completionDigest` incrementally hashes typed values with SHA-256.
Object keys are sorted, array and content-block order are preserved, and scalar types remain distinct.
The operation digest covers the tool name and canonical arguments; the result digest covers returned content and error status, including image media type and content.
Hashing uses bounded pieces of the existing strings without decoding or rereading image files.
Beside the result digest, each completed observation carries whether that call's own result said it failed, a typed fact read from the transcript's error flag.
After pairing and hashing, only compact digests and references remain in the detector's records.

## A stuck conversation

A task's conversations share one adjunct,
and a conversation is stuck when a scan of it fails:
a whole line that does not parse,
a record that cannot be read,
a write the database refuses or an observation its owner does not take.
A stuck conversation keeps its checkpoint and holds up none of the task's others:
a follower's first pass tries every conversation the adjunct holds,
in the order first activated,
then the current one,
and each later pass tries the current one and those still stuck.
So one that can be read again is caught up without a restart, and a line that never parses keeps only its own conversation's later work unobserved.
A database that cannot be opened holds up them all, since it holds every checkpoint.

`followCompletions` logs each stuck place once while it lasts: the conversation's file name, the byte its checkpoint stands at and the failure.
The place is logged again only when that byte or failure changes, when the conversation was read on in between, or after a restart.
The log line never quotes the conversation: a parser's message does, so such an error is given by its name alone.

## Task state and delivery

`TaskService` is the sole writer of `task_repetition_cursors` and `task_repetitions`, through `TaskRepetitionStore`.
One indexed operation row retains the latest result digest, streak count, first/latest call references and times, and notice identity.
An unchanged completion increments only that operation's streak; a changed result or error starts its streak at one.
Other operations do not reset it, so with failed results `A → B → C → A → B → C → A` notifies for A on its third unchanged completion.
Further unchanged completions update the count without sending another logical notice.
Delivered guidance retires the previous observation period's operation rows without deleting original sessions or notice evidence.
Normal compaction, including Claude's compact summary, does not reset counts.

The consumer accepts each stream's durable sequence in order, ignores redelivery and refuses gaps until the existing recovery path supplies them.
Its transaction commits the processed sequence, affected operation row, notice identity and the inbox's once-named wake together.
The work-side source acknowledges its pending observation only after its downstream owner has kept it, deleting its row in its next write or at close; a crash before then hands it on again, which the consumer ignores.
A crash therefore retries the same notice identity without incrementing counts or rehashing pictures.
This is logical notice deduplication through the existing inbox, not an exactly-once promise about model execution.

A work computer retains observations in the existing numbered outbox before acknowledging its local source.
It writes a turn's end after a follower pass begun at that end has handed on what it found (`caughtUp`), so the home hears a turn's completed operations before its end, unless something else of the task comes first (`docs/helper.md`).
`PlacedRequests` already waits at event gaps and rejects duplicate delivery before the home consumes observations.
The work computer always sends these observations, since it takes work only from a home on its own contract major.
The home never fingerprints its copied transcript again.

The first mate's wake includes the first/latest inspectable calls, count and elapsed time, plus the latest available ledger reading through the existing usage owner.
It also says whether the repeated calls worked or failed: their results are identical, error flag included, so the latest completion's flag holds for every one of them.
A repeat of calls that worked is said to have worked, so the first mate does not read it as a failure to stop retrying.
A work computer built before the field (`repetition-outcome`) leaves it out, and the wake then says the outcome is not known rather than guessing.
That reading is the newest of the crewmate's own requests by reading time, with the last recorded row breaking a tie; the existing task/time usage index serves the lookup.
A decision question asked about the task, such as the action review of the repeated call, is booked under the task's id and answers before the call runs, so its row is often the task's newest; it names its question, and the reading leaves it out (`UsageStore.latestForTask`, `docs/usage.md`, "What the ledger records").
That reading is labeled as a reading, not a lifetime total; absent measurements and cost remain unknown.
Raw pictures and argument values never appear in the wake.

## Work and retained state

Across N completions, B new argument/result bytes, canonicalization work C and U current distinct operations, observation targets `O(B + C + N log(U+1))` work.
Appending one completion does not enumerate or rehash previous conversation results or operation records.
Task operation state is `O(U)` fixed-shape indexed rows, with durable source positions and only unacknowledged compact facts and in-flight pairs in the work-side adjunct.
Observation retains no completed image buffers and imposes no approximate eviction of distinct operations.
Period retirement deletes the previous period's derived operation rows; session records and inbox semantics stay unchanged.

The behavior and deterministic work checks live in `src/core/pi/repetition.contract.test.ts`, including actual read-tool picture results, both source dialects, interleaving, changed errors, guidance, compaction, ordering, duplicate delivery and crash/restart.
`src/core/storage/sessionCompletionStore.test.ts` checks the adjunct's order with a crash or a failed write at every one of a conversation's writes and hand-ons, and every ordered pair of them.
`src/core/session/followCompletions.stuck.test.ts` checks a stuck conversation beside others, for every mix of up to three conversations.
