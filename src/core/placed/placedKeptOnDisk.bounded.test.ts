import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PlacedEventRecord } from "@shared/work";
import { afterEach, expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appPathsFor, crewmatePlacedDir } from "../paths";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { PlacedRequests, type RequestsReach } from "./placedRequests";
import type { PlacedSession } from "./placedSession";
import { loadPlaced, type Placed } from "./placedState";
import { WorkDevices } from "./workDevices";

// INF-19703's ask: "Once the app ... tells a work computer its events are kept, that write is on
// disk and survives a power cut", and that "the home does not say events are kept until its place
// is synced". Rules, from those words and docs/helper/place-the-home-lost.md:
//
// 1. A computer is told events are kept only once the place that counts them, and all they
//    brought to the record, survive a power cut.
// 2. Whatever place a power cut or a crash leaves counts no event whose content a power cut now
//    would take: that event would be skipped for good.
//
// Bounded check: every order of up to MOST_STEPS batches that computer sends, syncs of the record
// and of the place that end or fail, and one crash of the app with its next start, on the real
// PlacedRequests and PlacedLedger. The record's own sync is `OnDisk`'s (onDisk.bounded.test.ts).

type Sync = { end: () => void; fail: () => void };
const held = vi.hoisted(() => ({
  on: false,
  /** Syncs of the place's file, held until a step ends or fails them. */
  place: [] as unknown[],
  synced: undefined as string | undefined,
  /** File calls under way other than those, reads of kept answers, and events being taken. */
  running: 0,
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  const counted =
    <A extends unknown[], R>(call: (...given: A) => Promise<R>) =>
    async (...given: A): Promise<R> => {
      held.running += 1;
      try {
        return await call(...given);
      } finally {
        held.running -= 1;
      }
    };
  const mkdir = counted((...given: Parameters<typeof real.mkdir>) => real.mkdir(...given));
  const open = counted(async (...given: Parameters<typeof real.open>) => {
    const handle = await real.open(...given);
    const path = String(given[0]);
    if (!held.on || !path.endsWith("state.json")) return handle;
    handle.writeFile = counted(handle.writeFile.bind(handle));
    handle.readFile = counted(handle.readFile.bind(handle)) as typeof handle.readFile;
    handle.close = counted(handle.close.bind(handle));
    handle.sync = () =>
      new Promise<void>((resolve, reject) => {
        const bytes = readFileSync(path, "utf8");
        held.place.push({
          end: () => {
            held.synced = bytes;
            resolve();
          },
          fail: () => reject(new Error("EIO: i/o error, fsync")),
        } satisfies Sync);
      });
    return handle;
  });
  return { ...real, mkdir, open, default: { ...real, mkdir, open } };
});

afterEach(() => {
  held.on = false;
  held.place = [];
});

const MOST_STEPS = 8;
const TASK = "t-placed";
const THERE = "work-computer";
/** What that computer sends, in order: each batch ends a model turn, or goes on in one. */
const BATCHES: readonly (readonly PlacedEventRecord[])[] = [
  [event(1, "text"), event(2, "turn_end")],
  [event(3, "text")],
  [event(4, "turn_end"), event(5, "turn_end")],
];

function event(seq: number, type: "text" | "turn_end"): PlacedEventRecord {
  return {
    seq,
    event: type === "text" ? { type, taskId: TASK, text: `Line ${seq}` } : { type, taskId: TASK },
  } as unknown as PlacedEventRecord;
}

/** Resolves once nothing goes on by itself: only the held syncs are left to wait for. */
async function quiet(): Promise<void> {
  for (let still = 0; still < 3; still = held.running > 0 ? 0 : still + 1)
    await new Promise((resolve) => setImmediate(resolve));
}

const keptIn = (place: string | undefined): number =>
  place ? (JSON.parse(place) as { kept: number }).kept : 0;

type Step = "send" | "send again" | "record" | "record fails" | "place" | "place fails" | "crash";

async function run(tasks: TaskService, choose: (could: readonly Step[]) => Step): Promise<void> {
  const paths = appPathsFor(join(scratchDir("infinitary-kept-on-disk-"), "home"));
  const placeFile = join(crewmatePlacedDir(paths, TASK), "state.json");
  held.synced = undefined;

  const order: string[] = [];
  /** The newest event the record holds, and the newest a power cut now would leave in it. */
  const record = { holds: 0, survives: 0 };
  const recordSyncs: Sync[] = [];
  let told = 0;
  let sent = 0;
  let answering = 0;
  let crashed = false;
  let life = 0;

  const start = () => {
    life += 1;
    const mine = life;
    // The run before took its waits with it; refused here, they close their files and write nothing.
    for (const sync of [...recordSyncs.splice(0), ...(held.place.splice(0) as Sync[])]) sync.fail();
    answering = 0;
    const onDisk = () =>
      new Promise<void>((resolve, reject) => {
        if (mine !== life) return reject(new Error("That run is over."));
        const covers = record.holds;
        recordSyncs.push({
          end: () => {
            record.survives = Math.max(record.survives, covers);
            resolve();
          },
          fail: () => reject(new Error("EIO: i/o error, fsync")),
        });
      });
    const known = new Map<string, Placed>();
    const load = () => {
      const placed = loadPlaced(
        known,
        TASK,
        THERE,
        { paths, devices: new WorkDevices(), now: () => 0, onDisk },
        () => {},
        tasks.placement.stayOf(TASK).stay,
      );
      // Its kept answers are read on another thread, whose file calls the count above cannot see.
      if (placed.ledgerRead) {
        held.running += 1;
        void placed.ledgerRead.finally(() => {
          held.running -= 1;
        });
      }
      placed.session ??= {
        letGo: false,
        // A turn of the event loop, as an event's own writes take: a place can then be asked
        // for while the one before it waits for the record.
        take: async () => {
          held.running += 1;
          await new Promise((resolve) => setImmediate(resolve));
          held.running -= 1;
          record.holds = Math.max(record.holds, placed.through + 1);
        },
      } as unknown as PlacedSession;
      placed.record.duringTurn = () => {};
      placed.record.cancelLive = () => {};
      return placed;
    };
    const requests = new PlacedRequests(
      { tasks, devices: new WorkDevices(), onDisk, now: () => 0 },
      {
        load,
        host: () => undefined,
        log: () => {},
        nameOf: () => "Work computer",
        release: () => {},
        settleSaid: async () => true,
        reopenIfOwed: () => {},
        recount: async () => {},
        numbersStays: () => true,
      } as Partial<RequestsReach> as RequestsReach,
    );
    return (events: readonly PlacedEventRecord[]) => {
      answering += 1;
      requests
        .answer(THERE, "inf:work:events", { task: TASK, events: [...events] })
        .then((answer) => {
          if (mine !== life) return;
          answering -= 1;
          told = Math.max(told, answer.kept);
        })
        .catch((caught: unknown) => {
          if (mine === life) throw caught;
        });
    };
  };
  let send = start();

  const check = () => {
    const why = order.join(", ");
    let left: string | undefined;
    try {
      left = readFileSync(placeFile, "utf8") || undefined;
    } catch {}
    expect(told, why).toBeLessThanOrEqual(keptIn(held.synced));
    expect(told, why).toBeLessThanOrEqual(record.survives);
    expect(keptIn(left), why).toBeLessThanOrEqual(record.survives);
  };

  for (let step = 0; step < MOST_STEPS; step += 1) {
    const place = held.place as Sync[];
    const could: Step[] = [
      ...(sent < BATCHES.length ? (["send"] as const) : []),
      ...(sent > 0 && answering === 0 ? (["send again"] as const) : []),
      ...(recordSyncs.length > 0 ? (["record", "record fails"] as const) : []),
      ...(place.length > 0 ? (["place", "place fails"] as const) : []),
      ...(crashed ? [] : (["crash"] as const)),
    ];
    if (could.length === 0) break;
    const picked = choose(could);
    order.push(picked);
    if (picked === "send") {
      send(BATCHES[sent] ?? []);
      sent += 1;
    } else if (picked === "send again") send(BATCHES[sent - 1] ?? []);
    else if (picked === "record") recordSyncs.shift()?.end();
    else if (picked === "record fails") recordSyncs.shift()?.fail();
    else if (picked === "place") place.shift()?.end();
    else if (picked === "place fails") place.shift()?.fail();
    else {
      // The files stay as the system holds them; that computer sends again what it still holds.
      crashed = true;
      send = start();
      sent = BATCHES.findIndex((batch) => batch.some(({ seq }) => seq > told));
    }
    await quiet();
    check();
  }
  // Every sync works from here on: each batch is answered, and the newest place is told.
  for (let turn = 0; turn < 40 && (answering > 0 || sent < BATCHES.length); turn += 1) {
    if (answering === 0) {
      send(BATCHES[sent] ?? []);
      sent += 1;
    }
    await quiet();
    for (const sync of [...recordSyncs.splice(0), ...(held.place.splice(0) as Sync[])]) sync.end();
    await quiet();
    check();
  }
  expect(answering, order.join(", ")).toBe(0);
  // With a disk that never refused, that computer is told of all it sent and lets go of it.
  if (!order.some((step) => step.endsWith("fails"))) expect(told, order.join(", ")).toBe(5);
}

it("tells a computer its events are kept only once their place and content survive a power cut, in every order of batches, syncs that end or fail, and a crash", async () => {
  held.on = true;
  const tasks = new TaskService({ db: freshDatabase(), now: () => 0 });
  seedTask(tasks, { id: TASK, title: "Footer", status: "running", deviceId: THERE });
  let orders = 0;
  let next: number[] | undefined = [];
  while (next) {
    const wanted: readonly number[] = next;
    const taken: { picked: number; of: number }[] = [];
    await run(tasks, (could) => {
      const picked = wanted[taken.length] ?? 0;
      taken.push({ picked, of: could.length });
      return could[picked] as Step;
    });
    orders += 1;
    const last = taken.findLastIndex(({ picked, of }) => picked + 1 < of);
    next =
      last < 0
        ? undefined
        : taken
            .slice(0, last + 1)
            .map(({ picked }, index) => (index === last ? picked + 1 : picked));
  }
  // Every order ran: a step no longer offered would leave some out.
  expect(orders).toBe(1634);
}, 60_000);
