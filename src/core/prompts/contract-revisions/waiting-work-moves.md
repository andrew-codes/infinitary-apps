# The app moves waiting work itself

INF-16603's plan, part 3, which the captain approved: an Automatic task whose heavy run waited 30 minutes moves, at its next safe pause, to a computer that may take it now and has room, "unless you named or kept its computer".

What the first mate is now told:

- `move_task`'s `stay_from` (its one home) says the app makes such moves itself, and takes `report`, for a task whose crewmate's report says its next steps need the computer it is on.
  Before, such a task was only left off the line's move card, which was enough while nothing moved it without the captain.
- The `computer-move-unfinished` wake, for a move the app asked for a wait, says so, that the run keeps its place, and that the app may ask again after a quarter hour, so nothing is owed to the captain.
- The `line-wait` wake no longer names a task the app moves by itself; its words are unchanged.

The served sentence it alters, from `node scripts/served-sentences.ts`:

- tool move_task · stay_from, removed: "Instead of a move, alone: the captain keeps this task where its run waits, by the card or d: id its wake names; a move the captain asks for still goes."
- tool move_task · stay_from, added: "Instead of a move, alone: keeps this task on its computer, off the moves the app makes itself for Automatic work waiting in line: the card or d: id its wake names, or report once its crewmate's report says its next steps need that computer; a move the captain asks for still goes."

The new words cost about 35 tokens of the first mate's fixed context, counted at four characters a token.
