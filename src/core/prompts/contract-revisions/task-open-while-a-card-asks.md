# A task stays open while another card on it still asks

INF-18588, part 1 of INF-18548's plan, which the captain approved, for outside request #1940.
A choice on one card of an answer task closed the task and took away its other card, with a button for an action the person had asked for.

The first mate is now told of a choice whose task stays open by a wake of its own, `answer_task_chosen`: the same handoff as `answer_task_closed`, with the card that still asks as `still_asks` in place of `close`, and to act on the choice now without closing the task or that card.
It names `read_card`, `open_work` with the answered card, for that card's own offer and answers, since the task's own read gives those of the card answered last.
It says which last answer closes the task by itself, one of the crewmate's own answers, and that after any other last card the first mate closes it as answered once nothing on it asks and its crewmate has finished.
A later task built on an answer task that several cards answered, with no plan offer naming one of them, is handed each of those cards in its brief, each under its own line with its own choice and answers.
Its own drop of a task whose card still asks is refused, naming the card and that `confirm` passes after the user chose.
A crewmate hears the choice with the card that still asks, and to withdraw that card when the choice settled it too.

Homes:

- The rule on when a choice closes an answer task lives in the wake and in the crewmate's brief (`ANSWER_CONTINUES_CARD`, `src/core/orchestrator/intentBrief.ts`).
- What `confirm` passes on a drop lives in that parameter of `settle_task` and of `update_task`.

## Served sentence ledger

- Altered: "A card whose choice you go on from rather than your answer, such as a consent before you use something sensitive, declares continues on each revision: that choice comes back to you, and the captain's choice on any other card of yours closes this task as answered."
  Now ends ", once no other card on it still asks them."
  Kept.
- Altered: `settle_task`'s `confirm`, "Discard unmerged or uncommitted work, after the captain chose".
  Now "Discard unmerged or uncommitted work, or a card still asking, after the captain chose".
  Kept.
- Altered: `update_task`'s drop `confirm`, "After the captain chooses, required to drop a parent with open children".
  Now ends "or a card still asking".
  Kept.

This adds about 10 tokens to the first mate's fixed context and about 12 to an answer task's brief.
