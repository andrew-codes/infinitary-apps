import { z } from "zod";
import type { Card } from "./cards";
import { CHANGE_SETTING_OP } from "./settingPress";
import { SHARED_NAME_MAX } from "./share/sharedCard";

/**
 * A card shared as a link, as the app keeps and shows it (docs/card-links.md, "Sharing from the app"): the Share
 * panel's choices and preview, an open link, and the free allowance. The first mate's computer alone builds, seals and
 * sends the copy (`src/core/cardLinks/`); every window reads and asks through these shapes.
 */

/**
 * The free allowance, as the share service's limits table holds it (the infinitary-infra repository's
 * `infra/share/limits.mjs`): open links at once and the most days one lasts, and the smaller allowance a first mate has
 * for the week after its first link. The service has no read for it, so the app keeps this copy: it shows it, and
 * Create link refuses at the full number of open links before asking the service, which refuses past its own limits too,
 * the first week's smaller number among them.
 * A first mate whose open links the service does not count is told so with each new link, and the app then holds no
 * count and no first week either (`CardLinkAllowance.unlimited`).
 */
export const CARD_LINK_ALLOWANCE = { links: 10, days: 30 } as const;
export const CARD_LINK_FIRST_WEEK = { links: 3, days: 7, lengthMs: 7 * 86_400_000 } as const;

/** The longest word or phrase the author may hide, and how many. */
export const HIDDEN_WORDS_MAX = 50;
export const HIDDEN_WORD_MAX = 200;

/** What the Share panel's choices are, as the window sends them with each preview and press. */
export const shareChoicesSchema = z.strictObject({
  /** The private details found that the author chose to show; every other one is hidden. A key is never shown. */
  show: z.array(z.string().min(1).max(64)).max(512),
  /** Words the author selected or typed to hide, each everywhere it appears. */
  hide: z.array(z.string().min(1).max(HIDDEN_WORD_MAX)).max(HIDDEN_WORDS_MAX),
  /** Pictures left out, by their file name in the card. */
  leaveOut: z.array(z.string().min(1).max(128)).max(256),
  /** The name people see beside the card, never checked by anyone. */
  name: z.string().max(SHARED_NAME_MAX).optional(),
  /** How many days the link lasts. */
  days: z.number().int().min(1).max(CARD_LINK_ALLOWANCE.days),
});
export type ShareChoices = z.infer<typeof shareChoicesSchema>;

/** The longest stylesheet a window may send: the shared card's own bound (`sharedCardSchema`). */
export const SHARE_STYLE_MAX = 4 * 1024 * 1024;

/**
 * What the window sends beside the choices: the card stylesheet it draws cards with (`cardStylesheet`), so the copy
 * looks as the card does in the app, the language its words are in, and the card's version its preview showed
 * (`SharePreview.digest`), so a card revised while the panel was open is never sent unseen.
 */
export const shareLookSchema = z.strictObject({
  style: z
    .string()
    .max(SHARE_STYLE_MAX)
    // Written raw inside the frame's <style>, as `sharedCardSchema` refuses.
    .refine((style) => !/<\/style/i.test(style)),
  language: z.string().min(2).max(35),
  seen: z.string().max(64).optional(),
  /**
   * The picture and title for posts and chats the panel showed as this press was made (`LinkPost.id`). Without it, as
   * from a window or phone older than previews, nothing readable leaves and the link shows Sealed.
   */
  post: z.string().max(64).optional(),
});
export type ShareLook = z.infer<typeof shareLookSchema>;

/** The kinds of private detail the panel finds (docs/card-links.md, "The Share panel"). */
export const PRIVATE_DETAIL_KINDS = ["path", "computer", "email", "address", "key"] as const;
export type PrivateDetailKind = (typeof PRIVATE_DETAIL_KINDS)[number];

export const privateDetailSchema = z.strictObject({
  /** Stable across previews of the same words: the kind and a digest of the text. */
  id: z.string().min(1).max(64),
  kind: z.enum(PRIVATE_DETAIL_KINDS),
  /**
   * The words found; absent for a key in a known format, which the panel never shows. A key with its words was found
   * by the name before it, such as `API_KEY=`, and may be shown.
   */
  text: z.string().max(400).optional(),
  count: z.number().int().positive(),
  shown: z.boolean(),
});
export type PrivateDetail = z.infer<typeof privateDetailSchema>;

export const sharePictureSchema = z.strictObject({
  /** The picture's file name in the card, as the body names it. */
  file: z.string().min(1).max(128),
  alt: z.string().max(2_000),
  leftOut: z.boolean(),
});

