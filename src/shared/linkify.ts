/**
 * What counts as an address in a card's words, and which addresses a card
 * may open. A plain-text body and a thread message on the computer are split here
 * (`splitCardBodyUrls`); the card frame's
 * bridge links the addresses an HTML body writes as words
 * (src/shared/plugins/frameLinkScript.ts), and the phone links a reply's
 * (PhoneLinkedWords.swift in the phone's kit). Only the data below is spliced
 * into the bridge's text and generated into the phone's contract; each keeps
 * its own twins of the trimming and opener logic (the bridge's `addressIn`,
 * `unmatched`, `opens`, `listed` and `writtenOut`; the phone's `PhoneLinkedWords`),
 * which a change to `trimTrailingUrlPunctuation`, `isSafeCardHref`,
 * `listsPrivateSite`, `isWrittenOutHost` or these caps must mirror. The phone's
 * kit tests read this file's own split of the same replies, and
 * src/core/openExternal.privateSites.test.ts holds every copy to one rule.
 *
 * The captain's Private sites list (docs/task-browser.md, "Private sites") is
 * an argument here, never read: each reader passes the list it heard from the
 * home, and a reader that has none passes nothing, which opens plain http only
 * to this device's own loopback names.
 */

/**
 * The longest address a card frame's `link` message can carry
 * (`frameMessageSchema`). A card body links an address only within this:
 * a longer one stays words, because the window drops the message before it
 * can open the address or show the refusal notice.
 */
export const FRAME_LINK_HREF_MAX = 2_048;

/**
 * The longest address `inf:app:open-external` accepts. A thread links an
 * address only within this, so a press never meets a request the channel rejects.
 */
export const OPEN_EXTERNAL_HREF_MAX = 4_096;

export type CardBodyPart = { type: "text"; value: string } | { type: "url"; value: string };

/**
 * An address in words, as a case-blind pattern: scheme-anchored, so javascript:, file: and friends never match.
 * It ends at the CJK symbols and punctuation block and at full-width punctuation (not full-width letters or
 * digits), which Chinese and Japanese words write right after an address with no space between.
 */
export const URL_IN_TEXT =
  "https?:\\/\\/[^\\s<>\"'`\\u3000-\\u303f\\uff01-\\uff0f\\uff1a-\\uff20\\uff3b-\\uff40\\uff5b-\\uff65]+";
const URL_RE = new RegExp(URL_IN_TEXT, "gi");

/** Punctuation that ends a sentence around an address rather than the address itself. */
export const URL_TRAILING_PUNCTUATION = ".,;:!?'";
/** Each closing bracket an address keeps only when the address opened it: "(see https://x.dev/a)". */
export const URL_CLOSERS: Readonly<Record<string, string>> = { ")": "(", "]": "[", "}": "{" };
/**
 * The hosts plain http may always reach from a card: this computer, and genuine `.localhost` names under
 * `LOCALHOST_SUFFIX`. Any other plain http host opens only when the captain's Private sites list covers it.
 */
export const LOOPBACK_HOSTS: readonly string[] = ["localhost", "127.0.0.1", "::1", "[::1]"];
export const LOCALHOST_SUFFIX = ".localhost";

function unmatchedCloser(value: string, open: string, close: string): boolean {
  let depth = 0;
  for (const char of value) {
    if (char === open) depth += 1;
    else if (char === close) depth -= 1;
  }
  return depth < 0;
}

export function trimTrailingUrlPunctuation(raw: string): { url: string; trailing: string } {
  let url = raw;
  let trailing = "";
  while (url.length > 0) {
    const last = url[url.length - 1];
    if (!last) break;
    const opener = URL_CLOSERS[last];
    const strip =
      URL_TRAILING_PUNCTUATION.includes(last) ||
      (opener !== undefined && unmatchedCloser(url, opener, last));
    if (!strip) break;
    url = url.slice(0, -1);
    trailing = last + trailing;
  }
  return { url, trailing };
}

/**
 * Whether a private sites entry covers a host: the host is the entry's name, or a
 * name under an entry that is a suffix (`.corp.example`). Case and a trailing dot
 * on the host do not count. Task browsers read the same answer.
 */
export function listsPrivateSite(sites: readonly string[], hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (host.length === 0) return false;
  return sites.some((site) => (site.startsWith(".") ? host.endsWith(site) : host === site));
}

/**
 * Whether a host is a written-out address rather than a name: an IPv6 address,
 * or a host whose last part is a number (decimal, or `0x` hex), which a web
 * address reads as an IPv4 address. A card never opens one over plain http by
 * the list, as a task browser never reaches one by it, even if an entry looked
 * like one.
 */
export function isWrittenOutHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (host.includes(":") || host.startsWith("[")) return true;
  const last = host.slice(host.lastIndexOf(".") + 1);
  return /^[0-9]+$/.test(last) || /^0x[0-9a-f]*$/.test(last);
}

/**
 * Card-link allowlist shared by the markdown renderer and main's
 * open-external gate: any https, plus http to loopback, to genuine
 * dot-delimited `.localhost` subdomains, and to a name the captain's
 * Private sites list covers, never to a written-out address that way.
 * javascript:, file:, and other schemes stay closed.
 */
export function isSafeCardHref(value: string, privateSites: readonly string[] = []): boolean {
  try {
    const url = new URL(value);
    if (url.protocol === "https:") return true;
    if (url.protocol === "http:") {
      const host = url.hostname.toLowerCase();
      if (LOOPBACK_HOSTS.includes(host) || host.endsWith(LOCALHOST_SUFFIX)) return true;
      return !isWrittenOutHost(host) && listsPrivateSite(privateSites, host);
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * A card's words split at the addresses they write: only an address the safe
 * opener takes, and that the path can carry, is a part of its own, so a link
 * never stands where a press would open nothing. `max` is the path's cap:
 * a thread uses `OPEN_EXTERNAL_HREF_MAX`, a card body `FRAME_LINK_HREF_MAX`.
 * `privateSites` is the list the reader heard from the home.
 * The phone's kit tests replay the thread split.
 */
export function splitCardBodyUrls(
  body: string,
  max = OPEN_EXTERNAL_HREF_MAX,
  privateSites: readonly string[] = [],
): CardBodyPart[] {
  const parts: CardBodyPart[] = [];
  let cursor = 0;
  for (const match of body.matchAll(URL_RE)) {
    const start = match.index ?? 0;
    const { url } = trimTrailingUrlPunctuation(match[0]);
    if (!url || url.length > max || !isSafeCardHref(url, privateSites)) continue;
    if (start > cursor) {
      parts.push({ type: "text", value: body.slice(cursor, start) });
    }
    parts.push({ type: "url", value: url });
    cursor = start + url.length;
  }
  if (cursor < body.length) {
    parts.push({ type: "text", value: body.slice(cursor) });
  }
  return parts;
}
