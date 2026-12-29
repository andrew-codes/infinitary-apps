import type { Readable, Writable } from "node:stream";
import { text } from "node:stream/consumers";
import { StringDecoder } from "node:string_decoder";
import type { Exec } from "./client.ts";
import { ScriptFailed, type Start, scriptInside } from "./files.ts";
import { EnvironmentError, providerFailed, requireShape } from "./protocol.ts";

/**
 * The orchestrator's end of a worker's journal: a session that outlives its
 * exec stream and the orchestrator itself. The worker appends each message to
 * an outbox inside, whose line numbers are the messages' own, and reads an
 * inbox. Whoever attaches names the last number it saw.
 */

export type JournalFrame = { seq: number; message: Record<string, unknown> };

/** Where the helper is inside, and the worker's journal folder. */
export type JournalPlace = { helper: string; folder: string };

/**
 * Codes no new stream would change: the helper's own for an outbox shorter
 * than what was already seen, and a shell's for a helper that is not there.
 */
const FINAL = [65, 2, 126, 127];

const START = `
mkdir -p -- "$1" && : >>"$1/inbox.ndjson" && : >>"$1/outbox.ndjson" || exit 1
shift
# In a session of its own, so that the end of this exec does not end it.
setsid "$@" </dev/null >/dev/null 2>&1 &
`;

/** Starts a worker that talks through the journal in `folder` and runs on when this exec has ended. */
export async function startWithJournal(
  start: Start,
  folder: string,
  worker: readonly string[],
): Promise<void> {
  await scriptInside(start, START, [folder, ...worker]);
}

export type Attached = {
  /** Every message after the one named, in order. Ends when the stream does, whatever ended it. */
  frames: AsyncIterable<JournalFrame>;
  /** Adds one message to the inbox. One given to a stream that then drops may not arrive. */
  send(message: object): void;
  /** Lets the stream go. The worker runs on. */
  detach(): Promise<void>;
};

/** One stream onto a journal, from the message after `seen`. */
export async function attachJournal(
  start: Start,
  { helper, folder }: JournalPlace,
  seen: number,
): Promise<Attached> {
  const exec = await start(["/bin/sh", helper, folder, String(seen)]);
  const input = exec.child.stdin as Writable;
  // A stream that dropped is told of by its end.
  input.on("error", () => {});
  return {
    frames: framesOf(exec, seen),
    send: (message) => void input.write(`${JSON.stringify(message)}\n`),
    detach: async () => {
      exec.child.kill("SIGTERM");
      await exec.ended;
    },
  };
}

async function* framesOf({ child, ended }: Exec, seen: number): AsyncGenerator<JournalFrame> {
  const said = text(child.stderr as Readable);
  let last = seen;
  for await (const line of wholeLines(child.stdout as Readable)) {
    const frame = JSON.parse(line) as JournalFrame;
    requireShape(frame, "journal.schema.json", "frame");
    if (frame.seq !== last + 1)
      throw providerFailed(`message ${frame.seq} came after ${last}`, false);
    last = frame.seq;
    yield frame;
  }
  const { code, failure } = await ended;
  if (failure && failure.retry !== true) throw new EnvironmentError(failure);
  if (code !== null && FINAL.includes(code)) throw new ScriptFailed(code, await said);
}

/** The lines that arrived with their line break. A stream cut inside a message leaves none of it. */
async function* wholeLines(output: Readable): AsyncGenerator<string> {
  const decoder = new StringDecoder("utf8");
  let held = "";
  for await (const chunk of output) {
    const lines = (held + decoder.write(chunk as Buffer)).split("\n");
    held = lines.pop() ?? "";
    yield* lines;
  }
}

export type JournalSession = {
  /**
   * Every message after `seen`, once and in order, over as many streams as it
   * takes. The caller keeps the number of the last message it has handled,
   * and names it when it starts again.
   */
  frames: AsyncIterable<JournalFrame>;
  /** Adds one message to the inbox over the stream that is open now. */
  send(message: object): void;
  close(): Promise<void>;
};

/**
 * Follows a journal across dropped streams, until it is closed or its
 * environment is gone. `pause` is awaited before each new stream.
 */
export function followJournal(
  start: Start,
  place: JournalPlace,
  seen: number,
  pause: () => Promise<void>,
): JournalSession {
  let open: Attached | undefined;
  let closed = false;
  const unsent: object[] = [];
  async function* frames(): AsyncGenerator<JournalFrame> {
    let last = seen;
    while (!closed) {
      const stream = await attachJournal(start, place, last).catch((error: unknown) => {
        if (error instanceof EnvironmentError && error.failure.retry === true) return undefined;
        throw error;
      });
      if (!stream) {
        await pause();
        continue;
      }
      // A close that came while this stream was opening found none to end.
      if (closed) {
        await stream.detach();
        return;
      }
      open = stream;
      for (const message of unsent.splice(0)) stream.send(message);
      try {
        for await (const frame of stream.frames) {
          last = frame.seq;
          yield frame;
        }
      } finally {
        open = undefined;
        await stream.detach();
      }
      if (!closed) await pause();
    }
  }
  return {
    frames: frames(),
    send: (message) => {
      if (open) open.send(message);
      else unsent.push(message);
    },
    close: async () => {
      closed = true;
      await open?.detach();
    },
  };
}
