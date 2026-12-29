import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { claimFreeDisplay } from "./ownDisplay";

// Intent: INF-17443 - three runs started together on a Linux computer with no screen, where an
// ended run had left its display lock, and one ended with "Cannot establish any listening
// sockets". Two had judged that lock abandoned, and the second removed the lock the first had
// just made in its place; a start's try of a socket name could also hold it just as another's
// Xvfb came to take it. The rule, in one sentence: of the runs that start on one computer, no two
// are ever given the same display, and each that is not killed gets one, whatever order their
// steps fall in, whether or not an ended run left its lock, and wherever one of them is killed
// (docs/helper/a-display-for-each-start.md). None leaves its turn behind either, which every
// later run would take for a start at work and skip that display.
//
// A bounded check: starts of the app's own claim, each with a process number of its own, over one
// table of files and socket names, taken through every order of the steps another process can see
// (a file call under /tmp, a look at whether a process runs, a try of a socket name, Xvfb's own
// start). A start goes on by running the claim again from its beginning with the answers it
// already had, then taking one new step. Two orders that leave every start with the same answers
// and the same table go on alike, so each such state is gone on from once.
// A bounded check rather than a spec check, though the rule is about orders: every order up to
// the bound runs on the real claim, so no written copy of it stands between.

/** What a step gave a start: a value, or the code of the error it threw. */
type Answer = { gave: unknown } | { refused: string };
type Table = Map<string, string>;
type Start = {
  answers: Answer[];
  /** The display its Xvfb runs on, `null` once it ended with none. */
  display?: number | null;
  /** Killed: its lock and its Xvfb outlive it, until its keeper ends the Xvfb. */
  killed?: "its Xvfb runs" | "all gone";
};
type State = { starts: Start[]; table: Table; last?: string; before?: State };
/** One going on of a start: the answers it is given again, then its one new step. */
type Going = {
  pid: number;
  alive: (pid: number) => boolean;
  table: Table;
  answers: Answer[];
  at: number;
  took: string | null;
  stopped: () => void;
};

const steps = await vi.hoisted(async () => {
  const { AsyncLocalStorage } = await import("node:async_hooks");
  // Each going on keeps its own through every wait, so one left behind never acts for another.
  const under = new AsyncLocalStorage<Going>();
  const refusal = (code: string) => Object.assign(new Error(code), { code });
  function step<T>(what: string, take: (table: Table) => T): T {
    const going = under.getStore();
    if (!going) throw new Error(`${what}: no start is under way`);
    const had = going.answers[going.at];
    going.at += 1;
    if (had) {
      if ("refused" in had) throw refusal(had.refused);
      return had.gave as T;
    }
    // Every step after its new one is refused with no effect, so the claim runs out here.
    if (going.took !== null) {
      going.stopped();
      throw refusal("STOPPED");
    }
    try {
      const gave = take(going.table);
      going.answers.push({ gave });
      going.took = what;
      return gave;
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      going.answers.push({ refused: String(code) });
      going.took = `${what}: ${code}`;
      throw error;
    }
  }
  const make = (table: Table, name: string, holds: string) => {
    if (table.has(name)) throw refusal("EEXIST");
    table.set(name, holds);
  };
  const read = (table: Table, name: string) => {
    const holds = table.get(name);
    if (holds === undefined) throw refusal("ENOENT");
    return holds;
  };
  // Never the computer's own /tmp, whose locks are those of its real displays.
  const watched = (path: unknown) => String(path).startsWith("/tmp/.");
  return { under, step, make, read, refusal, watched };
});

vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  const { step, make, read, watched } = steps;
  const over =
    (real: (...args: never[]) => unknown, stand: (path: string, second: string) => unknown) =>
    (...args: unknown[]) =>
      watched(args[0])
        ? stand(String(args[0]), String(args[1]))
        : (real as (...all: unknown[]) => unknown)(...args);
  const calls = {
    lstatSync: over(fs.lstatSync, (path) =>
      step(`looks at ${path}`, (table) => {
        read(table, path);
      }),
    ),
    readFileSync: over(fs.readFileSync, (path) =>
      step(`reads ${path}`, (table) => read(table, path)),
    ),
    writeFileSync: over(fs.writeFileSync, (path, text) =>
      step(`writes ${path}`, (table) => make(table, path, text)),
    ),
    rmSync: over(fs.rmSync, (path) =>
      step(`removes ${path}`, (table) => {
        table.delete(path);
      }),
    ),
  };
  return { ...fs, ...calls, default: { ...fs, ...calls } };
});

vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  const { step, make, read, watched } = steps;
  const calls = {
    open: async (path: string, flags: string, mode?: number) => {
      if (!watched(path)) return fs.open(path, flags, mode);
      step(`makes ${path}`, (table) => make(table, path, ""));
      return {
        writeFile: async (text: string) =>
          step(`writes ${path}`, (table) => {
            table.set(path, text);
          }),
        close: async () => {},
      };
    },
    link: async (from: string, to: string) =>
      watched(to)
        ? step(`links ${to}`, (table) => make(table, to, read(table, from)))
        : fs.link(from, to),
  };
  return { ...fs, ...calls, default: { ...fs, ...calls } };
});

vi.mock("node:net", async (importOriginal) => {
  const net = await importOriginal<typeof import("node:net")>();
  const { step, make } = steps;
  // A claim past its new step gets no answer, so it waits there and does no more.
  const stopped = (error: unknown) => (error as NodeJS.ErrnoException).code === "STOPPED";
  const createServer = () => {
    let refused: (error: unknown) => void = () => {};
    let name = "";
    return {
      once: (_error: "error", heard: typeof refused) => {
        refused = heard;
      },
      listen: ({ path }: { path: string }, listening: () => void) => {
        name = path;
        try {
          step(`tries ${path.slice(1)}`, (table) => make(table, path, String(process.pid)));
        } catch (error) {
          if (!stopped(error)) queueMicrotask(() => refused(error));
          return;
        }
        queueMicrotask(listening);
      },
      close: (closed: () => void) => {
        try {
          step(`lets ${name.slice(1)} go`, (table) => {
            table.delete(name);
          });
        } catch (error) {
          if (stopped(error)) return;
          throw error;
        }
        queueMicrotask(closed);
      },
    };
  };
  return { ...net, createServer, default: { ...net, createServer } };
});

const ownPid = Object.getOwnPropertyDescriptor(process, "pid") ?? {};
beforeEach(() => {
  Object.defineProperty(process, "pid", {
    configurable: true,
    enumerable: true,
    get: () => steps.under.getStore()?.pid ?? ownPid.value,
  });
  vi.spyOn(process, "kill").mockImplementation((pid) =>
    steps.step(`asks whether ${pid} runs`, () => {
      if (!steps.under.getStore()?.alive(pid)) throw steps.refusal("ESRCH");
      return true as const;
    }),
  );
});
afterEach(() => {
  Object.defineProperty(process, "pid", ownPid);
  vi.restoreAllMocks();
});

/** Process numbers as a small Linux computer gives them; `ENDED` is a run's that has ended. */
const PIDS = [4127, 4131];
const ENDED = 3984;
const pidOf = (start: number) => PIDS[start] ?? Number.NaN;
const lockOf = (pid: number) => `${String(pid).padStart(10)}\n`;
const nameOf = (display: number) => `\0/tmp/.X11-unix/X${display}`;
const socketOf = (display: number) => `/tmp/.X11-unix/X${display}`;

