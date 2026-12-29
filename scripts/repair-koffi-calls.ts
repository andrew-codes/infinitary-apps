// Repairs koffi's call code for Apple chips in the installed library, so a
// signal that arrives while a call is made cannot change its arguments.
//
// koffi lays a call's arguments out in a block of its own memory, and ten
// short routines (src/koffi/src/abi/arm64_asm.S in its package) load the
// registers from the block's first 152 bytes and make the call with the stack
// pointer at the block's end. As published, they move the stack pointer there
// first and load after. macOS runs a signal's handler on the stack a thread is
// using, and keeps it off only the 128 bytes below the stack pointer, so a
// signal between those instructions overwrites the first three arguments. The
// app takes a signal for every program it started that ends, and a call that
// follows such an argument can end the app.
//
// The repaired order puts the stack pointer just below the block, loads from
// above it, and moves it to the block's end in the last load, so no argument
// still to be read is ever below it. It takes as many instructions as the
// published order, so nothing else in the library moves.
//
// The package is repaired rather than patched because pnpm's patches hold
// text only, and rather than built from its source because that asks every
// install for CMake. koffi 3.5.1 still loads in the published order, so an
// update does not end the need. A library whose call code is not the code
// written here fails the install: read its arm64_asm.S, then bring this file
// up to it, or drop this step once koffi loads before it moves the stack
// pointer.
//
// It runs in the project's own postinstall, and before a build, `pnpm dev` or
// a local package, since pnpm runs no postinstall over an install it finds
// complete.

import { createHash } from "node:crypto";
import { readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** How many call routines koffi's library for Apple chips has: one per kind of result, each with and without the vector registers. */
const ROUTINES = 10;

const ENTER = [
  0xd503245f, // bti c
  0xa9bf7bfd, // stp x29, x30, [sp, #-16]!
  0x910003fd, // mov x29, sp
  0xf900005d, // str x29, [x2]
  0xaa0003e9, // mov x9, x0
];
const VECTORS = [
  0x6d479c26, // ldp d6, d7, [x1, #120]
  0x6d469424, // ldp d4, d5, [x1, #104]
  0x6d458c22, // ldp d2, d3, [x1, #88]
  0x6d448420, // ldp d0, d1, [x1, #72]
];
const CALL_AND_RETURN = [
  0xd63f0120, // blr x9
  0x910003bf, // mov sp, x29
  0xa8c17bfd, // ldp x29, x30, [sp], #16
  0xd65f03c0, // ret
];

/** The instruction that sets the stack pointer, and the loads of x0 to x8. */
type Order = { stack: number; loads: number[] };

const PUBLISHED: Order = {
  stack: 0x9102603f, // add sp, x1, #152
  loads: [
    0xf9402028, // ldr x8, [x1, #64]
    0xa9431c26, // ldp x6, x7, [x1, #48]
    0xa9421424, // ldp x4, x5, [x1, #32]
    0xa9410c22, // ldp x2, x3, [x1, #16]
    0xa9400420, // ldp x0, x1, [x1]
  ],
};
// The block starts 8 bytes past a multiple of 16 and the stack pointer must be
// a multiple of 16, so it rests 8 bytes below the block; the last load drops
// those 8 bytes into xzr.
const REPAIRED: Order = {
  stack: 0xd100203f, // sub sp, x1, #8
  loads: [
    0xa943a027, // ldp x7, x8, [x1, #56]
    0xa9429825, // ldp x5, x6, [x1, #40]
    0xa9419023, // ldp x3, x4, [x1, #24]
    0xa9408821, // ldp x1, x2, [x1, #8]
    0xa8ca03ff, // ldp xzr, x0, [sp], #160
  ],
};

function routine(order: Order, vectors: number[]): Buffer {
  const words = [...ENTER, order.stack, ...vectors, ...order.loads, ...CALL_AND_RETURN];
  const code = Buffer.alloc(words.length * 4);
  words.forEach((word, index) => {
    code.writeUInt32LE(word, index * 4);
  });
  return code;
}

/** koffi's library for Apple chips with its call code repaired; the same bytes when it already is. */
export function repairKoffiCalls(library: Buffer): Buffer {
  const code = Buffer.from(library);
  let found = 0;
  for (const vectors of [[], VECTORS]) {
    const published = routine(PUBLISHED, vectors);
    const repaired = routine(REPAIRED, vectors);
    for (let at = code.indexOf(published); at >= 0; at = code.indexOf(published, at)) {
      repaired.copy(code, at);
    }
    for (let at = code.indexOf(repaired); at >= 0; at = code.indexOf(repaired, at + 1)) found++;
  }
  if (found !== ROUTINES) {
    throw new Error(
      `koffi's library for Apple chips has ${found} of the ${ROUTINES} call routines this repair knows. ` +
        "Its call code changed, so read src/koffi/src/abi/arm64_asm.S in the koffi package and update scripts/repair-koffi-calls.ts, whose first lines say what to look for.",
    );
  }
  return code;
}

/** The library an Apple chip loads for the `koffi` the project in `root` depends on. */
export function koffiAppleLibrary(root: string): string {
  const koffi = createRequire(join(root, "package.json")).resolve("koffi");
  const library = createRequire(koffi).resolve("@koromix/koffi-darwin-arm64/package.json");
  return join(dirname(library), "darwin_arm64", "koffi.node");
}

/**
 * Brings a Mach-O library's embedded signature up to its changed code: macOS
 * loads a page only when it matches the SHA-256 the signature keeps for it.
 * The published library is signed with no identity, so its hashes are the whole
 * signature, and rewriting them needs no codesign and no keychain, which no
 * install may use (docs/local-code-signing.md).
 * Packaging signs the app's own copy again.
 */
function refreshPageHashes(library: Buffer): void {
  const LC_CODE_SIGNATURE = 0x1d;
  const CODE_DIRECTORY = 0xfade0c02;
  let command = 32;
  for (let left = library.readUInt32LE(16); left > 0; left--) {
    if (library.readUInt32LE(command) === LC_CODE_SIGNATURE) break;
    command += library.readUInt32LE(command + 4);
  }
  const signature = library.readUInt32LE(command + 8);
  // The signature's own fields are big-endian: a count of blobs, then each one's kind and place.
  const directory = signature + library.readUInt32BE(signature + 16);
  const sha256 = library[directory + 37] === 2;
  if (library.readUInt32BE(directory) !== CODE_DIRECTORY || !sha256) {
    throw new Error("koffi's library for Apple chips is not signed as scripts/repair-koffi-calls.ts expects.");
  }
  const hashes = directory + library.readUInt32BE(directory + 16);
  const pages = library.readUInt32BE(directory + 28);
  const end = library.readUInt32BE(directory + 32);
  const size = 2 ** (library[directory + 39] as number);
  for (let page = 0; page < pages; page++) {
    const code = library.subarray(page * size, Math.min((page + 1) * size, end));
    createHash("sha256").update(code).digest().copy(library, hashes + page * 32);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const path = koffiAppleLibrary(process.cwd());
  const installed = readFileSync(path);
  const repaired = repairKoffiCalls(installed);
  if (!repaired.equals(installed)) {
    refreshPageHashes(repaired);
    // A new file takes the old one's place: writing into it would change
    // pnpm's own store where the two share one file, and macOS ends a program
    // whose loaded library changes under its signature.
    const next = `${path}.${process.pid}`;
    try {
      writeFileSync(next, repaired, { mode: statSync(path).mode });
      renameSync(next, path);
    } finally {
      rmSync(next, { force: true });
    }
    console.log("Repaired koffi's call code for Apple chips.");
  }
}
