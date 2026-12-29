import { createHash } from "node:crypto";
import type { PrivateDetail, PrivateDetailKind } from "@shared/cardLinks";
import {
  type FoundDetail,
  type PrivateDetailFinder,
  writtenEitherWay,
} from "@shared/privateDetails";
import { plainQuotes } from "@shared/searchText";

/**
 * The private details the Share panel finds in a card's words (docs/card-links.md, "The Share panel"), every kind
 * the one list holds (`@shared/privateDetails`). Each is hidden in the copy until the author shows it; a key in a known
 * format is never shown, nor is the part of another detail that reads as one.
 */

/** What a hidden detail or word reads as in the copy. */
export const HIDDEN_MARK = "•••••";

/**
 * A detail's id: its kind and a digest of its words, the same in every preview of them. A computer's name is one detail
 * however its apostrophe is written, or the panel would list it twice in rows that look the same. Its id is that of the
 * curly writing, macOS's own, which saved links hold for a name their author showed.
 */
export function detailId(kind: PrivateDetailKind, text: string): string {
  const words = kind === "computer" ? plainQuotes(text).replace(/\\?'/g, "’") : text;
  return `${kind}-${createHash("sha256").update(words).digest("hex").slice(0, 16)}`;
}

/** A detail's words as the panel lists them and the copy shows them again: any key inside stays hidden. */
function showable(found: FoundDetail): string {
  let out = "";
  let at = 0;
  for (const key of found.keys ?? []) {
    out += found.text.slice(at, key.start - found.start) + HIDDEN_MARK;
    at = key.end - found.start;
  }
  return out + found.text.slice(at);
}

/** A key in a known format, which no one shows; one found by its name alone may be ordinary words. */
const neverShown = (found: FoundDetail) => found.kind === "key" && !found.named;

/**
 * A `data:` picture inside a longer text, as in a style's `url()`. Its base64 is never text to search or hide: the
 * finder reads paths inside it, and hiding one breaks the picture.
 */
export const DATA_PICTURE = /data:image\/[a-z0-9.+-]+(?:;[^,;"')\s]*)*;base64,[A-Za-z0-9+/=]*/gi;

/** An attribute's words or a style's, which may hold a `data:` picture; a plain string holds none. */
export type CardText = string | { text: string; style: boolean };

/** What the finder reads in `text`, every letter in its own place: each `data:` picture is blank. */
function searched(text: CardText): { read: string; style: boolean } {
  if (typeof text === "string") return { read: text, style: false };
  const read = text.text.replace(DATA_PICTURE, (picture) => " ".repeat(picture.length));
  return { read, style: text.style };
}

/** The details found across texts, one entry per `detailId`, with how often each appears. */
export function detailsIn(
  finder: PrivateDetailFinder,
  texts: Iterable<CardText>,
  shown: ReadonlySet<string>,
): PrivateDetail[] {
  const byId = new Map<string, PrivateDetail>();
  for (const text of texts) {
    const { read, style } = searched(text);
    for (const found of finder.find(read, style)) {
      const words = showable(found);
      const id = detailId(found.kind, words);
      const known = byId.get(id);
      if (known) known.count += 1;
      else
        byId.set(id, {
          id,
          kind: found.kind,
          ...(neverShown(found) ? {} : { text: words.slice(0, 400) }),
          count: 1,
          shown: !neverShown(found) && shown.has(id),
        });
    }
  }
  return [...byId.values()];
}

/**
 * `text` with every detail found hidden unless the author showed it - a key always - and every word the author chose
 * to hide hidden wherever it appears, in any case and with its apostrophes and quotes written either way.
 */
export function hideIn(
  finder: PrivateDetailFinder,
  text: CardText,
  shown: ReadonlySet<string>,
  words: readonly string[],
): string {
  const { read, style } = searched(text);
  const written = typeof text === "string" ? text : text.text;
  let out = "";
  // `out` as the finder reads it, so a word to hide is never found inside a picture.
  let outRead = "";
  let at = 0;
  for (const found of finder.find(read, style)) {
    const words = showable(found);
    const show = !neverShown(found) && shown.has(detailId(found.kind, words));
    const said = show ? words : HIDDEN_MARK;
    out += written.slice(at, found.start) + said;
    outRead += read.slice(at, found.start) + said;
    at = found.end;
  }
  return hideWords(out + written.slice(at), words, outRead + read.slice(at));
}

/** `text` with only the words the author chose hidden; `read` is `text` as the finder reads it, place for place. */
export function hideWords(text: string, words: readonly string[], read = text): string {
  const hidden = words.map((word) => word.trim()).filter(Boolean);
  if (hidden.length === 0) return text;
  // Found in the plain form and cut from `text` by place, so the words around each keep the card's own apostrophes.
  let copy = "";
  let from = 0;
  for (const match of plainQuotes(read).matchAll(new RegExp(writtenEitherWay(hidden), "giu"))) {
    copy += text.slice(from, match.index) + HIDDEN_MARK;
    from = match.index + match[0].length;
  }
  return copy + text.slice(from);
}
