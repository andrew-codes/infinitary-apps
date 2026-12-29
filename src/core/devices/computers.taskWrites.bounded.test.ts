import type { DeviceView } from "@shared/devices";
import { afterEach, describe, expect, it, vi } from "vitest";
import { homeAt, stops } from "../../../tests/helpers/computersHome";
import { seedTask } from "../tasks/seedTask";

// INF-17219: "A task write that changes nothing the computers list shows no
// longer reads every project and rebuilds that list on the main thread, and a
// burst of task writes rebuilds it at most once ... with the list still right
// after each change." The rule, in one sentence: once a turn's task writes are
// in, the list last pushed says what a fresh read of it says, and those writes
// built it once when they moved something it shows and never otherwise,
// whatever the writes were and whatever else read or pushed it in between.
//
// A bounded check: every sequence of these steps up to BOUND long, each from one
// task running on the computer, on the real task writer, project registry and
// list, with only the connection stood in. What each push must say is counted by
// the test from the steps it took.

const BOUND = 3;
const STEPS = [
  /** A task starts on the computer. */
  "task-starts",
  /** An independent review starts there, which a carry would leave behind. */
  "review-starts",
  /** A task there goes on here instead. */
  "task-moves-here",
  /** A task there closes. */
  "task-closes",
  /** An update stops a task there, which waits to start again. */
  "update-stops",
  /** That task is renamed, which the list's Resuming work says. */
  "task-renamed",
  /** A write that moves nothing listed: a run watch's next reading. */
  "nothing-listed",
  /** The computer goes out of reach or comes back, which pushes the list by itself. */
  "reach-moves",
  /** Something else reads the list, as Settings does. */
  "list-read",
  /** The turn ends; the steps after it are in a turn of their own. */
  "turn-ends",
] as const;
type Step = (typeof STEPS)[number];

function* sequences(length: number): Generator<Step[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const shorter of sequences(length - 1)) for (const step of STEPS) yield [...shorter, step];
}

const turnEnds = () => new Promise<void>((resolve) => setImmediate(resolve));

afterEach(() => {
  for (const stop of stops.splice(0).reverse()) stop();
});

/** One home that every sequence plays on, and what the sequence's steps have made true so far. */
function world() {
  let inboxVersion = 0;
  const resuming: { id: string; title: string }[] = [];
  const there: { id: string; review: boolean }[] = [];
  const home = homeAt("192.168.65.2", undefined, {
    resumingTasks: () =>
      new Map(resuming.length > 0 ? [[home.deviceId, resuming.map(({ title }) => title)]] : []),
    resumingVersion: () => inboxVersion,
  });
  const { tasks, connection, computers, deviceId, pushed, repos } = home;
  seedTask(tasks, { id: "here", title: "Chart the harbour", status: "idle" });
  let inReach = false;
  let made = 0;
  const builds = vi.spyOn(repos, "list");

  const facts = () => ({
    tasks: there.length,
    movable: there.filter(({ review }) => !review).length,
    resuming: resuming.map(({ title }) => title),
  });
  /** What the last push had to say, as text. */
  let told = "";
  /** The builds the steps that read or push the list by themselves made this turn. */
  let others = 0;
  const byItself = (run: () => void) => {
    const before = builds.mock.calls.length;
    run();
    others += builds.mock.calls.length - before;
  };
  const start = (review: boolean) => {
    made += 1;
    const id = `there-${made}`;
    seedTask(tasks, {
      id,
      title: `Chart the harbour ${made}`,
      status: "idle",
      deviceId,
      ...(review ? { shape: { kind: "review" as const } } : {}),
    });
    there.push({ id, review });
  };
  const leaves = (act: (id: string) => void) => {
    const task = there.shift();
    if (!task) return;
    const at = resuming.findIndex(({ id }) => id === task.id);
    if (at >= 0) {
      resuming.splice(at, 1);
      inboxVersion += 1;
    }
    act(task.id);
  };
  const steps: Record<Exclude<Step, "turn-ends">, () => void> = {
    "task-starts": () => start(false),
    "review-starts": () => start(true),
    "task-moves-here": () => leaves((id) => tasks.placement.setDevice(id, null)),
    "task-closes": () =>
      leaves((id) => tasks.close(id, { status: "dropped", reason: "cancelled", actor: "host" })),
    "update-stops": () => {
      const task = there.find(({ id }) => !resuming.some((each) => each.id === id));
      if (!task) return;
      resuming.push({ id: task.id, title: tasks.get(task.id)?.title as string });
      inboxVersion += 1;
      tasks.turns.setActivity(task.id, "interrupted");
    },
    "task-renamed": () => {
      const task = resuming[0];
      if (!task) return;
      made += 1;
      task.title = `Chart the harbour ${made}`;
      tasks.updateFields(task.id, { title: task.title }, "captain");
    },
    "nothing-listed": () => {
      made += 1;
      tasks.updateFields("here", { title: `Chart the harbour ${made}` }, "captain");
    },
    "reach-moves": () => {
      inReach = !inReach;
      byItself(() => connection.tell({ deviceId, contact: inReach ? "in-reach" : "gone" }));
      told = JSON.stringify(facts());
    },
    "list-read": () => byItself(() => computers.list()),
  };
  const shownOf = (list: DeviceView[] | undefined) => {
    const row = list?.find((device) => device.id === deviceId);
    return {
      tasks: row?.tasks,
      carriesOn: row?.carriesOn ?? 0,
      resuming: row?.updateWork?.state === "resuming" ? row.updateWork.tasks : [],
    };
  };
  return {
    act: (step: Exclude<Step, "turn-ends">) => steps[step](),
    /** Back to one task running there, out of reach, in a turn of its own. */
    async startOver() {
      while (there.length > 0) steps["task-closes"]();
      if (inReach) steps["reach-moves"]();
      start(false);
      await this.endTurn();
      pushed.splice(0, pushed.length - 1);
    },
    /** Ends the turn; answers what its writes did and what the list says, each beside what it must be. */
    async endTurn() {
      const moved = JSON.stringify(facts()) !== told;
      await turnEnds();
      told = JSON.stringify(facts());
      const built = builds.mock.calls.length - others;
      builds.mockClear();
      others = 0;
      const last = pushed.at(-1);
      let fresh: DeviceView[] = [];
      byItself(() => {
        fresh = computers.list();
      });
      const now = facts();
      return {
        got: {
          built,
          fresh: JSON.stringify(last) === JSON.stringify(fresh),
          ...shownOf(last),
        },
        want: {
          built: moved ? 1 : 0,
          fresh: true,
          tasks: now.tasks,
          // Out of reach, the tasks a carry would take: every one but a review.
          carriesOn: inReach ? 0 : now.movable,
          resuming: now.resuming,
        },
      };
    },
  };
}

describe(`your devices once each turn's task writes are in, in every order up to ${BOUND} steps`, () => {
  it.each(STEPS)("says what a fresh read says, built once at most, from %s on", async (first) => {
    const home = world();
    const wrong: object[] = [];
    let played = 0;
    for (let rest = 0; rest < BOUND; rest += 1)
      for (const later of sequences(rest)) {
        const sequence = [first, ...later];
        const check = async () => {
          const { got, want } = await home.endTurn();
          if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push({ sequence, got, want });
        };
        played += 1;
        await home.startOver();
        for (const step of sequence) {
          if (step === "turn-ends") await check();
          else home.act(step);
        }
        await check();
      }
    expect(wrong.slice(0, 3)).toEqual([]);
    expect(played).toBe(1 + 10 + 100);
  });
});
