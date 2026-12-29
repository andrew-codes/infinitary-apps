/**
 * How a card's row ended, saved beside `chosen_action` in
 * `resolved_how` and `resolved_by`. `chosen_action` keeps the string it has
 * always held: the declared id, the app's `host:` or an agent's `script:`
 * spelling of it, `close` for a note's Got it or Done, `duplicate`, or an
 * ending's own reason, such as an author's withdrawal words. An author may
 * declare any id, including one spelled like any of those, so every reader
 * of the row goes by its ending here, never by the spelling.
 */

/**
 * A resolution's `how` (`CardResolutionHow`), or one of the endings that
 * record none: Got it on a note, the host taking a card down, a settled
 * task retiring it.
 */
export const CARD_ROW_HOWS = [
  "chose",
  "signed-off",
  "settled",
  "answer-done",
  "note-read",
  "author-withdrawal",
  "host-withdrawal",
  "task-retired",
  "duplicate",
] as const;
export type CardRowHow = (typeof CARD_ROW_HOWS)[number];

const CARD_ROW_ACTORS = ["captain", "firstmate", "crewmate", "host"] as const;
export type CardRowActor = (typeof CARD_ROW_ACTORS)[number];

/** What a writer saves with a row's resolution: how it ended and who ended it. */
export type CardRowEnded = { how: CardRowHow; by: CardRowActor };

/**
 * A row's ending as its readers take it. `choice` is the declared action a
 * choice picked, without the prefix `chosen_action` spells it with. A row
 * saved before the columns reads by its spelling (`legacyEnding`): there
 * `by` is absent where the spelling cannot say who, and `unknown` is a
 * reason that names neither a declared action nor an ending of the app's.
 */
export type CardRowEnding =
  | { how: "chose"; by?: CardRowActor; choice: string }
  | { how: Exclude<CardRowHow, "chose"> | "unknown"; by?: CardRowActor };

/** The columns a row's ending reads. */
export type CardRowEndingColumns = {
  chosen_action: string;
  resolved_how?: string | null;
  resolved_by?: string | null;
};

/** How `chosen_action` spells a choice by each actor: the captain's bare, the app's and an agent's marked. */
const CHOICE_PREFIX: Record<CardRowActor, string> = {
  captain: "",
  host: "host:",
  firstmate: "script:",
  crewmate: "script:",
};

/** The `chosen_action` a choice of `action` by `by` saves, which readers of the spelling alone still read. */
export function chosenSpelling(action: string, by: CardRowActor): string {
  return `${CHOICE_PREFIX[by]}${action}`;
}

export function rowEnding(
  row: CardRowEndingColumns,
  declared: readonly { id: string }[],
): CardRowEnding {
  return typedRowEnding(row) ?? legacyEnding(row.chosen_action, declared);
}

/**
 * The ending a row's own columns saved, or undefined on a row saved before
 * them, whose readers fall back to its spelling: an exported profile from
 * before the migration has no such columns at all.
 */
export function typedRowEnding(row: CardRowEndingColumns): CardRowEnding | undefined {
  const how = CARD_ROW_HOWS.find((entry) => entry === row.resolved_how);
  const by = CARD_ROW_ACTORS.find((entry) => entry === row.resolved_by);
  if (!how || !by) return undefined;
  if (how !== "chose") return { how, by };
  const prefix = CHOICE_PREFIX[by];
  const spelled = row.chosen_action;
  return { how, by, choice: spelled.startsWith(prefix) ? spelled.slice(prefix.length) : spelled };
}

/**
 * A row saved before `resolved_how`, read by its spelling as its readers
 * read it then: a declared id is the captain's choice of it, `close` a
 * note's Got it or Done, `duplicate` a duplicate flag, and a `host:` or
 * `script:` spelling the app's or an agent's choice. A card with actions is
 * no note, so a `close` it declares is its choice.
 */
function legacyEnding(spelled: string, declared: readonly { id: string }[]): CardRowEnding {
  if (declared.some((action) => action.id === spelled))
    return { how: "chose", by: "captain", choice: spelled };
  if (spelled === "close") return { how: "note-read", by: "captain" };
  if (spelled === "duplicate") return { how: "duplicate" };
  if (spelled.startsWith(CHOICE_PREFIX.host))
    return { how: "chose", by: "host", choice: spelled.slice(CHOICE_PREFIX.host.length) };
  if (spelled.startsWith(CHOICE_PREFIX.crewmate))
    return { how: "chose", choice: spelled.slice(CHOICE_PREFIX.crewmate.length) };
  return { how: "unknown" };
}

/**
 * The action id a row's closing observation is saved under: the app's own
 * choice under the id it chose, every other ending under the row's spelling,
 * an agent's `script:` mark included.
 */
export function closingActionId(ending: CardRowEnding, spelled: string): string {
  return ending.how === "chose" && ending.by === "host" ? ending.choice : spelled;
}

/**
 * The declared action this ending picked, when it is a choice one of `by`
 * made of one of `actions`; undefined for every other ending.
 */
export function declaredChoice(
  ending: CardRowEnding,
  actions: readonly { id: string }[],
  by: readonly CardRowActor[] = ["captain"],
): string | undefined {
  if (ending.how !== "chose" || ending.by === undefined || !by.includes(ending.by))
    return undefined;
  const { choice } = ending;
  return actions.some((action) => action.id === choice) ? choice : undefined;
}

/** Got it or Done on a note: the captain's own close of it, which chooses no action. */
export function readsNote(ending: CardRowEnding): boolean {
  return ending.how === "note-read" || ending.how === "answer-done";
}
