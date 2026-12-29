# The freeze summary lists a bounded number of locations

One alpha's freeze summary listed 6,500 locations and was saved as 13.46 million characters (INF-17426's finding, built as INF-17439).
A summary now lists the 200 locations with the most time.

What the first mate is now told, only when a version had more: how many locations are listed and of how many, and the stalls, time and processor time the others held together, which are not kept one by one.
This narrows INF-3044's choice of every location in the summary; the version's totals still cover every stall.

Home: the wake (`renderFreezeSummary` in `src/core/orchestrator/noticeWakes.ts`).
A summary with 200 locations or fewer, and a wake saved before this change, keep their words.
No rule is added to the core or any tool, so the fixed context does not grow; a wake with more locations grows by about 40 tokens.
No served sentence is removed or altered.
