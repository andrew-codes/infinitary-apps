import { z } from "zod";
import { type Listing, listingSchema } from "./listings";

/**
 * Sharing a panel or runbook of the person's own from the app
 * (docs/listing-share.md): the names the command, the card and the click
 * agree on, and what a kept share holds until that click.
 */

/** The command a crewmate drafts, follows and finishes a share with. */
export const SHARE_COMMAND = "infinitary-share-axi";

/** The built-in runbook whose skill guides that crewmate. */
export const SHARE_RUNBOOK_ID = "share";

/** The one tick the card asks for before a first share, and its value. */
export const SHARE_AGREEMENT_FIELD = "inf-share-agreement";
export const SHARE_AGREEMENT_VALUE = "accept";

/** What an author replies to accept the agreement; its check reads these exact words (scripts/contributor-agreement.mjs). */
// i18n-exempt: the exact sentence the agreement's check reads
export const SHARE_AGREEMENT_SENTENCE =
  "I agree that my submission is governed by the Contributor License Agreement";

/** What the person can share: a panel or runbook in their own workspace, by its id. */
export const shareItemSchema = z.strictObject({
  kind: z.enum(["panel", "runbook"]),
  id: z.string().min(1).max(64),
});
export type ShareItem = z.infer<typeof shareItemSchema>;

/** What a press asks of the item's one share task: to share it, or a new version of it, or to take its listing back. */
export const SHARE_ASKS = ["share", "take-back"] as const;
export type ShareAskKind = (typeof SHARE_ASKS)[number];

/** A press on an item of the person's own; one with no `ask` shares it. */
export const shareRequestSchema = shareItemSchema.extend({ ask: z.enum(SHARE_ASKS).optional() });
export type ShareRequest = z.infer<typeof shareRequestSchema>;

/**
 * How an item the person made stands in the public list: `unshared`, not
 * listed as theirs; `shared`; `taken-back` by them; withdrawn as `harmful`, or
 * because its files are `gone`; `signed-out`, listed under its id while no
 * github.com sign-in says whose it is; `unread`, no list was ever read.
 */
export const MINE_STANDS = [
  "unshared",
  "shared",
  "taken-back",
  "harmful",
  "gone",
  "signed-out",
  "unread",
] as const;
export type MineStands = (typeof MINE_STANDS)[number];

export const mineItemSchema = shareItemSchema.extend({
  name: z.string(),
  stands: z.enum(MINE_STANDS),
  /** The newest version listed as theirs. */
  version: z.string().optional(),
  /** What the item's open share task was asked for. */
  open: z.enum(SHARE_ASKS).optional(),
});
export type MineItem = z.infer<typeof mineItemSchema>;

/** The answer to Share in Settings: the task that prepares it, or why none started. */
export const shareStartSchema = z.discriminatedUnion("started", [
  z.object({
    started: z.literal(true),
    taskId: z.string(),
    title: z.string(),
    already: z.boolean(),
  }),
  z.object({
    started: z.literal(false),
    why: z.enum(["runbook-off", "not-yours", "could-not-start"]),
  }),
]);
export type ShareStart = z.infer<typeof shareStartSchema>;

/** A listing as the card shows it: a repository the click makes has no number yet. */
export type DraftListing = Omit<Listing, "repositoryId"> & { repositoryId?: number };

/** One file that becomes public, named by git's own hash of its bytes, so what is shown is what is pushed. */
export type SharedFile = {
  path: string;
  blob: string;
  bytes: number;
  change: "new" | "changed" | "same";
  /** The app's own copy of a picture, by the address a card names it with. */
  picture?: string;
};

/**
 * A share kept on its task until the captain's click (`ForgeWriteAsk.share`).
 * The files wait in `dir`, a folder of the app's, as one git commit whose id
 * the listing names; nothing here has left the computer.
 */
export type ShareAskFacts = {
  /** `list` publishes a new item or version; `withdraw` only takes a listing back. */
  change: "list" | "withdraw";
  /** The GitHub account it is published under, as its login. */
  login: string;
  dir: string;
  /** The project whose registry branch lists it, `owner/name`. */
  registry: string;
  listing: DraftListing;
  /** Git's hash of the listing file on the registry branch when this was drafted; null for a new listing. */
  before: string | null;
  /** Absent when a listing is only taken back. */
  repository?: {
    name: string;
    /** The click makes it; false when the author already has it. */
    creates: boolean;
    branch: string;
    /** The branch's commit when this was drafted, which the new commit builds on. */
    parent?: string;
  };
  files?: SharedFile[];
  /** Files of the last version this one leaves out. */
  removed?: string[];
  /** Words the app holds about the person which the crewmate named as meant to be public. */
  meantPublic?: string[];
  /** The agreement the captain's tick accepts; absent once this account accepted that version. */
  agreement?: { version: number; text: string };
};

export const parseListing = (text: string): Listing | undefined => {
  try {
    const read = listingSchema.safeParse(JSON.parse(text));
    return read.success ? read.data : undefined;
  } catch {
    return undefined;
  }
};

/** A share as the task's timeline and the crewmate's wake name it, in place of a call. */
export function shareCall(share: Pick<ShareAskFacts, "change" | "listing">): string {
  // i18n-exempt: a code word beside the item's own id, as a call is
  return `${share.change === "withdraw" ? "take-back" : "share"} ${share.listing.id} ${shareVersion(share.listing)}`;
}

/** The version a share is about: the newest the listing names. */
export function shareVersion(listing: Pick<DraftListing, "versions">): string {
  return listing.versions.at(-1)?.version ?? "";
}
