# A review leaves a live check's consent to the builder

INF-9191, from outside request #2277: a person said yes to a live check on a review's card, and the crewmate who built the reviewed work then asked for the same check again.
The app keeps a yes only for the task whose card asked, and a review asks before the check's use and cost are planned.
The captain chose that only the builder asks, on its check card, and that this change gets a careful review.

- The reviewer's brief (`renderReviewBrief`): the ask-user clause for what only the captain can approve now excepts a live check's use of accounts, money, outside services or real data.
  The live validation rules make a missing live check, or one not run yet that lacks consent, an auto-fix finding that names the check, its use and its cost; the builder asks once on its own check card, and the captain's no there is not raised again.
- The Review finding round (`REVIEW_CARD_RULES`): a question only the captain can approve is never whether a live check may run.
- The careful-change skill tells the builder to plan the check a review asks for, ask once or name the yes that covers it, and record the captain's no as the plan's reason for making that scenario supplementary, with no gap request after it.
- `emit_card` refuses `allows` on an independent review's card, except for the review's own stopped call, and the refusal names both ways on (`reviewYesRefusal`).

Altered sentences, none of them in the prompt or tool text every conversation carries:

- "one only the captain can approve - legal words, the captain's own accounts, money, outside services or real data - asked as one yes or no" (kept, with the exception added).
- "a question only the captain can approve is one yes or no with no table" (kept, with "and never whether a live check may run" added).

The first mate's and the crewmate's fixed context are unchanged; the reviewer's brief grows by about 100 words and the skill by about 120.

Cases 12 to 16 of the Careful packet try these words on a real model (`docs/account-evaluation.md`, "Careful behavior inside ordinary crewmate sessions").
