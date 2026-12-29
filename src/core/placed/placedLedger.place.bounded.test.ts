import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { PlacedLedger } from "./placedLedger";

// INF-18729's ask: keeping a remote turn's place "no longer holds the main thread while a disk
// syncs, and a restart still reads a place that is whole and no newer than what it covers". Rule,
// from those words, docs/helper.md, "Work requests" and "A place of one conversation", and
// docs/helper/kept-answers-off-the-main-thread.md:
//
// Whenever the app stops, a restart reads a whole place of the conversation held there now: the
// newest one saved or one asked since, never an older one than it could read before, and none
// while that conversation has none. A conversation set aside keeps its own newest place, and a
// quit that waits for what is written leaves the newest place in the file.
//
// Bounded check: from a place an earlier version wrote and from none, every order of three saves,
// set-asides and stays that end, each asked before, between or after any of the file calls still
// under way: every one is held until the check lets it run.

/** Each file call off the main thread, held until the check runs it, and the name of each one run. */
const calls = vi.hoisted(() => ({ held: [] as (() => Promise<void>)[], ran: new Set<string>() }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  const holding =
    <A extends unknown[], R>(name: string, run: (...given: A) => Promise<R>) =>
    (...given: A): Promise<R> =>
      new Promise<R>((done, fail) => {
        calls.held.push(() => {
          calls.ran.add(name);
          return run(...given).then(done, fail);
        });
      });
  const open = holding("open", async (...given: Parameters<typeof real.open>) => {
    const handle = await real.open(...given);
    handle.writeFile = holding("write", handle.writeFile.bind(handle));
    handle.sync = holding("sync", handle.sync.bind(handle));
    handle.close = holding("close", handle.close.bind(handle));
    return handle;
  });
  const mkdir = holding("mkdir", (...given: Parameters<typeof real.mkdir>) => real.mkdir(...given));
  return { ...real, mkdir, open, default: { ...real, mkdir, open } };
});

type Place = { kept: number; ended: number };
const NONE: Place = { kept: 0, ended: 0 };
const ASKS = ["save", "aside", "stay"] as const;
const MOST_ASKS = 3;
/**
 * The place each ask saves. The second is a lower one, as when a computer
 * sends again from further back than its count (`PlacedSessions.recount`),
 * and is written in fewer digits than the one before it.
 */
const PLACES: readonly Place[] = [
  { kept: 112, ended: 104 },
  { kept: 9, ended: 9 },
  { kept: 1_204, ended: 9 },
];

/** One conversation's places in the order asked, and how many of them are saved. */
type Conversation = { dir: string; asked: Place[]; saved: number };

/** What the main thread does once a file call ends, before the next one is asked. */
const settled = () => new Promise((resolve) => setImmediate(resolve));

/**
 * Runs one order, `choose` picking each step out of as many as it is given:
 * an ask, or one of the file calls held. Past the last ask they run oldest first.
 */
async function run(first: Place | undefined, choose: (of: number) => number): Promise<void> {
  const root = scratchDir("placed-place-");
  const dir = join(root, "placed");
  let ledger = new PlacedLedger(dir);
  let now: Conversation = { dir, asked: [], saved: 0 };
  if (first) {
    mkdirSync(dir);
    writeFileSync(join(dir, "state.json"), `${JSON.stringify(first)}\n`);
    now = { dir, asked: [first], saved: 1 };
  }
  const conversations = [now];
  const order: string[] = [first ? "a place kept" : "none kept"];
  let asks = 0;
  let read = 0;
  const saving = new Set<Place>();

  while (asks < MOST_ASKS || calls.held.length > 0) {
    const asking = asks < MOST_ASKS ? ASKS.length : 0;
    const picked = asking ? choose(asking + calls.held.length) : 0;
    const ask = ASKS[picked];
    if (asking && ask) {
      asks += 1;
      order.push(ask);
      const place = PLACES[asks - 1];
      if (ask === "save" && place) {
        const of = now;
        of.asked.push(place);
        saving.add(place);
        void ledger.keepPlace(place.kept, place.ended).then(() => {
          saving.delete(place);
          of.saved = of.asked.indexOf(place) + 1;
        });
      } else {
        const to = join(root, `placed-before-${asks}`);
        if (ask === "aside") ledger.setAside(to);
        else {
          expect(
            new PlacedLedger(dir).leave(to, () => {}),
            order.join(", "),
          ).toBe(true);
          ledger.left(to);
          ledger = new PlacedLedger(dir);
          ledger.keepStay(asks + 1);
          saving.clear();
        }
        now.dir = to;
        now = { dir, asked: [], saved: 0 };
        conversations.push(now);
        read = 0;
      }
    } else {
      order.push(`file call ${picked - asking}`);
      await calls.held.splice(picked - asking, 1)[0]?.();
    }
    await settled();

    const why = order.join(", ");
    const place = new PlacedLedger(dir).place();
    const could = [NONE, ...now.asked].slice(Math.max(now.saved, read));
    expect(could, why).toContainEqual(place);
    read = [NONE, ...now.asked].findIndex(({ kept }) => kept === place.kept);
    let written = false;
    void ledger.written().then(() => {
      written = true;
    });
    await settled();
    expect(written, why).toBe(saving.size === 0);
  }
  for (const { dir: kept, asked } of conversations)
    expect(new PlacedLedger(kept).place(), order.join(", ")).toEqual(asked.at(-1) ?? NONE);
}

it("reads back a whole place of the conversation held there now, wherever a stop falls, in every order of three saves, set-asides and stays that end", async () => {
  for (const first of [undefined, { kept: 98_371, ended: 98_371 }]) {
    let next: number[] | undefined = [];
    while (next) {
      const wanted: readonly number[] = next;
      const taken: { picked: number; of: number }[] = [];
      await run(first, (of) => {
        const picked = wanted[taken.length] ?? 0;
        taken.push({ picked, of });
        return picked;
      });
      const last = taken.findLastIndex(({ picked, of }) => picked + 1 < of);
      next =
        last < 0
          ? undefined
          : taken
              .slice(0, last + 1)
              .map(({ picked }, index) => (index === last ? picked + 1 : picked));
    }
  }
  // Each step of a save was one the check held, so a stop fell before and after it.
  expect([...calls.ran].sort()).toEqual(["close", "mkdir", "open", "sync", "write"]);
}, 60_000);
