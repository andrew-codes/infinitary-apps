import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { fenced } from "@shared/outsideData";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ClearedFiles, type DueKind, dueRule, PIECE_BYTES, rewrite } from "./outsideDataFiles";

/**
 * A pass over words from outside reads a saved file a piece at a time, and a
 * visit tried again skips the files it already found clear (INF-17642: "The
 * clean-up must still remove exactly the same words"; docs/task-retention.md,
 * "Words from outside"). Three rules, each checked on every case up to its
 * bound, on real files:
 *
 * 1. Wherever a read of a file ends, a pass replaces every due passage and
 *    leaves every other byte as it was. A last line with no newline is read
 *    only once nothing writes the file any more.
 *    Bound: the files below, with every read cut at each length from one
 *    byte to the whole file.
 * 2. A visit tried again finds something due in a file whenever the file
 *    holds a passage that is due by then, and reads no other file but one
 *    written since a visit last read it.
 *    Bound: two files, and every sequence of up to five events that ends
 *    in a visit tried again, among: a passage is written to either, another
 *    line is written to the first, an hour passes, the captain deletes
 *    everything read so far, and the visit is tried.
 * 3. Wherever reading a file fails, the visit says so, finds nothing in that
 *    file and never takes it for clear, so the next one reads it again.
 *    Bound: a conversation and a spilled output, read 16 bytes at a time,
 *    with each of those reads failing in turn.
 */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const READ = Date.UTC(2026, 8, 20, 16, 5);
const RECENT = READ + 20 * DAY;
const NOTE = "[Google content deleted]";
const LEGACY = [{ label: "google-data", names: ["google"] }];
/** Google's words read by `until`, as `SavedOutsideData` asks for them. */
const kinds = (until: number): DueKind[] => [{ label: "google-data", until, note: NOTE }];

const words = "Ça va, Ada? 請求書 2214 🧾 is attached.\n\nLena";
const fence = (at: number) => ({ label: "google-data", value: "6b1f0c9e2a4d7385", at });
const whole = fenced(words, fence(READ));

afterEach(() => vi.restoreAllMocks());

/** Every read of an open file, which gives at most `most()` bytes, as a disk may. */
async function watchReads(most: () => number = () => Number.POSITIVE_INFINITY) {
  // Node exports the class of an open file as a type alone.
  const handle = await open(import.meta.filename);
  const opened = Object.getPrototypeOf(handle) as {
    read: (into: Buffer, offset: number, length: number, position: number) => unknown;
  };
  await handle.close();
  const { read } = opened;
  return vi.spyOn(opened, "read").mockImplementation(function (
    this: unknown,
    into,
    offset,
    length,
    position,
  ) {
    return read.call(this, into, offset, Math.min(length, most()), position);
  });
}

/** A Pi session's line: a shell call, or the result of one. */
const call = (id: string, command: string) =>
  JSON.stringify({
    type: "message",
    timestamp: new Date(READ).toISOString(),
    message: {
      role: "assistant",
      content: [{ type: "toolCall", id, name: "bash", arguments: { command } }],
    },
  });
const result = (id: string, text: string, at = READ) =>
  JSON.stringify({
    type: "message",
    timestamp: new Date(at).toISOString(),
    message: { role: "toolResult", toolCallId: id, content: [{ type: "text", text }] },
  });

