import type { TaskEvent, TaskEventKind } from "./taskEventStore";

/**
 * What a long timeline keeps (docs/task-retention.md, "What is bounded").
 * Past the cap compaction folds an ordinary line in the write that adds it,
 * so a line some code reads back later must be named here, or that code
 * reads it as never written: a held merge card wrote its note again without
 * end that way (#1784).
 *
 * Every kind of line stays but the few of `FOLDING_KINDS`, and of those
 * each line holding a key of `KEPT_KEYS` stays, and the newest line of each
 * key of `NEWEST_KEYS`. The store's keyed reads take only these keys, and
 * `scripts/timeline-readers.ts` fails on a reader that looks through a
 * timeline for any other.
 */

/** The kinds that grow with a task's work rather than with its decisions: a new kind is kept until it is added here. */
export const FOLDING_KINDS = [
  "created",
  "note",
  "progress",
  "ci",
  "review",
  "failed",
  "replied",
  "compacted",
] as const satisfies readonly TaskEventKind[];

export type FoldingKind = (typeof FOLDING_KINDS)[number];
/** A kind compaction never folds. */
export type LastingKind = Exclude<TaskEventKind, FoldingKind>;

/** Keys whose every line stays, by the folding kind that carries them. */
export const KEPT_KEYS = {
  // Why a crewmate filed it (`taskDetailOf`), and the start policy it was filed with (`filedPolicy`).
  created: ["why", "startPolicy"],
  note: [
    // A reworked merge card held for its new version's checks (`CardRelease`).
    "reworkHeld",
    // What became of a closed task's temporary folder (`TaskTempFiles`).
    "tempRemoved",
    "tempKept",
    "tempPending",
    // A closed task's other files, which another computer reports again after
    // the home restarts (`ClosedTaskFiles`).
    "keptFiles",
    "removedFiles",
    // What a close left running or registered on a computer (`noteLeftovers`).
    "leftoversComputerId",
    // The task that Start again filed in place of this one (`TaskStarts.startAgain`).
    "startAgain",
    // The automation run that started the task (`TaskCapture.saveStartedRun`).
    "startedRun",
    // A wait for a model, and the move that ends it: the newest of the two
    // says whether the wait was told (`ModelReroutes.waitForModel`).
    "modelWait",
    "rerouted",
    // Why main's checks could not be read for a waiting task (`MainCheckWatcher`).
    "mainCheckReadProblem",
    // A question a close took down unanswered, one line for each: a stronger
    // model's restart reads them back for its brief (`questionsLostBy`).
    "lostQuestion",
    // Where a closed task's unmerged work was saved: each save, since a
    // reopened task can save again (`savedWorkPage`, `keptRefOf`).
    "saved",
    // The host's internal step mark; an edit of it is under `changes`
    // (`TaskCapture.hostMarked`).
    "crewStarted",
    // The go a first start rests on, written once (`TaskStarts.recordGo`).
    "startGo",
    // A merge approval, one line for each: when its merge began to wait
    // (`mergeSpans`).
    "mergeAuthorization",
    // Every field edit: the policies a crewmate was not told of yet, and who
    // set the internal step mark (`updateTaskFields`).
    "changes",
  ],
  // A review's verdict, one for each round (`reviewHistory`), and the change's
  // size beside it (`grownFromRecord`).
  review: ["reviewVerdict", "reviewLines"],
  // A close as failed, never a failed turn (`isCloseLine`).
  failed: ["status"],
} as const satisfies Partial<Record<FoldingKind, readonly string[]>>;

/**
 * Keys whose newest line alone is read, by the folding kind that carries
 * them. They stay out of `KEPT_LINE`, since a crewmate can write one on
 * every turn, and compaction holds the newest of each back itself.
 */
export const NEWEST_KEYS = {
  note: [
    // The report a failed turn kept (`TaskTurns.keptReport`).
    "heldReport",
    // A conversation's fold, and that its crewmate was told (`TaskTurns.untoldFold`).
    "fold",
    "foldTold",
    // The commit a working copy started from (`PlacedCopies.startedFrom`).
    "base",
    // The effort a conversation was reopened at (`TaskDetail.reasoning`).
    "effortOpened",
    // The action gate's verdict on a call, read by the call: its newest stays
    // only while it is a stop the captain's yes can lift (`stoppedCall`).
    "actionGate",
  ],
  // A failed turn (`TaskTurns.lastFailure`, `lastFailureAt`): an older line may hold only its words.
  failed: ["error"],
} as const satisfies Partial<Record<FoldingKind, readonly string[]>>;

type KeysOf<T, K> = K extends keyof T ? (T[K] extends readonly (infer Key)[] ? Key : never) : never;

/** The keys whose every note stays: what a once-only guard may look for. */
export type KeptNoteKey = (typeof KEPT_KEYS)["note"][number];

/** The data keys a reader may look for on a line of `K` and still find past the cap. */
export type KeptKeyOf<K extends TaskEventKind> = K extends FoldingKind
  ?
      | KeysOf<typeof KEPT_KEYS, K>
      | KeysOf<typeof NEWEST_KEYS, K>
      | (K extends "note" ? `changes.${string}` : never)
  : string;

const quoted = (words: readonly string[]) => words.map((word) => `'${word}'`).join(", ");

/**
 * A line of a kind compaction may fold. The unary plus keeps SQLite from
 * seeking the kinds through the index by task and kind, which reads every
 * kept note, instead of the compaction index, which holds none.
 */
// i18n-exempt: SQL, never shown to a person
export const FOLDING_KIND = `+kind IN (${quoted(FOLDING_KINDS)})`;

/** A line of a folding kind that stays for a key it holds; NULL or 0 for one with no valid data. */
// i18n-exempt: SQL, never shown to a person
export const KEPT_LINE = `CASE WHEN json_valid(data_json) THEN
  ${Object.entries(KEPT_KEYS)
    .map(
      ([kind, keys]) =>
        `(kind = '${kind}' AND (${keys
          .map((key) => `json_type(data_json, '$.${key}') IS NOT NULL`)
          .join("\n  OR ")}))`,
    )
    .join("\n  OR ")}
END`;

/** A line of which only the newest is read back: its facts are `newestFactsOf`. */
// i18n-exempt: SQL, never shown to a person
export const NEWEST_LINE = `kind = 'failed' OR (kind = 'note' AND CASE WHEN json_valid(data_json) THEN
  ${NEWEST_KEYS.note.map((key) => `json_type(data_json, '$.${key}') IS NOT NULL`).join("\n  OR ")}
END)`;

/** The facts of which `event` may be the newest line: each key of `NEWEST_KEYS` it holds, and a gate verdict's call. */
export function newestFactsOf(event: Pick<TaskEvent, "kind" | "data">): string[] {
  // A failed turn saved without its error still reads back by its words.
  if (event.kind === "failed") return [...NEWEST_KEYS.failed];
  if (event.kind !== "note") return [];
  return NEWEST_KEYS.note.flatMap((key) => {
    const fact = event.data?.[key];
    if (fact === undefined) return [];
    return key === "actionGate" ? [`${key}:${(fact as { key?: unknown } | null)?.key}`] : [key];
  });
}
