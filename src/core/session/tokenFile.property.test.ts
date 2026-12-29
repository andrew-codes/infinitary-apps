import { posix, win32 } from "node:path";
import { describe, expect, it } from "vitest";
import { crewmateResume, crewmateResumeToken } from "../orchestrator/crewSession";
import { conversationOf } from "./tokenFile";

/**
 * Outside issue #1083. The rule, checked across cases with a fixed seed: the
 * session path a computer sends is the one its next open is asked for, and it
 * names the same conversation, whichever system wrote it and whichever reads it.
 */
const SEED = 0x1083;
const CASES = 2_000;

const SYSTEMS = [
  { rules: win32, roots: ["C:\\", "d:\\", "\\\\nas\\share\\", "C:\\Users\\pat\\"] },
  { rules: posix, roots: ["/", "/Users/pat/", "/home/pat/"] },
] as const;
const FOLDERS = ["AppData", "Application Support", "infinitary-dev", "工作", "a.b", "sessions"];
const NAME_PARTS = ["2026-12-12T16-00-00-000Z", "_", "0b5c", "é", " ", ".", "jsonl", "C"];

/** A small seeded generator (mulberry32), so every run tries the same cases. */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

describe("a session path from another computer", () => {
  it("is asked for again unchanged and names its conversation, on every system", () => {
    const next = random(SEED);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
    const some = <T>(items: readonly T[], most: number) =>
      Array.from({ length: Math.floor(next() * (most + 1)) }, () => pick(items));
    for (let n = 0; n < CASES; n++) {
      const { rules, roots } = pick(SYSTEMS);
      const name = `s${some(NAME_PARTS, 5).join("")}`;
      const file = `${pick(roots)}${some(FOLDERS, 6)
        .map((folder) => folder + rules.sep)
        .join("")}${name}.jsonl`;
      expect(crewmateResumeToken(crewmateResume(file, "pi")), file).toBe(file);
      expect(conversationOf(file), file).toBe(name);
    }
  });
});
