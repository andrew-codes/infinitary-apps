import { BROWSER_FRAME_PATH } from "@shared/browserFrames";
import { admitSwipes } from "@shared/browserSwipes";
import { type BrowserPageFacts, browserPageFactsSchema } from "@shared/browsers";
import { APP_FRAME_SCHEME, APP_MODEL_SCHEME, PRODUCTION_CSP } from "@shared/csp";

/** The window's built page, read once: the module script and style sheets it loads. */
export type PageEntry = { scripts: string[]; styles: string[] };

const SCRIPT = /<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"[^>]*>/g;
const STYLE = /<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"[^>]*>/g;

/** Where a built file sits under the door's root, from the page's own relative name. */
function rooted(path: string): string | null {
  const bare = path.replace(/^\.\//, "").replace(/^\//, "");
  // Only the build's own files: never another origin, never a step out of its folder.
  if (!/^[A-Za-z0-9_./-]+$/.test(bare) || bare.split("/").includes("..")) return null;
  return `/${bare}`;
}

/** Reads the built `index.html` for what it loads. */
export function pageEntryOf(html: string): PageEntry {
  const scripts = [...html.matchAll(SCRIPT)].flatMap((match) => rooted(match[1] ?? "") ?? []);
  const styles = [...html.matchAll(STYLE)].flatMap((match) => rooted(match[1] ?? "") ?? []);
  if (scripts.length === 0) throw new Error("the window's page names no module script");
  return { scripts, styles };
}

/**
 * The page's policy: the window's own (docs/architecture.md section 4), with
 * the frame scheme's sources at the door's frame paths, since a browser
 * cannot load the scheme (docs/browser-door.md, "Frames"); the socket's address named, which
 * Safari does not read into 'self'; the manifest a Home Screen reads; the voice model's scheme gone; and no
 * other page may frame it, give it a base or take a form from it.
 */
export function browserPageCsp(origin: string): string {
  const socket = origin.replace(/^http/, "ws");
  // The desktop's frame scheme is the door's frame paths here, which answer a paired browser's key alone.
  const frames = `${origin}${BROWSER_FRAME_PATH}`;
  // i18n-exempt: the page's Content-Security-Policy, which no person reads
  return `${admitSwipes(PRODUCTION_CSP)
    .replace(`connect-src 'self' ${APP_MODEL_SCHEME}:`, `connect-src 'self' ${socket}`)
    .replace(`media-src 'self' ${APP_FRAME_SCHEME}://media`, `media-src 'self' ${frames}`)
    .replaceAll(
      ` ${APP_FRAME_SCHEME}:`,
      ` ${frames}`,
    )}; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`;
}

/**
 * The door's page: the bridge alone, which pairs or proves this browser and
 * connects before it loads the window's own scripts, named in a data block
 * no policy runs. The window's facts the bridge says in its hello come with
 * it, from this home's own build.
 */
export function browserPage(
  entry: PageEntry,
  origin: string,
  facts: Omit<BrowserPageFacts, "scripts" | "styles" | "origin">,
): { html: string; csp: string } {
  const data = browserPageFactsSchema.parse({ ...facts, ...entry, origin });
  // `<` is written as its escape, so nothing in the facts closes the block.
  const json = JSON.stringify(data).replaceAll("<", "\\u003c");
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <meta name="referrer" content="no-referrer" />
    <title>Infinitary</title>
    <link rel="manifest" href="/web/app.webmanifest" />
    <link rel="apple-touch-icon" href="/web/icon-apple.png" />
    <script type="application/json" id="inf-browser-page">${json}</script>
    <script type="module" src="/web/bridge.js"></script>
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>
`;
  return { html, csp: browserPageCsp(origin) };
}
