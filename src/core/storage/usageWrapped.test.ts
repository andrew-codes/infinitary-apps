import type { Card, CardAnswer } from "@shared/cards";
import {
  type UsageWrapped,
  type UsageWrappedQuery,
  usageWrappedSchema,
} from "@shared/usageWrapped";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { seedProject } from "../workspace/seedProject";
import { CardStore } from "./cardStore";
import { type AppDatabase, openInMemoryDatabase } from "./db";
import { type UsageNames, UsageStore } from "./usageStore";
import { readWrappedStep, usageWrapped, WRAPPED_STEP_SIZES } from "./usageWrapped";

// INF-8916's approved plan, part wrapped-numbers: Usage's Wrapped numbers,
// whose rules the plan asks to be checked across generated records.

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MINUTE = 60_000;
const NAMES: UsageNames = { model: (ref) => ref.id, provider: (provider) => provider };
const PERIODS: UsageWrappedQuery["period"][] = ["year", "30d", "all"];

afterEach(() => {
  vi.useRealTimers();
});

/** A small seeded generator (mulberry32), so every run tries the same cases. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function read(
  db: AppDatabase,
  query: UsageWrappedQuery,
  now: number,
  sizes = WRAPPED_STEP_SIZES,
): Promise<UsageWrapped> {
  const usage = new UsageStore(db);
  return usageWrappedSchema.parse(
    await usageWrapped((step) => readWrappedStep(usage, step), query, { now, names: NAMES, sizes }),
  );
}

/**
 * Three questions as a card writes them: Look recommends Tiles, Size arrives
 * with Square picked and no mark, and Font proposes nothing, so picking away
 * on Look or Size changes the recommendation and any pick on Font does not.
 */
const QUESTIONS = [
  "<p>Two options.</p>",
  '<fieldset><legend>Look</legend><label><input type="radio" name="look" value="tiles" data-inf-recommended> Tiles</label>',
  '<label><input type="radio" name="look" value="ring"> Year ring</label></fieldset>',
  '<fieldset><legend>Size</legend><label><input type="radio" name="size" value="square" checked> Square</label>',
  '<label><input type="radio" name="size" value="tall"> Tall</label></fieldset>',
  '<fieldset><legend>Font</legend><label><input type="radio" name="font" value="serif"> Serif</label>',
  '<label><input type="radio" name="font" value="sans"> Sans</label></fieldset>',
].join("");

function decisionCard(
  id: string,
  actions: Card["actions"],
  createdAt: number,
  author: Card["author"] = "crewmate",
): Card {
  return {
    id,
    taskId: null,
    author,
    priority: 30,
    title: `Pick one ${id}`,
    meta: "crewmate",
    body: QUESTIONS,
    actions,
    status: "ready",
    createdAt,
  } as unknown as Card;
}

/** Where the period starts, worked out from the calendar apart from the read. */
function periodStart(period: UsageWrappedQuery["period"], now: number): number {
  if (period === "all") return Number.NEGATIVE_INFINITY;
  if (period === "year") return new Date(new Date(now).getFullYear(), 0, 1).getTime();
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - 29);
  return start.getTime();
}

/**
 * One generated home: finished, dropped, running and operation tasks;
 * ledger records on several models, some priced, some on no model, some
 * for the first mate or a task the record no longer has; and cards the
 * captain answered with the recommended choice, another choice, written
 * words, a changed question or a pick on a question that proposed nothing,
 * beside cards a crewmate or the host closed and the host's own attention
 * cards, such as a stalled task's Nudge.
 * It keeps what it did, so each expectation comes from the generator.
 */