/** `state` with start `index` one step further on. */
async function further(state: State, index: number): Promise<State> {
  const table = new Map(state.table);
  const starts = state.starts.map((start) => ({ ...start, answers: [...start.answers] }));
  const start = starts[index];
  if (!start) throw new Error(`no start ${index}`);
  let stopped = () => {};
  const waits = new Promise<"waits">((resolve) => {
    stopped = () => resolve("waits");
  });
  const going: Going = {
    pid: pidOf(index),
    alive: (pid) => starts.some((each, at) => pidOf(at) === pid && !each.killed),
    table,
    answers: start.answers,
    at: 0,
    took: null,
    stopped,
  };
  const display = await steps.under.run(going, () => {
    const claimed = claimFreeDisplay().then((claim) => {
      const number = claim?.number ?? Number.NaN;
      steps.step(`starts Xvfb on :${number}`, () => {
        steps.make(table, nameOf(number), String(pidOf(index)));
        table.set(socketOf(number), String(pidOf(index)));
      });
      return number;
    });
    return Promise.race([waits, claimed.catch(() => null)]);
  });
  if (display !== "waits") start.display = display;
  return { starts, table, last: `${index} ${going.took}`, before: state };
}

/** `state` with start `index` killed, or, once it is, with its Xvfb ended by its keeper. */
function ended(state: State, index: number): State {
  const table = new Map(state.table);
  const starts = [...state.starts];
  const start = starts[index];
  if (!start) throw new Error(`no start ${index}`);
  const runs = !start.killed && typeof start.display === "number";
  // The system takes back a name the process itself held; its Xvfb holds its own.
  if (!runs)
    for (const [name, holds] of table) if (holds === String(pidOf(index))) table.delete(name);
  starts[index] = { ...start, killed: runs ? "its Xvfb runs" : "all gone" };
  return {
    starts,
    table,
    last: `${index} ${start.killed ? "has its Xvfb ended" : "is killed"}`,
    before: state,
  };
}

/** The steps that led to `state`, first to last. */
function orderOf(state: State): string[] {
  const order: string[] = [];
  for (let at: State | undefined = state; at?.last; at = at.before) order.unshift(at.last);
  return order;
}

/**
 * Takes two starts through every order of their steps from `files`, the first killed before any
 * step or never: both run the same steps, so a kill of the other is this one's under another
 * number. Answers the displays each end gave the starts not killed, and each order that broke the
 * rule.
 */
async function everyOrder(files: [string, string][]) {
  const starts = PIDS.map((): Start => ({ answers: [] }));
  const waiting: State[] = [{ starts, table: new Map(files) }];
  const met = new Set<string>();
  const given = new Set<string>();
  const broken: string[] = [];
  for (let state = waiting.pop(); state; state = waiting.pop()) {
    const key = JSON.stringify([state.starts, [...state.table].sort()]);
    if (met.has(key)) continue;
    met.add(key);
    const going = state.starts.flatMap((start, index) =>
      start.killed || start.display !== undefined ? [] : [index],
    );
    for (const index of going) waiting.push(await further(state, index));
    if (state.starts[0]?.killed !== "all gone") waiting.push(ended(state, 0));
    if (going.length > 0) continue;
    const displays = state.starts.flatMap((start) => (start.killed ? [] : [start.display]));
    given.add(displays.join(", "));
    const turnLeft = state.starts.some(
      (start, index) =>
        !start.killed &&
        [...state.table].some(
          ([name, holds]) => name.startsWith("/tmp/.tX") && holds === lockOf(pidOf(index)),
        ),
    );
    if (turnLeft || displays.includes(null) || new Set(displays).size < displays.length)
      broken.push([...orderOf(state), `given: ${displays.join(", ")}`].join("\n"));
  }
  return { given: [...given].sort(), broken };
}

describe("two runs starting together on a computer with no screen", () => {
  it.each<{ from: string; files: [string, string][] }>([
    { from: "with no lock left", files: [] },
    { from: "after an ended run left its lock", files: [["/tmp/.X0-lock", lockOf(ENDED)]] },
  ])("each get a display of their own in every order of their steps, $from", async ({ files }) => {
    const { given, broken } = await everyOrder(files);
    expect(broken[0]).toBeUndefined();
    // The lowest display is given out, a left lock taken over, whichever start comes first; and
    // to the one left where the other is killed.
    expect(given).toEqual(["0", "0, 1", "1", "1, 0"]);
  });
});
