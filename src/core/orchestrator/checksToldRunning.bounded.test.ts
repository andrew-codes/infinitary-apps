import { expect, it, vi } from "vitest";
import { FakeForge, insertTask, setup } from "../../../tests/helpers/prCiHarness";
import { type ForgeChange, type ForgeCheck, type ForgeCheckState, ForgeError } from "../forge";
import { InboxStore } from "../storage/inboxStore";
import { seedProject } from "../workspace/seedProject";
import { CHECK_REFRESH_MS, CHECK_WATCH_BOUND_MS, CheckWatcher } from "./checkWatch";

/**
 * The rule (outside request #1748, the approved plan of INF-18611, part 2;
 * docs/forge.md, "The check watch"): while a version's own checks run, its
 * crewmate hears of them once at the first failure and once when they end.
 * Told at the two-hour bound that they still run, it hears no more of their
 * running alone and no watch stands on it again; a new check, a changed
 * result and their end are still heard.
 *
 * Bounded checks over the real reader, `check_change`, watcher, task record
 * and inbox, for a pull request and for a pushed branch. Only the host's
 * check list and the clock are the test's own. After every notice the
 * crewmate answers, and the end of its turn is what brings the next read.
 */

const TASK = "ab12cd34";
const MINUTE = 60_000;
const KINDS = ["pull request", "pushed branch"] as const;
type Kind = (typeof KINDS)[number];

// Hundreds of whole runs in one test: the slowest took 1.6 s at its fastest on a Mac.
vi.setConfig({ testTimeout: 10_000 });

class RunForge extends FakeForge {
  items: ForgeCheck[] = [];
  override async checks() {
    if (this.fail.checks) throw this.fail.checks;
    return { items: this.items.map((item) => ({ ...item })) };
  }
}

const check = (name: string, state: ForgeCheckState): ForgeCheck => ({ name, state });

async function harness(kind: Kind) {
  let now = 1_000_000;
  const forge = new RunForge();
  const { tasks, service, db, paths } = setup({ forge, now: () => now });
  seedProject(db, { id: "meter", path: paths, name: "meter", delivery: "direct-pr" });
  insertTask(tasks, { repoId: "meter", repoDir: paths });
  const inbox = new InboxStore(db, { now: () => now });
  const heard: string[] = [];
  const answer = () => {
    tasks.turns.endIdle(TASK);
    tasks.turns.markIdle(TASK, { at: now + 1 });
  };
  const start = () =>
    new CheckWatcher({
      tasks,
      inbox,
      readsBranch: () => kind === "pushed branch",
      read: (taskId) => service.checks.readWatched(taskId),
      steer: async (taskId, wake) => {
        if (wake.facts?.kind !== "checks-settled") throw new Error("another wake");
        heard.push(wake.facts.outcome);
        if (wake.once) inbox.enqueueSteerOnce(taskId, { ...wake, once: wake.once });
        answer();
      },
    });
  let watcher = start();
  const pass = async (ms: number) => {
    for (const end = now + ms; now < end; ) {
      now += MINUTE;
      await watcher.poll(now);
    }
  };
  let version = 0;
  return {
    forge,
    heard,
    answer,
    pass,
    watched: () => tasks.get(TASK)?.delivery?.ciWatch !== undefined,
    restart: () => {
      watcher = start();
    },
    reads: () => service.checkTool.checkForCrew(TASK),
    /** A version whose first workflow finished and was read, before its other checks start. */
    push: async (title: ForgeCheckState = "success") => {
      version += 1;
      const change = {
        url: "https://github.com/x/y/pull/23",
        branch: "fm/task-ab12cd34",
        headSha: `feed${String(version).padStart(4, "0")}`,
        ...(kind === "pull request" ? { number: 23 } : {}),
      } satisfies ForgeChange;
      forge.change = change;
      forge.items = [check("title", title)];
      await service.checkTool.checkForCrew(TASK);
      answer();
      heard.length = 0;
    },
    /** The one long read past the watch's bound, without the reads between. */
    toBound: async (refused?: Error) => {
      now += CHECK_WATCH_BOUND_MS;
      forge.fail = refused ? { checks: refused } : {};
      await watcher.poll(now);
      forge.fail = {};
    },
  };
}

const ORDERS = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];