describe("reading a saved file in pieces", () => {
  // Each line beside what it reads once the words read by READ are gone.
  const lines: [saved: string, after: string][] = [
    // Read before the fence existed: the call that fetched it names its result.
    [
      call("c1", "infinitary-integrations-axi call Google read_message"),
      call("c1", "infinitary-integrations-axi call Google read_message"),
    ],
    ["", ""],
    [result("c0", `if [[ -f 請求書.pdf ]]; then`), result("c0", `if [[ -f 請求書.pdf ]]; then`)],
    [result("c1", words), result("c1", NOTE)],
    [result("c2", `exit 0\n${whole}`), result("c2", `exit 0\n${NOTE}`)],
    [
      result("c3", `${fenced("é", fence(READ))} ${fenced("ü", fence(RECENT))}`),
      result("c3", `${NOTE} ${fenced("ü", fence(RECENT))}`),
    ],
  ];
  // The client is still writing its last line.
  const unended = result("c4", fenced("é", fence(READ))).slice(0, -20);
  const cases = [
    {
      name: "a conversation",
      file: "2026-09-20T16-05-00-000Z_01a09ddd.jsonl",
      saved: `${lines.map(([saved]) => saved).join("\n")}\n${unended}`,
      after: `${lines.map(([, after]) => after).join("\n")}\n${unended}`,
    },
    {
      name: "a conversation nothing writes any more",
      file: "2026-09-20T16-05-00-000Z_01a09ddd.jsonl",
      saved: `${lines.map(([saved]) => saved).join("\n")}\n${unended}`,
      after: `${lines.map(([, after]) => after).join("\n")}\n${unended.slice(0, unended.indexOf("[["))}${NOTE}`,
      noWriter: true,
    },
    {
      name: "a spilled output",
      file: "toolu_01.txt",
      saved: `exit 0\n${whole}\n${fenced("ü", fence(RECENT))} 🧾`,
      after: `exit 0\n${NOTE}\n${fenced("ü", fence(RECENT))} 🧾`,
    },
  ];

  it.each(cases)(
    "replaces what is due and nothing else, wherever a read of $name ends",
    async ({ file: name, saved, after, noWriter }) => {
      const file = join(scratchDir("fm-pieces-"), name);
      const size = Buffer.byteLength(saved);
      let length = 1;
      await watchReads(() => length);
      for (; length <= size; length += 1) {
        writeFileSync(file, saved);
        await rewrite(file, { ...dueRule(kinds(READ)), noWriter }, LEGACY);
        expect(readFileSync(file, "utf8"), `reads of ${length} bytes`).toBe(after);
      }
    },
    60_000,
  );

  it("replaces what is due in and after a line longer than a piece", async () => {
    const file = join(scratchDir("fm-pieces-"), "2026-09-20T16-05-00-000Z_01a09ddd.jsonl");
    const log = "請求書 2214 filed 🧾 ".repeat(Math.ceil((2.5 * PIECE_BYTES) / 28));
    const long = result("c0", log);
    expect(Buffer.byteLength(long)).toBeGreaterThan(2 * PIECE_BYTES);
    const saved = [long, result("c2", whole), result("c3", `${log}${whole}`), long, ""];
    writeFileSync(file, saved.join("\n"));
    expect(await rewrite(file, dueRule(kinds(READ)), LEGACY)).toBe(2);
    const after = [long, result("c2", NOTE), result("c3", `${log}${NOTE}`), long, ""];
    expect(readFileSync(file, "utf8") === after.join("\n")).toBe(true);
  });
});

