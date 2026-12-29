import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { readCardLibraryPieces } from "@shared/cardLibraryRead";
import { MAX_CARD_PICTURE_BYTES, parseCardLibraryFileName } from "@shared/cardPictures";
import type { PictureSource } from "./frameProtocol";

/**
 * A kept library's bytes by its minted name (docs/card-authoring.md, "Code
 * and binary files by reference"): the first mate's own copy on its
 * computer, or that computer's answer, a piece at a time, in a window on
 * another (docs/view.md).
 */
export async function readCardLibrary(source: PictureSource, name: string): Promise<Uint8Array> {
  const library = parseCardLibraryFileName(name);
  if (!library) throw new Error("that is not the name of a card's library");
  if ("root" in source) {
    return readFile(join(source.root, library.taskId, "cards", library.fileName));
  }
  if (!source.fetchLibrary) throw new Error("this window cannot read a card's library");
  const { fetchLibrary } = source;
  return readCardLibraryPieces((offset, length) => fetchLibrary(library.fileName, offset, length));
}

/**
 * The text of every library a card body runs, by name. Each one's bytes must
 * be the ones its name was minted from, so what the page pins and runs is
 * what the host checked; one that cannot be had, or is not those bytes,
 * fails them all, and the card says it could not be drawn rather than
 * running without its library.
 */
export async function cardLibraryTexts(
  names: readonly string[],
  read: (name: string) => Promise<Uint8Array>,
): Promise<Map<string, string>> {
  const texts = new Map<string, string>();
  let total = 0;
  for (const name of names) {
    const bytes = await read(name);
    total += bytes.byteLength;
    if (total > MAX_CARD_PICTURE_BYTES) throw new Error("this card's libraries are too large");
    const hex = createHash("sha256").update(bytes).digest("hex").slice(0, 32);
    if (hex !== parseCardLibraryFileName(name)?.hex) {
      throw new Error("a card library's kept copy is not the file the card was checked with");
    }
    texts.set(name, new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
  }
  return texts;
}
