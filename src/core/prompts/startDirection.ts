/**
 * What a direction cited at a task's start does at its merge (INF-15301), one
 * sentence that `update_task`'s and `spawn_crewmate`'s `direction` both carry.
 */
// i18n-exempt: served to the first mate, never shown to a person
export const START_DIRECTION_HOLDS =
  "Its merge card still asks the captain when that direction's risk rule or the merge offer finds an exception it names.";

/** How `update_task` refuses autonomy on from a direction it cannot take. */
// i18n-exempt: a refusal served to the first mate, never shown to a person
export const START_DIRECTION_REFUSED = "Not updated: merging by itself was not set.";

// i18n-exempt: a refusal served to the first mate, never shown to a person
export const START_DIRECTION_STARTED = `${START_DIRECTION_REFUSED} A standing direction sets it only before the task starts; once started, only the captain's own words for this task do, and the app reads the directions at the merge offer.`;

/** How `spawn_crewmate` refuses autonomy_ask from a direction it cannot take. */
// i18n-exempt: a refusal served to the first mate, never shown to a person
export const START_DIRECTION_NOT_SPAWNED = "Nothing spawned: merging by itself was not set.";

/**
 * How `spawn_crewmate` refuses a change started now in a project that asks
 * first, which says nothing of its merging while a direction heard from the
 * captain is served to it: such a direction sets merging only as work
 * starts, and the work would start in this call, so the first mate says
 * which way it goes here (INF-16583), never on a wake after.
 */
// i18n-exempt: a refusal served to the first mate, never shown to a person
export const START_DIRECTION_UNSET =
  "Nothing spawned: its merging was left unset in a project that asks first, while a standing direction heard from the captain is served to this work, and such a direction sets merging only as work starts. Send the same call again with autonomy_ask true, direction and direction_item when one of them lets this work's kind merge on its own, or with leave_merging_to_project true when none does.";

/**
 * What a crewmate whose task was set at start to merge by itself is told
 * beside its policies: the app holds only for what it can read, so a change
 * that grew into the direction's own exception is the crewmate's to mark.
 */
export function startDirectionCrewWords(direction: { id: string; item?: string }): string {
  const named = `d:${direction.id}${direction.item ? ` item ${direction.item}` : ""}`;
  // i18n-exempt: served to the crewmate, never shown to a person
  return `Your task merges by itself under the captain's standing direction ${named}, set as it started. When your finished change falls under an exception that direction names, or outside what it covers, such as a weakened test or a change in behavior, declare asks_first on the merge effect citing it. The app also holds the card when that direction's risk rule or the merge offer says to ask.`;
}
