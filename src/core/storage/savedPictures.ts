import { closeSync, openSync, readSync } from "node:fs";

/**
 * A saved session's pictures, left in its file (docs/architecture.md, "Pictures in an open
 * conversation"). A picture is megabytes of base64, and a conversation holds every one it ever
 * made or read, so once a session file holds an entry, each of its pictures' `data` becomes a
 * property that reads those bytes back from the file whenever something asks for them. The
 * entry stays the same object and still serializes to the line that was saved.
 *
 * No imports beyond Node's own: the session reader loads this file, and offline scripts load
 * that one through Node's type stripping.
 */

type JsonRecord = Record<string, unknown>;

/**
 * Marks a picture whose `data` is read from its file, by a name that says which bytes: two
 * pictures of one name are the same picture. The patched Pi packages read the same registered
 * symbol to pass a picture along unread (`patches/@earendil-works__pi-ai@1.10.0.patch`,
 * `patches/@earendil-works__pi-coding-agent@1.10.0.patch`).
 */
export const SAVED_PICTURE = Symbol.for("infinitary.savedPicture");

/** Base64 shorter than this stays in memory: it costs less than reading it back. */
const LEFT_IN_FILE_MIN = 16 * 1024;

/** How much of each end of a picture is kept, to know its bytes again. */
const ENDS = 64;

const QUOTE = 0x22;

type Place = { file: string; offset: number; length: number; head: string; tail: string };

/**
 * Leaves the pictures of `entry`, which `file` holds as `line` from byte `offset` on, in that
 * file. One whose bytes are not on the line as they are in memory (an escape inside them) stays
 * in memory.
 */
export function leavePicturesInFile(
  entry: unknown,
  file: string,
  line: string | Buffer,
  offset: number,
): void {
  if (line.length < LEFT_IN_FILE_MIN) return;
  const pictures = picturesIn(entry);
  if (pictures.length === 0) return;
  const bytes = typeof line === "string" ? Buffer.from(line) : line;
  let from = 0;
  for (const picture of pictures) {
    const data = picture.data as string;
    // Another field of the line may hold the same picture first, as the Claude client's do.
    const next = placeOf(bytes, data, from);
    const at = next < 0 ? placeOf(bytes, data, 0) : next;
    if (at < 0) continue;
    from = at + data.length;
    readFromFile(picture, {
      file,
      offset: offset + at,
      length: data.length,
      head: ownCopy(data.slice(0, ENDS)),
      tail: ownCopy(data.slice(-ENDS)),
    });
  }
}

/** `leavePicturesInFile` as Pi's session manager calls it (`onSavedEntry`). */
export function leaveSavedEntry(saved: {
  entry: unknown;
  file: string;
  line: string | Buffer;
  offset: number;
}): void {
  leavePicturesInFile(saved.entry, saved.file, saved.line, saved.offset);
}

/** Whether a part holds a picture, without reading one left in its file. */
export function holdsPicture(part: JsonRecord): boolean {
  return SAVED_PICTURE in part || (typeof part.data === "string" && part.data !== "");
}

/** `to` with the picture `from` holds, still in its file when it was left there. */
export function withPictureOf<T extends JsonRecord>(from: JsonRecord | undefined, to: T): T {
  const read = from && SAVED_PICTURE in from && Object.getOwnPropertyDescriptor(from, "data");
  if (!read) return Object.assign(to, { data: from?.data ?? "" });
  Object.defineProperty(to, "data", read);
  return Object.defineProperty(to, SAVED_PICTURE, { value: from[SAVED_PICTURE as never] });
}

/** Every picture in `value` still in memory, in the order its JSON names them: Pi's own parts, and the Claude client's sources. */
function picturesIn(value: unknown): JsonRecord[] {
  if (!value || typeof value !== "object") return [];
  if (Array.isArray(value)) return value.flatMap(picturesIn);
  const record = value as JsonRecord;
  if (record.type === "image" || record.type === "base64") {
    if (SAVED_PICTURE in record) return [];
    if (typeof record.data === "string")
      return record.data.length >= LEFT_IN_FILE_MIN ? [record] : [];
  }
  return Object.values(record).flatMap(picturesIn);
}

/** Where `data` stands as a whole JSON string on `line`, from byte `from` on; -1 when it does not. */
function placeOf(line: Buffer, data: string, from: number): number {
  const opening = `"${data.slice(0, ENDS)}`;
  for (let at = line.indexOf(opening, from, "latin1"); at >= 0; ) {
    const start = at + 1;
    const end = start + data.length;
    if (line[end] === QUOTE && line.toString("latin1", start, end) === data) return start;
    at = line.indexOf(opening, start, "latin1");
  }
  return -1;
}

/** V8 cuts a slice as a view that keeps the whole string it came from alive. */
function ownCopy(text: string): string {
  return Buffer.from(text, "latin1").toString("latin1");
}

function readFromFile(picture: JsonRecord, place: Place): void {
  Object.defineProperty(picture, "data", {
    configurable: true,
    enumerable: true,
    get: () => readPlace(place),
  });
  Object.defineProperty(picture, SAVED_PICTURE, {
    configurable: true,
    value: `${place.file}#${place.offset}+${place.length}`,
  });
}

/** The bytes at `place`; throws when the file no longer holds that picture there. */
function readPlace({ file, offset, length, head, tail }: Place): string {
  // With the quotes on either side, so a file written again never answers another string's bytes.
  const bytes = bytesBetween(file, offset - 1, offset + length + 1);
  const data = bytes.toString("latin1", 1, length + 1);
  if (
    bytes[0] !== QUOTE ||
    bytes[length + 1] !== QUOTE ||
    !data.startsWith(head) ||
    !data.endsWith(tail)
  )
    throw new Error("A picture saved in this conversation is no longer where it was saved.");
  return data;
}

/** The file's bytes between `from` and `to`; none when it cannot be read. */
export function bytesBetween(path: string, from: number, to: number): Buffer {
  let fd: number;
  try {
    fd = openSync(path, "r");
  } catch {
    return Buffer.alloc(0);
  }
  try {
    const buffer = Buffer.alloc(to - from);
    return buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, from));
  } catch {
    return Buffer.alloc(0);
  } finally {
    closeSync(fd);
  }
}
