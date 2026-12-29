import { createHash } from "node:crypto";
import { cardBodyMarkup, escapeHtml } from "@shared/cardBodyMarkup";
import type { PrivateDetail, ShareChoices, ShareLook } from "@shared/cardLinks";
import {
  CARD_PICTURE_HOST,
  CARD_TYPEFACE_HOST,
  parseCardPictureFileName,
  parseCardTypefaceFileName,
} from "@shared/cardPictures";
import type { Card } from "@shared/cards";
import { APP_FRAME_SCHEME } from "@shared/csp";
import { wordSaidBody } from "@shared/i18n/said";
import { VOTE_QUESTIONS_MAX } from "@shared/plugins/frameVoteScript";
import type { PrivateDetailFinder } from "@shared/privateDetails";
import { cardCarriesScripts } from "@shared/share/cardScripts";
import type { SharedCard } from "@shared/share/sharedCard";
import { ElementType, parseDocument } from "htmlparser2";
import { withoutMetadata } from "./pictureMetadata";
import { type CardText, DATA_PICTURE, detailsIn, hideIn } from "./privateDetails";

/**
 * The copy of a card that leaves as a link (docs/card-links.md, "The copy"): the body's markup as the card frame draws
 * it, every private detail the author did not show and every word they chose hidden, pictures carried inside it without
 * their metadata - or left out - and nothing that names a file, a task or a place on this computer. The same walk makes
 * the Share panel's preview, which keeps the pictures at the app's own addresses for the window to draw.
 */

type Node = {
  type: string;
  name?: string;
  data?: string;
  attribs?: Record<string, string>;
  children?: Node[];
  parent?: Node | null;
  startIndex?: number | null;
  endIndex?: number | null;
};

/** Reads a card's kept file by the task that owns it and its minted name; undefined when it is not there. */
export type CardFileReader = (taskId: string, fileName: string) => Buffer | undefined;

type Edit = { start: number; end: number; text: string };

const FRAME_PREFIX = `${APP_FRAME_SCHEME}://`;
const PICTURE_PREFIX = `${FRAME_PREFIX}${CARD_PICTURE_HOST}/`;
const TYPEFACE_ADDRESS = new RegExp(
  `${APP_FRAME_SCHEME}://${CARD_TYPEFACE_HOST}/([A-Za-z0-9_.-]+)`,
  "g",
);
/**
 * Any other address at the app's own scheme in a style or an attribute - a recording, a sound, a data file or a log,
 * which stay on this computer - but the design system's typefaces, which the page carries itself.
 */
const FRAME_ADDRESS = new RegExp(`${APP_FRAME_SCHEME}://(?!fonts/)[^\\s"')]*`, "g");

function attributeText(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
}

/** Where an element's opening tag ends in the markup: past its `>`, outside any quoted value. */
function openingTagEnd(html: string, start: number): number {
  let quote: string | undefined;
  for (let at = start + 1; at < html.length; at++) {
    const character = html[at];
    if (quote) {
      if (character === quote) quote = undefined;
    } else if (character === '"' || character === "'") quote = character;
    else if (character === ">") return at + 1;
  }
  return html.length;
}

function dataAddress(contentType: string, bytes: Buffer): string {
  return `data:${contentType};base64,${bytes.toString("base64")}`;
}

const DATA_IMAGE = /^data:(image\/[a-z0-9.+-]+)(?:;[^,;]*)*;base64,([A-Za-z0-9+/=\s]*)$/i;

/**
 * A picture the card's markup already carries as a `data:` address, without its metadata as a file picture is; an
 * empty address when it is not a whole picture in a format `withoutMetadata` reads. Any other `data:` address is kept.
 */
