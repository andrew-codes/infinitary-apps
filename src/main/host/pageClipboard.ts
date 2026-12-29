import { hostPlatform } from "@core/platform";
import { clipboard, nativeImage } from "electron";
import type { ComputerClipboard } from "./pageProtocol";

/**
 * The forms Electron reads and writes back whole. A clipboard listing any
 * other form, such as a copied file, is never emptied for a copy
 * (docs/task-browser.md, "Copy"), since nothing could put it back.
 */
const KEPT_FORMATS = new Set(["text/plain", "text/html", "text/rtf", "image/png", "image/tiff"]);

/**
 * The nspasteboard.org markers a password manager and the app's own Copy
 * value set beside a secret (`darwinSecretClipboard.ts`). Electron lists
 * neither, and writing the secret back would end its timed clear, so a
 * clipboard holding one is never emptied.
 */
const SECRET_MARKERS = ["org.nspasteboard.ConcealedType", "org.nspasteboard.TransientType"];

const HTML_CHARSET_PREFIX = /^<meta charset='utf-8'>/;
const MAC_HTML_TYPE = "public.html";

/** This computer's own clipboard, as a task's page pastes from it and copies to it. */
export const systemClipboard: ComputerClipboard = {
  readText: () => clipboard.readText(),
  keep: () => {
    const formats = clipboard.availableFormats();
    // Electron lists only the forms Chromium knows: a clipboard listing none
    // may still hold another program's own form.
    if (formats.length === 0 || !formats.every((format) => KEPT_FORMATS.has(format))) {
      return undefined;
    }
    if (SECRET_MARKERS.some((marker) => clipboard.has(marker))) return undefined;
    const text = clipboard.readText();
    // Chromium on a Mac reads RTF or the plain words as HTML when the
    // clipboard holds none, and prefixes the HTML it writes with a charset tag
    // it reads back whole: writing what it read would add formatting the
    // clipboard never held, or a second tag. Its has() and availableFormats
    // name HTML for RTF alone; only the raw type's bytes tell.
    const holdsHtml =
      formats.includes("text/html") &&
      (hostPlatform() !== "darwin" || clipboard.readBuffer(MAC_HTML_TYPE).length > 0);
    const html = holdsHtml ? clipboard.readHTML().replace(HTML_CHARSET_PREFIX, "") : "";
    const rtf = clipboard.readRTF();
    const image = clipboard.readImage();
    return () =>
      clipboard.write({
        ...(text ? { text } : {}),
        ...(html ? { html } : {}),
        ...(rtf ? { rtf } : {}),
        ...(image.isEmpty() ? {} : { image }),
      });
  },
  read: () => {
    const image = clipboard.readImage();
    return {
      text: clipboard.readText(),
      html: clipboard.readHTML(),
      png: image.isEmpty() ? "" : image.toPNG().toString("base64"),
    };
  },
  write: ({ text, html, png }) =>
    clipboard.write({
      ...(text ? { text } : {}),
      ...(html ? { html } : {}),
      ...(png ? { image: nativeImage.createFromBuffer(Buffer.from(png, "base64")) } : {}),
    }),
  clear: () => clipboard.clear(),
  empty: () => clipboard.availableFormats().length === 0,
};