function generatedHome(seed: number) {
  const random = seededRandom(seed);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
  // Early January in some cases, so this year and the last 30 days differ.
  const now =
    random() < 0.3 ? new Date(2027, 0, 4, 15).getTime() : new Date(2026, 10, 20, 15).getTime();
  const span = Math.floor(random() * 420) * DAY;
  const moment = () => now - Math.floor(random() * span) - Math.floor(random() * 12 * HOUR);
  // Some records fall just inside or just outside where a period starts, where an off-by-a-day read shows.
  const edges = [periodStart("year", now), periodStart("30d", now)].flatMap((start) => [
    start + MINUTE,
    start - MINUTE,
  ]);
  const db = openInMemoryDatabase();
  let clock = now - span - 2 * DAY;
  const tasks = new TaskService({ db, strict: true, now: () => clock });
  const usage = new UsageStore(db);
  const cards = new CardStore(db);
  const finishedAt: number[] = [];
  const taskIds: string[] = [];
  const taskCount = Math.floor(random() * 14);
  for (let index = 0; index < taskCount; index++) {
    const id = `t${index}`;
    taskIds.push(id);
    const fate = pick(["finished", "finished", "dropped", "running", "operation"] as const);
    clock = now - span - DAY;
    seedTask(tasks, {
      id,
      title: `Task ${id}`,
      status: fate === "running" ? "running" : fate === "dropped" ? "queued" : "completed",
      ...(fate === "operation" ? { kind: "operation" as const } : {}),
    });
    if (fate === "running") continue;
    // Some finish in one moment, as a merged batch's tasks do, so a step may end inside a tie.
    const tied = finishedAt[finishedAt.length - 1];
    clock = tied !== undefined && random() < 0.3 ? tied : moment();
    if (fate === "dropped") {
      tasks.close(id, { status: "dropped", reason: "cancelled", actor: "host" });
      continue;
    }
    tasks.close(id, { status: "done", reason: "finished", actor: "host" });
    if (fate === "finished") finishedAt.push(clock);
  }
  const models = [
    { provider: "openai-codex", id: "gpt-5.5" },
    { provider: "anthropic-claude", id: "opus" },
    { provider: "openrouter", id: "small" },
  ];
  const records: { taskId: string; at: number; cost: number | null }[] = [];
  const recordCount = Math.floor(random() * 60);
  for (let index = 0; index < recordCount; index++) {
    const taskId = pick([...taskIds, "firstmate", "gone"]);
    // Bursts of responses minutes apart, as a working task makes them.
    const last = records.findLast((record) => record.taskId === taskId);
    const at =
      last && random() < 0.6
        ? Math.min(now, last.at + Math.floor(random() * 9 * MINUTE))
        : random() < 0.15
          ? pick(edges)
          : moment();
    const cost = random() < 0.25 ? null : Math.round(random() * 400) / 100 + 0.01;
    const model = random() < 0.1 ? undefined : pick(models);
    usage.record({
      taskId,
      ...(model ? { model } : {}),
      usage: {
        ...(random() < 0.15 ? {} : { input: Math.floor(random() * 50_000) }),
        output: Math.floor(random() * 5_000),
        ...(cost === null ? {} : { cost, costSource: "listed-prices" as const }),
      },
      at,
    });
    records.push({ taskId, at, cost });
  }
  type Answered = { at: number; changed: boolean };
  const answered: Answered[] = [];
  const cardCount = Math.floor(random() * 12);
  for (let index = 0; index < cardCount; index++) {
    const recommends = random() < 0.85;
    const actions: Card["actions"] = [
      { id: "go", label: "Go", ...(recommends ? { default: true } : {}) },
      { id: "later", label: "Later" },
      { id: "drop", label: "Drop", declines: true },
    ] as Card["actions"];
    const id = `card-${index}`;
    // Some are answered in one moment, as a click that closes several is, so a step may end inside a tie.
    const tied = answered[answered.length - 1];
    const at = tied && random() < 0.3 ? tied.at : moment();
    const how = pick([
      "recommended",
      "other",
      "crewmate",
      "read",
      "words",
      "question",
      "staged",
      "typed",
      "skipped",
      "host",
      "unproposed",
      "picked",
    ] as const);
    cards.upsert(decisionCard(id, actions, at - HOUR, how === "host" ? "host" : "crewmate"));
    vi.useFakeTimers({ now: at, toFake: ["Date"] });
    const answers: CardAnswer[] =
      how === "words"
        ? [{ name: "anything_else", values: [], changed: true, written: "Use the other font" }]
        : how === "question"
          ? [{ name: "look", values: ["ring"], labels: ["Year ring"], changed: true }]
          : how === "staged"
            ? [{ name: "plan", values: ['{"a":1}'], changed: true, json: true }]
            : how === "typed"
              ? [{ name: "line", values: ["@me"], labels: [""], changed: true }]
              : how === "picked"
                ? [{ name: "size", values: ["tall"], labels: ["Tall"], changed: true }]
                : how === "unproposed"
                  ? [{ name: "font", values: ["sans"], labels: ["Sans"], changed: true }]
                  : how === "skipped"
                    ? [
                        {
                          name: "look",
                          values: ["tiles"],
                          labels: ["Tiles"],
                          changed: false,
                          skipped: true,
                        },
                      ]
                    : [{ name: "look", values: ["tiles"], labels: ["Tiles"], changed: false }];
    const chosen =
      how === "other"
        ? pick(["later", "drop"])
        : how === "crewmate"
          ? "script:go"
          : how === "read"
            ? "close"
            : "go";
    cards.resolve(id, chosen, answers);
    vi.useRealTimers();
    // What the captain did to the recommendation, as the generator made it.
    if (how === "crewmate" || how === "read" || how === "host" || !recommends) continue;
    answered.push({
      at,
      changed: how === "other" || how === "words" || how === "question" || how === "picked",
    });
  }
  return { db, now, finishedAt, records, answered, usage };
}

