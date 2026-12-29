# The first mate's read of the shared list is the search every window asks

`community.listings` had its own ranking, by how many of the words an item held, and the window had another.
Both, and a phone, now ask one search in the core (`src/core/plugins/listingSearch.ts`), so the first mate names the items the captain sees in Settings, Community, in the same order.
The change comes from the approved plan to make Find hold thousands of shared items.

The read's one home is its `about` line in `app_state` (`src/core/pi/appReads.ts`).
It now says 20 come at a time, that `text` answers the items holding its words, best first, and without it the newest, and that `after` continues from an earlier answer.
An answer that is not the whole says so and ends with a line holding that `after`, inside the marks, since it carries an id its author chose.
The line grows by about 19 tokens.

The served sentence it alters:

- Before: "Panels and runbooks other people shared, which the captain can add by listing id: text ranks those holding any of its words, kind keeps one kind."
- After: "Panels and runbooks other people shared, which the captain can add by listing id, 20 at a time: with text, those holding its words, best first, else the newest; kind keeps one kind; after continues from an earlier answer."
- Mark: kept, with the page and the place to continue from added; "ranks those holding any of its words" became "those holding its words, best first", since an item now holds every word unless nothing does.
