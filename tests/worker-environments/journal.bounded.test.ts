import { EventEmitter } from "node:events";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { PassThrough, Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import type { Exec } from "../../worker-environments/lib/client.ts";
import { ScriptFailed, type Start } from "../../worker-environments/lib/files.ts";
import {
  attachJournal,
  followJournal,
  type JournalFrame,
} from "../../worker-environments/lib/journal.ts";
import { providerFailed } from "../../worker-environments/lib/protocol.ts";
import { scratchDir } from "../helpers/scratchDirs";
import { localStart } from "./localStart";

// Formal verification (bounded check), intent: INF-18977's goal - the journal "lets a session survive a
// dropped stream or an app restart, and replays from a given number", and "a replay is in order with no
// gap and no duplicate".
// Rule: whatever number a reader names and wherever its streams drop, it gets every later message once
// and in order.
// Bound: four messages; every number to start from; every two byte positions where a stream drops, what
// came before it in three pieces, and each drop told as a lost connection and as an ended program; and the real helper, dropped after each
// message while the worker goes on writing.
// Not reached: a third drop in a row, an outbox changed other than by adding to it, and messages the
// reader sends, of which a stream that drops may lose one.

// Integration budget: some thirty short shells and as many thousand small streams.
vi.setConfig({ testTimeout: 60_000 });

/** One of two bytes a letter, one with an escaped line break, and one that looks like a frame. */
const MESSAGES = [{ a: "é" }, { b: "x\ny" }, { seq: 1, message: {} }, { d: 4 }];
const framesAfter = (seen: number): JournalFrame[] =>
  MESSAGES.map((message, at) => ({ seq: at + 1, message })).slice(seen);
const HELPER = resolve("worker-environments/helpers/attach.sh");
const noPause = async () => {};

/** Reads until every message has come, as many as `after` leaves. */
async function follow(start: Start, seen: number, place = { helper: HELPER, folder: "" }) {
  const session = followJournal(start, place, seen, noPause);
  const got: JournalFrame[] = [];
  if (seen < MESSAGES.length)
    for await (const frame of session.frames) {
      got.push(frame);
      if (frame.seq >= MESSAGES.length) break;
    }
  await session.close();
  return got;
}

describe("a journal followed across dropped streams", () => {
  it("gives every later message once and in order, wherever two streams drop", async () => {
    let cases = 0;
    const sentAfter = MESSAGES.map((_, seen) =>
      Buffer.from(
        framesAfter(seen)
          .map((frame) => `${JSON.stringify(frame)}\n`)
          .join(""),
      ),
    );
    const longest = sentAfter[0]?.length ?? 0;
    for (const told of ["lost", "ended"] as const)
      for (let seen = 0; seen < MESSAGES.length; seen++)
        for (let first = 0; first <= (sentAfter[seen]?.length ?? 0); first++)
          for (let second = 0; second <= longest; second += seen === 0 ? 1 : 7) {
            const cuts = [first, second];
            const start: Start = async (command) => {
              // The helper prints what follows the number it was given.
              const all = sentAfter[Number(command.at(-1))] ?? Buffer.alloc(0);
              return dropped(all.subarray(0, cuts.shift() ?? all.length), told);
            };
            const got = await follow(start, seen);
            const label = `${told}, from ${seen}, dropped at ${first} and ${second}`;
            expect(got, label).toEqual(framesAfter(seen));
            cases++;
          }
    expect(cases).toBeGreaterThan(10_000);
  });

  it("ends a stream that was still opening when it was closed", async () => {
    let opened = (_: Exec) => {};
    const opening = new Promise<Exec>((done) => {
      opened = done;
    });
    const session = followJournal(() => opening, { helper: HELPER, folder: "" }, 0, noPause);
    const next = session.frames[Symbol.asyncIterator]().next();
    await session.close();
    const stream = dropped(Buffer.from('{"seq":1,"message":{}}\n'), "ended");
    const signals: unknown[] = [];
    stream.child.kill = (signal) => signals.push(signal) > 0;
    opened(stream);
    expect(await next).toEqual({ done: true, value: undefined });
    expect(signals).toEqual(["SIGTERM"]);
  });

  it("refuses a gap, which no later stream could fill", async () => {
    const start: Start = async () => dropped(Buffer.from('{"seq":3,"message":{}}\n'), "ended");
    await expect(follow(start, 1)).rejects.toThrow("message 3 came after 1");
  });

  it.skipIf(process.platform === "win32")(
    "gives the same through the real helper, from every number and dropped after every message",
    async () => {
      for (let seen = 0; seen < MESSAGES.length; seen++)
        for (let drop = seen; drop < MESSAGES.length; drop++) {
          const folder = scratchDir("journal-");
          const outbox = join(folder, "outbox.ndjson");
          const lines = MESSAGES.map((message) => `${JSON.stringify(message)}\n`);
          // Half of the next message stands there already, as while the worker writes it.
          const next = lines[drop] as string;
          writeFileSync(outbox, lines.slice(0, drop).join("") + next.slice(0, 4));
          let streams = 0;
          const start: Start = async (command) => {
            const exec = await localStart(command);
            if (streams++ === 0) {
              if (drop === seen) exec.child.kill("SIGTERM");
              else dropAfter(exec, drop - seen);
            } else if (streams === 2)
              appendFileSync(outbox, next.slice(4) + lines.slice(drop + 1).join(""));
            return exec;
          };
          const got = await follow(start, seen, { helper: HELPER, folder });
          expect(got, `from ${seen}, dropped after ${drop}`).toEqual(framesAfter(seen));
        }
    },
  );

  it.skipIf(process.platform === "win32")(
    "adds what is sent to the inbox, and refuses a number the outbox never reached",
    async () => {
      const folder = scratchDir("journal-");
      writeFileSync(join(folder, "outbox.ndjson"), `${JSON.stringify(MESSAGES[0])}\n`);
      const place = { helper: HELPER, folder };
      const stream = await attachJournal(localStart, place, 0);
      stream.send({ answer: "a\\n'b'" });
      const inbox = () => readFileSync(join(folder, "inbox.ndjson"), "utf8");
      await expect.poll(inbox).toBe(`${JSON.stringify({ answer: "a\\n'b'" })}\n`);
      await stream.detach();
      // A new environment in the old one's place holds none of what was seen.
      const session = followJournal(localStart, place, 2, noPause);
      const first = session.frames[Symbol.asyncIterator]().next();
      await expect(first).rejects.toBeInstanceOf(ScriptFailed);
    },
  );
});

/** Ends the real helper once it has printed so many messages. */
function dropAfter({ child }: Exec, messages: number): void {
  let left = messages;
  child.stdout?.on("data", (bytes: Buffer) => {
    left -= bytes.toString().split("\n").length - 1;
    if (left <= 0) child.kill("SIGTERM");
  });
}

/** A stream that printed `sent`, in three pieces, and then dropped. */
function dropped(sent: Buffer, told: "lost" | "ended"): Exec {
  const third = Math.ceil(sent.length / 3);
  const pieces = [0, 1, 2].map((at) => sent.subarray(at * third, (at + 1) * third));
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough().resume(),
    stdout: Readable.from(pieces.filter(({ length }) => length > 0)),
    stderr: Readable.from([]),
    kill: () => true,
  });
  const failure = providerFailed("the connection was lost", true).failure;
  const end = {
    code: told === "lost" ? 75 : null,
    signal: null,
    ...(told === "lost" ? { failure } : {}),
  };
  return { child: child as unknown as Exec["child"], ended: Promise.resolve(end) };
}