/** An open link, as the panel and Settings list it. */
export const cardLinkViewSchema = z.strictObject({
  id: z.string().min(1).max(64),
  cardId: z.string(),
  /** The card's title as it was shared, with what the author hid hidden. */
  title: z.string(),
  url: z.string().min(1).max(512),
  createdAt: z.number(),
  updatedAt: z.number(),
  expiresAt: z.number(),
  version: z.number().int().positive(),
  /** The card changed since the copy was shared, so Update link has something to send. */
  changed: z.boolean(),
  /** The author answered the card, which closed voting on the page. */
  decided: z.boolean(),
  /** The page shows what the author decided, not only that they did. */
  showDecision: z.boolean(),
  /**
   * The share service holds the link's own preview, or may (`unsure`), and `url` carries the code that opens it; absent
   * when it holds none and the link shows Sealed.
   */
  preview: z.enum(["kept", "unsure"]).optional(),
});
export type CardLinkView = z.infer<typeof cardLinkViewSchema>;

/** The free allowance as the panel shows it: links in use, the limit now, and when the first week's grows. */
export const cardLinkAllowanceSchema = z.strictObject({
  inUse: z.number().int().nonnegative(),
  links: z.number().int().positive(),
  days: z.number().int().positive(),
  /** While the first week lasts, when it ends and the allowance grows. */
  grows: z.number().optional(),
  /**
   * The share service counts no open links for this first mate, which then has no first week either; `links` stays the
   * free number, which an older view reads.
   */
  unlimited: z.boolean().optional(),
});
export type CardLinkAllowance = z.infer<typeof cardLinkAllowanceSchema>;

/** Every open link and the allowance, pushed whole as `inf:card-links` after each change. */
export const cardLinksViewSchema = z.strictObject({
  /** The administrator turned card sharing off (`disableCardSharing`). */
  disabled: z.boolean(),
  links: z.array(cardLinkViewSchema),
  allowance: cardLinkAllowanceSchema,
});
export type CardLinksView = z.infer<typeof cardLinksViewSchema>;

/** Whether one card offers Share, and its open link if any: what a card's menu reads as it opens. */
export const cardShareStateSchema = z.strictObject({
  shareable: z.boolean(),
  /** The card could be shared, but the share service is not taking links, so Share is hidden. */
  closed: z.boolean(),
  link: cardLinkViewSchema.optional(),
});
export type CardShareState = z.infer<typeof cardShareStateSchema>;

/** Why the app could not preview, make, update or end a link; each reads as its own words in the panel. */
export const CARD_LINK_REFUSALS = [
  /** The administrator turned card sharing off. */
  "disabled",
  /** The share service is not taking links. */
  "closed",
  /** The card is gone, raised by the app, or asks for a sign-in, a payment, a secret or a consent. */
  "not-shareable",
  /** The copy is past the share service's 25 MB. */
  "too-big",
  /** Every open link of the allowance is in use. */
  "open-links",
  /** Too many new links this hour or today. */
  "too-many",
  /** The share service is busy or refused for a reason of its own. */
  "unavailable",
  /** The share service could not be reached. */
  "unreachable",
  /** The link already ended. */
  "gone",
  /** The card changed since the panel's preview was drawn, so the author has not seen what would leave. */
  "changed",
] as const;
export type CardLinkRefusal = (typeof CARD_LINK_REFUSALS)[number];

/** What the Share panel draws: the finished page and everything it decides from. */
export const sharePreviewSchema = z.strictObject({
  cardId: z.string(),
  /** The card's version this preview was built from (`cardDigest`). */
  digest: z.string().max(64),
  /** The title the page shows, with what the author hid hidden. */
  title: z.string(),
  /** The copy's markup as the page draws it, pictures still named by the app's own addresses for the preview. */
  html: z.string(),
  /** The page shows only its warning page for this card (`cardCarriesScripts`). */
  scripts: z.boolean(),
  details: z.array(privateDetailSchema),
  pictures: z.array(sharePictureSchema),
  /** The names of the card's files, which stay on this computer. */
  files: z.array(z.string()),
  /** The card has recordings or sounds, which stay on this computer. */
  recordings: z.boolean(),
  /** The choices the preview was made with, after the app dropped any it could not use. */
  choices: shareChoicesSchema,
  allowance: cardLinkAllowanceSchema,
  link: cardLinkViewSchema.optional(),
});
export type SharePreview = z.infer<typeof sharePreviewSchema>;

