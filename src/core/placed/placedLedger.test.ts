import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { type FileHandle, open } from "node:fs/promises";
import { join } from "node:path";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { fenced } from "@shared/outsideData";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { dueRule, rewrite } from "../integrations/outsideDataFiles";
import { appPathsFor, crewmatePlacedDir } from "../paths";
import { AppendLog } from "../storage/appendLog";
import { type CallLine, PlacedLedger } from "./placedLedger";
import { PlacedRequests, type RequestsReach } from "./placedRequests";
import { loadPlaced, type Placed, type PlacedHome } from "./placedState";

setFlagsFromString("--expose-gc");
const collect = runInNewContext("gc") as () => void;

/**
 * Each sync to disk a keep or a begin asks for, held while `held` is set
 * until the check runs it, so the check chooses the order the syncs finish in
 * rather than the thread pool; the sync itself is the real one. `asked` hears
 * each one held, and what runs one resolves once its file is closed. `none`
 * leaves the disk's part out, for a check of many orders.
 */
const syncs = vi.hoisted(() => ({
  held: false,
  none: false,
  waiting: [] as (() => Promise<void>)[],
  asked: () => {},
}));
vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  const open = (async (...args: Parameters<typeof real.open>) => {
    const handle = await real.open(...args);
    const sync = handle.sync.bind(handle);
    const close = handle.close.bind(handle);
    const run = async () => {
      if (!syncs.none) await sync();
    };
    handle.sync = () => {
      if (!syncs.held) return run();
      return new Promise<void>((done, fail) => {
        syncs.waiting.push(() => {
          const closed = new Promise<void>((resolve) => {
            handle.close = () => close().then(resolve);
          });
          void run().then(done, fail);
          return closed;
        });
        syncs.asked();
      });
    };
    return handle;
  }) as typeof real.open;
  return { ...real, default: { ...real, open }, open };
});

/** Each file read whole on the calling thread, which the log thread's reads are not. */
const wholeReads = vi.hoisted(() => [] as string[]);
vi.mock("node:fs", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs")>();
  const readFileSync = ((...args: Parameters<typeof real.readFileSync>) => {
    wholeReads.push(String(args[0]));
    return real.readFileSync(...args);
  }) as typeof real.readFileSync;
  return { ...real, default: { ...real, readFileSync }, readFileSync };
});

/** Runs `ask`, resolving once the sync it asks for is held. */
async function heldSync<T>(ask: () => T): Promise<{ asked: T; finish: () => Promise<void> }> {
  const held = new Promise<void>((resolve) => {
    syncs.asked = resolve;
  });
  const asked = ask();
  await held;
  const [finish, ...others] = syncs.waiting.splice(0);
  if (!finish || others.length > 0) throw new Error("Not one sync was asked for.");
  return { asked, finish };
}

/** Every order of up to `most` steps: one of `asks`, or finishing any one of the syncs `holds` asks left held. */
function orders<Ask extends string>(
  most: number,
  asks: readonly Ask[],
  holds: (ask: Ask) => boolean,
): (Ask | number)[][] {
  const all: (Ask | number)[][] = [];
  const grow = (order: (Ask | number)[], held: number) => {
    if (order.length > 0) all.push(order);
    if (order.length === most) return;
    for (const ask of asks) grow([...order, ask], held + (holds(ask) ? 1 : 0));
    for (let index = 0; index < held; index++) grow([...order, index], held - 1);
  };
  grow([], 0);
  return all;
}

/**
 * The answers the home keeps for a task on a computer that runs work
 * (`calls.jsonl`): only a missing file holds none. One that cannot be read
 * fails whatever reads it, rather than reading as no answer yet (INF-6032).
 */

const answered: CallLine = {
  callId: "progress-kept",
  channel: "inf:work:progress",
  after: 3,
  answer: { ok: true },
};
const refused: CallLine = {
  callId: answered.callId,
  channel: answered.channel,
  after: 4,
  error: "Refused.",
};

/** A folder listing's answer, the size of a long one a crewmate's command reads. */
function listing(callId: string, after = 1): CallLine {
  return {
    callId,
    channel: "inf:work:files",
    after,
    answer: { entries: `${callId} `.repeat(16 * 1024) },
  };
}

/**
 * Keeps a listing's answer, answering only a weak hold on the line kept. Kept
 * out of the test's own function, so no variable of that function's scope
 * reaches the line.
 */
