import { z } from "zod";
import { frameAnnotationTargetSchema } from "../plugins/bridge";
import { VOTE_QUESTIONS_MAX } from "../plugins/frameVoteScript";
import { type ShareKeys, voteDigest } from "./sealing";

/**
 * What a card shared as a link carries (INF-14427, docs/card-links.md): the shapes the app seals and the page opens.
 * The page reads every one of them as a stranger's input: a link can be made by any copy of the app, edited or not.
 */

/**
 * Where a link opens: `/c/<id>`, the id the share service made (16 random bytes, base64url), or `/c/<id>/<code>` for a
 * link with its own preview, whose code opens that preview at the service and means nothing to the page
 * (docs/card-links.md, "Preview in posts and chats").
 */
export const SHARE_LINK_PATH = "/c/";
const LINK_ADDRESS = /^([A-Za-z0-9_-]{22})(?:\/[A-Za-z0-9_-]{22})?\/?$/;
const LINK_KEY = /^[A-Za-z0-9_-]{43}$/;

/** The most a shared card's sealed bytes may be; the share service refuses more (docs/share-service.md, "Limits"). */
export const SHARED_CARD_MAX_BYTES = 25 * 1024 * 1024;
/** The longest note, in characters: written in any language's words, with a name and its place, it fits the share service's sealed note bound, and the page shows the service's refusal of anything past it. */
export const SHARED_NOTE_MAX = 2_000;
/** The longest name a person may type for themselves. */
export const SHARED_NAME_MAX = 60;

/**
 * The link the page was opened with: its id and key, or why it cannot open. A link pasted without its part after `#`
 * is incomplete; one whose key is not 32 bytes was cut or changed on the way.
 */
export function readShareLink(
  path: string,
  hash: string,
): { id: string; key: string } | { incomplete: true } {
  const id = path.startsWith(SHARE_LINK_PATH)
    ? LINK_ADDRESS.exec(path.slice(SHARE_LINK_PATH.length))?.[1]
    : undefined;
  const key = hash.replace(/^#/, "");
  return id && LINK_KEY.test(key) ? { id, key } : { incomplete: true };
}

/**
 * The card as the app seals it: the finished page's parts that `buildFrameDocument` assembles - the body's markup as
 * the frame shows it and the card stylesheet at the moment of sharing, so the card looks as it did in the app however
 * the page changes later - and what the app draws around the body: its title, its buttons, the name the author typed.
 */
export const sharedCardSchema = z.strictObject({
  format: z.literal("infinitary-shared-card"),
  version: z.literal(1),
  title: z.string().min(1).max(300),
  /** The name the author typed for themselves, if any; never checked by anyone. */
  author: z.string().min(1).max(SHARED_NAME_MAX).optional(),
  /** The language the card's own words were written in, for its frame's `lang` and `dir`. */
  language: z.string().min(2).max(35),
  /** The card's width in the app (`CARD_SIZES`). */
  width: z.enum(["regular", "wide", "full"]),
  /** The body's markup as the frame draws it (`cardBodyMarkup`), pictures carried inside it as `data:` addresses. */
  html: z.string().max(SHARED_CARD_MAX_BYTES),
  /** The card stylesheet when it was shared (`cardStylesheet`). */
  style: z
    .string()
    .max(4 * 1024 * 1024)
    // Written raw inside the frame's <style>: a closing tag would let the rest in as markup the page never cleaned.
    .refine((style) => !/<\/style/i.test(style)),
  /** The card's buttons, which the page offers as "What would you do?"; never anything that acts. */
  buttons: z
    .array(z.strictObject({ id: z.string().min(1).max(64), label: z.string().min(1).max(120) }))
    .max(VOTE_QUESTIONS_MAX),
});
export type SharedCard = z.infer<typeof sharedCardSchema>;

/** A place in a picture a note points at, in the picture's own pixels, as a note in the app holds one. */
const sharedPlaceSchema = z.strictObject({
  picture: z.number().int().positive().max(1_024).optional(),
  box: z.strictObject({
    x: z.number().nonnegative().max(1e6),
    y: z.number().nonnegative().max(1e6),
    width: z.number().positive().max(1e6),
    height: z.number().positive().max(1e6),
  }),
});
export type SharedPlace = z.infer<typeof sharedPlaceSchema>;

/**
 * A note as its writer seals it: the words, the name they typed if any, where it points - selected words or a part,
 * as the frame reports them (`FrameAnnotationTarget`), and a place in that part's picture - and the card's version
 * it was written on, which says when it was on an earlier version.
 */
export const sharedNoteSchema = z.strictObject({
  text: z.string().min(1).max(SHARED_NOTE_MAX),
  name: z.string().min(1).max(SHARED_NAME_MAX).optional(),
  at: frameAnnotationTargetSchema.optional(),
  place: sharedPlaceSchema.optional(),
  version: z.number().int().positive(),
});
export type SharedNote = z.infer<typeof sharedNoteSchema>;

/** What the author decided, sealed, when they choose to show it. */
export const sharedDecisionSchema = z.strictObject({ said: z.string().min(1).max(500) });
export type SharedDecision = z.infer<typeof sharedDecisionSchema>;

/**
 * What one vote is about, as the page digests it: an option of a question that takes one answer, a tick of a
 * question that takes several (each tick its own vote, as the share service counts them), or a button of the card's
 * foot. The service sees only the digests.
 */
export type VoteSubject =
  | { kind: "one"; name: string; value: string }
  | { kind: "tick"; name: string; value: string }
  | { kind: "button"; id: string };

/** The question and option digests of one vote. A tick's option is always the same: its question is the tick. */
export async function voteDigests(
  keys: Pick<ShareKeys, "vote">,
  subject: VoteSubject,
): Promise<{ q: string; o: string }> {
  if (subject.kind === "one")
    return {
      q: await voteDigest(keys.vote, "question", subject.name),
      o: await voteDigest(keys.vote, "option", subject.name, subject.value),
    };
  if (subject.kind === "tick")
    return {
      q: await voteDigest(keys.vote, "tick", subject.name, subject.value),
      o: await voteDigest(keys.vote, "ticked"),
    };
  return {
    q: await voteDigest(keys.vote, "buttons"),
    o: await voteDigest(keys.vote, "button", subject.id),
  };
}