describe("trying a visit again", () => {
  const EVENTS = ["words to a", "words to b", "a line to a", "an hour", "a delete", "try"] as const;
  /** Every sequence that ends in a visit tried again; what comes after a visit no visit follows is unread. */
  const sequences = [1, 2, 3, 4]
    .flatMap((length) => everyOrder(length))
    .filter((events) => events.includes("try"))
    .map((events) => [...events, "try" as const]);
  function everyOrder(length: number): (typeof EVENTS)[number][][] {
    if (length === 0) return [[]];
    return everyOrder(length - 1).flatMap((head) => EVENTS.map((event) => [...head, event]));
  }

  it("finds every file that holds a passage due by then, and reads no file it need not, after every sequence of events", async () => {
    const dir = scratchDir("fm-again-");
    const reads = await watchReads();
    for (const [sequence, events] of sequences.entries()) {
      const files = ["a", "b"].map((name) => join(dir, `${sequence}-${name}.jsonl`));
      /** When each file's passages were read, kept by the test. */
      const read: number[][] = [[READ], [READ + HOUR]];
      /** Whether each file was read with nothing due in it, and not written since. */
      const clear = [false, false];
      let now = READ + 30 * DAY - 1;
      let deleted = Number.NEGATIVE_INFINITY;
      const write = (index: number, line: string) => {
        appendFileSync(files[index] ?? "", `${line}\n`);
        clear[index] = false;
      };
      for (const [index, [at = 0]] of read.entries())
        write(index, result("c0", fenced("Invoice 2214", fence(at))));
      const cleared = new ClearedFiles();
      for (const event of events) {
        if (event === "words to a" || event === "words to b") {
          const index = event === "words to a" ? 0 : 1;
          write(index, result("c1", fenced("Invoice 2215", fence(now))));
          read[index]?.push(now);
        } else if (event === "a line to a") write(0, result("c2", "Filed"));
        else if (event === "an hour") now += HOUR;
        else if (event === "a delete") deleted = now;
        else {
          const until = Math.max(now - 30 * DAY, deleted);
          reads.mockClear();
          const { due: found } = await cleared.dueIn(
            files,
            { kinds: kinds(until), legacy: LEGACY },
            0,
          );
          const begun = reads.mock.calls.filter(([, , , position]) => position === 0);
          const due = read.map((times) => times.some((at) => at <= until));
          expect(
            { found: found.map(({ file }) => file), read: begun.length },
            events.join(", "),
          ).toEqual({
            found: files.filter((_, index) => due[index]),
            read: files.filter((_, index) => due[index] || !clear[index]).length,
          });
          for (const index of files.keys()) clear[index] = !due[index];
        }
        // A tick of the app's clock, so words written after a delete are newer than it.
        now += 1;
      }
    }
    expect(sequences).toHaveLength(6 + 36 + 216 + 1296 - (5 + 25 + 125 + 625));
  }, 60_000);

  it.each([
    { name: "a conversation", file: "a.jsonl", saved: `${result("c0", whole)}\n` },
    { name: "a spilled output", file: "a.txt", saved: `exit 0\n${whole}\n` },
  ])(
    "reads $name again after a read of it failed, wherever that was, and not the clear one beside it",
    async ({ file: name, saved }) => {
      const dir = scratchDir("fm-failed-");
      const [failing, clear] = [name, "clear.jsonl"].map((file) => join(dir, file)) as [
        string,
        string,
      ];
      writeFileSync(clear, `${result("c1", "Filed")}\n`);
      writeFileSync(failing, saved);
      const reads = await watchReads(() => 16);
      const read = reads.getMockImplementation();
      const asked = { kinds: kinds(READ), legacy: LEGACY };
      const begun = () => reads.mock.calls.filter(([, , , position]) => position === 0).length;
      let failures = 0;
      for (;;) {
        const cleared = new ClearedFiles();
        await cleared.dueIn([clear], asked, 0);
        let left = failures;
        let failed = false;
        reads.mockImplementation(function (this: unknown, ...args) {
          failed ||= left === 0;
          left -= 1;
          return failed
            ? Promise.reject(new Error("EIO: i/o error, read"))
            : read?.apply(this, args);
        });
        const first = await cleared.dueIn([failing, clear], asked, 0);
        reads.mockImplementation(read ?? (() => undefined));
        if (!failed) break;
        failures += 1;
        expect(first, `read ${failures} failed`).toEqual({
          due: [],
          unread: ["EIO: i/o error, read"],
          named: [],
        });

        reads.mockClear();
        const again = await cleared.dueIn([failing, clear], asked, 0);
        expect(again.due.map(({ file }) => file)).toEqual([failing]);
        expect(again.unread).toEqual([]);
        expect(begun()).toBe(1);
      }
      expect(failures).toBeGreaterThan(1);
    },
    60_000,
  );

  it("reads a clear conversation again once nothing writes it any more, for a last line that was cut", async () => {
    const file = join(scratchDir("fm-cut-"), "a.jsonl");
    const line = result("c0", whole);
    writeFileSync(file, `${result("c1", "Filed")}\n${line.slice(0, line.indexOf("Lena"))}`);
    const cleared = new ClearedFiles();
    const asked = { kinds: kinds(READ), legacy: LEGACY };
    expect((await cleared.dueIn([file], asked, 0)).due).toEqual([]);
    const { due } = await cleared.dueIn([file], { ...asked, noWriter: true }, 0);
    expect(due.map((found) => found.file)).toEqual([file]);
  });
});