async function keepWeakly(ledger: PlacedLedger, callId: string): Promise<WeakRef<CallLine>> {
  const line = listing(callId);
  await ledger.keep(line);
  return new WeakRef(line);
}

/** The ledger's answer to a callback asked again, answering only a weak hold on it. */
async function answerWeakly(ledger: PlacedLedger, callId: string): Promise<WeakRef<CallLine>> {
  return new WeakRef(await (ledger.answered(callId) as Promise<CallLine>));
}

const READ_AT = Date.UTC(2026, 11, 20, 9, 30);
const GONE = "[Google content deleted]";
/** The captain's delete of Google's words, asked an hour after they were read. */
const GOOGLE_DUE = dueRule([{ label: "google-data", until: READ_AT + 60 * 60 * 1000, note: GONE }]);

/** The answer to a crewmate's read of a mail message, whose words from outside a delete clears. */
function mailRead(callId: string): CallLine {
  const words = fenced("Ça va, Ada? 請求書 2214 is attached.\n\nLena", {
    label: "google-data",
    value: "6b1f0c9e2a4d7385",
    at: READ_AT,
  });
  return { callId, channel: "inf:work:use-integration", after: 1, answer: { text: words } };
}

/** Every write to an open file from here on, spied on, beside the real one. */
async function openedFiles(dir: string) {
  // Node exports the class of an open file as a type alone.
  const handle = await open(join(dir, "calls.jsonl"), "r");
  const opened = Object.getPrototypeOf(handle) as Pick<FileHandle, "appendFile">;
  await handle.close();
  const { appendFile } = opened;
  return { writes: vi.spyOn(opened, "appendFile"), appendFile };
}

/** A report's kept answer, as `reportOf` keeps it. */
function report(callId: string, after: number, text = `Report ${callId}.`): CallLine {
  return {
    callId,
    channel: "inf:work:report",
    after,
    answer: { text: "Reported." },
    report: { text },
  };
}

/** The calls.jsonl files read whole on the calling thread since `wholeReads` was last emptied. */
function callsReadWhole(): string[] {
  return wholeReads.filter((file) => file.endsWith("calls.jsonl"));
}

/** The code of the error `read` throws in the same step, before any promise it answers settles. */
function failure(read: () => unknown): string | undefined {
  try {
    read();
  } catch (error) {
    return (error as NodeJS.ErrnoException).code;
  }
  return undefined;
}

