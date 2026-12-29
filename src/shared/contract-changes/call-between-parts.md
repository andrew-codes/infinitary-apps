A device that lists this reads a call's frame between the parts of a longer one (`{"t":"parts"}`, `docs/connection.md`, "Pacing and liveness"), so a call's voice does not wait behind a long task board or card list.
Such a frame is one whole text message that starts with a line feed, which no part does and a JSON reader skips; it belongs to no part and counts toward no length.
The home sends these ahead of every push and answer waiting: the call's voice, words and state on `inf:call:live`, and the answers to `inf:call:*` and `inf:settings:live-voice`.
A move, a lit button and an opened browser keep their place, since a push on its way may bring the card or task they name.
A device that does not list it gets a call's frames after the frame already begun, as before, and an older home sends none between parts.