it.each(KINDS)(
  "tells a %s's crewmate the first failure and the end, for every order and result of three checks",
  async (kind) => {
    const run = await harness(kind);
    for (const order of ORDERS)
      for (let results = 0; results < 8; results++) {
        await run.push();
        const names = ["lint", "unit", "journeys"];
        run.forge.items.push(...names.map((name) => check(name, "pending")));
        await run.pass(CHECK_REFRESH_MS);
        const ends = order.map((index) => (results & (1 << index) ? "failure" : "success"));
        for (const [at, index] of order.entries()) {
          run.forge.items[index + 1] = check(names[index] as string, ends[at] as ForgeCheckState);
          await run.pass(2 * MINUTE);
        }
        const failedEarly = ends.slice(0, 2).includes("failure");
        const why = `order ${order}, results ${ends}`;
        expect(run.heard, why).toEqual(failedEarly ? ["first-failure", "finished"] : ["finished"]);
        await run.pass(2 * CHECK_REFRESH_MS);
        expect(run.heard, why).toHaveLength(failedEarly ? 2 : 1);
      }
  },
);

it.each(KINDS)(
  "does not repeat to a %s's crewmate a failure it read before the other checks started",
  async (kind) => {
    const run = await harness(kind);
    await run.push("failure");
    run.forge.items.push(check("unit", "pending"));
    await run.pass(CHECK_REFRESH_MS);
    run.forge.items[1] = check("unit", "success");
    await run.pass(CHECK_REFRESH_MS);
    expect(run.heard).toEqual(["finished"]);
  },
);

it.each(KINDS)(
  "starts no new watch on a %s whose bound met a host that did not answer",
  async (kind) => {
    const run = await harness(kind);
    await run.push();
    run.forge.items.push(check("unit", "pending"));
    await run.pass(MINUTE);
    await run.toBound(new ForgeError("transient", "GitHub answered 502."));
    await run.pass(2 * CHECK_REFRESH_MS);
    expect(run.heard).toEqual(["unreadable"]);
    expect(run.watched()).toBe(false);
  },
);

const EVENTS = ["answers", "reads", "queue", "restart", "passes", "fails", "starts"] as const;
type Event = (typeof EVENTS)[number];
const NEWS: readonly Event[] = ["passes", "fails", "starts"];

it.each(KINDS.flatMap((kind) => EVENTS.map((first) => [kind, first] as const)))(
  "tells a %s's crewmate once at the bound, then only news and the end, for every three events that begin with %s",
  async (kind, first) => {
    const run = await harness(kind);
    for (const second of EVENTS)
      for (const third of EVENTS) {
        const events = [first, second, third];
        const why = events.join(", ");
        await run.push();
        const running = () => run.forge.items.filter((item) => item.state === "pending");
        for (let n = 0; n < 5; n++) run.forge.items.push(check(`shard-${n}`, "pending"));
        await run.pass(MINUTE);
        await run.toBound();
        expect(run.heard, why).toEqual(["timed-out"]);

        let news = 0;
        let failed = false;
        for (const [step, event] of events.entries()) {
          const [next] = running();
          if (!next) throw new Error("no check runs");
          if (event === "answers") run.answer();
          if (event === "reads") {
            expect(await run.reads(), why).toContain(
              news > 0 && kind === "pushed branch"
                ? "The app is watching these checks"
                : "still run past the app's two-hour watch",
            );
            run.answer();
          }
          if (event === "queue")
            Object.assign(next, next.queued ? { queued: undefined } : { queued: true });
          if (event === "restart") run.restart();
          if (event === "passes") next.state = "success";
          if (event === "fails") next.state = "failure";
          if (event === "starts") run.forge.items.push(check(`late-${step}`, "pending"));
          if (NEWS.includes(event)) news += 1;
          failed ||= event === "fails";
          await run.pass(CHECK_REFRESH_MS + MINUTE);
          // A pull request's news goes out as it is read; a pushed branch's starts a watch.
          const after = run.heard.slice(1);
          if (kind === "pull request") {
            expect(after, why).toEqual(Array(news).fill("observed"));
            expect(run.watched(), why).toBe(false);
          } else {
            expect(after, why).toEqual(failed ? ["first-failure"] : []);
            expect(run.watched(), why).toBe(news > 0);
          }
        }

        const before = run.heard.length;
        for (const item of running()) item.state = "success";
        await run.pass(2 * CHECK_REFRESH_MS + 2 * MINUTE);
        const watched = kind === "pushed branch" && news > 0;
        expect(run.heard.slice(before), why).toEqual([watched ? "finished" : "observed"]);
      }
  },
);