describe("a placed task's kept answers", () => {
  it("holds none before its first answer, and keeps that answer for the next read", async () => {
    const dir = join(scratchDir("placed-ledger-"), "placed");
    const ledger = new PlacedLedger(dir);
    expect(ledger.answered(answered.callId)).toBeUndefined();
    expect(await ledger.lines()).toEqual([]);
    await ledger.keep(answered);
    expect(await new PlacedLedger(dir).answered(answered.callId)).toEqual(answered);
  });

  // The freeze recorder found the main thread waiting on each kept answer's
  // sync to disk; the sync now waits in the thread pool.
  it("returns from keep before the answer's sync is done", async () => {
    const ledger = new PlacedLedger(join(scratchDir("placed-ledger-"), "placed"));
    let synced = false;
    const kept = ledger.keep(answered).then(() => {
      synced = true;
    });
    for (let tick = 0; tick < 10; tick++) await Promise.resolve();
    expect(synced).toBe(false);
    await kept;
    expect(await ledger.answered(answered.callId)).toEqual(answered);
  });

  // Rule (docs/helper.md, "Work requests"; AppendLog; `lines`): the file holds
  // every kept answer whole, in the order it was kept, and the ledger answers
  // and lists one only once its sync to disk is done, in that same order.
  // Bounded check: every order of up to five steps, each step keeping an
  // answer or finishing any one sync still held.
  it("holds answers in keep order and answers each only once its keep resolved, in every order of keeps and finished syncs up to five steps", async () => {
    syncs.held = true;
    try {
      for (const order of orders(5, ["keep"], () => true)) {
        const dir = join(scratchDir("placed-ledger-"), "placed");
        const ledger = new PlacedLedger(dir);
        const kept: CallLine[] = [];
        const held: { finish: () => Promise<void>; keeping: Promise<void> }[] = [];
        const resolved = new Set<string>();
        const holds = async (step: string) => {
          const why = `${order.join(",")} at ${step}`;
          const file = join(dir, "calls.jsonl");
          const text = kept.length > 0 ? readFileSync(file, "utf8") : "";
          expect(text, why).toBe(kept.map((line) => `${JSON.stringify(line)}\n`).join(""));
          expect(await ledger.lines(), why).toEqual(
            kept.filter((line) => resolved.has(line.callId)),
          );
          for (const line of kept)
            expect(ledger.answered(line.callId) !== undefined, why).toBe(resolved.has(line.callId));
        };
        const finish = async (index: number) => {
          for (const sync of held.splice(index, 1)) {
            await sync.finish();
            await sync.keeping;
          }
        };
        for (const [index, step] of order.entries()) {
          if (step === "keep") {
            const line: CallLine = {
              callId: `progress-${index}`,
              channel: "inf:work:progress",
              after: index,
              answer: { ok: true },
            };
            kept.push(line);
            // Held only once the line is written, whatever other syncs are still held.
            const { asked, finish } = await heldSync(() => ({
              keeping: ledger.keep(line).then(() => void resolved.add(line.callId)),
            }));
            held.push({ finish, keeping: asked.keeping });
          } else await finish(step);
          await holds(`${step} ${index}`);
        }
        while (held.length > 0) await finish(0);
        await holds("end");
        expect(await new PlacedLedger(dir).lines()).toEqual(kept);
      }
    } finally {
      syncs.held = false;
      syncs.waiting.length = 0;
    }
  });

  // INF-18706: answers left the main thread, on which nothing came between a
  // rewrite's last look at the file and its rename.
  // Rule (docs/helper/kept-answers-off-the-main-thread.md;
  // docs/task-retention.md, "Words from outside"): every answer kept is in the
  // file of the conversation it was kept under, once and in keep order, and
  // answered from there, and a rewrite clears every answer kept before it.
  // Bounded check: every order of up to four keeps, rewrites, set-asides and
  // stays that end, none waiting for another, asked 0 to 3 turns of the event
  // loop apart.
  it("loses no answer to a rewrite, a set-aside or a stay's end, in every order of up to four of them", async () => {
    syncs.none = true;
    try {
      for (const order of orders(4, ["keep", "rewrite", "aside", "stay"], () => false))
        for (let apart = 0; apart <= 3; apart++) {
          const why = `${order.join(",")}, ${apart} turns apart`;
          const root = scratchDir("placed-ledger-");
          const dir = join(root, "placed");
          let ledger = new PlacedLedger(dir);
          let now = { dir, kept: [] as string[], cleared: 0 };
          const places = [now];
          const by = new Map<string, PlacedLedger>();
          const asked: Promise<unknown>[] = [];
          for (const [index, step] of order.entries()) {
            const callId = `files-${index}`;
            const to = join(root, `placed-before-${index}`);
            if (step === "keep") {
              now.kept.push(callId);
              by.set(callId, ledger);
              asked.push(ledger.keep(mailRead(callId)));
            } else if (step === "rewrite") {
              now.cleared = now.kept.length;
              asked.push(ledger.rewriteCalls((file) => rewrite(file, GOOGLE_DUE, [])));
            } else {
              if (step === "aside") ledger.setAside(to);
              else {
                expect(
                  new PlacedLedger(dir).leave(to, () => {}),
                  why,
                ).toBe(true);
                ledger.left(to);
                ledger = new PlacedLedger(dir);
              }
              // A rewrite under way as its file moves may find nothing there to clear.
              Object.assign(now, { dir: to, cleared: 0 });
              now = { dir, kept: [], cleared: 0 };
              places.push(now);
            }
            for (let turn = 0; turn < apart; turn++)
              await new Promise((resolve) => setImmediate(resolve));
          }
          await Promise.all(asked);

          for (const [callId, keeper] of by)
            expect((await keeper.answered(callId))?.callId, why).toBe(callId);
          for (const place of places) {
            const lines = await new PlacedLedger(place.dir).lines();
            expect(
              lines.map((line) => line.callId),
              why,
            ).toEqual(place.kept);
            for (const line of lines.slice(0, place.cleared))
              expect(line.answer, why).toEqual({ text: GONE });
          }
        }
    } finally {
      syncs.none = false;
    }
  }, 60_000);

  // INF-18706: a write can wait seconds for the disk with its file already
  // open, and a rewrite's rename meanwhile left it writing to the file the
  // rename replaced.
  it("loses no answer whose write waits for the disk while words from outside are cleared", async () => {
    const dir = join(scratchDir("placed-ledger-"), "placed");
    const ledger = new PlacedLedger(dir);
    await ledger.keep(mailRead("files-before"));
    const { writes, appendFile } = await openedFiles(dir);
    let disk = () => {};
    const waiting = new Promise<void>((resolve) => {
      writes.mockImplementationOnce(async function (this: FileHandle, data) {
        resolve();
        await new Promise<void>((free) => {
          disk = free;
        });
        await appendFile.call(this, data);
      });
    });
    const keeping = ledger.keep(mailRead("files-waiting"));
    await waiting;
    const clearing = ledger.rewriteCalls((file) => rewrite(file, GOOGLE_DUE, []));
    // Time for the rewrite to end, were it not waiting for its turn.
    for (let turn = 0; turn < 500; turn++) await new Promise((resolve) => setImmediate(resolve));
    disk();
    await Promise.all([keeping, clearing]);

    const lines = await new PlacedLedger(dir).lines();
    expect(lines.map((line) => line.callId)).toEqual(["files-before", "files-waiting"]);
    expect(lines.map((line) => line.answer)).toEqual([{ text: GONE }, { text: GONE }]);
  });

  // INF-18706: a write that failed partway, as on a full disk, left part of a
  // line, and the next answer glued onto it was lost with it at the next read.
  it("keeps an answer after one whose write was cut short", async () => {
    const dir = join(scratchDir("placed-ledger-"), "placed");
    const ledger = new PlacedLedger(dir);
    await ledger.keep(answered);
    const { writes, appendFile } = await openedFiles(dir);
    writes.mockImplementationOnce(async function (this: FileHandle, data) {
      await appendFile.call(this, (data as Buffer).subarray(0, 20));
      throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
    });
    await expect(ledger.keep(listing("listing-cut"))).rejects.toThrow("no space left on device");
    await ledger.keep(listing("listing-after"));

    expect(await ledger.answered("listing-after")).toEqual(listing("listing-after"));
    expect(await new PlacedLedger(dir).lines()).toEqual([answered, listing("listing-after")]);
  });

  // The quit waits for this (`startCore`): an answer a crewmate's change got
  // is on file for the next start, which would otherwise say the change may
  // already be done.
  it("has every answer asked to be kept in its file once written, synced or not", async () => {
    const dir = join(scratchDir("placed-ledger-"), "placed");
    const ledger = new PlacedLedger(dir);
    syncs.held = true;
    try {
      const bothHeld = new Promise<void>((resolve) => {
        syncs.asked = () => {
          if (syncs.waiting.length === 2) resolve();
        };
      });
      const keeping = [ledger.keep(answered), ledger.keep(listing("listing-last"))];
      await ledger.written();
      expect(await new PlacedLedger(dir).lines()).toEqual([answered, listing("listing-last")]);
      await bothHeld;
      for (const finish of syncs.waiting.splice(0)) await finish();
      await Promise.all(keeping);
    } finally {
      syncs.held = false;
      syncs.waiting.length = 0;
    }
  });

  it("fails to answer or keep while its file cannot be read, and answers once it can", async () => {
    const dir = scratchDir("placed-ledger-");
    const calls = join(dir, "calls.jsonl");
    // A folder where the file belongs cannot be read on macOS, Linux or Windows.
    mkdirSync(calls);
    const ledger = new PlacedLedger(dir);
    expect(failure(() => ledger.answered(answered.callId))).toBe("EISDIR");
    expect(failure(() => ledger.lines())).toBe("EISDIR");
    expect(failure(() => ledger.keep(refused))).toBe("EISDIR");
    rmSync(calls, { recursive: true });
    writeFileSync(calls, `${JSON.stringify(answered)}\n`);
    expect(await ledger.answered(answered.callId)).toEqual(answered);
    expect(await ledger.lines()).toEqual([answered]);
  });

  // Windows has no write-only file, and root reads any file.
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "keeps no refusal over an answer it could not read",
    async () => {
      const dir = scratchDir("placed-ledger-");
      const calls = join(dir, "calls.jsonl");
      writeFileSync(calls, `${JSON.stringify(answered)}\n`);
      chmodSync(calls, 0o200);
      const ledger = new PlacedLedger(dir);
      try {
        expect(failure(() => ledger.answered(answered.callId))).toBe("EACCES");
        expect(failure(() => ledger.keep(refused))).toBe("EACCES");
      } finally {
        chmodSync(calls, 0o600);
      }
      expect(readFileSync(calls, "utf8")).toBe(`${JSON.stringify(answered)}\n`);
      expect(await ledger.answered(answered.callId)).toEqual(answered);
    },
  );

  // A long conversation's answers run to tens of megabytes, for every task
  // the home loads until it restarts: an answer stays in the file, and only
  // a callback asked again reads it back.
  it("holds none of the answers it keeps or reads, and answers each callback asked again from its file", async () => {
    const dir = join(scratchDir("placed-ledger-"), "placed");
    const ledger = new PlacedLedger(dir);
    const kept = await keepWeakly(ledger, "listing-kept");
    const reader = new PlacedLedger(dir);
    const read = await answerWeakly(reader, "listing-kept");
    // A weak hold made in this turn keeps its object until the turn ends.
    await new Promise((resolve) => setImmediate(resolve));
    collect();

    expect(kept.deref()).toBeUndefined();
    expect(read.deref()).toBeUndefined();
    expect(await ledger.answered("listing-kept")).toEqual(listing("listing-kept"));
    expect(await reader.answered("listing-kept")).toEqual(listing("listing-kept"));
  });

  it("still answers what it kept before the conversation's count was set aside, and lists only what it kept since", async () => {
    const root = scratchDir("placed-ledger-");
    const dir = join(root, "placed");
    const ledger = new PlacedLedger(dir);
    await ledger.keep(answered);
    ledger.setAside(join(root, "placed-before"));
    const later = listing("listing-later");
    await ledger.keep(later);

    expect(await ledger.answered(answered.callId)).toEqual(answered);
    expect(await ledger.answered(later.callId)).toEqual(later);
    expect(await ledger.lines()).toEqual([answered, later]);
    expect(await new PlacedLedger(dir).lines()).toEqual([later]);
    expect(await new PlacedLedger(join(root, "placed-before")).lines()).toEqual([answered]);
  });

  it("finds its answers again in a file written again whole in another order", async () => {
    const dir = join(scratchDir("placed-ledger-"), "placed");
    const ledger = new PlacedLedger(dir);
    const other = listing("listing-other");
    await ledger.keep(answered);
    await ledger.keep(other);
    writeFileSync(
      join(dir, "calls.jsonl"),
      [other, answered].map((line) => `${JSON.stringify(line)}\n`).join(""),
    );

    expect(await ledger.answered(answered.callId)).toEqual(answered);
    expect(await ledger.answered(other.callId)).toEqual(other);
  });

  it("lists the reports given since a turn's end, in the order they were kept", async () => {
    const dir = join(scratchDir("placed-ledger-"), "placed");
    const ledger = new PlacedLedger(dir);
    await ledger.keep(report("report-before", 2));
    await ledger.keep(report("report-at", 5));
    await ledger.keep(listing("listing-after", 6));
    await ledger.keep(report("report-after", 7));

    expect(new PlacedLedger(dir).reports(5)).toEqual([
      report("report-at", 5),
      report("report-after", 7),
    ]);
  });
});

