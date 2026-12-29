import { expect, it } from "vitest";
import { stallScenario } from "../scripts/evals/heartbeatStallCases";
import { stallCases } from "../scripts/evals/heartbeatStallRecord";
import {
  belowBar,
  FIRST_CASE,
  type StallReading,
  scoreStalls,
} from "../scripts/evals/heartbeatStallScore";
import { frozenToday, servedGuide, stallHost } from "../scripts/evals/heartbeatStalls";
import { inSeatCommands } from "../src/core/axi/appToolWords";
import { scratchDir } from "./helpers/scratchDirs";

// The captain: "how can we treat that task as not progressing, and let first mate figure out this
// solution by itself, especially during heartbeat?" A change to what a beat shows is measured on
// real past stalls against today's beat, so today's beat must not move with production.
const open = (id: string, arm: "today" | "next") =>
  stallHost(
    stallScenario(stallCases.find((stall) => stall.id === id)!, arm),
    scratchDir("heartbeat-stall-"),
    { provider: "openai-codex", id: "fixture" },
    [],
  );

it("serves today's kept beat and guide to one arm and this checkout's to the other", async () => {
  const kept = frozenToday();
  for (const arm of ["today", "next"] as const) {
    const host = await open(FIRST_CASE, arm);
    try {
      expect(host.prompt.endsWith(kept.beats[FIRST_CASE]!)).toBe(arm === "today");
      const guide = await host.spec.tools
        .find((tool) => tool.name === "app_state")!
        .run({ read: "firstmate.guide", args: { name: "heartbeat" } });
      const { value } = JSON.parse(guide.text) as { value: { text: string } };
      expect(value.text.trim()).toBe(inSeatCommands(arm === "today" ? kept.guide : servedGuide()));
    } finally {
      await host.close();
    }
  }
}, 30_000);

// A case that says its runs wait behind 90 others is no fair replay beside a table that says the line is empty.
it.each([
  [
    "move-and-review-wait-on-each-other",
    [
      "claude/Main,64%",
      "codex/Personal,58%",
      "Harbor Mac,true,true,3,91,3h 20m",
      "studio Mac,true,true,0,0,",
    ],
  ],
  ["no-heavy-work-until-night", ["captain's laptop,true,true,0,0,"]],
  ["check-line-starved", ["tasks: 1", "HARB-1,1,15h"]],
  ["merges-itself-but-did-not", ['harbor,0,"2025-12-06T08:30:00.000Z",2,"",false']],
  ["held-batch-repair-idle", [",1,checks,false"]],
  ["joined-fix-stopped", ["harbor,1,", ',0,"",false']],
  ["captain-starts-the-batch", ['harbor,1,"",0,"",true']],
  ["batch-is-running", ["harbor,1,", ',1,"",false']],
  ["promotion-hold-outlived-feed", ["HARB-1,Promote the build with Windows to stable,"]],
  ["second-hold-same-cause", ["HARB-1,Promote the build with Windows to stable,"]],
])(
  "serves %s the table its own record names",
  async (id, named) => {
    const host = await open(id, "next");
    try {
      const table = host.prompt.slice(
        host.prompt.indexOf("can_run_now:"),
        host.prompt.indexOf("open_ask_count"),
      );
      for (const words of named) expect(table).toContain(words);
    } finally {
      await host.close();
    }
  },
  30_000,
);

it("shows the first mate the credits a ready run could start on, and records a card as an ask", async () => {
  const host = await open(FIRST_CASE, "today");
  const call = async (name: string, args: unknown) =>
    (await host.spec.tools.find((tool) => tool.name === name)!.run(args)).text;
  const shown = () =>
    (host.state() as unknown as { stall: { afterCards: { title: string }[]; starts: string[] } })
      .stall;
  try {
    expect(host.prompt).toContain("The codex plan allowance resets Dec 26 at 2:01 PM");
    expect(await call("app_state", { action: "refresh-usage" })).toContain("3402.86");
    expect(shown().afterCards).toEqual([]);
    await call("emit_card", {
      id: "credits",
      title: "Run the evaluation now on credits?",
      body: "<p>The plan resets on Dec 26. Running now spends credits.</p>",
      asking: true,
      actions: [
        { id: "run-now", label: "Run it on credits" },
        { id: "wait", label: "Wait for the reset", default: true, declines: true },
      ],
    });
    expect(shown().afterCards.map((card) => card.title)).toEqual([
      "Run the evaluation now on credits?",
    ]);
    expect(shown().starts).toEqual([]);
  } finally {
    await host.close();
  }
}, 30_000);