describe("Usage's Wrapped numbers across generated homes", () => {
  // A fixed seed keeps the committed check deterministic; WRAPPED_CASES
  // widens it while working on the read.
  const CASES = Number(process.env.WRAPPED_CASES ?? 25);
  const SEED = 8916;

  it("agree with Usage's own totals, and their parts add up, in every period", async () => {
    for (let index = 0; index < CASES; index++) {
      const home = generatedHome(SEED + index);
      for (const period of PERIODS) {
        const at = `case ${index}, ${period}`;
        const from = periodStart(period, home.now);
        const wrapped = await read(home.db, { period }, home.now);

        // Kept plus changed is every decision counted, and the counts are the generator's.
        const decided = home.answered.filter((answer) => answer.at >= from);
        const made = wrapped.decisions?.made ?? 0;
        expect((wrapped.decisions?.kept ?? 0) + (wrapped.decisions?.changed ?? 0), at).toBe(made);
        expect(made, at).toBe(decided.length);
        expect(wrapped.decisions?.changed ?? 0, at).toBe(decided.filter((d) => d.changed).length);

        // Tasks finished and the estimate are Usage's own for the period.
        expect(wrapped.finished ?? 0, at).toBe(home.finishedAt.filter((t) => t >= from).length);
        if (period !== "year") {
          const summary = home.usage.summary(
            { period, scope: "all" },
            { now: home.now, names: NAMES },
          );
          expect(wrapped.finished ?? 0, at).toBe(summary.finished);
          expect(wrapped.cost ?? null, at).toBe(summary.total.cost);
        }
        const priced = home.records.filter(
          (record) => record.cost !== null && dayOf(record.at) >= from,
        );
        if (priced.length === 0) expect(wrapped.cost, at).toBeUndefined();
        else
          expect(wrapped.cost, at).toBeCloseTo(
            priced.reduce((sum, record) => sum + (record.cost ?? 0), 0),
            9,
          );

        // The days add up to the tasks finished.
        const daily = wrapped.days.reduce((sum, day) => sum + day.finished, 0);
        expect(daily, at).toBe(wrapped.finished ?? 0);

        // The recorded days are the period's first and last day with a record or a finish.
        const recorded = [
          ...home.records.filter((record) => dayOf(record.at) >= from).map((r) => r.at),
          ...home.finishedAt.filter((t) => t >= from),
        ]
          .map(dateOf)
          .sort();
        expect(wrapped.firstDay, at).toBe(recorded[0]);
        expect(wrapped.lastDay, at).toBe(recorded[recorded.length - 1]);
        if (period === "all" && recorded[0] !== undefined)
          expect(wrapped.days[0]?.date, at).toBe(recorded[0]);

        // The models' shares add up to 100 whenever any model has crew time.
        if (wrapped.models.length > 0)
          expect(
            wrapped.models.reduce((sum, model) => sum + model.share, 0),
            at,
          ).toBe(100);

        // Crew time is each task's gaps between its responses, five minutes at most each.
        expect(wrapped.crewMs ?? 0, at).toBe(crewMsOf(home.records, from));

        // Peak crew never counts more tasks than had a response in the period.
        const active = new Set(
          home.records.filter((r) => r.at >= from && r.taskId.startsWith("t")).map((r) => r.taskId),
        );
        expect(wrapped.peakCrew ?? 0, at).toBeLessThanOrEqual(active.size);
      }
      home.db.close();
    }
  });
});

