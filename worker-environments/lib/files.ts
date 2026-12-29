import type { Readable, Writable } from "node:stream";
import { text } from "node:stream/consumers";
import type { Exec } from "./client.ts";
import { EnvironmentError } from "./protocol.ts";

/**
 * Files inside an environment, read and written with nothing but a driver's
 * exec face and a POSIX shell inside, so they work the same with every driver.
 */

/** Starts one command inside. */
export type Start = (command: readonly string[]) => Promise<Exec>;

/** What a shell ends with when there is no such command. */
export const NO_SUCH_COMMAND = 127;

/** A script that ran and failed, with what it said. */
export class ScriptFailed extends Error {
  readonly code: number | null;

  constructor(code: number | null, said: string) {
    super(said.trim() || `the command inside ended with ${code}`);
    this.name = "ScriptFailed";
    this.code = code;
  }
}

/**
 * Runs `script` inside with `args`, gives it `input`, and hands its output to
 * `read`. A driver's own failure comes first, since a stream it dropped is
 * why everything after it went wrong.
 */
async function runScript<T>(
  start: Start,
  script: string,
  args: readonly string[],
  read: (output: Readable) => Promise<T>,
  input?: Uint8Array | string,
): Promise<T> {
  const { child, ended } = await start(["/bin/sh", "-c", script, "workenv", ...args]);
  const { stdin, stdout, stderr } = child as {
    stdin: Writable;
    stdout: Readable;
    stderr: Readable;
  };
  // A command that ended before it read all of its input is told of by its exit.
  stdin.on("error", () => {});
  stdin.end(input);
  const reading = read(stdout).then(
    (value) => ({ value }),
    (error: unknown) => {
      stdout.resume();
      return { error };
    },
  );
  const [result, said, end] = await Promise.all([reading, text(stderr), ended]);
  if (end.failure) throw new EnvironmentError(end.failure);
  if (end.code !== 0) throw new ScriptFailed(end.code, said);
  if ("error" in result) throw result.error;
  return result.value;
}

/** Runs a script inside that must work, and gives its output. */
export const scriptInside = (
  start: Start,
  script: string,
  args: readonly string[] = [],
  input?: Uint8Array | string,
): Promise<string> => runScript(start, script, args, text, input);

/** Why a path gave no bytes: nothing is there, or it cannot be read as a file. */
export type NoFile = "missing" | "folder" | "unreadable";
const NO_FILE: ReadonlySet<string> = new Set<NoFile>(["missing", "folder", "unreadable"]);

/** Each file's kind and size on a line of its own, then exactly that many bytes. */
const READ = `
copy=$(mktemp) || exit 1
trap 'rm -f "$copy"' EXIT
for path do
  if [ -d "$path" ]; then echo folder
  elif [ ! -e "$path" ]; then echo missing
  # A copy, because a file can grow between its size and its bytes.
  elif cat -- "$path" >"$copy" 2>/dev/null; then
    echo "file $(($(wc -c <"$copy")))"
    cat "$copy" || exit 1
  else echo unreadable
  fi
done
`;

/** A command line has a length limit, and each path is one of its words. */
const PATHS_AT_ONCE = 100;

/**
 * Reads files inside, each whole or not at all: `take` gets a file's bytes as
 * they arrive, or why there are none, one file after another in the order named.
 */
export async function readFilesInside(
  start: Start,
  paths: readonly string[],
  take: (path: string, file: AsyncIterable<Uint8Array> | NoFile) => Promise<void>,
): Promise<void> {
  for (let at = 0; at < paths.length; at += PATHS_AT_ONCE) {
    const some = paths.slice(at, at + PATHS_AT_ONCE);
    await runScript(start, READ, some, async (output) => {
      const bytes = byteReader(output);
      for (const path of some) {
        const said = await bytes.line();
        if (NO_FILE.has(said)) {
          await take(path, said as NoFile);
          continue;
        }
        // What is inside can answer anything, and a size that is no count would never be reached.
        const [, size] = /^file (\d{1,15})$/.exec(said) ?? [];
        if (size === undefined) throw new Error("the answer inside does not read as a file");
        const file = bytes.exactly(Number(size));
        await take(path, file);
        // What a taker left unread still stands before the next file's line.
        for await (const _ of file);
      }
    });
  }
}

