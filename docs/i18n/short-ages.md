# Short ages

`feedRelativeAge` (`src/shared/relativeAge.ts`) words every short age the desktop's window and its panels draw: `now`, `3m`, `2h` and `1d` in English.
Its words are the messages the task record's Activity uses, `recordAgeShortNow` and the three beside it.
`@infinitary/ui` exports it to panels people build.

A reader that puts the age inside a line asks `relativeAge` for its unit and never compares the words.
The task record's finished checks do so with `recordAgeShortAgo` and `recordAgeJustNow`.
The update line's last check does so with `updateChecked` and `updateCheckedNow`.
A merge card's strip saves the age as a fact each window words (`checksFinishedAgoSaid`), with `settleAgoMinutes` and the three messages beside it (`docs/i18n/merge-card-strip.md`).

The Activity panel's and `FeedLine`'s age column is 32px, as wide as English ever needs, and grows to a longer age, which stays on one line (`tests/browser/activity-ages.test.tsx`).
