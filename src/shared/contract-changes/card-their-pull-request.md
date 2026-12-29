Adds an optional `theirs` mark to a card on the stage (`Card`): the handle and host of someone else's pull request the card is about, whether the host calls it a pull or merge request, and `careful: true` when its author's own Infinitary Careful record covers the version on offer.
A view draws it as the author's chip in the card's head, and asks before Review carefully acts when `careful` is set.
The home computes it from the change's stored review and the sign-ins it holds on each snapshot and never stores it on the card.
A view or phone without the change ignores it and draws the card without the chip or the question, and a home without it never sends it.
