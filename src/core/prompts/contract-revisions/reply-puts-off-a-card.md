# A reply puts a card off on the captain's see-it-later words

An outside request (#1318) asked for this after the captain replied under a crewmate's decision asking to see it again in a couple of hours, and the card stayed in Waiting on you with the crewmate promising to raise it later.
INF-13176's plan, part put-off-by-reply, which the captain chose to build with a careful review.
An author's thread answer that names the captain's waiting message may now carry `puts_off`, the moment in an action's `until` shape.
The host writes the line first, then resolves the card as a put-off through the same path as a Not until click: the card leaves Waiting on you, its task stays open, and the same card with its own actions comes back at that moment.
A card the captain had seen stays marked ended with one Close and "Put off until <moment> by your reply".
The host refuses the mark, writing nothing, on another author's card, a host or required-action card, an interim line, a line that also settles or signs off, a missing or stale `answers_message`, a merge the app is merging, and any `until` that `emit_card` would refuse, the card's own task's close among them.
While a card is put off, `emit_card` under its id is refused, so the author waits for it to come back or asks the first mate to raise it.

What each model is now told, and each rule's one home:

- The card contract's CARD REPLIES (core, both models): replies resolve nothing but signs_off, settles and puts_off.
- emit_card's `puts_off` (the first mate's top-level parameter) and reply's `puts_off` (the crewmate's tool and its command): the moment, in an action's until shape; the card leaves Waiting on you and comes back then.
- The thread-steer wake (crewmate): when to mark puts_off, that a check_back hides no card, never to promise to raise it, and the refused cards where it answers in the thread and leaves the card up.
- The first mate's about line under its own card: the puts_off guide, said only where the host would take the mark, as the settles guide is.

The fixed context grows by about 110 tokens for the first mate (the parameter's description and one altered sentence) and about 60 for a crewmate (the reply field and one altered sentence); the thread-steer wake and the about line are served only on their moment.

Served sentences removed or altered, from `node scripts/served-sentences.ts`:

1. prompt (both models)
   - Before: Replies resolve nothing but signs_off and settles; buttons stay: a reply is not a closing choice and does not authorize merging; never close merely for a reply.
   - After: Replies resolve nothing but signs_off, settles and puts_off; buttons stay: a reply is not a closing choice and does not authorize merging; never close merely for a reply.
   - Mark: kept (says all it did, and names the new mark beside signs_off and settles)