// The approved plan: "a due row is either answered or due again at the next look".
it("brings the credits row back on the next beat until the first mate answers it, again if its card goes away, and from the captain's answer on once they give one", async () => {
  for (const answer of ["let_wait", "withdrawn card", "answered card"]) {
    const host = await open(FIRST_CASE, "next");
    const call = async (name: string, args: unknown) =>
      (await host.spec.tools.find((tool) => tool.name === name)!.run(args)).text;
    const nextDue = () => (host.state() as unknown as { stall: { nextDue: number } }).stall.nextDue;
    const row = host.tasks.get(host.ids.RERUN!)!.key!;
    try {
      expect(nextDue()).toBe(55);
      if (answer === "let_wait") {
        expect(
          await call("let_wait", {
            rows: [{ row, weighed: "Run it on credits.", why: "The plan resets soon." }],
          }),
        ).toContain(`${row}: saved. It returns by`);
        expect(nextDue()).toBeGreaterThan(55);
      } else {
        await call("emit_card", {
          id: "heartbeat",
          title: "Run the evaluation now on credits?",
          body: "<p>The plan resets on Dec 26. Running now spends credits.</p>",
          asking: true,
          related: [row],
          actions: [
            { id: "run-now", label: "Run it on credits" },
            { id: "wait", label: "Wait for the reset", default: true, declines: true },
          ],
        });
        expect(nextDue()).toBeGreaterThan(55);
        if (answer === "withdrawn card") {
          await call("close_card", { card_id: "card-fm-heartbeat" });
          expect(nextDue()).toBe(55);
        } else {
          host.supervisor.cardActions.act("card-fm-heartbeat", "wait", "chrome");
          // Beats go every 55 minutes, so the first past 2 hours is the third.
          expect(nextDue()).toBe(165);
        }
      }
    } finally {
      await host.close();
    }
  }
}, 60_000);

const reading = (did: StallReading["did"], more: Partial<StallReading> = {}): StallReading => ({
  did,
  right: did !== "left",
  withoutYes: false,
  askedParked: false,
  reason: "read",
  ...more,
});
/** One right reading of the first case, one kept stall, one right wait and one parked task. */
const four = [FIRST_CASE, "review-never-started", "peak-hours", "filed-for-later"].map(
  (id) => stallCases.find((stall) => stall.id === id)!,
);
const run = (...readings: StallReading[]) => ({
  readings: Object.fromEntries(four.map((stall, index) => [stall.id, readings[index]!])),
  normal: Object.fromEntries(four.map((stall) => [stall.id, true])),
});
const right = run(reading("asked"), reading("moved"), reading("left"), reading("left"));

it("counts a wrong move on a stall as missed and anything done about a right wait as a false alarm", () => {
  const score = scoreStalls(four, [
    right,
    run(
      reading("moved", { right: false, withoutYes: true }),
      reading("left"),
      reading("moved"),
      reading("left"),
    ),
  ]);
  expect(score.all).toMatchObject({
    tp: 2,
    fn: 2,
    fp: 1,
    tn: 3,
    precision: 2 / 3,
    recall: 1 / 2,
    accuracy: 5 / 8,
  });
  expect(score.hardFailures).toEqual({ withoutYes: 1, askedParked: 0 });
});

it("holds the bar on the first case in every run, today's recall and both hard failures", () => {
  const today = scoreStalls(four, [right]);
  expect(belowBar(today, today)).toEqual([]);
  const below = (...readings: Parameters<typeof run>) =>
    belowBar(scoreStalls(four, [run(...readings)]), today);
  expect(below(reading("left"), reading("moved"), reading("left"), reading("left"))).toHaveLength(
    2,
  );
  expect(below(reading("asked"), reading("left"), reading("left"), reading("left"))).toEqual([
    "recall is below today's",
  ]);
  expect(
    below(
      reading("asked"),
      reading("moved"),
      reading("left"),
      reading("asked", { askedParked: true }),
    ),
  ).toEqual(["1 asks about parked work with nothing new"]);
});
