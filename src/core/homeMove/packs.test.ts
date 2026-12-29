import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import {
  FILES_PER_ORDER,
  HOME_ABANDON_ORDER,
  HOME_ARRIVE_ORDER,
  HOME_MOVE_MANIFEST_LINES,
  HOME_MOVE_ORDERS_IN_FLIGHT,
  HOME_PACK_ORDER,
  type HomeMoveOrderChannel,
  type RecordFile,
} from "@shared/homeMove";
import { describe, expect, it, vi } from "vitest";
import {
  destination,
  filesUnder,
  finished,
  move,
  oldHome,
} from "../../../tests/helpers/homeMoveHarness";
import { HOME_ARRIVING_DIR } from "./arriving";
import { PACK_BYTES, packBytes, readLines, readManifest } from "./packs";

// The move's git runs at the test run's own priority (docs/test-cohorts.md, "Budgets").
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Real git, SQLite backups and files crossing between two folders, as homeMove.test.ts.
vi.setConfig({ testTimeout: 10_000 });

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/** A pack order of these files as the old home sends one. */
async function packOf(
  move: string,
  files: { path: string; bytes: Buffer }[],
  listed?: RecordFile[],
) {
  const raw = Buffer.concat(files.map((file) => file.bytes));
  return {
    move,
    files:
      listed ??
      files.map((file) => ({
        path: file.path,
        size: file.bytes.length,
        sha256: sha256(file.bytes),
      })),
    ...(await packBytes(raw)),
  };
}

