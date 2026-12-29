/**
 * Where to send a rule that should hear sooner than a clock allows. The first
 * mate reads it in its schedules guide before a schedule_prompt call
 * (`firstmateGuides.ts`), and the refusal of an interval under the floor
 * carries it to a call made without that read (`scheduleTools.ts`). One copy
 * serves both, so they never drift.
 */
export const SCHEDULE_SOONER =
  "To hear sooner: on_event for an event an integration announces; on_event <integration>/answer_changed to watch a read, which the app makes every minute, waking you only when its answer changes; for what only a program on this computer sees, a crewmate's kept job running infinitary-axi note, heard on inbox/event_arrived.";