/** The bytes of one file inside, or why there are none. */
export async function readFileInside(start: Start, path: string): Promise<Buffer | NoFile> {
  let read: Buffer | NoFile = "missing";
  await readFilesInside(start, [path], async (_, file) => {
    if (typeof file === "string") {
      read = file;
      return;
    }
    const chunks: Uint8Array[] = [];
    for await (const chunk of file) chunks.push(chunk);
    read = Buffer.concat(chunks);
  });
  return read;
}

/** Ends with this when fewer bytes arrived than were sent, as when the stream dropped. */
const CUT_SHORT = 74;

const WRITE = `
copy=$(mktemp) || exit 1
trap 'rm -f "$copy"' EXIT
cat >"$copy" || exit 1
[ "$(($(wc -c <"$copy")))" -eq "$2" ] || { echo "only part of $1 arrived, so it was not written" >&2; exit ${CUT_SHORT}; }
mkdir -p -- "$(dirname -- "$1")" || exit 1
# Into the file that is there, so that it keeps its mode and a link still leads to it.
# That empties it first, so a stream that drops from here on must not end the copy.
trap '' TERM HUP INT PIPE
cat "$copy" >"$1" && cksum <"$1"
`;

/**
 * Writes one file inside, and the folders above it, and gives the mark
 * `listFilesInside` has for it. Bytes that arrive only in part change nothing.
 * Only a kill, a stopped environment or a full disk during the last copy,
 * once every byte is inside, can leave the file cut short.
 */
export async function writeFileInside(
  start: Start,
  path: string,
  content: Uint8Array | string,
): Promise<string> {
  const bytes = typeof content === "string" ? Buffer.from(content) : content;
  return (await runScript(start, WRITE, [path, String(bytes.length)], text, bytes)).trim();
}

/**
 * Every regular file below the folders that exist, with its checksum and
 * size: a time of change counts whole seconds in some images, and two writes
 * can share one. A name that holds a line break is left out.
 */
const LIST = `
for at do
  [ -e "$at" ] || continue
  find "$at" -type f ! -name '*
*' -exec cksum {} + || exit 1
done
`;

/**
 * The files at and below `places` inside, each with a mark that changes when
 * its bytes do. What is inside can answer with any path, so a caller checks
 * each before it touches one of its own.
 */
export async function listFilesInside(
  start: Start,
  places: readonly string[],
): Promise<Map<string, string>> {
  return marksIn(await scriptInside(start, LIST, places));
}

const MARKS = `
for path do
  [ ! -f "$path" ] || cksum -- "$path" || exit 1
done
`;

/** The mark of each of `paths` that is a file inside. */
export async function markFilesInside(
  start: Start,
  paths: readonly string[],
): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (let at = 0; at < paths.length; at += PATHS_AT_ONCE) {
    const some = paths.slice(at, at + PATHS_AT_ONCE);
    const marks = marksIn(await scriptInside(start, MARKS, some));
    for (const path of some) {
      const mark = marks.get(path);
      if (mark) found.set(path, mark);
    }
  }
  return found;
}

function marksIn(listed: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const line of listed.split("\n")) {
    const [, mark, path] = /^(\d+ \d+) (.+)$/.exec(line) ?? [];
    if (mark && path) found.set(path, mark);
  }
  return found;
}

/** Reads a stream as lines and counted bytes in turn. */
function byteReader(input: Readable) {
  const chunks = input[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
  let held: Buffer = Buffer.alloc(0);
  const more = async () => {
    const { value, done } = await chunks.next();
    if (done) throw new Error("the stream ended inside a file");
    return value;
  };
  return {
    async line(): Promise<string> {
      let end = held.indexOf(10);
      while (end < 0) {
        held = Buffer.concat([held, await more()]);
        end = held.indexOf(10);
      }
      const line = held.subarray(0, end).toString();
      held = held.subarray(end + 1);
      return line;
    },
    /** The next `size` bytes. Reading it again goes on where the last reader stopped. */
    exactly(size: number): AsyncIterable<Uint8Array> {
      let left = size;
      const next = async (): Promise<IteratorResult<Uint8Array>> => {
        if (left === 0) return { done: true, value: undefined };
        if (held.length === 0) held = await more();
        const value = held.subarray(0, left);
        held = held.subarray(value.length);
        left -= value.length;
        return { done: false, value };
      };
      return { [Symbol.asyncIterator]: () => ({ next }) };
    },
  };
}
