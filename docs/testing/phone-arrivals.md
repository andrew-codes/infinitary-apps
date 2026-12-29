# What a phone's arrivals may cost

A phone change keeps the UI thread free for touch (`docs/ios.md`, "What may run on the main thread"; `docs/android/ui-thread.md`), and two kinds of check hold it to that.
A test on every change counts work and never reads a clock:
how often Home and a card's page draw for each kind of arrival,
how often a card's words are worked out and where,
what a swipe makes and draws from its touch until the next card is in place,
what is applied while a card moves,
what one panel out of sight is handed in its turn,
and what order the widget's saves leave.
In one turn such a panel is handed only what its own reads and store hear (`PhonePanelRequest.readPushes`):
the newest of each whole list,
the board's changes since the newest whole board,
each event once,
and one notice for each store key that changed.
A panel that reads neither the board, a task nor the projects is handed no card list,
and a new read or push channel adds its own count to `PhonePanelHoldTests` and `PhonePanelHoldTest`.
A new kind of arrival, or a new thing a card's page shows, adds its count beside those.
A timed run is taken on request and gates nothing,
since a runner's speed says nothing about a phone's:
a change that may move the times takes it on the build before and the build after,
back to back on the same quiet simulator or emulator,
and its report gives both.