describe("a placed task's begun changes", () => {
  // Rule (docs/helper/kept-answers-off-the-main-thread.md): a change starts only once its mark
  // is synced, so a crash or power loss never leaves an effect without one,
  // and every request starts in the order it was asked, as each did when the
  // mark was synced on the main thread (INF-18706). Bounded check: every order
  // of up to five steps, each asking for a change, a read or a change already
  // begun, or finishing any one sync still held.
  it("starts each request once its mark is synced and those asked before it started, in every order up to five steps", async () => {
    const report = (callId: string) => ({ task: "t-1", callId, text: "The footer is blue." });
    syncs.none = true;
    for (const order of orders(5, ["change", "read", "begun"], (ask) => ask === "change")) {
      const ledger = new PlacedLedger(join(scratchDir("placed-ledger-"), "placed"));
      await ledger.begin("inf:work:report", report("report-begun"));
      syncs.held = true;
      try {
        const asked: { callId: string; synced: boolean }[] = [];
        const held: { finish: () => Promise<void>; of: (typeof asked)[number] }[] = [];
        const started: string[] = [];
        for (const [index, step] of order.entries()) {
          const callId = `${step}-${index}`;
          if (step === "change") {
            const { finish } = await heldSync(() => {
              void ledger.begin("inf:work:report", report(callId)).then(() => started.push(callId));
            });
            const of = { callId, synced: false };
            asked.push(of);
            held.push({ finish, of });
          } else if (step === "read") {
            void ledger
              .begin("inf:work:tasks", { task: "t-1", callId, input: {} })
              .then(() => started.push(callId));
            asked.push({ callId, synced: true });
          } else if (step === "begun")
            await expect(ledger.begin("inf:work:report", report("report-begun"))).rejects.toThrow(
              "the report may already be recorded",
            );
          else
            for (const sync of held.splice(step, 1)) {
              await sync.finish();
              sync.of.synced = true;
            }
          let all = false;
          void ledger.allBegun().then(() => {
            all = true;
          });
          await new Promise((resolve) => setImmediate(resolve));
          const why = `${order.join(",")} at ${step} ${index}`;
          const waiting = asked.findIndex((each) => !each.synced);
          expect(started, why).toEqual(
            asked.slice(0, waiting < 0 ? undefined : waiting).map((each) => each.callId),
          );
          expect(all, why).toBe(waiting < 0);
        }
        for (const { finish } of held) await finish();
      } finally {
        syncs.held = false;
        syncs.waiting.length = 0;
      }
    }
    syncs.none = false;
  }, 30_000);
});

