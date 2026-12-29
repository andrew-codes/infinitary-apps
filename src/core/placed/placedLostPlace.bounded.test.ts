import * as fs from "node:fs";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { InvokeRequest } from "@shared/ipc";
import type { PlacedEvent, PlacedEventRecord } from "@shared/work";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { computerSelectors } from "../../../tests/helpers/accountSelectors";
import { freshDatabase } from "../../../tests/helpers/database";
import { fakeBinding, fakeSessionFactory } from "../../../tests/helpers/fakeSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { steppedOutbox } from "../../../tests/helpers/steppedOutbox";
import { CONTRACT_CHANGES } from "../connection/contractChanges";
import { PlacedTasks } from "../helper/placedTasks";
import { SessionHost } from "../helper/sessionHost";
import { crewmateSessionSpec } from "../orchestrator/crewSession";
import { appPathsFor, crewmatePlacedDir } from "../paths";
import { PI_CONTROL_PROFILE } from "../pi/controlProfile";
import type { ModelSession } from "../session/session";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import type { PlacedHost } from "./crewMachines";
import { PlacedLedger } from "./placedLedger";
import { PlacedSession } from "./placedSession";
import { PlacedSessions } from "./placedSessions";
import { WorkDevices } from "./workDevices";

/**
 * Formal verification, bounded check (INF-18772; docs/helper/place-the-home-lost.md). A computer that runs a task's conversation lets go of each
 * event its home says is kept, and the home's save of its place can fail, or be
 * lost to a power cut. Whatever happens in whichever order:
 *
 * 1. the home says an event is kept only once its saved place covers it, or
 *    that computer had already let go of it;
 * 2. once the home is back and has read what that computer holds, it is
 *    caught up: the task's next message starts a turn there and its end is heard;
 * 3. every event is heard by some run of the home, and each run hears its
 *    events once each and in order.
 *
 * Every order of up to `BOUND` steps, each followed by the home's return and one
 * more message, on the real PlacedSessions, SessionHost and outbox code. Bounded
 * rather than a spec check: the hard cases are the places a restart can read, few
 * enough to run every one. An older computer names no event it let go of, so with
 * it a save may fail but no power cut comes. Not reached: a stop between an event's
 * arrival and its answer, a power cut on the other computer, a cut that takes the
 * newest of the home's database and a report given again (`placedLostPlace.test.ts`
 * has both), and more than one task or stay.
 */
const BOUND = 5;
const TASK = "t-placed";
const THERE = "work-computer";
const MODEL = { provider: "anthropic-claude", id: "claude-fable-5-2" };

/**
 * `message`: a model message of the running turn ends there, in a turn the home
 * asks for when none runs. `end`: the running turn ends there. `disk`: the
 * home's saves start to fail, or work again. `stop`: the home stops. `start`: it
 * starts on what its files hold; `cut` and `wiped`: on the place saved before
 * the newest one, or on none, as a power cut can leave it.
 */
type Step = "message" | "end" | "disk" | "stop" | "start" | "cut" | "wiped";

/** The real file system without its syncs, which nothing here loses. */
const unsynced = { ...fs, fsyncSync: () => {} } as typeof fs;

const turnOfLoop = () => new Promise((resolve) => setImmediate(resolve));

