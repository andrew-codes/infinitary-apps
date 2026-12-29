# A revised card's reading place on Android

A revision in place keeps the card's page and its scroll (`docs/android.md`, "Home").
When the revision makes the head taller or shorter,
as a card's first "Revised" line does,
the scroll moves by as much once the words under the head have passed the view's top,
so the words being read stay where they are (`KeepCardPlace`).
While the head itself shows at the top nothing moves.
The Android check's `cards-revised-scroll` part reads a row before and after another call joins its card.