/**
 * A home's restart loads each task placed on a computer as that computer is
 * heard, and parsed each one's whole calls.jsonl on its main thread: the
 * alpha.247 freeze record held it 420 to 987 ms at each start. A load now
 * reads the file on the log thread, and what waits for it - the reports a
 * conversation's open replays, a callback asked again - reads nothing whole
 * on the main thread.
 */
describe("loading a placed task", () => {
  function home(): PlacedHome {
    return {
      paths: appPathsFor(scratchDir("placed-load-")),
      devices: {} as PlacedHome["devices"],
      now: () => 0,
    };
  }

  it("reads none of its kept answers on the main thread, and replays the reports kept since its turn's end once the log thread read them", async () => {
    const at = home();
    const ledger = new PlacedLedger(crewmatePlacedDir(at.paths, "t-load"));
    await ledger.keep(report("report-before", 2));
    await ledger.keep(listing("listing-kept", 4));
    await ledger.keep(report("report-after", 5));
    await ledger.keepPlace(4, 4);
    wholeReads.length = 0;

    const placed = loadPlaced(new Map(), "t-load", "work-computer", at, () => {}, 1);
    expect(callsReadWhole()).toEqual([]);
    await placed.ledgerRead;
    expect(placed.replays).toEqual([report("report-after", 5)]);
    await placed.ledger.indexed();
    expect(await placed.ledger.answered("listing-kept")).toEqual(listing("listing-kept", 4));
    expect(callsReadWhole()).toEqual([]);
  });

  it("answers a callback asked twice after a restart from its kept answer, once, reading none of its answers on the main thread", async () => {
    const at = home();
    const ledger = new PlacedLedger(crewmatePlacedDir(at.paths, "t-asked"));
    await ledger.keep(answered);
    await ledger.keep(listing("listing-kept", 4));
    const calls = readFileSync(join(crewmatePlacedDir(at.paths, "t-asked"), "calls.jsonl"), "utf8");
    const known = new Map<string, Placed>();
    // The home's side as a restart leaves it: no supervisor yet, so a callback
    // it found no answer for would fail as not held here rather than be done.
    const reach = {
      load: (task: string, deviceId: string) => loadPlaced(known, task, deviceId, at, () => {}, 1),
      host: () => undefined,
    } as unknown as RequestsReach;
    const requests = new PlacedRequests(
      {
        tasks: {
          get: () => ({ deviceId: "work-computer", status: "active" }),
          placement: { stayOf: () => ({ stay: 1 }) },
        },
      } as unknown as ConstructorParameters<typeof PlacedRequests>[0],
      reach,
    );
    wholeReads.length = 0;

    const asked = { task: "t-asked", callId: answered.callId, text: "Kept." };
    const answers = await Promise.all([
      requests.answer("work-computer", "inf:work:progress", asked),
      requests.answer("work-computer", "inf:work:progress", asked),
    ]);
    expect(answers).toEqual([answered.answer, answered.answer]);
    expect(callsReadWhole()).toEqual([]);
    expect(readFileSync(join(crewmatePlacedDir(at.paths, "t-asked"), "calls.jsonl"), "utf8")).toBe(
      calls,
    );
  });

  it("keeps the reports a count taken up set while the log thread read them", async () => {
    const at = home();
    const dir = crewmatePlacedDir(at.paths, "t-count");
    const ledger = new PlacedLedger(dir);
    await ledger.keep(report("report-earlier", 5));
    await ledger.keepPlace(4, 4);

    const placed = loadPlaced(new Map(), "t-count", "work-computer", at, () => {}, 1);
    // As `PlacedSessions.takeCount` does: the earlier conversation's answers go aside, and its reports with them.
    placed.ledger.setAside(`${dir}-before-1`);
    placed.replays = [];
    await placed.ledgerRead;
    expect(placed.replays).toEqual([]);
  });

  // Rule (docs/helper.md, "Work requests"): an answer kept is answered from
  // its file, never done again. A stay can end while the log thread has yet to
  // read that file, which is no longer at the place it was told by then.
  it("finds its answers where their folder went when their stay ends before the log thread reads them", async () => {
    const root = scratchDir("placed-load-");
    const dir = join(root, "placed");
    await new PlacedLedger(dir).keep(answered);
    const ledger = new PlacedLedger(dir);
    let moved = () => {};
    const moving = new Promise<void>((resolve) => {
      moved = resolve;
    });
    vi.spyOn(AppendLog.prototype, "outlines").mockImplementationOnce(async function (
      this: AppendLog,
      ...asked
    ) {
      const { file } = this;
      await moving;
      return new AppendLog(file).outlines(...asked);
    });
    const indexed = ledger.indexed();
    const to = join(root, "placed-before");
    expect(new PlacedLedger(dir).leave(to, () => {})).toBe(true);
    ledger.left(to);
    moved();
    await indexed;

    expect(await ledger.answered(answered.callId)).toEqual(answered);
  });

  // Rule (docs/task-retention.md, "Words from outside"): words a delete
  // cleared are gone, so a report read before the clearing is not replayed.
  it("replays no words cleared from a report after the log thread read it", async () => {
    const dir = join(scratchDir("placed-load-"), "placed");
    const words = fenced("The invoice is attached.", {
      label: "google-data",
      value: "6b1f0c9e2a4d7385",
      at: READ_AT,
    });
    await new PlacedLedger(dir).keep(report("report-mail", 1, words));
    const ledger = new PlacedLedger(dir);
    const { outlines } = AppendLog.prototype;
    vi.spyOn(AppendLog.prototype, "outlines").mockImplementationOnce(async function (
      this: AppendLog,
      ...asked
    ) {
      const lines = await outlines.apply(this, asked);
      expect(await ledger.rewriteCalls((file) => rewrite(file, GOOGLE_DUE, []))).toBe(1);
      return lines;
    });
    await ledger.indexed();

    expect(ledger.reports(0)).toEqual([report("report-mail", 1, GONE)]);
  });

  // Rule (docs/helper/kept-answers-off-the-main-thread.md): callbacks start in
  // the order they came, one that comes once its answers are read included.
  it("lets one asked during a read go on first, though the answers were read meanwhile for another", async () => {
    const dir = join(scratchDir("placed-load-"), "placed");
    await new PlacedLedger(dir).keep(answered);
    const ledger = new PlacedLedger(dir);
    const order: string[] = [];
    const first = ledger.indexed().then(() => order.push("first"));
    // Reads the file before it returns, so the second finds nothing left to read.
    const lines = ledger.lines();
    const second = ledger.indexed().then(() => order.push("second"));
    await Promise.all([first, second]);

    expect(await lines).toEqual([answered]);
    expect(order).toEqual(["first", "second"]);
  });

  /** The home's side of one task on `work-computer` in stay 1, which a check moves by changing `at`. */
  function requestsOf(task: string) {
    const paths = home();
    const at = { deviceId: "work-computer", status: "active", stay: 1 };
    const known = new Map<string, Placed>();
    const exits: string[] = [];
    const recounts: number[] = [];
    const load = (name: string, deviceId: string) =>
      loadPlaced(known, name, deviceId, paths, () => {}, at.stay);
    const requests = new PlacedRequests(
      {
        tasks: { get: () => at, placement: { stayOf: () => ({ stay: at.stay }) } },
      } as unknown as ConstructorParameters<typeof PlacedRequests>[0],
      {
        load,
        log: () => {},
        nameOf: () => "Work computer",
        numbersStays: () => true,
        recount: async (_placed: Placed, first: number) => void recounts.push(first),
        callbackReach: {
          host: () => ({
            jobExit: (_task: string, exit: { jobId: string }) => exits.push(exit.jobId),
          }),
        },
      } as unknown as RequestsReach,
    );
    return { at, dir: crewmatePlacedDir(paths.paths, task), exits, load, recounts, requests };
  }

  const jobExit = (task: string) => ({
    task,
    stay: 1,
    callId: "job-exit-1",
    exit: { jobId: "job-1", command: "pnpm test", exitCode: 0, durationMs: 61_000, tail: "ok" },
  });
  const eventsFrom = (task: string, ...seqs: number[]) => ({
    task,
    stay: 1,
    events: seqs.map((seq) => ({
      seq,
      at: READ_AT,
      event: { type: "background_work_changed" as const },
    })),
  });

  // Rule (docs/helper.md, "A task's stay"): what an ended stay asks is refused,
  // and its events are dropped. A move can commit while the ask waits for the
  // log thread, after the door let it in.
  it.each([
    { ends: "is on another computer", to: { deviceId: "other-computer", stay: 2 } },
    { ends: "is back in a later stay", to: { stay: 3 } },
    { ends: "is closed", to: { status: "done" } },
  ])(
    "wakes nothing for a job's exit let in before the read when the task $ends after it",
    async ({ to }) => {
      const { at, dir, exits, requests } = requestsOf("t-left");
      await new PlacedLedger(dir).keep(answered);
      const exit = requests.answer("work-computer", "inf:work:job-exit", jobExit("t-left"));
      Object.assign(at, to);
      await expect(exit).rejects.toThrow(
        to.stay === 3
          ? "Refused: this is stay 1 of task t-left, which ended; the task is in stay 3 now."
          : to.stay === 2
            ? "No task of this home runs on that computer."
            : "That task is closed on",
      );
      expect(exits).toEqual([]);
    },
  );

  it("hears a job's exit that waited for the read while its task stayed", async () => {
    const { dir, exits, requests } = requestsOf("t-stayed");
    await new PlacedLedger(dir).keep(answered);
    await requests.answer("work-computer", "inf:work:job-exit", jobExit("t-stayed"));
    expect(exits).toEqual(["job-1"]);
  });

  it("drops the events let in before the read when their stay ends during it, counting none", async () => {
    const { at, dir, recounts, requests } = requestsOf("t-dropped");
    const before = new PlacedLedger(dir);
    await before.keep(answered);
    // Past the batch, so events judged by this place would be answered with its count, not theirs.
    await before.keepPlace(98_400, 98_400);
    const taken = requests.answer(
      "work-computer",
      "inf:work:events",
      eventsFrom("t-dropped", 98_370, 98_371),
    );
    at.stay = 3;
    await expect(taken).resolves.toEqual({ through: 98_371, kept: 98_371 });
    expect(recounts).toEqual([]);
  });

  // Rule (docs/helper/kept-answers-off-the-main-thread.md, "A rewrite takes its
  // turn"): events need no kept answer, and every task's reads share one thread.
  it("has events that come after words were cleared start no read of the answers", async () => {
    const { dir, load, requests } = requestsOf("t-events");
    const words = fenced("The invoice is attached.", {
      label: "google-data",
      value: "6b1f0c9e2a4d7385",
      at: READ_AT,
    });
    const before = new PlacedLedger(dir);
    await before.keep(report("report-mail", 1, words));
    await before.keepPlace(4, 4);
    const placed = load("t-events", "work-computer");
    await placed.ledgerRead;
    expect(await placed.ledger.rewriteCalls((file) => rewrite(file, GOOGLE_DUE, []))).toBe(1);
    // An earlier check's spy still stands, its calls with it.
    const outlines = vi.spyOn(AppendLog.prototype, "outlines").mockClear();

    await expect(
      requests.answer("work-computer", "inf:work:events", eventsFrom("t-events", 3, 4)),
    ).resolves.toEqual({ through: 4, kept: 4 });
    expect(outlines).not.toHaveBeenCalled();
    // The next callback has it read again.
    await placed.ledger.indexed();
    expect(outlines).toHaveBeenCalledTimes(1);
  });
});
