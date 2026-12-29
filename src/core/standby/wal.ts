import { closeSync, openSync, readSync } from "node:fs";

/**
 * Reading a database's write-ahead log as plain bytes (docs/devices.md,
 * "Keeping a copy on another computer"): each committed change of a
 * database the app writes in WAL mode is a run of frames, each frame one
 * whole page with its number, the last one saying how many pages the
 * database holds once the change is committed. The home reads the frames
 * written since it last read, up to the last commit, and sends those pages;
 * a copy that writes them at their place is the database as of that commit.
 *
 * The log is opened only as a file. SQLite takes no lock on it (its locks
 * are on the database file and its shared memory), so closing the handle
 * here drops nothing SQLite holds; the database file itself is never opened
 * this way in a process that holds it.
 *
 * The format is SQLite's own (https://www.sqlite.org/fileformat2.html,
 * "Write-Ahead Log File Format").
 */

const HEADER_BYTES = 32;
const FRAME_HEADER_BYTES = 24;
const MAGIC_LITTLE = 0x377f0682;
const MAGIC_BIG = 0x377f0683;

/**
 * The most one piece of the log holds. SQLite starts a log over in its old
 * file, whose length stays that of the longest it was, so a file of a
 * gigabyte can hold a few frames worth reading: the pieces end at the first
 * frame that is not the log's own.
 */
const PIECE_BYTES = 256 * 1024;

/** Where a reading of one log stopped: the next read starts there. */
export type WalPlace = {
  salt1: number;
  salt2: number;
  pageSize: number;
  /** The byte just after the last committed frame read. */
  offset: number;
  /** The running checksum at `offset`. */
  sum: [number, number];
  /** Whether the checksum reads its words big-endian. */
  bigEndian: boolean;
};

export type WalReading =
  | {
      kind: "frames";
      place: WalPlace;
      /** Each page written by a commit since the place, its latest image only, in page order; empty for a reading that asked only for the end. */
      pages: Map<number, Buffer>;
      /** How many pages those commits wrote, each counted once. */
      written: number;
      /** The database's size in pages after the last commit read; 0 when no commit was read. */
      dbPages: number;
    }
  /** The log began again (its salts changed), or it is gone: frames since the place may be lost. */
  | { kind: "restarted"; place: WalPlace | null }
  /** There is no log, and none was read before. */
  | { kind: "none" };

export function walChecksum(
  data: Buffer,
  sum: [number, number],
  bigEndian: boolean,
): [number, number] {
  let s0 = sum[0];
  let s1 = sum[1];
  for (let at = 0; at + 8 <= data.length; at += 8) {
    const x0 = bigEndian ? data.readUInt32BE(at) : data.readUInt32LE(at);
    const x1 = bigEndian ? data.readUInt32BE(at + 4) : data.readUInt32LE(at + 4);
    s0 = (s0 + x0 + s1) >>> 0;
    s1 = (s1 + x1 + s0) >>> 0;
  }
  return [s0, s1];
}

function headerPlace(header: Buffer): WalPlace | null {
  if (header.length < HEADER_BYTES) return null;
  const magic = header.readUInt32BE(0);
  if (magic !== MAGIC_LITTLE && magic !== MAGIC_BIG) return null;
  const bigEndian = magic === MAGIC_BIG;
  const pageSize = header.readUInt32BE(8);
  if (pageSize < 512 || pageSize > 65536 || (pageSize & (pageSize - 1)) !== 0) return null;
  const sum = walChecksum(header.subarray(0, 24), [0, 0], bigEndian);
  if (sum[0] !== header.readUInt32BE(24) || sum[1] !== header.readUInt32BE(28)) return null;
  return {
    salt1: header.readUInt32BE(16),
    salt2: header.readUInt32BE(20),
    pageSize,
    offset: HEADER_BYTES,
    sum,
    bigEndian,
  };
}

/** Fills `into` from `offset` on, and answers the part the file had bytes for. */
function readAt(fd: number, offset: number, into: Buffer): Buffer {
  let done = 0;
  while (done < into.length) {
    const read = readSync(fd, into, done, into.length - done, offset + done);
    if (read === 0) break;
    done += read;
  }
  return into.subarray(0, done);
}

/** The bytes from `offset` to the file's end, cut into whole frames; each is good until the next is asked for. */
function* framesFrom(fd: number, offset: number, frameBytes: number): Generator<Buffer> {
  const piece = Buffer.allocUnsafe(Math.floor(PIECE_BYTES / frameBytes) * frameBytes);
  for (let from = offset; ; from += piece.length) {
    const read = readAt(fd, from, piece);
    for (let at = 0; at + frameBytes <= read.length; at += frameBytes)
      yield read.subarray(at, at + frameBytes);
    if (read.length < piece.length) return;
  }
}

/** A copy in memory of its own: one from Node's shared pool would keep a whole pool block for each page held. */
function ownCopy(data: Buffer): Buffer {
  const copy = Buffer.allocUnsafeSlow(data.length);
  data.copy(copy);
  return copy;
}

const NO_IMAGE = Buffer.alloc(0);

/**
 * Reads the log at `walPath` from `place`: every frame up to the last valid
 * commit, checked against its salts and running checksum. With no place it
 * reads from the log's first frame. It reads no more than a piece past the
 * first frame that fails. `want` is "end" for a reader after the place alone:
 * no page's image is then held, however many the log has.
 */
export function readWal(
  walPath: string,
  place: WalPlace | null,
  want: "pages" | "end" = "pages",
): WalReading {
  let fd: number;
  try {
    fd = openSync(walPath, "r");
  } catch {
    return place ? { kind: "restarted", place: null } : { kind: "none" };
  }
  try {
    const header = headerPlace(readAt(fd, 0, Buffer.allocUnsafe(HEADER_BYTES)));
    if (!header) return place ? { kind: "restarted", place: null } : { kind: "none" };
    if (place && (header.salt1 !== place.salt1 || header.salt2 !== place.salt2))
      return { kind: "restarted", place: header };
    const from = place ?? header;
    const frameBytes = FRAME_HEADER_BYTES + from.pageSize;
    const pending = new Map<number, Buffer>();
    const pages = new Map<number, Buffer>();
    let sum = from.sum;
    let offset = from.offset;
    let committed = { offset, sum };
    let dbPages = 0;
    for (const frame of framesFrom(fd, from.offset, frameBytes)) {
      if (frame.readUInt32BE(8) !== from.salt1 || frame.readUInt32BE(12) !== from.salt2) break;
      const image = frame.subarray(FRAME_HEADER_BYTES);
      sum = walChecksum(frame.subarray(0, 8), sum, from.bigEndian);
      sum = walChecksum(image, sum, from.bigEndian);
      if (sum[0] !== frame.readUInt32BE(16) || sum[1] !== frame.readUInt32BE(20)) break;
      const pgno = frame.readUInt32BE(0);
      if (pgno === 0) break;
      offset += frameBytes;
      pending.set(pgno, want === "pages" ? ownCopy(image) : NO_IMAGE);
      const commitPages = frame.readUInt32BE(4);
      if (commitPages > 0) {
        for (const [number, data] of pending) pages.set(number, data);
        pending.clear();
        dbPages = commitPages;
        committed = { offset, sum };
      }
    }
    return {
      kind: "frames",
      place: { ...from, ...committed },
      pages: want === "pages" ? new Map([...pages].sort(([a], [b]) => a - b)) : new Map(),
      written: pages.size,
      dbPages,
    };
  } finally {
    closeSync(fd);
  }
}
