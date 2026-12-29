# A clock rule's cost, and where to go to hear sooner

A person asked for checks more often than every 15 minutes, where a faster answer is worth it (INF-11295, the plan the captain approved; its part 2).
The floor stays at 15 minutes, since every clock run is a first mate turn even when nothing changed; a watch (`answer_changed`) is the faster way.

What the first mate is now told, in one home each:

- `schedule_prompt`'s description: every clock run is a turn even when nothing changed, so clocks are kept for jobs that need judgment each run; to hear sooner, `on_event` for an event an integration announces, `on_event <integration>/answer_changed` to watch a read the app makes every minute, waking it only when the answer changes, and for what only a program on the first mate's computer sees, a crewmate's kept job running `infinitary-axi note`, heard on `inbox/event_arrived`.
- The refusal of `every_minutes` under 15 (`specFrom`, `src/core/pi/scheduleTools.ts`): the same ways to hear sooner, said once in `SOONER` for both texts, and that a clock is for a job that needs judgment each run.

The description grows by about 90 tokens of the first mate's fixed context (`tests/firstmate-fixed-context.test.ts`).

The altered served sentences:

First mate, removed or altered sentences: 1, in `schedule_prompt`'s description.

1. Kept, widened: an announced event is now the first of three ways to hear sooner.
   - Before: Use on_event, not a clock, for announced results.
   - After: To hear sooner: on_event for an event an integration announces; on_event <integration>/answer_changed to watch a read, which the app makes every minute, waking you only when its answer changes; for what only a program on this computer sees, a crewmate's kept job running infinitary-axi note, heard on inbox/event_arrived.

Crewmate, removed or altered sentences: 0.
