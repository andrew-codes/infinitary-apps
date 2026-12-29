import { readFile } from "node:fs/promises";
import type { LinkPreviewDrawer } from "@core/cardLinks/linkPreview";
import { frameFontFiles } from "../frames/fontFiles";
import { PROBE_ORIGIN, runInProbeWindow } from "../mediaProbe";
import eclipsePath from "./eclipse-dark.jpg?asset";
import { linkPictureScript, PREVIEW_FACES } from "./page";
import sealedPath from "./sealed.jpg?asset";

/**
 * The host's drawer for a shared link's own preview (docs/card-links.md, "Preview in posts and chats"): the page of
 * `./page.ts` in a hidden window with no network, sign-in or app bridge, which answers only the eclipse and the app's
 * own typeface. Build-time only, like `../frames/fontFiles.ts`: `?asset` needs electron-vite's plugin.
 */

const DEADLINE_MS = 8_000;

const PAGE = {
  html: "<!doctype html><meta charset=utf-8><body>",
  // i18n-exempt: a content policy, never shown as words
  csp: `default-src 'none'; img-src ${PROBE_ORIGIN}; font-src ${PROBE_ORIGIN}`,
};

type Drawn = { ok: true; jpeg: string };

export function createLinkPreviewDrawer(): LinkPreviewDrawer {
  const file = async (path: string, contentType: string) => ({
    bytes: await readFile(path),
    contentType,
  });
  const loaded = () =>
    Promise.all([
      file(eclipsePath, "image/jpeg"),
      ...PREVIEW_FACES.map((face) => file(frameFontFiles[face.file] ?? face.file, "font/woff2")),
    ]);
  return {
    draw: async (words) => {
      const drawn = await runInProbeWindow<Drawn>({
        files: await loaded(),
        page: PAGE,
        script: (urls) => linkPictureScript(words, urls),
        // i18n-exempt: written to the app's log, never shown
        late: "the preview was not drawn",
        deadlineMs: DEADLINE_MS,
      });
      if (drawn.ok) return Buffer.from(drawn.jpeg, "base64");
      console.warn(`[card links] ${drawn.reason}`);
      return undefined;
    },
    sealed: () => readFile(sealedPath),
  };
}
