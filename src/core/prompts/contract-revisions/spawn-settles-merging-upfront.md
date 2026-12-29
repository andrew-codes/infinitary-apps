# A spawn settles merging upfront when a heard direction could set it

INF-16583 found why a held batch's repair asked before merging although a standing direction heard from the captain lets such a fix merge on its own: the first mate spawned it without `autonomy_ask` and the direction, so it started at once, and merging from a direction can be set only before a task starts.
The captain asked to fix it ("Start the fix now") and then chose that the spawn carry every citation itself ("Rework: spawn takes every citation upfront, no extra turn"), over a wait on the `ready-start` wake after the spawn.

What the first mate is now served:

- `spawn_crewmate`'s top-level `direction` now reads: "The standing direction served to this work that its rigor_ask, delivery_ask, runs_on_ask or autonomy_ask come from instead of the user's words, as update_task's direction says for each; autonomy_ask with direction_item." It replaces "The standing direction behind autonomy_ask; while the merge decision use is on, only as update_task's direction says, with direction_item."
- A new top-level parameter, `leave_merging_to_project`: "True when no heard direction lets this change's kind merge on its own, so its merging stays with its project and the merge offer. While the merge decision use is on and a direction heard from the captain is served to it, a change started now in a project that asks first, with neither this nor autonomy_ask, is refused: such a direction sets merging only as work starts."
- The shape's `rigor_ask` and `delivery_ask` rules each add one sentence after their own: "Or when a standing direction says so, cited in direction."
- That refusal, a tool answer: "Nothing spawned: its merging was left unset in a project that asks first, while a standing direction heard from the captain is served to this work, and such a direction sets merging only as work starts. Send the same call again with autonomy_ask true, direction and direction_item when one of them lets this work's kind merge on its own, or with leave_merging_to_project true when none does."

- The refusal of an `autonomy_ask` that is neither the captain's words nor true with a heard direction now ends "Otherwise omit it and pass leave_merging_to_project true: the app reads standing directions at the merge offer." instead of "Omit it otherwise: ...", so its resend does not meet the new refusal.
- The batch-held wake's sentence on spawning the repair with the direction now ends "; when none does, pass leave_merging_to_project true."

Homes: the two top-level parameters of `spawn_crewmate` and the two shape rules (`src/core/pi/crewTools.ts`); the new refusal is `START_DIRECTION_UNSET` (`src/core/prompts/startDirection.ts`), raised by `TaskIntake.commission`; the older refusal is in `src/core/orchestrator/firstmateTools.ts`; the wake is `renderBatchHeld` (`src/core/orchestrator/noticeWakes.ts`).
Every other tool and shape rule, the core and every other wake's words are unchanged.
The descriptions and shape rules add about 180 tokens to the fixed context.

Served sentences removed or altered (`node scripts/served-sentences.ts`): crewmate 0, first mate 1.

1. tool spawn_crewmate · direction
   - Before: The standing direction behind autonomy_ask; while the merge decision use is on, only as update_task's direction says, with direction_item.
   - After: The standing direction served to this work that its rigor_ask, delivery_ask, runs_on_ask or autonomy_ask come from instead of the user's words, as update_task's direction says for each; autonomy_ask with direction_item.
   - Mark: kept (says all it did). It still stands behind autonomy_ask as update_task's direction says, with direction_item, and adds the three other asks.
