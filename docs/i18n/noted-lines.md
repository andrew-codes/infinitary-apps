# Lines that open with "Noted:"

In Activity, a task's note opens with "Noted:" (`feedNoted`) and reads after it as the fact its writer saved, in the reader's language (`notedLine` in `src/core/tasks/taskFeed.ts`).
A note saved as words alone, or with a fact this version's catalog cannot word, keeps its saved English after the opening.
A note marked `feedLine`, such as the line saying which computer Automatic chose, reads as its own line with no opening.

`saidNoted` in `src/shared/i18n/said.ts` joins the two.
A note's fact whose blanks hold only words, counts and times fills `feedNoted`'s blank.
A fact that fills a blank with a message of its own,
such as the reason a merge approval ended,
would sit there two levels deep,
so it travels as a fact named `[noted]` with the note's message under `"0"` and each of its fills under `"0."` and the blank's name.
That keeps the shape every reader already checks:
a window or phone from before has no message by that name and shows the English saved beside it,
and a computer the note names stays where another computer's window looks for it (`placesAs`).
`PhoneWords.word` reads it on both phones, its name served as `PhoneContract.saidNoted`.

`src/core/tasks/notedLines.bounded.test.ts` reads every catalog message as such a note, each blank filled in each way a fact can fill one, in every language.
