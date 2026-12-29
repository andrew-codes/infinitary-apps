import { CARD_MEDIA_PIECE_BYTES, MAX_CARD_LIBRARY_BYTES } from "./cardPictures";

/** One piece of a kept library or binary file, and the whole file's size. */
export type CardLibraryPiece = { size: number; data: Uint8Array };

/** A piece as `inf:cards:library` answers it. */
export function decodedPiece(answer: { size: number; data: string }): CardLibraryPiece {
  return { size: answer.size, data: Uint8Array.from(atob(answer.data), (c) => c.charCodeAt(0)) };
}

/**
 * A kept library's or binary file's bytes, asked for a piece at a time
 * (docs/card-authoring.md, "Code and binary files by reference"). A file no
 * card could have kept, or one that ends early, is refused.
 */
export async function readCardLibraryPieces(
  piece: (offset: number, length: number) => Promise<CardLibraryPiece>,
): Promise<Uint8Array<ArrayBuffer>> {
  let whole: Uint8Array<ArrayBuffer> | undefined;
  let read = 0;
  while (whole === undefined || read < whole.byteLength) {
    const { size, data } = await piece(read, CARD_MEDIA_PIECE_BYTES);
    if (size > MAX_CARD_LIBRARY_BYTES) throw new Error("That card library is too large.");
    whole ??= new Uint8Array(size);
    if (size !== whole.byteLength || data.byteLength === 0 || read + data.byteLength > size) {
      throw new Error("That card library's copy is not whole.");
    }
    whole.set(data, read);
    read += data.byteLength;
  }
  return whole;
}
