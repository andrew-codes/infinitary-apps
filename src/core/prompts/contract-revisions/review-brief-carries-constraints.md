# A review's brief carries the constraints it was started with

Outside report #564, reproduced by INF-11798: a first mate started a review with `review_of` and passed an ask as a constraint and a delivery note, and the reviewer never read either.
The review's record kept both, but its brief (`reviewBriefParts`) was built from the user's words and the builder's goal only, and the review's own goal replaces the one the spawn carried.
`spawn_crewmate` took both fields beside `review_of` without a word, so the first mate reasonably thought the reviewer had them.

- The reviewer's brief serves them as a part of their own after the goal: "Constraints this review was started with:", one line per constraint in the words a builder's brief gives it (`constraintText` in `briefLines.ts`, which a plan critique's brief already shares), and "Delivery note this review was started with: <note>".
  A review started with neither serves no such part, so its brief is unchanged.
- A later handoff inside the same reviewer conversation serves that part again whole when its words changed since the conversation read it, and otherwise names "the constraints and delivery note this review was started with" among the parts left out as unchanged (`renderReviewHandoff`).

The Review finding card's rules (`REVIEW_CARD_RULES`) are unchanged.
No tool, parameter or card action is added, and the first mate's fixed context does not grow; a reviewer's brief grows only by the constraints and note its review was started with, plus about ten words of labels.
