import { z } from "zod";

/**
 * What is kept and shown of a panel or runbook once it is added. Apart from `listings.ts`, so the
 * script both phone apps ship for Settings holds none of the rules for listing files.
 */

/**
 * Why a listing was withdrawn: it did harm, its author took it back, or its
 * repository or commit is gone.
 */
export const LISTING_WITHDRAWN_REASONS = ["harmful", "author", "gone"] as const;

/** Where an added item was listed, as its record keeps it. */
export const addedListingSchema = z.object({
  id: z.string(),
  version: z.string(),
  author: z.string(),
  /** GitHub's number for the repository, which a rename keeps. */
  repositoryId: z.number(),
  folder: z.string().optional(),
});

export type AddedListing = z.infer<typeof addedListingSchema>;

/**
 * What Settings and the phones show of a panel or runbook added from elsewhere
 * (docs/personal-panels.md, "Updates and withdrawals"). `commit` and what
 * follows it are only an item's added by its listing.
 */
export const addedItemSchema = z.object({
  /** Its record's id, which Update, Remove and Turn back on name; an unreadable runbook's row has another. */
  id: z.string(),
  /** Empty for a panel from a folder whose manifest names no maker. */
  author: z.string(),
  /** Where it came from: a repository's address with its folder, a package or a folder. */
  source: z.string(),
  /** Empty for a panel from a folder whose manifest gives no version. */
  version: z.string(),
  /** The commit its listing named for that version. */
  commit: z.string().optional(),
  /** The newer version listed, which Update asks for. */
  update: z.string().optional(),
  /** A newer version's card waits for its answer. */
  asking: z.literal(true).optional(),
  withdrawn: z.enum(LISTING_WITHDRAWN_REASONS).optional(),
  /** Withdrawn as harmful: it serves nothing until its owner turns it back on. */
  stopped: z.literal(true).optional(),
});

export type AddedItem = z.infer<typeof addedItemSchema>;

/** An added panel's row in Settings, Panels. */
export const addedPanelViewSchema = z.object({
  title: z.string(),
  added: addedItemSchema,
  /** The organization's policy no longer allows the place it came from (`allowedInstallSources`). */
  policyBlocked: z.literal(true).optional(),
});

export type AddedPanelView = z.infer<typeof addedPanelViewSchema>;

/** What a press on Update came to: its card is up, the newest version is in, or it was refused and nothing changed. */
export const addedUpdateAnswerSchema = z.discriminatedUnion("went", [
  z.object({ went: z.literal("asking"), card: z.string() }),
  z.object({ went: z.enum(["in", "refused"]) }),
]);

export type AddedUpdateAnswer = z.infer<typeof addedUpdateAnswerSchema>;
