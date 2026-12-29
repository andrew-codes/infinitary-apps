# A Keep card's rule leaves out one task's next step, and names a task writing it into documents

INF-19236's approved plan, from two of the captain's replies on Keep cards: "is this standing direction or repo file?" and "some of the wording here is for the ongoing task's next step, not as standing direction. can we tease them apart?"
Its question on a rule a task is also writing into documents was answered "Keep it until the document has it, then retire it".

What the first mate is now told, in the flagged-correction wake:

- The offer keeps the rule's conditions and numbers, and leaves out what one task does once, the captain's quoted words included.
  A next step goes to its task with `steer_crewmate` only when the reply came in the main conversation or on the first mate's own card, since a crewmate whose card or tab took the reply already has it.
- `correction_case` `offer` takes `fileTask`, the key of an open task writing the same rule into a project's own documents, so the card names it.
  `untilTask` with the same key retires the direction at that merge, when the document will hold the whole rule and only crewmates follow it.

Home of each rule: the wake, `NOTICE_WORDS` in `src/core/orchestrator/noticeWakes.ts`.
`fileTask` is served bare, as the offer's other fields are.
The served `projectId`, the older name of `reach`, is gone from the tool; the core's request still accepts it.

Fixed context: `fileTask` adds about 7 tokens and `projectId` frees about 18, so the first mate's fixed text shrinks by about 11.
The wake grows by about 145 tokens, sent only with a flagged reply.

Served sentences altered:

- "Preserve all conditions and numbers, including bounded rules; always and repetition are not required." Kept, now "all the rule's conditions and numbers", so a next step's own conditions are no longer asked for.
- "The older name of reach." Dropped with the field it described.
