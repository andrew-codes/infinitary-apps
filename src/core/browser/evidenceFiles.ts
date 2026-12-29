import { createHash } from "node:crypto";
import { chmodSync, closeSync, mkdirSync, openSync, rmSync } from "node:fs";
import { access, chmod, open, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { type Said, said } from "@shared/i18n/said";
import { cutText } from "@shared/textCut";
import type { HostDownloadOffer, HostDownloadOutcome } from "../host";
import { HELD_DOWNLOADS_DIR } from "../paths";
import { quoted, siteOf } from "./browserRecord";
import { copyRecordOf, DOWNLOADS_DIR, readKeysHidden, UNREAD_COPY } from "./downloadKeys";
import { clip, type PageNotices } from "./pageNotices";

/**
 * The files a task's browser writes into its task's evidence folder
 * (docs/task-browser.md, "A download" and "What a crewmate reads"): a page's
 * downloads under `downloads/`, and the pictures its crewmate takes. Each
 * is kept for the owner only, never over another file.
 */

/** Where a download came from, as the crewmate reads it: a blob's own site, or the page itself. */
function downloadSiteOf(url: string): string {
  if (url.startsWith("blob:")) return siteOf(url.slice("blob:".length));
  if (url.startsWith("data:")) return "the page itself";
  return siteOf(url);
}

/**
 * A downloaded file's name: the site's own, as a single name in the folder
 * (no folder parts, no control characters, not hidden), or `download`.
 */
function downloadFileName(suggested: string): string {
  const name = basename(suggested.replace(/\\/g, "/"))
    // biome-ignore lint/suspicious/noControlCharactersInRegex: a site's name may carry them; the file's never does
    .replace(/[\u0000-\u001f\u007f/:]/g, "_")
    .replace(/^[.\s]+/, "")
    .trim();
  return cutText(name, 200) || "download";
}

/** Makes an empty file at `path`, the owner's alone, unless something is there already. */
function claim(path: string): boolean {
  try {
    closeSync(openSync(path, "wx", 0o600));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    return false;
  }
}

/** Why a file could not be removed, or nothing once it is gone. */
function removeFailure(path: string): string | undefined {
  try {
    rmSync(path, { force: true });
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/**
 * Claims the first free name in `dir`, and in `held` when the file is read
 * for keys first: a kept original stays though its copy may be gone, and a
 * later file by that name would write over the captain's only one.
 */
function reserveDownload(dir: string, held: string | undefined, name: string): string {
  const ext = extname(name);
  const stem = ext ? name.slice(0, -ext.length) : name;
  for (let n = 1; n < 10_000; n += 1) {
    const free = n === 1 ? name : `${stem}-${n}${ext}`;
    if (held && !claim(join(held, free))) continue;
    if (claim(join(dir, free))) return join(dir, free);
    if (held) removeFailure(join(held, free));
  }
  throw new Error("the downloads folder has no free name left");
}

function bytesWords(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * A page started a download (docs/task-browser.md, "A download"): it is
 * saved in the task's evidence folder under `downloads/`, by the name the
 * site gave or the first free one beside it, never over another file, and
 * the crewmate's next answer (`notices`) and the task's timeline (`saved`)
 * say where. A file may hold whatever the site put in it, so it is kept for
 * the owner only. `ended` runs once it finished or failed.
 *
 * With `signedIn`, the file is written where the crewmate is never told of
 * and read for keys first ("A key in a download").
 */
export function saveDownload(
  evidenceDir: string,
  offer: HostDownloadOffer,
  signedIn: boolean,
  notices: PageNotices,
  told: { saved: (line: Said) => void; ended: () => void },
): SavedDownload | undefined {
  const site = downloadSiteOf(offer.url);
  const dir = join(evidenceDir, DOWNLOADS_DIR);
  const heldDir = join(evidenceDir, HELD_DOWNLOADS_DIR);
  let path: string;
  try {
    for (const folder of signedIn ? [dir, heldDir] : [dir]) mkdirSync(folder, { recursive: true });
    path = reserveDownload(dir, signedIn ? heldDir : undefined, downloadFileName(offer.name));
  } catch {
    notices.keepDownload(
      `${quoted(clip(offer.name))} from ${site} was not saved: the evidence folder could not take it.`,
    );
    return undefined;
  }
  notices.downloading.set(path, offer.name);
  notices.downloaded = true;
  const held = join(heldDir, basename(path));
  const from = signedIn ? held : path;
  const finished = (words: string): void => {
    notices.downloading.delete(path);
    notices.keepDownload(words);
    told.saved(said("recordNoteHostBrowserDownloaded", { file: basename(path), site }));
    told.ended();
  };
  const unfinished = (why: string): void => {
    notices.downloading.delete(path);
    // i18n-exempt: served only to the crewmate's model
    let kept = "nothing was kept";
    for (const partial of new Set([from, path])) {
      const failure = removeFailure(partial);
      if (failure === undefined) continue;
      console.warn(`[task-browser] could not remove an unfinished download: ${failure}`);
      // i18n-exempt: served only to the crewmate's model
      if (partial === path) kept = `its partial file could not be removed and is still at ${path}`;
    }
    // i18n-exempt: served only to the crewmate's model
    notices.keepDownload(`${quoted(clip(offer.name))} from ${site} ${why}; ${kept}.`);
    told.ended();
  };
  return {
    path: from,
    done: (outcome) => {
      if (outcome.state !== "completed") {
        // i18n-exempt: served only to the crewmate's model
        unfinished(`did not finish downloading (${outcome.state})`);
        return Promise.resolve(undefined);
      }
      const words = `${path} (${bytesWords(outcome.bytes)}, from ${site})`;
      if (!signedIn) {
        try {
          chmodSync(path, 0o600);
        } catch {
          // A file the host could not finish is not there to keep private.
        }
        finished(words);
        return Promise.resolve(path);
      }
      const settled = handOver(held, path).then(
        (hidden) => {
          finished(hidden ? `${words}. ${KEY_IN_DOWNLOAD_WORDS}` : words);
          return hidden ? held : path;
        },
        (error: unknown) => {
          console.warn(
            `[task-browser] could not read a download for keys: ${error instanceof Error ? error.message : String(error)}`,
          );
          // Never over a file that already moved there whole.
          return access(held)
            .then(() => writeFile(path, UNREAD_COPY))
            .catch(() => undefined)
            .then(() => {
              finished(`${words}. ${UNREAD_DOWNLOAD_WORDS}`);
              return held;
            });
        },
      );
      notices.reading(settled);
      return settled;
    },
  };
}

/** Where the host saves a download, and where the whole file is once it ended: nothing when none was kept. */
export type SavedDownload = {
  path: string;
  done: (outcome: HostDownloadOutcome) => Promise<string | undefined>;
};

/** What the crewmate reads beside a download whose keys it was not given. */
// i18n-exempt: served only to the crewmate's model
export const KEY_IN_DOWNLOAD_WORDS =
  "It holds a key, or words shaped like one, so this is a copy where each reads [key hidden]. The whole file is kept for the captain: name this path in your card's files, unchanged, and they save the whole file. If the task needs the key itself, ask the captain on a card to put it where it goes.";

/** What the crewmate reads beside a download the app could not read for keys. */
// i18n-exempt: served only to the crewmate's model
export const UNREAD_DOWNLOAD_WORDS =
  "It could not be read for keys, so this file holds none of it. The whole file is kept for the captain: name this path in your card's files, unchanged, and they save the whole file.";

/**
 * Hands a downloaded file to the crewmate at `path`: the file itself when no
 * key was found in it, and otherwise a copy with each key hidden, the whole
 * file staying at `held`. Answers whether a key was hidden.
 */
async function handOver(held: string, path: string): Promise<boolean> {
  await chmod(held, 0o600);
  // Two full stops: a download's name starts with none, and its copy's record with one.
  const copy = join(dirname(held), `..${basename(held)}`);
  const hash = createHash("sha256");
  try {
    const handle = await open(copy, "w", 0o600);
    let hidden: boolean;
    try {
      hidden = await readKeysHidden(held, async (text) => {
        hash.update(text);
        await handle.writeFile(text);
      });
    } finally {
      await handle.close();
    }
    if (hidden) await writeFile(copyRecordOf(held), hash.digest("hex"), { mode: 0o600 });
    await rename(hidden ? copy : held, path);
    return hidden;
  } finally {
    // The file is in place by now, so what is left over must not fail it.
    await rm(copy, { force: true }).catch((error: unknown) =>
      console.warn(
        `[task-browser] could not remove a download's working copy: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
  }
}

export function captureFileName(name: string | undefined): string | undefined {
  if (name === undefined) return undefined;
  const base = name
    .trim()
    .toLowerCase()
    .replace(/\.png$/, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return base ? `${base}.png` : undefined;
}

export async function writePicture(
  dir: string,
  name: string | undefined,
  png: Uint8Array,
): Promise<string> {
  if (name) {
    const path = join(dir, name);
    await writeFile(path, png);
    return path;
  }
  for (let n = 1; n < 10_000; n += 1) {
    const path = join(dir, `page-${n}.png`);
    try {
      await writeFile(path, png, { flag: "wx" });
      return path;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  throw new Error("the evidence folder has no free picture name left");
}
