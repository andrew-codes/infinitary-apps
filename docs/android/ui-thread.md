# What may run on the UI thread

Android keeps the rules `docs/ios.md`,
"What may run on the main thread",
gives with their reasons:
when something arrives or a choice is sent,
the UI thread only takes in values worked out elsewhere,
and a card on screen draws again only when it changes.

- `PhoneFrame.decode` parses a frame and decodes its payload on a worker thread,
  works out each new card's title,
  labels and endings there (`PhoneCardWorded`),
  and keeps a card equal to the one the session holds.
- A card's page is skipped only while everything it takes is the same object,
  since Compose compares the kit's classes by identity:
  the session shows an equal card as the object it already showed,
  with the phone's own changes on their way folded in (`PhoneIntentFold.cards`),
  and the workspace hands each page the same link actions (`CardOpeners`) for as long as it shows.
- A page reads its own part of a session record through `collectPart`, never the whole record: each record holds every card's words, notes, threads or tasks and changes with any of them.
  A composable that shows one card's thread, one task's key or whether anything is there reads exactly that.
- The workspace holds the project focus as one object whose parts tell their readers apart (`ProjectFocus`),
  and its stage as a list that changes only when a card on it does,
  so a task update that moves no count or card on screen draws neither the workspace nor a card's page.
- A new card widens the pager's pill by its "N new",
  so the workspace reads whether the pill and the message box share a row,
  never the width that decides it,
  and a card's bar reads the pager's count only while it shows it.
- The app changes the widget's record one change at a time on a thread of its own,
  in the order they were asked (`PhoneGlanceSaves`),
  since Android Keystore can keep its caller waiting:
  facts still waiting when newer ones come are never written,
  and a removal is never followed by an older save.
  A push's message is held open until its facts are kept, since Android may end the process once it returns.

While a card moves, from the touch that takes it until the next card is in place, the deck (`CardDeck.kt`) keeps the frames for it:

- The card's travel is read only as the card and the bookmark are placed and drawn, never as they are composed;
  what the finger's drag means (`DeckDrag`) changes only with the side, the outcome or the words.
- `PhoneSession.cardsMove` holds what changes a card (`PhonePushHold`),
  in order and for 0.9 s at most,
  and shows it once the frame that brought the deck to rest was drawn.
  An answer to the phone's own request never waits,
  and a whole read of the cards or the board first takes in what waits before it.
- The card underneath and the shown card are one list keyed by card,
  so the card that comes up keeps the page and the WebView it had underneath.
- The page after it is made once the deck has lain still for 450 ms,
  in two frames,
  its body last (`DeckBuilt`);
  until then its edge is drawn.
  A throw that comes sooner makes the page at its touch.

`PhoneArrivalDrawsTest` counts the draws of the workspace and of each card's page (`LocalDrawn`) in the row and in Swipe to decide's deck:
a task update,
an activity line and a message on another card draw neither,
a new card draws the workspace and not the page on screen,
and a message on the card on screen or a change to it draws its page.
`PhoneBoardTest` works out each main screen's list on a record of 1,715 tasks and 25 open cards and counts each card's body reads:
the cards' words and the widget's record read a body once for each word they show,
Tasks reads each card put aside once, for its own task, also after a task update,
and Home's stack and project filter read none.
`PhoneSwipeDrawsTest` counts a swipe:
one page and one body made for it,
both at rest,
nothing drawn by a finger's step past the decide line,
and no card change applied while the card moves;
and in every order of three swipes,
swipes as a card arrives and Undos the choice goes to the card that was swiped.
`PhonePushHoldTest` runs every order of up to six steps through the hold.
`PhoneGlanceSavesTest` runs every order of up to four changes to the widget's record against the record the same changes made at once would leave.
The timed run on request is the `cardArrives`,
`choiceSent`,
`cardSwiped` and `cardArrivesMidSwipe` journeys of `android/benchmark`,
on a list of 46 open cards,
0.93 MB (`docs/android-build.md`,
"Frame timing");
take it on the build before a change and the build after it,
back to back on the same emulator,
and hold each to 16.7 ms.
