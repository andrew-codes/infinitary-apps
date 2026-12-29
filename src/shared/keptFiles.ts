import { z } from "zod";

/**
 * How long a closed task's working files stay, counted from its close: the
 * captain's choice in Settings → General (INF-8658's approved plan). `week`
 * is the app's rule since FI3-1199 and the default; a longer choice moves
 * the files, at the moment a week would delete them, into the Kept working
 * files folder until the time ends; `forever` keeps them until the person
 * removes them (docs/task-retention.md, "Keeping working files longer").
 */
export const KEPT_FILES_LENGTHS = ["week", "30-days", "90-days", "year", "forever"] as const;
export const keptFilesLengthSchema = z.enum(KEPT_FILES_LENGTHS);
export type KeptFilesLength = z.infer<typeof keptFilesLengthSchema>;

export const DEFAULT_KEPT_FILES_LENGTH: KeptFilesLength = "week";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Milliseconds after a task's close that each length keeps its files; `forever` never ends. */
export const KEPT_FILES_MS: Readonly<Record<KeptFilesLength, number>> = {
  week: 7 * DAY_MS,
  "30-days": 30 * DAY_MS,
  "90-days": 90 * DAY_MS,
  year: 365 * DAY_MS,
  forever: Number.POSITIVE_INFINITY,
};

/** Whether a length keeps files past the week, so they move apart instead of going. */
export function keepsLonger(length: KeptFilesLength): boolean {
  return KEPT_FILES_MS[length] > KEPT_FILES_MS.week;
}

/**
 * The row's view: the chosen length, what the Kept working files folder
 * holds now, and for each length how many tasks' kept files it would delete
 * at once, so a shorter choice can say what goes before it is saved.
 */
export const keptFilesViewSchema = z.strictObject({
  length: keptFilesLengthSchema,
  bytes: z.number().int().nonnegative(),
  tasks: z.number().int().nonnegative(),
  goes: z.strictObject({
    week: z.number().int().nonnegative(),
    "30-days": z.number().int().nonnegative(),
    "90-days": z.number().int().nonnegative(),
    year: z.number().int().nonnegative(),
    forever: z.number().int().nonnegative(),
  }),
});
export type KeptFilesView = z.infer<typeof keptFilesViewSchema>;

/**
 * The answer to a chosen length, which is saved whatever its deletes did:
 * `refused` says in the person's words what a shorter one could not delete,
 * and is left out for a view that does not list `kept-files-refused`
 * (`keptFilesSavedFor`).
 */
export const keptFilesSavedSchema = keptFilesViewSchema.extend({ refused: z.string().optional() });
export type KeptFilesSaved = z.infer<typeof keptFilesSavedSchema>;

/**
 * A closed task's files to keep apart instead of deleting them on the
 * computer that runs it (docs/task-retention.md, "On a computer that runs
 * work"; `kept-files-there.md`): sent with `inf:session:clean-temp` at the
 * close and `inf:session:clean-files` a week on, only while the person keeps
 * them longer than a week and only to a computer that lists the change.
 * `until` is the end of the chosen time, null for until removed; `at` is
 * the home's clock when it sent the order and `keptBy` the person's last
 * Remove or purge, so files kept there before that Remove go first and the
 * rest are kept after it. `outside` names the hand-over files the outside-data ledger
 * keeps for the task, which go there first, never kept.
 */
export const keptFilesKeepSchema = z.object({
  key: z.string().min(1).max(200),
  title: z.string().max(1000),
  closedAt: z.number(),
  until: z.number().nullable(),
  at: z.number(),
  keptBy: z.number().optional(),
  outside: z.array(z.string().min(1).max(1024)).max(10_000).optional(),
});
export type KeptFilesKeep = z.infer<typeof keptFilesKeepSchema>;

/** One task's files kept apart on a computer that runs work, as it answers them. */
export const keptFilesThereSchema = z.object({
  task: z.string().min(1).max(128),
  key: z.string().min(1).max(200),
  closedAt: z.number(),
  bytes: z.number().nonnegative(),
});
export type KeptFilesThere = z.infer<typeof keptFilesThereSchema>;

/**
 * The order the home sends a computer that runs work at each pass over kept
 * working files (`kept-files-there.md`): delete each task's kept files there
 * whose close is at or before `closedBy` (the home's clock less the chosen
 * time; null deletes none), and every one kept at or before `keptBy` (the
 * person's last Remove or purge), then answer what stays and what went, and
 * in `refused` why something in it could not be deleted
 * (`kept-files-refused.md`). The computer deletes kept files only on this
 * order, never on its own clock.
 */
export const KEPT_FILES_ORDER = "inf:computer:kept-files";
/** The most of a refusal's words an answer carries; the home reads twice as many. */
export const KEPT_FILES_REFUSAL_CHARS = 2000;
export const keptFilesPassedSchema = z.object({
  tasks: z.array(keptFilesThereSchema),
  removed: z.array(keptFilesThereSchema),
  refused: z.string().max(4000).optional(),
});
export type KeptFilesPassed = z.infer<typeof keptFilesPassedSchema>;
export const keptFilesOrders = {
  [KEPT_FILES_ORDER]: {
    effect: "change",
    request: z.tuple([
      z.object({
        closedBy: z.number().nullable(),
        keptBy: z.number().optional(),
      }),
    ]),
    response: keptFilesPassedSchema,
  },
} as const;

/** What each computer keeps, this one first, for the row (`inf:retention:kept-files:computers`). */
export const keptFilesComputersSchema = z.array(
  z.strictObject({
    computer: z.string().min(1).max(256),
    here: z.boolean(),
    bytes: z.number().int().nonnegative(),
    tasks: z.number().int().nonnegative(),
  }),
);
export type KeptFilesComputers = z.infer<typeof keptFilesComputersSchema>;
