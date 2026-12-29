/**
 * A long session read ahead of the read that needs it (INF-17250): a task's
 * close keeps where its time went inside its own write, and reading its
 * crewmate's sessions whole there held the main thread for as long as they
 * are. The read ahead takes the same lines in a slice at a time.
 */
import { appendFileSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { SessionFollower } from "./sessionReader";

const SLICE = 512 * 1024;
const T0 = Date.parse("2026-12-01T17:00:00.000Z");

type Line = Record<string, unknown>;

const text = (lines: readonly Line[]) =>
  `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`;

const header = (id: string): Line => ({ type: "session", version: 3, id, cwd: "/work/harbour" });

/** A sounding of the harbour, `bytes` long and never plain ASCII, so a slice can cut a character. */
const sounding = (index: number, bytes: number): Line => ({
  type: "message",
  timestamp: new Date(T0 + index * 1000).toISOString(),
  message: {
    role: index % 2 === 0 ? "user" : "assistant",
    content: [{ type: "text", text: `${index} ${"≈".repeat(Math.ceil(bytes / 3))}` }],
  },
});

const soundings = (count: number, bytes: number, from = 0) =>
  Array.from({ length: count }, (_, index) => sounding(from + index, bytes));

function session(name: string, lines: readonly Line[]): string {
  const path = join(scratchDir("infinitary-read-ahead-"), `${name}.jsonl`);
  writeFileSync(path, text([header(name), ...lines]));
  return path;
}

/** What a follower that never read ahead answers for the same file. */
const wholeRead = (path: string) => new SessionFollower(path).read().entries;

/** What a read ahead alone took in: with the file gone, a read has nothing to add. */
async function takenAhead(path: string) {
  const follower = new SessionFollower(path);
  await follower.readAhead();
  renameSync(path, `${path}.away`);
  const { entries } = follower.read();
  renameSync(`${path}.away`, path);
  return entries;
}

describe("a session read ahead of the read that needs it", () => {
  it("leaves the next read what one whole read answers, and nothing more to take in", async () => {
    const path = session("harbour", soundings(200, 12_000));
    expect(await takenAhead(path)).toEqual(wholeRead(path));
    const follower = new SessionFollower(path);
    await follower.readAhead();
    const first = follower.read();
    expect(first.entries).toHaveLength(201);
    expect(first.entries).toEqual(wholeRead(path));
    await follower.readAhead();
    expect(follower.read().generation).toBe(first.generation);
  });

  it("lets other work run between slices", async () => {
    const path = session("harbour", soundings(300, 12_000));
    const follower = new SessionFollower(path);
    let turns = 0;
    let reading = true;
    const turn = () => {
      if (!reading) return;
      turns += 1;
      setImmediate(turn);
    };
    setImmediate(turn);
    await follower.readAhead();
    reading = false;
    // 3.6 MB is over seven slices, each waiting for its own bytes.
    expect(turns).toBeGreaterThanOrEqual(7);
  });

  it("reads a line longer than a slice whole, and leaves a torn last line", async () => {
    const path = session("harbour", [
      sounding(0, 400),
      sounding(1, SLICE * 3),
      ...soundings(3, 400, 2),
    ]);
    appendFileSync(path, '{"type":"message","timestamp":"2026-12-01T18');
    expect(await takenAhead(path)).toEqual(wholeRead(path));
    const follower = new SessionFollower(path);
    await follower.readAhead();
    const torn = follower.read();
    expect(torn.entries).toHaveLength(6);
    expect(torn.entries).toEqual(wholeRead(path));
    appendFileSync(path, ':00:00.000Z","message":{"role":"assistant","content":[]}}\n');
    expect(follower.read().entries).toHaveLength(7);
    expect(follower.read().entries).toEqual(wholeRead(path));
  });

  it("takes no line in twice when a read comes meanwhile", async () => {
    const path = session("harbour", soundings(200, 12_000));
    const follower = new SessionFollower(path);
    const ahead = follower.readAhead();
    for (let index = 0; index < 3; index += 1) {
      await new Promise((resolve) => setImmediate(resolve));
      appendFileSync(path, text([sounding(200 + index, 400)]));
      expect(follower.read().entries).toHaveLength(202 + index);
    }
    await ahead;
    expect(follower.read().entries).toEqual(wholeRead(path));
  });

  it("follows the file that took its place when a read found it meanwhile", async () => {
    const path = session("harbour", soundings(300, 12_000));
    const next = session("next", soundings(4, 400));
    const follower = new SessionFollower(path);
    const ahead = follower.readAhead();
    await new Promise((resolve) => setImmediate(resolve));
    renameSync(next, path);
    expect(follower.read().entries).toHaveLength(5);
    await ahead;
    expect(follower.read().entries).toEqual(wholeRead(path));
  });

  it("leaves a file that is not there to the read", async () => {
    const path = join(scratchDir("infinitary-read-ahead-"), "gone.jsonl");
    const follower = new SessionFollower(path);
    await expect(follower.readAhead()).resolves.toBeUndefined();
    expect(follower.read()).toMatchObject({ entries: [], file: null });
  });
});

/** A deterministic generator (mulberry32), so every run tries the same cases. */
function generator(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

// Formal verification, the read-back rule: a session read ahead and then
// read gives exactly the whole lines its file holds, once each and in order,
// whatever their lengths and whatever is written or read meanwhile. Property
// test, seed 17250: line lengths and the moments between slices are too many
// to run every one. The expected answer is each whole line parsed alone.
describe("a session read ahead gives back what its file holds", () => {
  it("for 300 generated sessions written, read and replaced meanwhile", async () => {
    const dir = scratchDir("infinitary-read-ahead-cases-");
    const letters = ["a", "é", "≈", "🌊", '"', "\\"];
    const wholeLines = (path: string) =>
      readFileSync(path, "utf8")
        .split("\n")
        .slice(0, -1)
        .map((line) => JSON.parse(line) as Line);
    for (let n = 0; n < 300; n += 1) {
      // Its own generator, since how many moments a case has follows its file reads.
      const random = generator(17_250 + n);
      const pick = (most: number) => Math.floor(random() * most);
      let made = 0;
      const line = (): Line => ({
        type: "message",
        id: `${n}-${made++}`,
        message: { role: "user", content: (letters[pick(6)] ?? "a").repeat(pick(120)) },
      });
      const lines = (most: number) => Array.from({ length: pick(most) }, line);
      const path = join(dir, `${n}.jsonl`);
      writeFileSync(path, text([header(`case-${n}`), ...lines(12)]));
      const follower = new SessionFollower(path);
      if (random() < 0.3) follower.read();
      const reads = (when: string) =>
        expect(follower.read().entries, `case ${n} ${when}`).toEqual(wholeLines(path));
      let torn = Buffer.alloc(0);
      let replaced = false;
      const meanwhile = () => {
        const act = pick(5);
        if (act === 0) {
          appendFileSync(path, Buffer.concat([torn, Buffer.from(text([line(), ...lines(4)]))]));
          torn = Buffer.alloc(0);
        } else if (act === 1 && torn.length === 0) {
          const whole = Buffer.from(text([line()]));
          const cut = 1 + pick(whole.length - 1);
          appendFileSync(path, whole.subarray(0, cut));
          torn = whole.subarray(cut);
        } else if (act === 2) {
          appendFileSync(path, torn);
          torn = Buffer.alloc(0);
        } else if (act === 3 && !replaced) {
          replaced = true;
          torn = Buffer.alloc(0);
          writeFileSync(`${path}.next`, text([header(`next-${n}`), ...lines(12)]));
          renameSync(`${path}.next`, path);
        } else if (act === 4) reads("meanwhile");
      };
      let ahead = true;
      const reading = follower.readAhead(1 + pick(200)).finally(() => {
        ahead = false;
      });
      while (ahead) {
        await new Promise((resolve) => setImmediate(resolve));
        if (random() < 0.6) meanwhile();
      }
      await reading;
      reads("after");
    }
  });
});