function cleanDataAddress(value: string): string {
  if (!/^data:image\//i.test(value)) return value;
  const match = DATA_IMAGE.exec(value);
  const contentType = match?.[1]?.toLowerCase();
  const clean =
    match && contentType
      ? withoutMetadata(Buffer.from(match[2] ?? "", "base64"), contentType)
      : undefined;
  return clean && contentType ? dataAddress(contentType, clean) : "";
}

/** How the panel names a picture the markup carries inline, the same in every preview of it. */
function inlinePictureName(address: string): string {
  return `inline-${createHash("sha256").update(address).digest("hex").slice(0, 16)}`;
}

export type CopyFacts = {
  /** The copy as the page opens it. */
  shared: SharedCard;
  /** The copy's markup with pictures at the app's addresses, for the panel's preview. */
  previewHtml: string;
  details: PrivateDetail[];
  pictures: { file: string; alt: string; leftOut: boolean }[];
  files: string[];
  recordings: boolean;
  scripts: boolean;
  /** The choices with any shown detail the card no longer holds dropped. */
  choices: ShareChoices;
};

export type CopyOptions = {
  card: Card;
  look: ShareLook;
  choices: ShareChoices;
  finder: PrivateDetailFinder;
  readFile: CardFileReader;
};

/**
 * Whether an attribute holds a script. No shared card's script runs, so its words stay out of the copy and are never
 * searched; the attribute or element stays, empty, and tells the page the card carries a script.
 */
const scriptAttribute = (name: string) => name.startsWith("on");

/** An attribute's words as the finder reads them. */
const attributeWords = (name: string, text: string) => ({ text, style: name === "style" });

/** Every text a detail may hide in: the title, the buttons, each text and each attribute, but no script. */
function textsOf(card: Card, nodes: readonly Node[]): CardText[] {
  const texts: CardText[] = [card.title, ...card.actions.map((action) => action.label)];
  const walk = (list: readonly Node[]) => {
    for (const node of list) {
      const within = node.parent?.type;
      if (node.type === ElementType.Text && node.data && within !== ElementType.Script)
        texts.push(within === ElementType.Style ? { text: node.data, style: true } : node.data);
      for (const [name, value] of Object.entries(node.attribs ?? {}))
        if (!value.startsWith("data:") && !value.startsWith(FRAME_PREFIX) && !scriptAttribute(name))
          texts.push(attributeWords(name, value));
      walk(node.children ?? []);
    }
  };
  walk(nodes);
  return texts;
}

/** The card's markup as its frame draws it, with the words the captain's own language put in it. */
function framedMarkup(card: Card): string {
  return cardBodyMarkup(wordSaidBody(card.body).body).html;
}

export function cardCopy(options: CopyOptions): CopyFacts {
  const { card, look, choices, finder, readFile } = options;
  const html = framedMarkup(card);
  const root = parseDocument(html, {
    withStartIndices: true,
    withEndIndices: true,
    decodeEntities: true,
  });
  const nodes = root.children as Node[];
  const shown = new Set(choices.show);
  const leftOut = new Set(choices.leaveOut);
  const details = detailsIn(finder, textsOf(card, nodes), shown);
  const known = new Set(details.map((detail) => detail.id));
  const kept: ShareChoices = {
    ...choices,
    show: choices.show.filter((id) => known.has(id)),
  };
  const hide = (text: CardText) => hideIn(finder, text, shown, choices.hide);
  const pictures: CopyFacts["pictures"] = [];
  const shared: Edit[] = [];
  const preview: Edit[] = [];
  const both = (edit: Edit) => {
    shared.push(edit);
    preview.push(edit);
  };

  /** Lists a picture once under Pictures, however many places use it, and says whether it is left out. */
  const listPicture = (file: string, alt: string): boolean => {
    const out = leftOut.has(file);
    const known = pictures.find((picture) => picture.file === file);
    if (!known) pictures.push({ file, alt, leftOut: out });
    else if (!known.alt) known.alt = alt;
    return out;
  };
  /** A picture the markup carries as a `data:` address, listed and cleaned, or emptied when left out. */
  const dataPicture = (address: string): string =>
    listPicture(inlinePictureName(address), "") ? "" : cleanDataAddress(address);
  const hideText = (text: CardText) => hide(text).replace(DATA_PICTURE, dataPicture);

  const pictureAddress = (file: string): string | undefined => {
    const parsed = parseCardPictureFileName(file);
    if (!parsed) return undefined;
    const bytes = readFile(parsed.taskId, parsed.fileName);
    const clean = bytes ? withoutMetadata(bytes, parsed.contentType) : undefined;
    return clean ? dataAddress(parsed.contentType, clean) : undefined;
  };
  const typefaces = (text: string) =>
    text.replace(TYPEFACE_ADDRESS, (_whole, name: string) => {
      const parsed = parseCardTypefaceFileName(name);
      const bytes = parsed ? readFile(parsed.taskId, parsed.fileName) : undefined;
      return parsed && bytes ? dataAddress(parsed.contentType, bytes) : "";
    });

  const walk = (list: readonly Node[]) => {
    for (const node of list) {
      const start = node.startIndex ?? 0;
      const end = (node.endIndex ?? start) + 1;
      if (node.type === ElementType.Comment) {
        both({ start, end, text: "" });
        continue;
      }
      if (node.type === ElementType.Text) {
        const raw = html.slice(start, end);
        const within = node.parent?.type;
        if (within === ElementType.Script) both({ start, end, text: "" });
        else if (within === ElementType.Style) {
          const hidden = hideText({ text: raw, style: true });
          const forShare = typefaces(hidden).replace(FRAME_ADDRESS, "");
          if (forShare !== raw) shared.push({ start, end, text: forShare });
          if (hidden !== raw) preview.push({ start, end, text: hidden });
        } else {
          const data = node.data ?? "";
          const hidden = hide(data);
          if (hidden !== data) both({ start, end, text: escapeHtml(hidden) });
        }
        continue;
      }
      const attribs = node.attribs;
      if (attribs) {
        const tag = node.name?.toLowerCase();
        const src = attribs.src ?? "";
        const inline = tag === "img" && src.startsWith("data:image/");
        if (tag === "img" && (inline || src.startsWith(PICTURE_PREFIX))) {
          const file = inline ? inlinePictureName(src) : src.slice(PICTURE_PREFIX.length);
          const out = listPicture(file, hide(attribs.alt ?? ""));
          const inlined = out ? undefined : inline ? cleanDataAddress(src) : pictureAddress(file);
          if (!inlined) {
            both({ start, end, text: "" });
            continue;
          }
          const tagEnd = openingTagEnd(html, start);
          const raw = html.slice(start, tagEnd);
          shared.push({
            start,
            end: tagEnd,
            text: openingTag(html, start, tagEnd, node, hideText, dataPicture, inlined) ?? raw,
          });
          preview.push({
            start,
            end: tagEnd,
            text:
              openingTag(
                html,
                start,
                tagEnd,
                node,
                hideText,
                dataPicture,
                inline ? inlined : src,
              ) ?? raw,
          });
        } else {
          const tagEnd = openingTagEnd(html, start);
          const rebuilt = openingTag(html, start, tagEnd, node, hideText, dataPicture);
          if (rebuilt !== undefined) both({ start, end: tagEnd, text: rebuilt });
        }
      }
      walk(node.children ?? []);
    }
  };
  walk(nodes);

  const sharedHtml = applied(html, shared);
  const title = hide(card.title).slice(0, 300) || "•";
  const buttons = card.actions
    .map((action) => ({ id: action.id.slice(0, 64), label: hide(action.label).slice(0, 120) }))
    .filter((button) => button.id && button.label)
    .slice(0, VOTE_QUESTIONS_MAX);
  const name = choices.name?.trim();
  return {
    shared: {
      format: "infinitary-shared-card",
      version: 1,
      title,
      ...(name ? { author: name } : {}),
      language: look.language,
      width: card.width ?? "wide",
      html: sharedHtml,
      style: look.style,
      buttons,
    },
    previewHtml: applied(html, preview),
    details,
    pictures,
    files: (card.files ?? []).map((file) => file.name),
    recordings:
      Boolean(card.pictures?.some((picture) => picture.demo)) ||
      /data-inf-(?:demo|sound)/.test(card.body),
    scripts: cardCarriesScripts(sharedHtml),
    choices: kept,
  };
}

/**
 * The element's opening tag rebuilt with each attribute hidden where it must be, every other app address emptied -
 * a whole value or one inside it, such as a style's url() - and each picture at a `data:` address without its
 * metadata through `picture`, or undefined when nothing in it changes; `src` replaces a picture's address.
 */
function openingTag(
  html: string,
  start: number,
  end: number,
  node: Node,
  hide: (text: CardText) => string,
  picture: (address: string) => string,
  src?: string,
): string | undefined {
  let changed = src !== undefined;
  const parts: string[] = [];
  for (const [name, value] of Object.entries(node.attribs ?? {})) {
    let next = value;
    if (name === "src" && src !== undefined) next = src;
    else if (scriptAttribute(name)) next = "";
    else if (value.startsWith(FRAME_PREFIX)) next = "";
    else if (value.startsWith("data:"))
      next = /^data:image\//i.test(value) ? picture(value) : value;
    else next = hide(attributeWords(name, value)).replace(FRAME_ADDRESS, "");
    if (next !== value) changed = true;
    parts.push(`${name}="${attributeText(next)}"`);
  }
  if (!changed) return undefined;
  const raw = html.slice(start, end);
  const tagName = /^<([^\s/>]+)/.exec(raw)?.[1] ?? node.name ?? "span";
  const closes = /\/\s*>$/.test(raw) ? " /" : "";
  return `<${tagName}${parts.length ? ` ${parts.join(" ")}` : ""}${closes}>`;
}

function applied(html: string, edits: readonly Edit[]): string {
  let out = html;
  for (const edit of [...edits].sort((a, b) => b.start - a.start))
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  return out;
}

/** A digest of what a card shows, which tells whether the card changed since its copy was shared. */
export function cardDigest(card: Pick<Card, "title" | "body" | "actions" | "pictures">): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        card.title,
        card.body,
        card.actions.map((action) => [action.id, action.label]),
        (card.pictures ?? []).map((picture) => picture.id),
      ]),
    )
    .digest("base64url");
}