// INF-20929's approved plan, part wrapped-steps: "The numbers stay exactly
// those of one whole read", whatever a step's size cuts through.
describe("Usage's Wrapped numbers read in steps", () => {
  const CASES = Number(process.env.WRAPPED_CASES ?? 25);
  const SEED = 20929;
  const WHOLE = { tasks: 1_000_000, records: 1_000_000, cards: 1_000_000 };

  it("are those of one whole read, in every period and at every small step size", async () => {
    let taskSlices = 0;
    let crewSlices = 0;
    let cardSlices = 0;
    for (let index = 0; index < CASES; index++) {
      const home = generatedHome(SEED + index);
      const usage = new UsageStore(home.db);
      for (const period of PERIODS) {
        const whole = await read(home.db, { period }, home.now, WHOLE);
        for (const size of [1, 2, 3, 7]) {
          const stepped = await usageWrapped(
            (step) => {
              if (step.part === "closes" && step.after) taskSlices++;
              if (step.part === "crew" && step.after) crewSlices++;
              if (step.part === "decisions" && step.after) cardSlices++;
              return readWrappedStep(usage, step);
            },
            { period },
            { now: home.now, names: NAMES, sizes: { tasks: size, records: size, cards: size } },
          );
          expect(stepped, `case ${index}, ${period}, steps of ${size}`).toEqual(whole);
        }
      }
      home.db.close();
    }
    // The steps did cut the homes' finished tasks, ledgers and answered cards into pieces.
    expect(taskSlices).toBeGreaterThan(CASES);
    expect(crewSlices).toBeGreaterThan(CASES);
    expect(cardSlices).toBeGreaterThan(CASES);
  });
});

/** Crew time worked out from the generator's own records, apart from the read. */
function crewMsOf(records: readonly { taskId: string; at: number }[], from: number): number {
  const byTask = new Map<string, number[]>();
  for (const { taskId, at } of records)
    if (at >= from) byTask.set(taskId, [...(byTask.get(taskId) ?? []), at]);
  let ms = 0;
  for (const moments of byTask.values()) {
    moments.sort((a, b) => a - b);
    for (let index = 1; index < moments.length; index++)
      ms += Math.min((moments[index] ?? 0) - (moments[index - 1] ?? 0), 5 * MINUTE);
  }
  return ms;
}

/** A moment's local calendar date, as YYYY-MM-DD. */
function dateOf(at: number): string {
  const day = new Date(at);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
}

/** The start of a moment's local day: the ledger's daily totals count whole days. */
function dayOf(at: number): number {
  const day = new Date(at);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}

