import { z } from "zod";

/**
 * What a move of the first mate, or a join of the work beside it, set aside
 * on a computer instead of deleting (docs/devices.md, "What a move set
 * aside"): one folder per move under `moved-away/`, which only the person
 * removes. A move's own id or a join's (`joined-<time>`).
 */
export const setAsideMoveSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,127}$/);

/** One set-aside folder, as the computer that holds it answers it. */
export const setAsideThereSchema = z.object({
  move: setAsideMoveSchema,
  /** When it went aside, on that computer's clock. */
  at: z.number(),
  /** What removing it frees at most; null while it is still being measured. */
  bytes: z.number().int().nonnegative().nullable(),
  /** It holds a first mate's own record, not only old work folders. */
  record: z.boolean(),
  /** Something may still read it or put it back, so it stays for now. */
  needed: z.boolean(),
});
export type SetAsideThere = z.infer<typeof setAsideThereSchema>;

/** The most of a computer's own words for why a removal left something that it sends. */
export const SET_ASIDE_REFUSAL_CHARS = 4000;

/**
 * The order the home sends a computer that runs work (`set-aside-records.md`):
 * remove one set-aside folder when `remove` names it, then answer what is
 * left. It refuses one something still needs. When something in the folder
 * could not be deleted, `refused` says why in that computer's words, once the
 * rest is gone (`set-aside-refused.md`).
 */
export const SET_ASIDE_ORDER = "inf:computer:set-aside";
export const setAsideOrders = {
  [SET_ASIDE_ORDER]: {
    effect: "change",
    request: z.tuple([z.object({ remove: setAsideMoveSchema.optional() })]),
    response: z.object({
      folders: z.array(setAsideThereSchema),
      refused: z.string().max(SET_ASIDE_REFUSAL_CHARS).optional(),
    }),
  },
} as const;
export type SetAsideAnswer = z.infer<(typeof setAsideOrders)[typeof SET_ASIDE_ORDER]["response"]>;

/** One set-aside folder and its computer, for the Settings row; no `deviceId` on the first mate's own computer. */
export const setAsidePlaceSchema = setAsideThereSchema.extend({
  deviceId: z.string().min(1).max(128).optional(),
  computer: z.string().min(1).max(256),
});
export type SetAsidePlace = z.infer<typeof setAsidePlaceSchema>;

/** Every set-aside folder on the computers in reach, the first mate's own first. */
export const setAsideViewSchema = z.array(setAsidePlaceSchema);
export type SetAsideView = z.infer<typeof setAsideViewSchema>;

/** The one folder a Remove names. */
export const setAsideRemoveSchema = z.object({
  deviceId: z.string().min(1).max(128).optional(),
  move: setAsideMoveSchema,
});
export type SetAsideRemove = z.infer<typeof setAsideRemoveSchema>;
