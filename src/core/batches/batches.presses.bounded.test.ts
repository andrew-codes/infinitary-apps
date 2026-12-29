import type { BatchChange } from "@shared/batches";
import { describe, expect, it } from "vitest";
import { type PushCut, REPO, setup } from "../../../tests/helpers/batchesHarness";

// Intent: the captain's report, "i clicked 'start now' on the batch panel ... i don't see the
// batch actually starting", and the fix it was given; and the captain's ask "stop current batch",
// which "Close it: changes go back in line, paused" answers. The rules, in plain words:
// 1. Every Start now, Pause and Resume is answered while a pass still runs, whatever it waits on.
// 2. Once nothing runs, every press was carried out, in the order pressed: new batches are paused
//    exactly when Pause or Stop was the last press taken, and a batch is open exactly when a Start
//    now was taken since the last Stop. None waits, whatever restarts and cut pushes came between.
// 3. No press opens a batch but Start now, and each opens at most one: one pull request.
// 4. The line is combined at most once for each batch, however its push was cut.
//
// Bounded check: every sequence of up to `BOUND` events below, on the real `Batches` over its
// saved record, with one change waiting under a gap that never passes, so only Start now can
// form its batch.

const LEGEND: BatchChange = {
  taskId: "t-legend",
  branch: "inf/chart-legend",
  head: "0f9e8d7c6b5a49382716f5e4d3c2b1a009182736",
  title: "fix(chart): keep the legend inside the chart",
  body: "- The legend no longer overlaps the bars.",
  at: 3_000,
};
const EXPORT: BatchChange = {
  taskId: "t-export",
  branch: "inf/export-csv",
  head: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
  title: "feat(export): add a CSV export",
  body: "- A report exports as CSV.",
  at: 4_000,
};

type Press = "start-now" | "pause" | "resume" | "stop";
type Event = Press | "slow-pass" | "slow-checks" | "pass-ends" | "restart" | PushCut;
const EVENTS: readonly Event[] = [
  "start-now",
  "pause",
  "resume",
  "stop",
  "slow-pass",
  "slow-checks",
  "pass-ends",
  "restart",
  "landed",
  "lands-later",
  "lost",
];
const BOUND = 3;
const HOUR = 60 * 60 * 1000;
const YEAR_MINUTES = 365 * 24 * 60;

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A batch that merged, so the gap runs from it, and `EXPORT` waiting in line behind it. */
async function waiting() {
  const home = setup();
  home.repos.configure(REPO, { batchGap: YEAR_MINUTES });
  await home.approve(LEGEND);
  await home.pass();
  home.host.land(31, "rebase");
  await home.pass();
  await home.approve(EXPORT);
  await home.pass();
  return home;
}

async function play(sequence: readonly Event[]): Promise<string[]> {
  const broken: string[] = [];
  const home = await waiting();
  const combines = home.heard.combinedOn.length;
  const held: (() => void)[] = [];
  const letGo = () => {
    for (const go of held.splice(0)) go();
  };
  /** Each press in the order pressed, and whether it was taken once it was answered. */
  const presses: { press: Press; taken?: boolean }[] = [];
  for (const event of sequence) {
    switch (event) {
      case "start-now":
      case "pause":
      case "resume": {
        let answer: unknown = "waiting";
        void home.batches.control(REPO, { control: event }).then((value) => {
          answer = value;
        });
        await Promise.resolve();
        await Promise.resolve();
        if (answer === "waiting") broken.push(`1: ${event} was not answered at once`);
        // Refused only while a batch is open, which leaves everything as it was.
        if (answer === undefined) presses.push({ press: event, taken: true });
        else if (!home.record().open) broken.push(`2: ${event} was refused with no batch open`);
        break;
      }
      case "stop": {
        const pressed: (typeof presses)[number] = { press: event };
        presses.push(pressed);
        const head = home.record().open?.head ?? LEGEND.head;
        // A Stop is not saved: one still waiting when its app closes goes with it.
        void home.batches.control(REPO, { control: "stop", head }).then(
          (refused) => {
            pressed.taken = refused === undefined;
          },
          () => {
            pressed.taken = false;
          },
        );
        break;
      }
      case "slow-pass":
        home.advance(HOUR);
        held.push(home.holdPasses());
        void home.pass();
        break;
      case "slow-checks":
        held.push(home.slowRead("checks"));
        break;
      case "pass-ends":
        letGo();
        break;
      case "restart":
        letGo();
        void home.restart();
        break;
      default:
        home.cutPushes(event);
    }
    await settle();
  }
  letGo();
  // Each pass sends a kept push at least once, and each cut in the sequence ends one.
  for (let pass = 0; pass <= sequence.length + 1; pass++) await home.pass();

  let paused = false;
  let open = false;
  let opened = 0;
  for (const { press } of presses.filter(({ taken }) => taken)) {
    paused = press === "pause" || press === "stop";
    if (press === "start-now" && !open) opened += 1;
    if (press === "start-now" || press === "stop") open = press === "start-now";
  }
  if (presses.some(({ taken }) => taken === undefined)) broken.push("2: a Stop was never answered");
  const { batchAsks } = home.repos.get(REPO) ?? {};
  if (batchAsks?.waiting.length) broken.push("2: a press still waits");
  if (batchAsks?.failed) broken.push(`2: a start failed: ${batchAsks.failed.reason}`);
  if (Boolean(home.record().paused) !== paused) broken.push(`2: paused reads ${!paused}`);
  if (Boolean(home.record().open) !== open) broken.push(`2: open reads ${!open}`);
  if (home.host.pulls.size - 1 !== opened)
    broken.push(`3: ${home.host.pulls.size - 1} pull requests opened`);
  if (home.heard.combinedOn.length - combines !== opened)
    broken.push(`4: ${home.heard.combinedOn.length - combines} combines`);
  return broken;
}

function* sequences(length: number): Generator<Event[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const head of sequences(length - 1)) for (const event of EVENTS) yield [...head, event];
}

describe("batch presses, across every short sequence", () => {
  it("answers each at once and carries each out once, whatever pass, restart or cut push comes between", async () => {
    const failures: string[] = [];
    let tried = 0;
    for (let length = 1; length <= BOUND; length++)
      for (const sequence of sequences(length)) {
        tried += 1;
        for (const words of await play(sequence)) failures.push(`${sequence.join(", ")}: ${words}`);
      }
    expect(failures.slice(0, 10)).toEqual([]);
    expect(tried).toBe(11 + 11 ** 2 + 11 ** 3);
  }, 120_000);
});