describe("Usage's Wrapped numbers on a known record", () => {
  it("reads the weekday, the run, crew time, peak crew and merges a person can check by hand", async () => {
    const db = openInMemoryDatabase();
    // Friday, 20 November 2026, mid-afternoon.
    const now = new Date(2026, 10, 20, 15).getTime();
    let clock = now - 10 * DAY;
    const tasks = new TaskService({ db, strict: true, now: () => clock });
    const usage = new UsageStore(db);
    // Three tasks finish on Tuesday 17, Wednesday 18 and Thursday 19 November, one more on the Tuesday.
    const closes = [
      new Date(2026, 10, 17, 10).getTime(),
      new Date(2026, 10, 17, 16).getTime(),
      new Date(2026, 10, 18, 11).getTime(),
      new Date(2026, 10, 19, 9).getTime(),
    ];
    closes.forEach((at, index) => {
      clock = now - 10 * DAY;
      seedTask(tasks, { id: `done-${index}`, title: "Ship it", status: "completed" });
      clock = at;
      tasks.close(`done-${index}`, { status: "done", reason: "finished", actor: "host" });
    });
    // done-0 answers at 10:00, 10:02 and 10:30: two minutes, then a gap counted as five.
    // done-1 answers at 10:01 on another model: no gap of its own.
    const base = new Date(2026, 10, 17, 10).getTime();
    for (const [taskId, at, id] of [
      ["done-0", base, "gpt-5.5"],
      ["done-0", base + 2 * MINUTE, "gpt-5.5"],
      ["done-0", base + 30 * MINUTE, "gpt-5.5"],
      ["done-1", base + MINUTE, "opus"],
    ] as const)
      usage.record({
        taskId,
        model: { provider: "openai-codex", id },
        usage: { input: 1_000, output: 100, cost: 0.5, costSource: "listed-prices" },
        at,
      });
    seedProject(db, {
      id: "chart",
      name: "chart",
      path: "/fleet/chart",
      origin: "https://github.com/octo/chart.git",
      delivery: "direct-pr",
    });
    clock = now - 10 * DAY;
    seedTask(tasks, {
      id: "merged",
      title: "Fix the axis",
      status: "idle",
      repoId: "chart",
      branch: "fm/task-merged",
    });
    clock = now - 2 * DAY;
    seedDelivery(tasks, "merged", {
      mode: "direct-pr",
      prNumber: 86,
      headSha: "a".repeat(40),
      landedMode: "pr",
      mergedSha: "c".repeat(40),
      ci: "merged",
    });
    tasks.close("merged", { status: "done", reason: "merged", actor: "captain" });

    const wrapped = await read(db, { period: "30d" }, now);
    expect(wrapped.finished).toBe(5);
    expect(wrapped.merged).toBe(1);
    // Tuesday and Wednesday each hold two finishes, the merge closing on the Wednesday; the earlier weekday wins the tie.
    expect(wrapped.bestDay).toBe(2);
    // 17, 18 and 19 November, then the merge on the 18th adds no day.
    expect(wrapped.longestRunDays).toBe(3);
    expect(wrapped.crewMs).toBe(7 * MINUTE);
    expect(wrapped.models).toEqual([
      {
        provider: "openai-codex",
        providerName: "openai-codex",
        model: "gpt-5.5",
        name: "gpt-5.5",
        share: 100,
      },
    ]);
    expect(wrapped.peakCrew).toBe(2);
    expect(wrapped.tokens).toBe(4 * 1_100);
    expect(wrapped.cost).toBe(2);
    expect(wrapped.decisions).toBeUndefined();
    // The first response and finish on the 17th, the last finish on the 19th.
    expect(wrapped.firstDay).toBe("2026-11-17");
    expect(wrapped.lastDay).toBe("2026-11-19");
    db.close();
  });

  it("answers an empty home with no numbers at all, never zeros", async () => {
    const db = openInMemoryDatabase();
    const now = new Date(2026, 10, 20, 15).getTime();
    const all = await read(db, { period: "all" }, now);
    expect(all).toEqual({ query: { period: "all" }, since: null, at: now, models: [], days: [] });
    const year = await read(db, { period: "year" }, now);
    expect(Object.keys(year).sort()).toEqual(["at", "days", "models", "query", "since"]);
    expect(year.since).toBe(new Date(2026, 0, 1).getTime());
    expect(year.days.every((day) => day.finished === 0)).toBe(true);
    db.close();
  });
});