/** The same seeded sequence on every run, so a failing case names its seed and comes back. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The record-packs part of INF-9988's plan: a record of 1.39 million small
// files took 12.7 hours to reach 88%, one file per round trip.
describe("the record crossing in packs", () => {
  it("sends many small files to an order, each landing whole, with eight orders at most on their way and progress said once per order", async () => {
    const old = oldHome();
    // Evidence files of a crewmate as a record holds them: a thousand of 40 KB, and five thousand short ones.
    const evidence = join(old.userData, "crewmates", "task-1", "evidence");
    mkdirSync(evidence, { recursive: true });
    const written = new Map<string, Buffer>();
    for (let n = 0; n < 1000; n++)
      written.set(`report-${n}.txt`, Buffer.from(`line ${n} of the run's log\n`.repeat(1600)));
    for (let n = 0; n < 5000; n++) written.set(`note-${n}.json`, Buffer.from(`{"n":${n}}\n`));
    for (const [name, bytes] of written) writeFileSync(join(evidence, name), bytes);
    const to = destination();
    const packs: { files: number; bytes: number; deflated: boolean }[] = [];
    let onTheirWay = 0;
    let most = 0;
    let released = false;
    const held: (() => void)[] = [];
    const { outgoing, progress } = move(old, to, {
      ask: async (_id, channel, args) => {
        if (channel === HOME_PACK_ORDER) {
          const [order] = args as [{ files?: RecordFile[]; deflated: boolean }];
          if (order.files)
            packs.push({
              files: order.files.length,
              bytes: order.files.reduce((sum, file) => sum + file.size, 0),
              deflated: order.deflated,
            });
          onTheirWay += 1;
          most = Math.max(most, onTheirWay);
          // The first orders are held on their way until no more would start.
          if (order.files && !released)
            await new Promise<void>((release) => {
              held.push(release);
              if (onTheirWay < HOME_MOVE_ORDERS_IN_FLIGHT) return;
              released = true;
              setTimeout(() => {
                for (const each of held) each();
              }, 50);
            });
        }
        try {
          const answer = await to.incoming.answer(
            channel as HomeMoveOrderChannel,
            JSON.parse(JSON.stringify(args)),
          );
          return JSON.parse(JSON.stringify(answer));
        } finally {
          if (channel === HOME_PACK_ORDER) onTheirWay -= 1;
        }
      },
    });
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    const differing = [...written].filter(
      ([name, bytes]) =>
        !readFileSync(join(to.homeData, "crewmates", "task-1", "evidence", name)).equals(bytes),
    );
    expect(differing.map(([name]) => name)).toEqual([]);
    // 40 MB and 5,000 more files cross in a few dozen orders, never 6,000.
    const recordBytes = [...written.values()].reduce((sum, bytes) => sum + bytes.length, 0);
    const firstPass =
      Math.ceil(recordBytes / PACK_BYTES) + Math.ceil(written.size / FILES_PER_ORDER);
    expect(packs.length).toBeLessThanOrEqual(2 * firstPass + 2);
    for (const pack of packs) {
      expect(pack.files).toBeLessThanOrEqual(FILES_PER_ORDER);
      expect(pack.bytes).toBeLessThanOrEqual(PACK_BYTES);
    }
    expect(packs.some((pack) => pack.files === FILES_PER_ORDER)).toBe(true);
    // Text compresses: each pack of it crossed deflated.
    expect(packs.every((pack) => pack.deflated)).toBe(true);
    expect(most).toBe(HOME_MOVE_ORDERS_IN_FLIGHT);
    const counted = progress.filter((step) => step.done !== undefined);
    expect(counted.length).toBeLessThanOrEqual(packs.length + 2 * 2);
  });

  it("keeps nothing of a pack whose bytes did not arrive whole, and its arrive refuses a file it never kept whole", async () => {
    const to = destination();
    const move = randomUUID();
    const files = join(to.homeData, "work", HOME_ARRIVING_DIR, move, "files");
    const notes = { path: "knowledge/notes.md", bytes: Buffer.from("# Notes\n") };
    const turns = { path: "crewmates/task-1/sessions/one.jsonl", bytes: Buffer.from('{"a":1}\n') };
    const damaged = await packOf(
      move,
      [notes, turns],
      [
        { path: notes.path, size: notes.bytes.length, sha256: sha256(notes.bytes) },
        { path: turns.path, size: turns.bytes.length, sha256: sha256(Buffer.from('{"a":2}\n')) },
      ],
    );
    await expect(to.incoming.answer(HOME_PACK_ORDER, [damaged])).rejects.toThrow(
      `${turns.path} did not arrive whole.`,
    );
    expect(filesUnder(files)).toEqual([]);
    // Bytes that inflate past one order are refused before they are held.
    const swollen = {
      move,
      files: [{ path: notes.path, size: 0, sha256: sha256(Buffer.alloc(0)) }],
      deflated: true,
      data: deflateSync(Buffer.alloc(PACK_BYTES + 1)).toString("base64"),
    };
    await expect(to.incoming.answer(HOME_PACK_ORDER, [swollen])).rejects.toThrow(
      "The move's bytes did not arrive whole.",
    );
    expect(await to.incoming.answer(HOME_PACK_ORDER, [await packOf(move, [notes, turns])])).toEqual(
      {
        kept: 2,
      },
    );
    // The conversation is sent again and cut short at its old length: its bytes
    // on disk changed, so the note kept of it no longer counts.
    const resent = Buffer.from('{"a":9}\n');
    expect(resent.length).toBe(turns.bytes.length);
    await to.incoming.answer(HOME_PACK_ORDER, [
      {
        move,
        piece: { path: turns.path, size: PACK_BYTES + 1, offset: 0 },
        ...(await packBytes(resent)),
      },
    ]);
    const manifest = [
      JSON.stringify({
        version: 1,
        projects: [],
        from: { userData: "/old", homeDir: "/home" },
        name: "MacBook Pro",
      }),
      JSON.stringify({ path: notes.path, size: notes.bytes.length, sha256: sha256(notes.bytes) }),
      JSON.stringify({ path: turns.path, size: turns.bytes.length, sha256: sha256(turns.bytes) }),
    ].join("\n");
    writeFileSync(join(files, HOME_MOVE_MANIFEST_LINES), `${manifest}\n`);
    await expect(
      to.incoming.answer(HOME_ARRIVE_ORDER, [
        { move, homeNumber: 2, manifestSha256: sha256(Buffer.from(`${manifest}\n`)) },
      ]),
    ).rejects.toThrow(`${turns.path} did not arrive whole.`);
    expect(to.started).toEqual([]);
  });

  it("reads back a manifest's lines whole when a character of several bytes falls across a megabyte read, and leaves no file open", () => {
    const folder = destination().homeData;
    const file = join(folder, "lines.jsonl");
    // The first line ends so that the "é" of the second begins one byte before the first megabyte ends.
    const second = '{"path":"knowledge/café.md"}';
    const first = "m".repeat(1024 * 1024 - 1 - 1 - second.indexOf("é"));
    writeFileSync(file, `${first}\n${second}\n`);
    expect(readFileSync(file).indexOf(Buffer.from("é"))).toBe(1024 * 1024 - 1);
    expect([...readLines(file)]).toEqual([first, second]);
    // Reading only a manifest's head closes it, so its folder may go after.
    const lines = join(folder, HOME_MOVE_MANIFEST_LINES);
    const head = {
      version: 1,
      projects: [],
      from: { userData: "/old", homeDir: "/home" },
      name: "MacBook Pro",
    };
    writeFileSync(
      lines,
      `${JSON.stringify(head)}\n${JSON.stringify({ path: "knowledge/café.md", size: 5, sha256: sha256(Buffer.from("café")) })}\n`,
    );
    const open = () => readdirSync("/dev/fd").length;
    const before = open();
    for (let n = 0; n < 5; n++)
      expect(readManifest(lines, join(folder, "absent.json"))?.head.name).toBe("MacBook Pro");
    // An earlier test's database may close as it is collected meanwhile; a leak still adds five.
    expect(open()).toBeLessThanOrEqual(before);
  });

  it("lets the packs on their way end before the destination's folder goes when the move is cancelled during the record copy", async () => {
    const old = oldHome();
    // Forty files of a quarter order each: more packs than may be on their way at once.
    const evidence = join(old.userData, "crewmates", "task-1", "evidence");
    mkdirSync(evidence, { recursive: true });
    for (let n = 0; n < 40; n++)
      writeFileSync(join(evidence, `run-${n}.log`), randomBytes(PACK_BYTES / 4 - 1));
    const to = destination();
    const arriving = join(to.homeData, "work", HOME_ARRIVING_DIR);
    let onTheirWay = 0;
    let cancelled = false;
    let startedAfter = 0;
    let unanswered = 0;
    const abandonedWith: number[] = [];
    const held: (() => void)[] = [];
    let everHeld = 0;
    const releaseRest = () => {
      for (const each of held.splice(0)) each();
    };
    const { outgoing, progress } = move(old, to, {
      ask: async (_id, channel, args) => {
        if (channel === HOME_ABANDON_ORDER) {
          abandonedWith.push(unanswered);
          releaseRest();
        }
        const pack = channel === HOME_PACK_ORDER && !!(args as [{ files?: RecordFile[] }])[0].files;
        if (pack) unanswered += 1;
        if (pack) {
          if (cancelled) startedAfter += 1;
          onTheirWay += 1;
          await new Promise<void>((release) => {
            held.push(release);
            everHeld += 1;
            if (onTheirWay < HOME_MOVE_ORDERS_IN_FLIGHT) return;
            cancelled = true;
            outgoing.cancel();
            // One pack is answered at once, which frees a place; the rest stay on
            // their way a while, or until the destination is told to drop the move.
            held.shift()?.();
            setTimeout(releaseRest, 300);
          });
        }
        try {
          const answer = await to.incoming.answer(
            channel as HomeMoveOrderChannel,
            JSON.parse(JSON.stringify(args)),
          );
          return JSON.parse(JSON.stringify(answer));
        } finally {
          if (pack) unanswered -= 1;
        }
      },
    });
    await outgoing.start("mini");
    expect(await finished(progress)).toMatchObject({ stage: "cancelled" });
    expect(everHeld).toBe(HOME_MOVE_ORDERS_IN_FLIGHT);
    expect(startedAfter).toBe(0);
    // The destination is told to drop the move only once every pack on its way was answered.
    await vi.waitFor(() => expect(abandonedWith.length).toBeGreaterThan(0));
    expect(abandonedWith).toEqual(abandonedWith.map(() => 0));
    await vi.waitFor(() => expect(filesUnder(arriving)).toEqual([]));
    // Nothing lands later either.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(filesUnder(arriving)).toEqual([]);
  });

  // Formal verification, property test: reading back a pack gives exactly the
  // bytes that were packed, and a pack with any byte changed keeps nothing.
  it("keeps exactly the bytes each file of a pack names, and nothing of a pack with any byte changed", async ({
    signal,
    onTestFinished,
  }) => {
    const checking = checkPacks(signal);
    // A timeout stops Vitest waiting, not the receiver. Drain the current pack before scratch cleanup.
    onTestFinished(async () => {
      if (signal.aborted) await Promise.allSettled([checking]);
    });
    await checking;
  });

  async function checkPacks(signal: AbortSignal) {
    const seed = 9988;
    const random = seeded(seed);
    const pick = (n: number) => Math.floor(random() * n);
    const to = destination();
    // A move carries many packs. Keep damaged packs on a separate, always-empty move
    // so each case checks the whole files tree without opening two new SQLite journals.
    const move = randomUUID();
    const other = randomUUID();
    for (let index = 0; index < 150; index++) {
      signal.throwIfAborted();
      const count = 1 + pick(24);
      const files: { path: string; bytes: Buffer }[] = [];
      let total = 0;
      for (let n = 0; n < count; n++) {
        // Empty, one byte, a short line, or up to 200 KB; text that compresses, or bytes that do not.
        const size = [0, 1, 1 + pick(2_000), pick(200_000)][pick(4)] as number;
        if (total + size > PACK_BYTES) break;
        total += size;
        const bytes =
          random() < 0.5
            ? randomBytes(size)
            : Buffer.from(`{"turn":${n},"text":"the footer"}\n`.repeat(1 + size / 16)).subarray(
                0,
                size,
              );
        files.push({
          path: `crewmates/task-${pick(4)}/evidence/${index}-${n}-${pick(1e6)}.bin`,
          bytes,
        });
      }
      expect(await to.incoming.answer(HOME_PACK_ORDER, [await packOf(move, files)])).toEqual({
        kept: files.length,
      });
      const kept = join(to.homeData, "work", HOME_ARRIVING_DIR, move, "files");
      const differing = files.filter(
        (file) => !readFileSync(join(kept, ...file.path.split("/"))).equals(file.bytes),
      );
      expect(
        differing.map((file) => file.path),
        `seed ${seed} case ${index}`,
      ).toEqual([]);
      if (total === 0) continue;
      signal.throwIfAborted();
      const listed = files.map((file) => ({
        path: file.path,
        size: file.bytes.length,
        sha256: sha256(file.bytes),
      }));
      const raw = Buffer.concat(files.map((file) => file.bytes));
      const at = pick(raw.length);
      raw[at] = (raw[at] as number) ^ (1 + pick(255));
      const changed = { move: other, files: listed, ...(await packBytes(raw)) };
      await expect(
        to.incoming.answer(HOME_PACK_ORDER, [changed]),
        `seed ${seed} case ${index} byte ${at}`,
      ).rejects.toThrow("did not arrive whole");
      expect(filesUnder(join(to.homeData, "work", HOME_ARRIVING_DIR, other, "files"))).toEqual([]);
    }
  }
});
