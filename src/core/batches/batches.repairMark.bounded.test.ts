import type { BatchChange } from "@shared/batches";
import { describe, expect, it } from "vitest";
import { failed, REPO, setup } from "../../../tests/helpers/batchesHarness";
import { BATCH_WORDS } from "./words";

// Intent: the captain's question about a held batch, "why no one repairing this?", asked while its
// repair was at work, and the fix it was given (INF-19750). The rules, in plain words:
// 1. A repair filed for a held batch is recorded at once, whatever pass runs then.
// 2. From then on the batch names that task as its repair, whatever pass, press or restart comes
//    next, until the task closes, the batch ends, or a later filing or an answered declaration
//    names another task.
// 3. A batch that forms after it names no repair filed for the batch before it.
//
// Bounded check: every sequence of up to `BOUND` events below, on the real `Batches` over its
// saved record, each from a quiet held batch and from one whose pass already runs. A slow pass
// holds the record it read across the events after it, then saves it.

const change = (taskId: string, head: string, title: string, at: number): BatchChange => ({
  taskId,
  branch: `inf/${taskId}`,
  head,
  title,
  body: "",
  at,
});
const PARSER = change(
  "t-parser",
  "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
  "fix(parser): read dates with a time zone",
  1_000,
);
const EXPORT = change(
  "t-export",
  "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
  "feat(export): add a CSV export",
  2_000,
);
const LEGEND = change(
  "t-legend",
  "0f9e8d7c6b5a49382716f5e4d3c2b1a009182736",
  "fix(chart): keep the legend inside the chart",
  3_000,
);

const EVENTS = [
  "file",
  "declare",
  "close",
  "pause",
  "slow-pass",
  "pass-ends",
  "restart",
  "merged-by-hand",
] as const;
type Event = (typeof EVENTS)[number];
const BOUND = 3;

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** An open batch of two changes, held for its failed checks. */
async function held() {
  const home = setup();
  // Both before any pass, so one batch takes the whole line and none forms once it merged.
  await Promise.all([home.approve(PARSER), home.approve(EXPORT)]);
  await home.pass();
  home.host.report([failed("unit-tests")]);
  await home.pass();
  return home;
}

async function play(sequence: readonly Event[]): Promise<string[]> {
  const broken: string[] = [];
  const home = await held();
  let letGo: (() => void) | undefined;
  const passEnds = () => {
    home.host.pullWaits = undefined;
    letGo?.();
    letGo = undefined;
  };
  let repair: string | undefined;
  let landed = false;
  /** A pass read the merge, so the batch is over. */
  let ended = false;
  const named = () => {
    const task = home.record().open?.repair;
    return task && !home.closedTasks.has(task) ? task : undefined;
  };
  for (const [index, event] of sequence.entries()) {
    const task = `t-repair-${index + 1}`;
    switch (event) {
      case "file": {
        const answer: unknown = home.batches.markRepair(REPO, task);
        if (answer !== (ended ? BATCH_WORDS.noRepairHeld : undefined))
          broken.push(`1: filing ${task} answered ${String(answer)}`);
        if (!ended) repair = task;
        if (named() !== repair) broken.push(`1: ${String(named())} is named as ${task} is filed`);
        break;
      }
      case "declare":
        // It takes the project's turn, so it names its task once it is answered.
        void home.batches.declareFix(REPO, task).then(
          (refused) => {
            if (refused === undefined) repair = task;
          },
          () => {},
        );
        break;
      case "close":
        if (repair) home.closedTasks.add(repair);
        repair = undefined;
        break;
      case "pause":
        void home.batches.control(REPO, { control: "pause" });
        break;
      case "slow-pass":
        // Another check failed since, so the pass saves the record it read once it goes on.
        home.host.report([failed("unit-tests"), failed(`lint-${index}`)]);
        if (!letGo) home.host.pullWaits = new Promise((resolve) => (letGo = resolve));
        void home.pass();
        break;
      case "pass-ends":
        passEnds();
        break;
      case "restart":
        passEnds();
        void home.restart();
        break;
      case "merged-by-hand":
        if (!landed) home.host.land(31, "rebase");
        landed = true;
        if (!letGo) void home.pass();
    }
    await settle();
    ended ||= landed && !letGo;
    if (ended) repair = undefined;
    if (named() !== repair)
      broken.push(`2: after ${event}, ${String(named())} is named, not ${String(repair)}`);
  }
  passEnds();
  await home.pass();
  await home.pass();
  if (landed) repair = undefined;
  if (home.record().open?.repair !== repair)
    broken.push(`2: at the end ${String(home.record().open?.repair)}, not ${String(repair)}`);
  if (home.repos.get(REPO)?.batchAsks?.repair) broken.push("2: the filing still waits");
  if (landed) {
    await home.batches.control(REPO, { control: "resume" });
    await home.approve(LEGEND);
    await home.pass();
    home.host.report([failed("unit-tests")]);
    await home.pass();
    if (!home.open().hold) broken.push("3: the next batch was not held");
    if (home.open().repair) broken.push(`3: the next batch names ${home.open().repair}`);
  }
  return broken;
}

function* sequences(length: number): Generator<Event[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const head of sequences(length - 1)) for (const event of EVENTS) yield [...head, event];
}

describe("a held batch's filed repair, across every short sequence", () => {
  it("is named from its filing on, whatever pass, press or restart comes between", async () => {
    const failures: string[] = [];
    let tried = 0;
    for (let length = 1; length <= BOUND; length++)
      for (const events of sequences(length))
        for (const sequence of [events, ["slow-pass", ...events] as const]) {
          tried += 1;
          for (const words of await play(sequence))
            failures.push(`${sequence.join(", ")}: ${words}`);
        }
    expect(failures.slice(0, 10)).toEqual([]);
    expect(tried).toBe(2 * (8 + 8 ** 2 + 8 ** 3));
  }, 120_000);
});
