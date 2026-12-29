# Who moved the first mate's seat

The `seat-moved` wake opened "Your seat moved on the captain's word" for every move, and the app also moves the seat by itself: a first mate saved on a provider that now runs crewmates only goes to the automatic pick (INF-11448, found while INF-11271 made Antigravity crewmates only).
The first mate then read that the captain had asked for a move they did not ask for.

What the first mate is now told, in the wake alone:

- A move the captain chose, in Settings or on a card, opens as before.
- A move the app made opens "The app moved your seat by itself, not on the captain's word", and says the provider it left "now runs crewmates only" in place of "was no longer available".
- A wake queued before the mover was recorded opens "Your seat moved" and names nobody.
- A new conversation for changed instructions keeps its own opening.

The served prompt and the tool descriptions are unchanged, so the fixed context does not grow.
