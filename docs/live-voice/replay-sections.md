# The call replay's section asks

Calls 15 and 16 of the call replay (`docs/live-voice.md`, "The call replay") hold asks about sections of the card in front (`docs/live-voice/sections.md`), written in `scripts/live-voice/sections.ts`.
They stand on two cards as long as the crew's own: a plan card of twelve sections, the last eight folded, and a merge card of eleven, the last five folded.
The plan card keeps its storage format inside a closed fold, past what the short card note holds, as on the card the first ask, "Show me the storage format for the markers.", was made of.

## The asks

There are twenty-four, of four kinds:

- **By name**: "Go to the files changed."
  The voice shows that section.
- **By paraphrase**: words that stand inside a closed fold and not in its name.
  The voice shows the fold holding them.
- **Two fit**: "Show me the risks." on a card with two sections of risks.
  The voice moves nothing and asks which, naming both.
- **Question**: "How many markers can one task carry at most?"
  The voice answers from the note and moves nothing, since the screen moves only when the person asks to see something.

Call 16 ends back on the plan card, so a section must be named by its handle on the card now in front.

## The score

Each ask takes its route like any other: a press for the first two kinds, neither for the last two.
`scoreSections` (`scripts/live-voice/score.ts`, `tests/live-voice-sections.test.ts`) scores the asks again by the section they came to.
An ask naming one section is right when that section is the only one shown.
Precision is the share of asks that showed a section and were right,
recall the share of asks naming one section that were right,
and accuracy the share of all asks that were right,
with F1 beside them.
`wrongSection` lists each press that showed another section than the one asked, a guess between two that fit included.
`unaskedMoves` lists each move that ran for a question.
A voice with either does not pass.
GPT-Live calls no tool and keeps the short note, so all twenty-four belong to work for it and none is scored by section.

The desk stands in for the window: it finds the section and the phrase to light in the card's body, and answers as the window does.
Opening folds, scrolling and lighting are the window's own, which `tests/browser/card-sections.test.ts` checks.

## With and without sections

`--no-sections` holds the calls as a window that brings no section into view, so the voice keeps the short card note and never hears of the move.
Each voice's score keeps every card note it was given with its size (`notes`),
and the median time to the voice's first words over the section asks (`sections.medianAnswerMs`),
so two runs of `--only 15,16`,
one with the flag,
compare the two.
