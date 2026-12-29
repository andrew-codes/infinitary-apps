import { z } from "zod";
import { withSwipes } from "./browserSwipes";
import { APP_FRAME_SCHEME } from "./csp";

/**
 * Frames in a paired browser (docs/browser-door.md, "Frames"): a browser
 * cannot load the desktop's `app-frame:` scheme, so the browser door serves
 * each of its hosts under `/frame/<key>/<host>/`, where the key is the one
 * that browser holds while it is paired. Every frame stays sandboxed with an
 * opaque origin, as on the desktop; only the address its documents, pictures,
 * fonts and modules load from changes.
 */
export const BROWSER_FRAME_PATH = "/frame/";

/** A browser's frame key: random, kept by the home for that browser while it is paired. */
export const browserFrameKeySchema = z.string().regex(/^[A-Za-z0-9_-]{32}$/);

const SCHEME_URL = `${APP_FRAME_SCHEME}://`;
// A host alone as a policy source (`font-src app-frame://fonts`) admits every path on it; at the
// base it is a path, which a policy matches exactly unless it ends in a slash.
const HOST_SOURCE = new RegExp(`${APP_FRAME_SCHEME}://([a-z0-9-]+)(?=[\\s;'"]|$)`, "g");
// A scheme source in a policy (`img-src data: app-frame:`), never part of a URL; a policy in a
// document's meta element ends at its attribute's quote.
const SCHEME_SOURCE = new RegExp(`(^|[\\s;])${APP_FRAME_SCHEME}:(?=[\\s;"']|$)`, "g");

/** The base every frame address maps to in a browser: `<origin>/frame/<key>/`. */
export function browserFrameBase(origin: string, key: string): string {
  return `${origin}${BROWSER_FRAME_PATH}${key}/`;
}

/**
 * Text that names frame addresses, as the browser loads them: each
 * `app-frame://<host>/...` at the base, and each bare `app-frame:` source in a
 * policy as the base, which admits that browser's frame paths alone.
 */
export function inBrowserFrames(text: string, base: string): string {
  return text
    .replace(HOST_SOURCE, `${SCHEME_URL}$1/`)
    .replaceAll(SCHEME_URL, base)
    .replace(SCHEME_SOURCE, `$1${base}`);
}

/** The page's own base, which the browser bridge sets before the window's scripts load. */
export const BROWSER_FRAME_BASE_GLOBAL = "__infinitaryFrameBase";

/** The frame base the window runs with: set in a paired browser, absent on the desktop. */
export function windowFrameBase(): string | undefined {
  const base = (globalThis as Record<string, unknown>)[BROWSER_FRAME_BASE_GLOBAL];
  return typeof base === "string" ? base : undefined;
}

/** A frame address or policy as this window loads it: unchanged on the desktop. */
export function windowFrameText(text: string): string {
  const base = windowFrameBase();
  return base ? inBrowserFrames(text, base) : text;
}

const SCRIPT_ELEMENT = /(<script\b[^>]*>[\s\S]*?<\/script>)/i;

/**
 * A frame document this window writes itself, such as a card's srcdoc, as it
 * loads here: what its markup, styles and policy load names the base. Each
 * script stays as written, so the hash a policy pins it by still holds, and
 * so does each `data-inf-` attribute those scripts read, such as a demo's
 * recording, which they match against the scheme's own address.
 */
export function windowFrameDocument(html: string): string {
  const base = windowFrameBase();
  if (!base) return html;
  const marked = new RegExp(`(\\sdata-inf-[a-z-]+=["'])${escapeRegExp(base)}`, "g");
  return withSwipes(html)
    .split(SCRIPT_ELEMENT)
    .map((part, index) =>
      index % 2 === 1 ? part : inBrowserFrames(part, base).replace(marked, `$1${SCHEME_URL}`),
    )
    .join("");
}

/**
 * A frame's message as the window reads it: each address at the base back at
 * the scheme, as the desktop's frames say it, so the window keeps one form
 * and maps it again only where it loads one (`windowFrameText`).
 */
export function windowFrameMessage(data: unknown): unknown {
  const base = windowFrameBase();
  // A frame's message is a few levels deep; anything deeper is left for its schema to refuse.
  return base ? deepStrings(data, (text) => atScheme(text, base), 0, 6) : data;
}

/**
 * A message the window sends a frame, as that frame loads what it names:
 * each scheme address at the base, the inverse of `windowFrameMessage`, so a
 * panel that draws a picture its message names loads it through the door.
 */
export function windowFrameOutbound<T>(data: T): T {
  const base = windowFrameBase();
  // The window's own read values, which come from the core as plain data with no cycles, so every
  // level is mapped: a task's proof picture already sits seven levels down.
  return base
    ? (deepStrings(data, (text) => atBase(text, base), 0, Number.POSITIVE_INFINITY) as T)
    : data;
}

function atScheme(text: string, base: string): string {
  return text.startsWith(base) ? `${SCHEME_URL}${text.slice(base.length)}` : text;
}

function atBase(text: string, base: string): string {
  return text.startsWith(SCHEME_URL) ? `${base}${text.slice(SCHEME_URL.length)}` : text;
}

function deepStrings(
  value: unknown,
  map: (text: string) => string,
  depth: number,
  limit: number,
): unknown {
  if (typeof value === "string") return map(value);
  // Only arrays and plain objects are copied, so a transferred buffer or a typed array reaches the
  // frame as is.
  if (depth > limit || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((each) => deepStrings(each, map, depth + 1, limit));
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([name, each]) => [name, deepStrings(each, map, depth + 1, limit)]),
  );
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