/** Runs one order; answers which steps could come next, and each rule it broke. */
async function run(
  steps: readonly Step[],
  older: boolean,
): Promise<{ next: Step[]; broken: string[] }> {
  const dir = scratchDir("infinitary-lost-place-");
  const paths = appPathsFor(join(dir, "home"));
  const placeFile = join(crewmatePlacedDir(paths, TASK), "state.json");
  const db = freshDatabase();
  const tasks = new TaskService({ db, now: () => Date.now() });
  seedTask(tasks, { id: TASK, title: "Footer", status: "running", deviceId: THERE });

  const broken: string[] = [];
  let doing = "";
  const broke = (what: string) => {
    broken.push(`${steps.join(", ")} (${doing}): ${what}`);
  };

  // The computer: its real host and outbox, the writer's thread run a step at a time.
  const writer = steppedOutbox(unsynced);
  const thereTasks = Object.assign(new PlacedTasks(join(dir, "there"), undefined, writer.factory), {
    applied: () => {},
  });
  const crew = fakeSessionFactory();
  let home: Awaited<ReturnType<typeof startHome>> | undefined;
  const numbers = new WeakMap<PlacedEvent, number>();
  type Batch = InvokeRequest<"inf:work:events">[0];
  let over = false;
  const heardBy = async (at: NonNullable<typeof home>, batch: Batch) => {
    // As over a connection, never within one turn of the loop, and never once this order is over.
    await turnOfLoop();
    if (over) return new Promise<never>(() => {});
    for (const { seq, event } of batch.events as PlacedEventRecord[]) numbers.set(event, seq);
    const before = thereTasks.state(TASK).kept;
    const answer = await at.placed.answer(THERE, "inf:work:events", batch);
    const saved = new PlacedLedger(crewmatePlacedDir(paths, TASK)).place().kept;
    if (answer.kept > Math.max(saved, before))
      broke(`says ${answer.kept} is kept with ${saved} saved and ${before} let go of there`);
    return answer;
  };
  /** What each side has asked the other and not been answered, but for what waits for the home. */
  const asked = new Set<Promise<unknown>>();
  const asking = <T>(answer: Promise<T>): Promise<T> => {
    const over = answer.then(
      () => {},
      () => {},
    );
    asked.add(over);
    void over.then(() => asked.delete(over));
    return answer;
  };
  /** Asked while the home was away: that computer asks it again on each new connection. */
  const waiting: ((at: NonNullable<typeof home>) => void)[] = [];
  const there = new SessionHost({
    tasks: thereTasks,
    factories: { pi: crew },
    bind: async () => fakeBinding(),
    log: () => {},
    ask: (async (channel: string, [batch]: [Batch]) => {
      if (channel !== "inf:work:events") throw new Error(`${channel} is not asked here.`);
      if (home) return asking(heardBy(home, batch));
      return new Promise((resolve, reject) => {
        waiting.push((at) => void asking(heardBy(at, batch)).then(resolve, reject));
      });
    }) as ConstructorParameters<typeof SessionHost>[0]["ask"],
  });

  /** The places a restart could read: what each save that worked left in the file. */
  const places: string[] = [];
  let failing = false;
  const keepPlace = PlacedLedger.prototype.keepPlace;
  const saves = vi.spyOn(PlacedLedger.prototype, "keepPlace").mockImplementation(async function (
    this: PlacedLedger,
    ...place
  ) {
    if (failing) throw new Error("ENOSPC: no space left on device, write");
    await keepPlace.apply(this, place);
    places.push(readFileSync(placeFile, "utf8"));
  });

  /** The events each run of the home heard, by number. */
  const heard: number[][] = [];
  const take = PlacedSession.prototype.take;
  const takes = vi.spyOn(PlacedSession.prototype, "take").mockImplementation(function (
    this: PlacedSession,
    event,
  ) {
    heard.at(-1)?.push(numbers.get(event) ?? Number.NaN);
    return take.call(this, event);
  });

  function startHome() {
    heard.push([]);
    const devices = new WorkDevices();
    let contact: (heard: { deviceId: string; contact: "in-reach" | "gone" }) => void = () => {};
    devices.attach({
      ask: (async (_deviceId: string, channel: string, args: unknown) => {
        const answer = await asking(there.answer(channel, args));
        if (channel !== "inf:session:roster" || !older) return answer;
        const roster = answer as { tasks: Record<string, unknown>[] };
        return { ...roster, tasks: roster.tasks.map(({ kept: _kept, ...row }) => row) };
      }) as Parameters<WorkDevices["attach"]>[0]["ask"],
      onWorkDevice: (listener) => {
        contact = listener;
        return () => {};
      },
      onViewDevice: () => () => {},
      onWorkVersion: (listener) => {
        listener(THERE, {
          contract: "10.1.0",
          app: "1.0.0",
          changes: CONTRACT_CHANGES.names,
        } as never);
        return () => {};
      },
    });
    const selectors = computerSelectors(() => null);
    const placed = new PlacedSessions({
      selectors: () => selectors,
      tasks,
      paths,
      devices,
      profiles: { pi: PI_CONTROL_PROFILE },
      deviceName: () => "Work computer",
      projectName: () => undefined,
      broadcastEvent: () => {},
      now: () => Date.now(),
      log: () => {},
    });
    let session: ModelSession | undefined;
    const open = async () => {
      session ??= await placed.factories(THERE)?.pi?.open(
        crewmateSessionSpec(
          paths,
          {
            taskId: TASK,
            machineId: THERE,
            cwd: `/there/${TASK}`,
            model: MODEL,
            appCommandTool: true,
          },
          fakeBinding(),
        ),
      );
    };
    placed.serve({
      adopt: open,
      caughtUp: () => {},
      settled: () => {},
      jobExit: () => {},
      reopened: () => {},
    } satisfies Partial<PlacedHost> as unknown as PlacedHost);
    contact({ deviceId: THERE, contact: "in-reach" });
    there.reached();
    return { placed, open, session: () => session };
  }

  /** Steps the computer's writer until `answer` comes, since it can wait for a write. */
  const pumped = async (answer: Promise<unknown>) => {
    let done = false;
    const answered = answer.finally(() => {
      done = true;
    });
    answered.catch(() => {});
    while (!done) {
      while (writer.waiting()) writer.write();
      writer.hearAll();
      await turnOfLoop();
    }
    await answered;
  };
  /** Lets both sides go on until neither has asked the other anything for a while. */
  const quiet = async () => {
    for (let still = 0, rounds = 0; still < 6; still += 1, rounds += 1) {
      await pumped(Promise.all([home?.placed.settled(), home?.placed.answersWritten()]));
      if (asked.size === 0) continue;
      if (rounds > 200) return broke("the two sides ask each other the same without end");
      await pumped(Promise.all(asked));
      still = -1;
    }
  };
  const working = () => crew.sessions.at(-1)?.isStreaming() === true;
  /** The home gives the task a message, as its lane does once that computer is caught up. */
  const message = async (): Promise<{ ended: boolean }> => {
    const turn = { ended: false };
    if (!home?.placed.ready(THERE, TASK)) {
      broke("the home is not caught up, so the message waits");
      return turn;
    }
    await pumped(home.open());
    void home
      .session()
      ?.prompt("Go on.")
      .then(() => {
        turn.ended = true;
      });
    await quiet();
    if (!working()) broke("the message starts no turn there");
    return turn;
  };
  const end = async () => {
    crew.sessions.at(-1)?.settle();
    await quiet();
  };
  const startOn = async (place: string | undefined) => {
    if (place === undefined) rmSync(placeFile, { force: true });
    else writeFileSync(placeFile, place);
    if (place === undefined) places.length = 0;
    else places.push(place);
    home = startHome();
    for (const again of waiting.splice(0)) again(home);
    await quiet();
  };

  try {
    home = startHome();
    await quiet();
    await pumped(home.open());
    await quiet();
    for (const step of steps) {
      doing = step;
      if (step === "message") {
        if (!working()) await message();
        crew.sessions.at(-1)?.emit({ type: "turn_end", taskId: TASK });
        await quiet();
      } else if (step === "end") await end();
      else if (step === "disk") failing = !failing;
      else if (step === "stop") {
        await quiet();
        home = undefined;
      } else if (step === "start") await startOn(places.at(-1));
      else if (step === "cut") await startOn(places.at(-2));
      else await startOn(undefined);
    }
    const next: Step[] = home
      ? ["message", ...(working() ? (["end"] as const) : []), "disk", "stop"]
      : [
          ...(working() ? (["message", "end"] as const) : []),
          "start",
          ...(!older && places.length > 1 ? (["cut"] as const) : []),
          ...(!older && places.length > 0 ? (["wiped"] as const) : []),
        ];

    doing = "the next message";
    if (!home) await startOn(places.at(-1));
    if (working()) await end();
    const turn = await message();
    await end();
    if (!turn.ended) broke("the turn's end is never heard");
    const { seq } = thereTasks.state(TASK);
    const all = new Set(heard.flat());
    for (let event = 1; event <= seq; event += 1)
      if (!all.has(event)) broke(`event ${event} of ${seq} is never heard`);
    for (const events of heard)
      if (events.some((event, at) => at > 0 && event !== (events[at - 1] ?? 0) + 1))
        broke(`one run hears ${events.join(" ")}`);
    return { next, broken };
  } finally {
    over = true;
    saves.mockRestore();
    takes.mockRestore();
    db.close();
  }
}

describe("a place in a task's events that a save or a power cut lost", () => {
  it.each([
    { computer: "names what it let go of", older: false, orders: 431 },
    { computer: "is older and names none", older: true, orders: 354 },
  ])(
    `leaves nothing unheard in every order of up to ${BOUND} steps, with a computer that $computer`,
    async ({ older, orders }) => {
      onTestFinished(() => {
        vi.restoreAllMocks();
      });
      const broken: string[] = [];
      let ran = 0;
      const frontier: Step[][] = [[]];
      for (let steps = frontier.pop(); steps && broken.length < 5; steps = frontier.pop()) {
        const { next, broken: broke } = await run(steps, older);
        ran += 1;
        broken.push(...broke);
        if (steps.length < BOUND) for (const step of next) frontier.push([...steps, step]);
      }
      expect(broken).toEqual([]);
      // The orders it runs, so a check that stops short of them cannot pass.
      expect(ran).toBe(orders);
    },
    120_000,
  );
});
