# A merge card's strip

The strip under a merge card is written once, before its reader is known, so each of its words is saved as a fact and every window and phone words it in its own language.

## The words in the open

- How long the checks have run and how long ago they finished come from `checksDurationSaid` and `checksFinishedAgoSaid` (`src/shared/checksSpan.ts`).
- A reading of another version comes from `currentCheckTally` (`src/shared/checkSnapshot.ts`).
- A watched run's state, the Batch check and the Review state come from `RUN_WATCH_SAID`, `BATCH_CHECK_SAID` and `REVIEW_SAID` (`src/shared/vocabulary.ts`).
- The Override state comes from `overrideCellSaid` (`src/shared/holds.ts`).
- The line under a check that fails on main too comes from `failsOnMainSaid` (`src/core/orchestrator/checkVerdicts.ts`).

A list or a tally can stand as a run's whole fact, as it can fill a blank.

## The words on rest

Each state's words on rest, and those of the Lines reference, are a sentence of facts.
They come from `checksRestSaid`, `waitingUntilSaid`, `overrideRestSaid` and `changeLinesSaid`.
Those of someone else's pull request, on its Review state and its Careful rigor, name the author's record (`docs/delivery-rigor.md`, "Someone else's pull request").
The tooltip and the focus line say the same sentence.

A sentence is facts and words shown as they are, such as a reviewer's note.
`saidSentence` writes it as an element: its English, with the sentence on `data-inf-said-sentence`.
`saidTitle` writes it as a `title`, with the sentence on `data-inf-said-title` right after it.
The reader words each part, joins them with a space and capitalizes the first letter.
When it cannot word one part, it keeps the saved English whole.

A reviewer's note on the risk and the batch's own words stay as written.
