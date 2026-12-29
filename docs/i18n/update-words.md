# The update's words

`src/shared/updateWords.ts` gives the update notice, the Version row and the Update channel row their words, each a message worded when it is read.
`updateStep` (`src/renderer/src/app/updateStep.ts`) puts them in the line and on the buttons.

Some sentences travel in English whatever language the app speaks: `UPDATE_PROBLEMS`, `UPDATE_LATER` and a status's `notice`.
Code compares two of them (`checkFailed` and `unknownInstallation`), a status is kept for hours and can outlive a language change, and it can come from a program that speaks another language.
`updateWorded` words such a sentence where a person reads it, and leaves any other sentence as it is.
A window never shows `notice`: `nothingNewerWords` (`src/shared/update.ts`) says the same from the status's own facts.

What leaves a computer for another one to show is worded before it goes, in that computer's language: `homeUpdateOf` words the home's problem, and `AppFollowsHome` words a following app's.

Any other problem, such as why a download stopped, is worded where it happens.

The channels are named as the docs site names them, such as Stabil and Alpha in German, and the Update channel row's description uses the same names.

Two buttons that fit side by side in English can be wider than the 340px notice in another language, so they wrap onto two lines there (`tests/browser/update-notice-languages.test.tsx`).