export const sharePreviewResultSchema = z.union([
  z.strictObject({ ok: z.literal(true), preview: sharePreviewSchema }),
  z.strictObject({ ok: z.literal(false), refusal: z.enum(CARD_LINK_REFUSALS) }),
]);
export type SharePreviewResult = z.infer<typeof sharePreviewResultSchema>;

export const cardLinkResultSchema = z.union([
  z.strictObject({ ok: z.literal(true), link: cardLinkViewSchema }),
  z.strictObject({ ok: z.literal(false), refusal: z.enum(CARD_LINK_REFUSALS) }),
]);
export type CardLinkResult = z.infer<typeof cardLinkResultSchema>;

/** The picture a post or chat shows for a link, as the share service takes it. */
export const LINK_PICTURE = { width: 1200, height: 630, maxBytes: 307_200 } as const;

/**
 * How long a link waits for its preview: a press of Create link or Update link for the picture to catch up with the
 * choices shown, and Create link again for the service to take that picture, before the link goes on without it.
 */
export const LINK_PREVIEW_WAIT_MS = 3_000;

/** Why a link would show Sealed, the picture every link shares: the person's switch, the card's scripts or a drawing that failed. */
export const LINK_POST_SEALED = ["off", "scripts", "failed"] as const;

/**
 * What a post or chat would show for the link (docs/card-links.md, "Preview in posts and chats"): the exact picture
 * and words that leave on Create link or Update link, or Sealed and why. Not offered while the share service says
 * previews are closed.
 */
export const linkPostSchema = z.union([
  z.strictObject({ offered: z.literal(false) }),
  z.strictObject({
    offered: z.literal(true),
    /** The switch, Preview in posts and chats. */
    on: z.boolean(),
    sealed: z.enum(LINK_POST_SEALED).optional(),
    /** Names this picture and these words, for the press that sends them (`ShareLook.post`); absent when Sealed. */
    id: z.string().max(64).optional(),
    title: z.string().max(240),
    description: z.string().max(400),
    /** The JPEG, base64. */
    picture: z.string().max(Math.ceil(LINK_PICTURE.maxBytes / 3) * 4),
  }),
]);
export type LinkPost = z.infer<typeof linkPostSchema>;

export const cardLinkEndResultSchema = z.union([
  z.strictObject({ ok: z.literal(true) }),
  z.strictObject({ ok: z.literal(false), refusal: z.enum(CARD_LINK_REFUSALS) }),
]);
export type CardLinkEndResult = z.infer<typeof cardLinkEndResultSchema>;

/**
 * The host ops on a card's buttons that sign in, pay, open a secret or grant a consent: a card carrying one has no
 * Share, since its page would offer a stranger a vote on the author's sign-in, money, secret or consent.
 */
const UNSHAREABLE_HOST_OPS: ReadonlySet<string> = new Set([
  // Signs in.
  "restore-account",
  "switch-claude-account",
  // Pays.
  "allow-cost",
  "lift-cost-limit",
  "keep-going-on-credits",
  "use-saved-reset",
  "use-saved-resets",
  // Opens a secret.
  "secrets-decision",
  "secrets-keep",
  "secrets-bring",
  // Grants a consent.
  "add-plugin",
  "add-project",
  "apply-project-change",
  "turn-on-event-screen",
  CHANGE_SETTING_OP,
  "confirm-required-action",
  "answer-run-card",
]);

/**
 * Whether a card may be shared, from what it is (docs/card-links.md, "Which cards offer Share"): never one the app
 * raised, and never one whose button signs in, pays, opens a secret or grants a consent, including a consent its task
 * keeps on it outside its buttons (`consent`).
 */
export function cardShareable(
  card: Pick<Card, "author" | "actions" | "requiredActions" | "attachment">,
  consent: boolean,
): boolean {
  if (card.author === "host" || consent) return false;
  if (card.requiredActions) return false;
  if (card.attachment?.kind === "browser" && card.attachment.handoff) return false;
  return !card.actions.some((action) => {
    const effect = action.effect;
    if (!effect) return false;
    if (effect.kind === "request_write") return true;
    if (effect.kind === "host") return UNSHAREABLE_HOST_OPS.has(effect.op);
    if (effect.kind === "open")
      return Boolean(
        effect.signIn ||
          effect.savedSignIn ||
          effect.signInOn ||
          effect.forgeSignInOn ||
          effect.addAccount ||
          effect.privateSite ||
          effect.target === "browser",
      );
    return false;
  });
}
