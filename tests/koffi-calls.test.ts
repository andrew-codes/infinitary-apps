import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { koffiAppleLibrary, repairKoffiCalls } from "../scripts/repair-koffi-calls.ts";

/**
 * INF-19738, from the crashes INF-19728 traced: on a Mac with an Apple chip, a
 * signal that arrived while koffi was making a system call overwrote the
 * call's first three arguments, and the app crashed twice in one evening.
 *
 * The rule: whatever signals arrive while koffi makes a call, the called
 * function gets every argument as the caller gave it. This steps through each
 * of the library's own call routines, instruction by instruction, with a
 * signal before every one: what a handler may overwrite stays overwritten, so
 * one pass covers a signal at any of them and at any several.
 */

const LIBRARY = koffiAppleLibrary(join(__dirname, ".."));

/** macOS keeps a signal's handler off this many bytes below the stack pointer on an Apple chip (Apple's ARM64 calling convention, "the red zone"). */
const KEPT_BELOW_STACK = 128n;

/** How a call routine begins, and nothing else in the library does: it saves the caller's frame, then hands koffi the stack pointer it had. */
const ENTRY = Buffer.from("5f2403d5fd7bbfa9fd0300915d0000f9", "hex");

const X_NAMES = ["x0", "x1", "x2", "x3", "x4", "x5", "x6", "x7", "x8"];
const D_NAMES = ["d0", "d1", "d2", "d3", "d4", "d5", "d6", "d7"];

/** koffi lays a call out as x0 to x8, d0 to d7 and 16 unused bytes, then the arguments passed on the stack. */
const BLOCK = 0x20_0008n;
const STACK_ARGUMENTS = BLOCK + 152n;
const FUNCTION = 0x4000n;
const LOST = -1n;

const xArgument = (index: number) => 0x1000n + BigInt(index);
const dArgument = (index: number) => 0x2000n + BigInt(index);

/** The words of each call routine, from its entry to the call it makes. */
function routines(library: Buffer): number[][] {
  const found: number[][] = [];
  for (let at = library.indexOf(ENTRY); at >= 0; at = library.indexOf(ENTRY, at + 1)) {
    const words: number[] = [];
    do words.push(library.readUInt32LE(at + words.length * 4));
    while (!isCall(words.at(-1) as number) && words.length < 64);
    found.push(words);
  }
  return found;
}

const isCall = (word: number) => (word & 0xfffffc1f) >>> 0 === 0xd63f0000;

