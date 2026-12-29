import { createCipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import { LINK_PICTURE } from "@shared/cardLinks";
import { inLanguage } from "@shared/i18n/current";
import { ledRightToLeft } from "@shared/i18n/direction";
import { formatLanguageDate } from "@shared/i18n/format";
import { loadLanguage } from "@shared/i18n/load";
import * as m from "@shared/i18n/messages.generated";
import { typedName } from "@shared/share/names";
import type { SharedCard } from "@shared/share/sharedCard";
import { parseDocument } from "htmlparser2";
import { readPicture } from "../pictureFormat";
import { voteQuestionsIn } from "./voteQuestions";

/**
 * A shared link's own preview (docs/card-links.md, "Preview in posts and chats"): its words, read from the finished copy
 * alone, and the bytes the share service takes (the infinitary-infra repository's `docs/share-service.md`, "A link's own
 * preview"). The words say who shared a card, what kind it is and until when, never a word of the card itself.
 */

/** What the picture says, as the host draws it. */
export type LinkPictureWords = {
  /** The language the words are in, which decides their faces and direction. */
  language: string;
  /** Who shared the card, on the first line. */
  name: string;
  /** What they ask, on the second. */
  what: string;
  /** How many choices there are and when the link closes, under both. */
  foot: string;
};

/** The words beside the picture: the title, the one X lays over the picture, and the description. */
export type LinkPostWords = { title: string; titleOnX: string; description: string };

/** Draws the picture in a window of the host's own, and holds the picture every other link shares. */
export type LinkPreviewDrawer = {
  /** The JPEG, or undefined when it could not be drawn. */
  draw: (words: LinkPictureWords) => Promise<Buffer | undefined>;
  sealed: () => Promise<Buffer>;
};

/** What every link without a preview of its own shows, as the share service words it in English for all of them. */
export const SEALED_WORDS = {
  // i18n-exempt: the share service's own words, the same for every link in every language
  title: "A card, shared with you",
  // i18n-exempt: the share service's own words, the same for every link in every language
  description: "Open it to read and add your input",
} as const;

export const POST_TITLE_MAX = 120;
export const POST_DESCRIPTION_MAX = 200;

type Node = { name?: string; attribs?: Record<string, string>; children?: Node[] };

/** Whether the copy shows one view before and after, as two pictures the page draws split by a line. */
function showsPair(html: string): boolean {
  const pictures = (nodes: readonly Node[]): number =>
    nodes.reduce((sum, node) => sum + (node.name === "img" ? 1 : pictures(node.children ?? [])), 0);
  const holds = (nodes: readonly Node[]): boolean =>
    nodes.some(
      (node) =>
        (node.attribs !== undefined &&
          "data-inf-compare" in node.attribs &&
          pictures(node.children ?? []) >= 2) ||
        holds(node.children ?? []),
    );
  return holds((parseDocument(html) as unknown as Node).children ?? []);
}

/** One line of well-formed text of at most `max` code points, as the share service takes it. */
function oneLine(text: string, max: number): string {
  const line = text
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "")
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ")
    .trim();
  const points = [...line];
  return points.length <= max
    ? line
    : `${points
        .slice(0, max - 1)
        .join("")
        .trimEnd()}…`;
}

export type PostWords = { picture: LinkPictureWords; post: LinkPostWords };

/**
 * The preview's words for a copy that closes at `until`. `hidden` says whether a text holds a word the author hid:
 * a name that does is left out, though the page itself shows the name as typed. `answered` is a card its author
 * already answered, whose page takes no votes.
 */
export async function postWords(
  copy: Pick<SharedCard, "author" | "language" | "html" | "buttons">,
  facts: { until: number; answered: boolean; hidden: (text: string) => boolean },
): Promise<PostWords> {
  await loadLanguage(copy.language);
  const name = oneLine(typedName(copy.author) ?? "", 80);
  const questions = facts.answered ? [] : voteQuestionsIn(copy.html);
  const buttons = facts.answered ? 0 : copy.buttons.length;
  // One button only acknowledges a card; it asks nothing.
  const asks = questions.length > 0 || buttons >= 2;
  // Several questions have no one number of choices.
  const choices = questions.length > 1 ? 0 : (questions[0]?.options.length ?? buttons);
  const pair = !asks && showsPair(copy.html);
  return inLanguage(copy.language, () => {
    const who = name && !facts.hidden(name) ? m.cardPostName({ name }) : m.cardPostSomeone();
    const what = asks ? m.cardPostAsks() : pair ? m.cardPostSharedPair() : m.cardPostShared();
    const until = m.cardPostUntil({
      date: formatLanguageDate(facts.until, { month: "long", day: "numeric" }),
    });
    const foot =
      asks && choices > 1 ? `${m.cardPostChoices({ count: choices })} · ${until}` : until;
    return {
      picture: { language: copy.language, name: who, what, foot },
      post: {
        // A post takes its title's direction from the first letter, which is the name's.
        title: oneLine(ledRightToLeft(m.cardPostTitle({ who, what })), POST_TITLE_MAX),
        titleOnX: oneLine(asks ? m.cardPostAnswer() : m.cardPostRead(), POST_TITLE_MAX),
        description: oneLine(foot, POST_DESCRIPTION_MAX),
      },
    };
  });
}

/** Whether the bytes are a picture the share service shows. */
export function fitsPost(picture: Buffer): boolean {
  const read = picture.length <= LINK_PICTURE.maxBytes ? readPicture(picture) : undefined;
  return (
    read?.format.extension === "jpg" &&
    read.size.width === LINK_PICTURE.width &&
    read.size.height === LINK_PICTURE.height
  );
}

/** Names a picture and its words, the same for the same ones. */
export function postId(post: LinkPostWords, picture: Buffer): string {
  return createHash("sha256")
    .update(JSON.stringify([post.title, post.titleOnX, post.description]))
    .update(picture)
    .digest("base64url");
}

/**
 * The code in a link's address that opens its preview at the service: 16 bytes one way from the link's key, under a
 * label of its own, so it opens neither the card nor a note, a decision or a vote.
 */
export function previewCode(linkKey: Uint8Array): string {
  // i18n-exempt: key derivation bytes, never shown as words
  return Buffer.from(hkdfSync("sha256", linkKey, "infinitary share v1", "preview", 16)).toString(
    "base64url",
  );
}

/** The preview sealed under its code: the words' length in 2 bytes, the words as JSON, then the picture. */
export function sealPreview(
  code: string,
  post: LinkPostWords,
  picture: Buffer,
): Uint8Array<ArrayBuffer> {
  const { title, titleOnX, description } = post;
  const words = Buffer.from(JSON.stringify({ title, titleOnX, description }));
  const length = Buffer.alloc(2);
  length.writeUInt16BE(words.length);
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-128-gcm", Buffer.from(code, "base64url"), nonce);
  return new Uint8Array(
    Buffer.concat([
      nonce,
      cipher.update(Buffer.concat([length, words, picture])),
      cipher.final(),
      cipher.getAuthTag(),
    ]),
  );
}
