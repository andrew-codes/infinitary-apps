import {
  closeSync,
  fstatSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  writeFileSync,
} from "node:fs";
import { type FileHandle, open } from "node:fs/promises";
import { dirname } from "node:path";
import { appendLogThread, eachLine, type LineSpot, type Outline } from "./appendLogThread";
import { AwayFile } from "./awayFile";

export type { LineSpot, Outline };

const NEWLINE = Buffer.from("\n");

/**
 * One append-only JSON-lines file that a quit or crash may cut mid-line:
 * the one writer of the home's ledger for a conversation on another
 * computer (`PlacedLedger`) and of that computer's own orders
 * (`PlacedTasks`). That computer's outbox is only read through it: its
 * own thread writes it (`OutboxWriter`).
 *
 * - A line is one JSON value; a line that does not parse is one a stop cut
 *   short, and is read as absent.
 * - An append after a cut line starts on a fresh line, so the new line is
 *   never glued onto the cut one and lost with it at the next read.
 * - An append is synced to disk before it returns, or before the promise
 *   `appendAway` returns resolves, so a line its writer reads as kept
 *   is one a power loss keeps too.
 * - Each line read or appended says where it sits (`LineSpot`), so its
 *   reader can read it again by itself (`lineAt`) instead of keeping it.
 */
export class AppendLog extends AwayFile {
  /** This log's own last append ended its line, so only a file another run left can end cut. */
  private ended = false;

  /** Each whole line that `parse` accepts, oldest first; a missing file holds none. */
  read<T>(parse: (value: unknown) => T | undefined): T[] {
    const values: T[] = [];
    this.scan(parse, (value) => {
      values.push(value);
    });
    return values;
  }

  /**
   * Hands `visit` each whole line that `parse` accepts with where it sits,
   * oldest first; a missing file holds none. The file is read as bytes, which
   * sit outside the script heap and go with this read, and each line is
   * decoded only while it is parsed. Only a missing file reads as empty: an
   * unreadable one throws, since read as empty it would answer as if nothing
   * were kept and append to lines never read.
   */
  scan<T>(
    parse: (value: unknown) => T | undefined,
    visit: (value: T, spot: LineSpot) => void,
  ): void {
    let bytes: Buffer;
    try {
      bytes = readFileSync(this.file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    eachLine(bytes, (line, at, length) => {
      let value: T | undefined;
      try {
        value = parse(line);
      } catch {
        return;
      }
      if (value !== undefined) visit(value, { at, bytes: length });
    });
  }

  /**
   * Each whole line with where it sits, oldest first, read and parsed on the
   * log thread (`AppendLogThread`), not the calling one: an object line
   * leaves out the keys `omit` names unless it holds the key `whole`. A
   * missing file holds none; an unreadable one rejects, as `scan` throws.
   */
  outlines(omit: readonly string[], whole: string): Promise<Outline[]> {
    return appendLogThread().outlines(this.file, omit, whole);
  }

  /** Appends each value as its own line, synced before it returns. */
  append(values: readonly unknown[]): void {
    if (values.length === 0) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const fd = openSync(this.file, "a+", this.mode);
    try {
      const fresh = !this.ended && endsCut(fd, fstatSync(fd).size) ? "\n" : "";
      this.ended = false;
      writeFileSync(fd, `${fresh}${values.map((value) => `${JSON.stringify(value)}\n`).join("")}`);
      this.ended = true;
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  }

  /**
   * Appends each value as its own line off the main thread, in the order
   * asked, and resolves with where each one sits once they are synced to
   * disk. A second append writes without waiting for the first one's sync.
   * The write waits off the main thread as the sync does: on macOS a sync
   * flushes the drive's own cache (libuv's `F_FULLFSYNC`), and a write that
   * makes a file longer waits for any sync under way on that disk, another
   * program's included.
   */
  async appendAway(values: readonly unknown[]): Promise<LineSpot[]> {
    if (values.length === 0) return [];
    const lines = values.map((value) => Buffer.from(`${JSON.stringify(value)}\n`));
    const { handle, spots } = await this.inTurn(() => this.writeAway(lines));
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
    return spots;
  }

  private async writeAway(
    lines: readonly Buffer[],
  ): Promise<{ handle: FileHandle; spots: LineSpot[] }> {
    const handle = await this.openAway("a+");
    try {
      const { size } = await handle.stat();
      const cut = !this.ended && (await endsCutAway(handle, size));
      const spots: LineSpot[] = [];
      let at = size + (cut ? NEWLINE.length : 0);
      for (const line of lines) {
        spots.push({ at, bytes: line.length - NEWLINE.length });
        at += line.length;
      }
      // A write that fails, as on a full disk, can leave part of a line.
      this.ended = false;
      await handle.appendFile(Buffer.concat(cut ? [NEWLINE, ...lines] : lines));
      this.ended = true;
      return { handle, spots };
    } catch (error) {
      await handle.close();
      throw error;
    }
  }
}

/**
 * The value of the one line at `spot` in `file`, read by itself off the main
 * thread; undefined when the file is gone, ends before it, or the bytes there
 * are not one whole JSON value, as when the file was written again since the
 * spot was read. A file that cannot be read rejects.
 */
export async function lineAt(file: string, spot: LineSpot): Promise<unknown> {
  let handle: FileHandle;
  try {
    handle = await open(file, "r");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  try {
    const line = Buffer.alloc(spot.bytes);
    const { bytesRead } = await handle.read(line, 0, spot.bytes, spot.at);
    if (bytesRead < spot.bytes) return undefined;
    return parsedLine(line, (value) => value);
  } finally {
    await handle.close();
  }
}

function parsedLine<T>(line: Buffer, parse: (value: unknown) => T | undefined): T | undefined {
  try {
    return parse(JSON.parse(line.toString("utf8")));
  } catch {
    return undefined;
  }
}

/** Whether the file's last byte ends a line short of its newline: a stop cut it. */
function endsCut(fd: number, size: number): boolean {
  if (size === 0) return false;
  const last = Buffer.alloc(1);
  readSync(fd, last, 0, 1, size - 1);
  return last[0] !== NEWLINE[0];
}

/** `endsCut` off the main thread. */
async function endsCutAway(handle: FileHandle, size: number): Promise<boolean> {
  if (size === 0) return false;
  const { buffer } = await handle.read(Buffer.alloc(1), 0, 1, size - 1);
  return buffer[0] !== NEWLINE[0];
}