/** What the called function gets when a signal arrives before every instruction of a routine: each wrong argument's name. */
function wrongArguments(words: number[]): { wrong: string[]; vectors: boolean } {
  // Register 31 is the stack pointer as an address and the zero register as a value.
  const x = Array.from({ length: 31 }, () => 0n);
  const d = Array.from({ length: 32 }, () => 0n);
  // The caller's own stack, below the block, so a handler that runs there reaches none of it.
  let sp = 0x10_0000n;
  let vectors = false;
  const memory = new Map<bigint, bigint>();
  X_NAMES.forEach((_, index) => {
    memory.set(BLOCK + BigInt(index * 8), xArgument(index));
  });
  D_NAMES.forEach((_, index) => {
    memory.set(BLOCK + BigInt(72 + index * 8), dArgument(index));
  });
  x[0] = FUNCTION;
  x[1] = BLOCK;
  x[2] = 0x30_0000n;

  const address = (register: number) => (register === 31 ? sp : (x[register] as bigint));
  const setAddress = (register: number, value: bigint) => {
    if (register === 31) sp = value;
    else x[register] = value;
  };

  for (const word of words) {
    for (const at of memory.keys()) if (at < sp - KEPT_BELOW_STACK) memory.set(at, LOST);

    const target = word & 31;
    const base = (word >>> 5) & 31;
    const second = (word >>> 10) & 31;
    const load = (at: bigint, register: number, vector: boolean) => {
      const value = memory.get(at) ?? LOST;
      if (vector) d[register] = value;
      else if (register !== 31) x[register] = value;
    };

    if (isCall(word)) {
      const wrong = [
        ...X_NAMES.filter((_, index) => x[index] !== xArgument(index)),
        ...(vectors ? D_NAMES.filter((_, index) => d[index] !== dArgument(index)) : []),
        ...(sp === STACK_ARGUMENTS ? [] : ["stack arguments"]),
        ...(x[base] === FUNCTION ? [] : ["function"]),
      ];
      return { wrong, vectors };
    }
    if (word === 0xd503245f) continue; // bti c
    if ((word & 0xffc00000) >>> 0 === 0x91000000) {
      setAddress(target, address(base) + BigInt((word >>> 10) & 0xfff)); // add, and mov to or from sp
    } else if ((word & 0xffc00000) >>> 0 === 0xd1000000) {
      setAddress(target, address(base) - BigInt((word >>> 10) & 0xfff)); // sub
    } else if ((word & 0xffe0ffe0) >>> 0 === 0xaa0003e0) {
      x[target] = x[(word >>> 16) & 31] as bigint; // mov between registers
    } else if ((word & 0xffc00000) >>> 0 === 0xf9400000) {
      load(address(base) + BigInt((word >>> 10) & 0xfff) * 8n, target, false); // ldr
    } else if ((word & 0xffc00000) >>> 0 === 0xf9000000) {
      memory.set(address(base) + BigInt((word >>> 10) & 0xfff) * 8n, x[target] as bigint); // str
    } else if ([0xa8000000, 0x6c000000].includes((word & 0xfe000000) >>> 0)) {
      // stp and ldp, of x or d registers
      const vector = (word & 0x04000000) !== 0;
      const mode = (word >>> 23) & 3; // 1 moves the base after, 2 leaves it, 3 moves it before
      const offset = BigInt.asIntN(7, BigInt((word >>> 15) & 127)) * 8n;
      const from = address(base) + (mode === 1 ? 0n : offset);
      const moved = address(base) + offset;
      if (word & 0x00400000) {
        load(from, target, vector);
        load(from + 8n, second, vector);
        vectors ||= vector;
      } else {
        memory.set(from, x[target] as bigint);
        memory.set(from + 8n, x[second] as bigint);
      }
      if (mode !== 2) setAddress(base, moved);
    } else {
      throw new Error(`This check cannot read the instruction 0x${word.toString(16)}.`);
    }
  }
  throw new Error("A call routine makes no call.");
}

/** koffi 3.2.1's published routine that hands over x0 to x8 alone, and the one that hands over d0 to d7 too, as the library holds them. */
const PUBLISHED = {
  plain:
    "5f2403d5fd7bbfa9fd0300915d0000f9e90300aa3f600291282040f9261c43a9241442a9220c41a9200440a920013fd6bf030091fd7bc1a8c0035fd6",
  vectors:
    "5f2403d5fd7bbfa9fd0300915d0000f9e90300aa3f600291269c476d2494466d228c456d2084446d282040f9261c43a9241442a9220c41a9200440a920013fd6bf030091fd7bc1a8c0035fd6",
};
const publishedLibrary = Buffer.from(
  PUBLISHED.plain.repeat(5) + PUBLISHED.vectors.repeat(5),
  "hex",
);

describe("koffi's calls on an Apple chip", () => {
  it("get every argument as given, whenever signals arrive, in the installed library", () => {
    const calls = routines(readFileSync(LIBRARY)).map(wrongArguments);
    expect(calls.filter(({ vectors }) => vectors)).toHaveLength(5);
    expect(calls.filter(({ vectors }) => !vectors)).toHaveLength(5);
    expect(
      calls.map(({ wrong }) => wrong),
      "The installed koffi is as published. Run: node scripts/repair-koffi-calls.ts",
    ).toEqual(calls.map(() => []));
  });

  it("lose the first three arguments as published, and none once repaired", () => {
    const lost = (library: Buffer) => routines(library).map((words) => wrongArguments(words).wrong);
    expect(lost(publishedLibrary)).toEqual(Array.from({ length: 10 }, () => ["x0", "x1", "x2"]));
    expect(lost(repairKoffiCalls(publishedLibrary))).toEqual(Array.from({ length: 10 }, () => []));
  });

  it("stop the install when a koffi update changes the code that makes them", () => {
    const changed = Buffer.from(publishedLibrary);
    changed.writeUInt32LE(0xd503201f, 20);
    expect(() => repairKoffiCalls(changed)).toThrow("9 of the 10 call routines");
  });
});
