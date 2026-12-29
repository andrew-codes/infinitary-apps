import { placesAs } from "@shared/deviceNames";
import { inLanguage } from "@shared/i18n/current";
import { englishOf, wordSaid } from "@shared/i18n/said";
import type { LoadRun } from "@shared/load";
import { describe, expect, it } from "vitest";
import {
  ledger,
  macMini,
  pickWorld,
  reading,
} from "../../../tests/helpers/automaticPlacementWorld";
import { taskFeedLine } from "../tasks/taskFeed";
import { type ComputerChoiceComputer, computerChooser } from "./computerChoice";
import type { ComputerResourceFeed } from "./computerResourceFeed";
import { memoryUsedBytes } from "./memoryUsed";

/**
 * INF-14679, piece 1 of INF-14670's plan, less the hours, which INF-16603's
 * plan made each computer's own setting: Automatic follows standing
 * directions, "not while I am using it" included. A kept answer that keeps
 * the task off a computer for now is asked again once a local quarter hour,
 * one that depends on who uses a computer once that changed and its quarter
 * hour ended, and a fixed one never; the answer names the direction that
 * decided.
 */
describe("follows the conditions in standing directions", () => {
  const NOT_IN_USE = "Leave the Mac mini alone while someone uses it.";
  const QUARTER = 15 * 60_000;
  /**
   * The two computers' fresh readings, with whether someone uses each as
   * `using` says, and the Mac mini's processors all busy, so a task that
   * waits for it keeps waiting.
   */
  function miniBusy(using: () => boolean | undefined = () => undefined) {
    const observation = reading(1);
    if (observation.status !== "sampled") throw new Error("The captured reading is missing.");
    const fresh = (idleFraction: number) => {
      const someone = using();
      const seen = {
        ...observation,
        // A sample this long decides a refusal without being read again.
        sampleMs: 1_000,
        cpu: { ...observation.cpu, idleFraction },
        ...(someone !== undefined ? { someoneUsing: someone } : {}),
      };
      return {
        status: "fresh" as const,
        observation: seen,
        ageMs: 0,
        memoryUsedBytes: memoryUsedBytes(observation.memory),
      };
    };
    return {
      onSample: () => () => {},
      readCurrent: async () => {},
      snapshot: () => ({
        computers: [
          { computerId: null, reading: fresh(observation.cpu.idleFraction) },
          { computerId: macMini.id, reading: fresh(0) },
        ],
      }),
      sampledAt: () => undefined,
    } as unknown as ComputerResourceFeed;
  }

  it("holds a task a direction keeps off for now, quoting it, and asks again only once each quarter hour", async () => {
    let at = Date.UTC(2026, 11, 15, 1, 50);
    let asks = 0;
    const w = pickWorld(
      {
        allowed: () => true,
        pick: async () => {
          asks += 1;
          return {
            pick: { computerId: macMini.id, mode: "hold" },
            depends: { notNow: true, someone: false },
            direction: NOT_IN_USE,
          };
        },
      },
      { clock: () => at },
    );
    try {
      const task = w.task("evening", "Fix the ledger footer");
      // The Mac mini has room, yet the task waits for the direction to allow it.
      expect(await w.start(task)).toEqual({
        wait: expect.objectContaining({
          kind: "other",
          words:
            "Waiting until your standing direction lets Mac mini take it: “Leave the Mac mini alone while someone uses it”. Existing work stays where it started.",
        }),
      });
      at += 9 * 60_000;
      await w.start(task);
      expect(asks).toBe(1);
      // 2:00 UTC opens the next quarter hour, in the person's zone as in UTC.
      at += QUARTER;
      await w.start(task);
      expect(asks).toBe(2);
    } finally {
      w.dispose();
    }
  });

  // The signals' own answers, read by the app's chooser: the model answered
  // not now for the only computer, then said the answer moves with nothing.
  it.each(["neither", "unsure", undefined])(
    "asks a hold again each quarter hour when the model's own word for what it moves with is %s",
    async (when) => {
      let at = Date.UTC(2026, 11, 15, 1, 50);
      let says = "notnow";
      let asks = 0;
      const only = "Run work on this MacBook only while I am away from it.";
      const w = pickWorld(
        computerChooser(
          {
            allowsUse: () => true,
            decide: async (_caller, _state, questions) => {
              asks += 1;
              return Object.fromEntries(
                Object.keys(questions).flatMap((id) => {
                  const value = id.startsWith("can")
                    ? "yes"
                    : id.startsWith("dir")
                      ? says
                      : id === "because"
                        ? "directiona"
                        : when;
                  return value
                    ? [[id, { outcome: "answered" as const, value, version: "cc19-x" }]]
                    : [];
                }),
              );
            },
          },
          {
            applying: () => [{ text: only }],
          } as unknown as Parameters<typeof computerChooser>[1],
          () => at,
        ),
        { devices: () => [], clock: () => at },
      );
      try {
        const task = w.task("alone", "Fix the ledger footer");
        expect(await w.start(task)).toMatchObject({ wait: { kind: "other" } });
        await w.start(task);
        expect(asks).toBe(1);
        // Its person left: the direction now lets the computer take it.
        at += QUARTER;
        says = "use";
        expect(await w.start(task)).toMatchObject({ computerId: null });
        expect(asks).toBe(2);
      } finally {
        w.dispose();
      }
    },
  );

  it("starts on the computer a direction sends it to, naming the direction", async () => {
    const w = pickWorld({
      allowed: () => true,
      pick: async () => ({
        pick: { computerId: macMini.id, mode: "start" },
        depends: { notNow: false, someone: false },
        direction: "Code changes run on the Mac mini.",
      }),
    });
    try {
      const task = w.task("fixed", "Fix the ledger footer");
      expect(await w.start(task)).toMatchObject({ computerId: macMini.id });
      expect(w.tasks.get(task.id)?.placement?.snapshot.picked).toEqual({
        direction: "Code changes run on the Mac mini",
      });
      expect(w.tasks.timeline(task.id).map((event) => event.text)).toContain(
        "Automatic chose Mac mini, following your standing direction “Code changes run on the Mac mini”.",
      );
    } finally {
      w.dispose();
    }
  });

  // INF-16960: Activity's line named the first mate's own computer by its
  // row's English name, "This computer", mid-sentence in every language.
  it("says this computer in Activity when a direction sends the task to the first mate's own computer", async () => {
    const w = pickWorld({
      allowed: () => true,
      pick: async () => ({
        pick: { computerId: null, mode: "start" },
        depends: { notNow: false, someone: false },
        direction: "Run ledger work on the home computer.",
      }),
    });
    try {
      const task = w.task("home", "Fix the ledger footer");
      expect(await w.start(task)).toMatchObject({ computerId: null });
      const record = w.tasks.get(task.id);
      if (!record) throw new Error("The task is gone.");
      const line = w.tasks
        .timeline(task.id)
        .filter((event) => event.text.startsWith("Automatic chose"))
        .map((event) => taskFeedLine(record, event))[0];
      expect(line?.text).toBe(
        "Automatic chose this computer, following your standing direction “Run ledger work on the home computer”.",
      );
      const fact = line?.said;
      if (!fact) throw new Error("The line carries no fact.");
      expect(inLanguage("de", () => wordSaid(fact))).toBe(
        "Automatisch hat die Aufgabe diesem Computer zugewiesen, nach deiner dauerhaften Vorgabe „Run ledger work on the home computer“.",
      );
      expect(inLanguage("cs", () => wordSaid(fact))).toBe(
        "Režim „Automaticky“ vybral tento počítač podle vaší trvalé zásady „Run ledger work on the home computer“.",
      );
      // Another computer's window names the first mate's computer.
      expect(englishOf(placesAs(fact, "Mac mini"))).toBe(
        "Automatic chose Mac mini, following your standing direction “Run ledger work on the home computer”.",
      );
    } finally {
      w.dispose();
    }
  });

  it("never asks a fixed answer again as the clock moves", async () => {
    let at = Date.UTC(2026, 11, 15, 1, 50);
    let asks = 0;
    const w = pickWorld(
      {
        allowed: () => true,
        pick: async () => {
          asks += 1;
          return {
            pick: { computerId: macMini.id, mode: "wait" },
            depends: { notNow: false, someone: false },
            direction: "Code changes always wait for the Mac mini.",
          };
        },
      },
      { clock: () => at, resources: miniBusy() },
    );
    try {
      const task = w.task("held", "Fix the ledger footer");
      expect(await w.start(task)).toHaveProperty("wait");
      at += 4 * QUARTER;
      expect(await w.start(task)).toHaveProperty("wait");
      expect(asks).toBe(1);
    } finally {
      w.dispose();
    }
  });

  it("asks a presence answer again only once someone's use changed and its quarter hour ended", async () => {
    let at = Date.UTC(2026, 11, 15, 1, 50);
    let using: boolean | undefined = true;
    let asks = 0;
    const w = pickWorld(
      {
        allowed: () => true,
        pick: async () => {
          asks += 1;
          return {
            pick: { computerId: macMini.id, mode: "wait" },
            depends: { notNow: false, someone: true },
            direction: "While I am using the MacBook, wait for the Mac mini.",
          };
        },
      },
      { clock: () => at, resources: miniBusy(() => using) },
    );
    try {
      const task = w.task("idle", "Fix the ledger footer");
      await w.start(task);
      expect(asks).toBe(1);
      // Changed, but within the same quarter hour.
      using = false;
      await w.start(task);
      expect(asks).toBe(1);
      at += QUARTER;
      await w.start(task);
      expect(asks).toBe(2);
      // A later quarter hour with nobody's use changed.
      at += QUARTER;
      await w.start(task);
      expect(asks).toBe(2);
    } finally {
      w.dispose();
    }
  });

  it("asks about the only computer while a direction applies, and holds the task while the direction keeps it off", async () => {
    let asks = 0;
    const asked: ComputerChoiceComputer[][] = [];
    let applies = true;
    const w = pickWorld(
      {
        allowed: () => true,
        alone: () => applies,
        pick: async (_record, _repo, _shape, computers) => {
          asks += 1;
          asked.push(computers);
          return {
            pick: { computerId: null, mode: "hold" },
            depends: { notNow: true, someone: false },
            direction: "Run work on this MacBook only while I am away from it.",
          };
        },
      },
      { devices: () => [] },
    );
    try {
      const task = w.task("alone", "Fix the ledger footer");
      expect(await w.start(task)).toMatchObject({ wait: { kind: "other" } });
      expect(asked).toEqual([[expect.objectContaining({ computerId: null })]]);
      // With no direction that applies, one computer is never asked about.
      applies = false;
      const other = w.task("plain", "Fix the ledger header");
      expect(await w.start(other)).toMatchObject({ computerId: null });
      expect(asks).toBe(1);
    } finally {
      w.dispose();
    }
  });

  it("starts a task the captain started with Start now as before, never held for a direction", async () => {
    let asks = 0;
    const w = pickWorld({
      allowed: () => true,
      alone: () => true,
      pick: async () => {
        asks += 1;
        return {
          pick: { computerId: macMini.id, mode: "hold" },
          depends: { notNow: true, someone: false },
          direction: NOT_IN_USE,
        };
      },
    });
    try {
      const task = w.task("now", "Fix the ledger footer");
      const started = await w.placement.choose(
        task,
        ledger,
        task.title,
        { kind: "fix" },
        { captainStart: true },
      );
      expect(started).toMatchObject({ computerId: null });
      expect(asks).toBe(1);
    } finally {
      w.dispose();
    }
  });
  /**
   * INF-16142's daily review, fix 1: overnight a direction let the MacBook
   * take work only while the Mac mini was busy, and Automatic kept starting
   * tasks on the Mac mini while dozens of runs waited in its heavy-run line,
   * because its processors and memory still read room. A line with runs
   * waiting now makes that computer busy, so the other one takes the task.
   */
  describe("counts a computer whose heavy-run line has runs waiting as busy", () => {
    const NIGHT =
      "Run Infinitary work on the Mac mini. The MacBook Pro may also take work while the Mac mini is busy.";
    const GIB = 1024 ** 3;
    // A test suite running on the Mac mini and two more waiting behind it for
    // processors, as its line answers them.
    const running: LoadRun = {
      id: "0b6f3c8e-2a41-4d7e-9c15-6e8a2f4b1d03",
      taskId: "t-suite",
      demand: { cpu: 8, memoryBytes: 12 * GIB },
      state: "running",
      ahead: 0,
      ageMs: 412_000,
      runningMs: 398_000,
    };
    const waiting: LoadRun[] = [
      {
        id: "5d2e9a71-c4b8-4f36-a0e2-7b19c6d8e450",
        taskId: "t-build",
        demand: { cpu: 6, memoryBytes: 8 * GIB },
        state: "waiting",
        ahead: 0,
        reason: "capacity",
        free: { cpu: 1.6, memoryBytes: 5 * GIB },
        ageMs: 184_000,
      },
      {
        id: "9a4c1e62-7f3d-4b85-b2a0-c58e17d9f634",
        taskId: "t-journeys",
        demand: { cpu: 4, memoryBytes: 6 * GIB },
        state: "waiting",
        ahead: 1,
        reason: "line",
        ageMs: 96_000,
      },
    ];

    /** Both computers fresh with processor and memory room, the Mac mini's line holding `runs`. */
    function lineOnMini(runs: LoadRun[]) {
      const observation = reading(1);
      const resource = {
        status: "fresh" as const,
        observation,
        ageMs: 0,
        memoryUsedBytes: observation.status === "sampled" ? memoryUsedBytes(observation.memory) : 0,
      };
      return {
        onSample: () => () => {},
        readCurrent: async () => {},
        snapshot: () => ({
          computers: [
            { computerId: null, reading: resource },
            { computerId: macMini.id, reading: resource, load: { status: "fresh", runs } },
          ],
        }),
        sampledAt: () => undefined,
      } as unknown as ComputerResourceFeed;
    }

    /** The signals as a model answers them for `NIGHT`: use the Mac mini, nothing said of the MacBook. */
    function nightChooser(at: number) {
      return computerChooser(
        {
          allowsUse: () => true,
          decide: async (_caller, _state, questions) =>
            Object.fromEntries(
              Object.entries(questions).map(([id, question]) => [
                id,
                {
                  outcome: "answered" as const,
                  value: id.startsWith("can")
                    ? "yes"
                    : id.startsWith("dir")
                      ? question.instructions.includes("Mac mini")
                        ? "use"
                        : "none"
                      : id === "because"
                        ? "directiona"
                        : "neither",
                  version: "cc19-x",
                },
              ]),
            ),
        },
        { applying: () => [{ text: NIGHT }] } as unknown as Parameters<typeof computerChooser>[1],
        () => at,
      );
    }

    // 3:00 AM in Los Angeles.
    const at = Date.UTC(2026, 11, 19, 11, 0);

    it("starts the task on the other computer while the line has runs waiting", async () => {
      const w = pickWorld(nightChooser(at), {
        clock: () => at,
        resources: lineOnMini([running, ...waiting]),
      });
      try {
        const task = w.task("night", "Fix the ledger footer");
        expect(await w.start(task)).toMatchObject({ computerId: null });
      } finally {
        w.dispose();
      }
    });

    it("keeps the task on the directed computer while its line only runs", async () => {
      const w = pickWorld(nightChooser(at), {
        clock: () => at,
        resources: lineOnMini([running]),
      });
      try {
        const task = w.task("night", "Fix the ledger footer");
        expect(await w.start(task)).toMatchObject({ computerId: macMini.id });
      } finally {
        w.dispose();
      }
    });
  });
});
