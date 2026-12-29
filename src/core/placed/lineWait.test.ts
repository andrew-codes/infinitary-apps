import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { LoadRun } from "@shared/load";
import type { ComputerResourcesView } from "@shared/resources";
import { expect, it, vi } from "vitest";
import { deferred } from "../../../tests/helpers/deferred";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { renderWake } from "../orchestrator/wakes";
import { openDatabase } from "../storage/db";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import { LineWait } from "./lineWait";
import { LoadLine } from "./loadLine";
import { processesFromPs } from "./processResources";

const GIB = 1024 ** 3;
const WAIT = 30 * 60_000;
const ASK = { pid: 119, demand: { cpu: 4, memoryBytes: 8 * GIB } };
const HOME = { computerId: null, label: "This computer" };
const reading = {
  status: "fresh",
  ageMs: 0,
  memoryUsedBytes: 8 * GIB,
  observation: {
    epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
    sequence: 1,
    status: "sampled",
    sampleMs: 2000,
    cpu: { logicalCpus: 14, idleFraction: 0.8 },
    memory: {
      totalBytes: 24 * GIB,
      freeBytes: 16 * GIB,
      availableBytes: 16 * GIB,
      memoryPressure: "normal",
    },
  },
} as const;

// INF-7916 part 2 / INF-7904 step 4b. The process rows use the recorded Mac
// identities from loadLine.test.ts; the real line owns their admission and ages.
it("queues only a fresh waiting hold at thirty minutes and remembers it after restart", async () => {
  const dir = scratchDir("line-wait-");
  const clock = { now: Date.parse("2026-11-30T05:59:00Z") };
  const now = () => clock.now;
  const processes =
    processesFromPs(`  118 1 118 1:17.87 45040 Tue Oct 27 11:03:36 2026
  119 1 119 0:01.46 6320 Tue Oct 27 11:03:36 2026`) ?? [];
  const readLine = () =>
    new LoadLine({
      stateFile: join(dir, "holds.json"),
      now,
      wallClock: now,
      processes: async () => processes,
      groupExists: () => true,
    });
  const line = readLine();
  const row = (runs: LoadRun[], status: "fresh" | "unknown" = "fresh") => ({
    ...HOME,
    reading,
    load: { status, runs },
  });
  const room = (computerId: string) => ({
    computerId,
    label: computerId,
    reading,
    load: { status: "fresh" as const, runs: [] },
  });
  const records = new Map([
    ["479823ee", { key: "INF-7904", taskState: "open" as const }],
    ["c0ffee01", { key: "INF-2413", taskState: "finished" as const }],
  ]);
  let db = openDatabase(dir);
  let inbox = new InboxStore(db, { now });
  const attempts: unknown[] = [];
  const watcher = () => {
    let latest: ComputerResourcesView = { computers: [] };
    const watch = new LineWait({
      snapshot: () => latest,
      task: (id) => records.get(id),
      takesWork: (id) => id !== "incompatible",
      // INF-16603's plan, part 1, item 6: a computer outside its own work hours is no destination.
      inHours: (id) => id !== "outside-hours",
      moveDestinations: async (_task, computers) =>
        computers.filter(({ computerId }) => computerId !== "no-account"),
      notify: (wake) => attempts.push(inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, "scheduled")),
      heard: (prefix) => inbox.wokenNames("", prefix),
      now,
    });
    return {
      observe(view: ComputerResourcesView) {
        latest = view;
        watch.observe(view);
      },
    };
  };
  let reopened: LoadLine | undefined;
  try {
    await line.forTask("c0ffee01").claim({ pid: 118, demand: ASK.demand });
    clock.now += 1_000;
    line.observe(reading.observation, processes, now());
    await line.forTask("479823ee").claim({
      ...ASK,
      demand: { ...ASK.demand, cpu: 8 },
    });
    const watch = watcher();
    const view = (load: ReturnType<typeof row>): ComputerResourcesView => ({
      computers: [
        load,
        room("Work computer"),
        room("incompatible"),
        room("outside-hours"),
        room("no-account"),
        {
          ...room("under-pressure"),
          reading: {
            ...reading,
            observation: {
              ...reading.observation,
              memory: { ...reading.observation.memory, memoryPressure: "warning" },
            },
          },
        },
        { ...room("unread"), reading: { status: "unknown", reason: "stale" } },
        { ...room("stale line"), load: { status: "unknown", runs: [] } },
        {
          ...room("busy"),
          load: { status: "fresh", runs: load.load.runs.filter((run) => run.state === "running") },
        },
        { ...room("small"), reading: { ...reading, memoryUsedBytes: 20 * GIB } },
      ],
    });
    const joined = now();
    clock.now = joined + WAIT - 1;
    watch.observe(view(row(line.snapshot().runs)));
    expect(attempts).toEqual([]);
    const belowBound = attempts.length;
    clock.now++;
    const current = line.snapshot().runs;
    watch.observe(view(row(current, "unknown")));
    expect(attempts).toEqual([]);
    const staleAtBound = attempts.length;
    watch.observe(view(row(current)));
    await vi.waitFor(() => expect(inbox.allFor(FIRSTMATE_RECIPIENT)).toHaveLength(1));
    const [message] = inbox.allFor(FIRSTMATE_RECIPIENT);
    if (!message) throw new Error("No line-wait wake reached the inbox");
    // INF-16813 part quiet-line-wakes: one wake for the line names only what can move,
    // where to and the line's room, never the run it rode on or what runs there.
    expect(message.facts).toEqual({
      kind: "line-wait",
      computerId: null,
      label: "This computer",
      card: "line-move-home",
      movable: [
        {
          taskId: "479823ee",
          key: "INF-7904",
          ageMs: 1_800_000,
          to: [{ computerId: "Work computer", label: "Work computer", moveTo: "Work computer" }],
        },
      ],
    });
    expect(inbox.wokenNames("", "line-wait:")).toEqual([
      `line-wait:home:line-move-home:${joined + WAIT}:479823ee`,
    ]);
    inbox.markDelivered([message.id]);
    inbox.ack([message.id]);
    clock.now += 2 * WAIT;
    watch.observe(view(row(current)));
    line.dispose();
    await line.written();
    db.close();
    db = openDatabase(dir);
    inbox = new InboxStore(db, { now });
    reopened = readLine();
    watcher().observe(view(row(reopened.snapshot().runs)));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(attempts).toEqual([message.id]);
    const afterRestart = inbox.allFor(FIRSTMATE_RECIPIENT);
    expect(afterRestart).toEqual([]);

    // A line no other computer has room for offers no choice, so nobody is woken.
    watcher().observe({ computers: [{ ...row(current), computerId: "work-computer" }] });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(inbox.allFor(FIRSTMATE_RECIPIENT)).toEqual([]);
    const evidence = process.env.INFINITARY_LINE_WAIT_EVIDENCE;
    if (evidence) {
      writeFileSync(
        join(evidence, "line-wait.json"),
        JSON.stringify(
          {
            belowBound,
            staleAtBound,
            onceNamesAfterRestart: inbox.wokenNames("", "line-wait:"),
            afterRestart,
            withRoom: renderWake(message),
          },
          null,
          2,
        ),
      );
    }
  } finally {
    line.dispose();
    reopened?.dispose();
    if (db.open) db.close();
  }
});

// INF-7916 part 2: an offer is for a run still waiting and room still available
// when the move check answers, not when it began.
it.each([
  "nothing changes",
  "source starts",
  "destination fills",
  "destination goes stale",
] as const)(
  "rechecks the line after move preflight and stays quiet when the %s",
  async (change) => {
    const dir = scratchDir("line-wait-preflight-");
    let now = Date.parse("2026-11-30T05:59:00Z");
    const rows = processesFromPs("  119 1 119 0:01.46 6320 Tue Oct 27 11:03:36 2026") ?? [];
    const line = new LoadLine({
      stateFile: join(dir, "holds.json"),
      now: () => now,
      wallClock: () => now,
      processes: async () => rows,
      groupExists: () => true,
    });
    const destination = { computerId: "desktop-builder", label: "Desktop builder" };
    const check = deferred<(typeof destination)[]>();
    const notify = vi.fn();
    try {
      await line.forTask("479823ee").claim(ASK);
      now += WAIT;
      const view = (
        destinationRuns: LoadRun[] = [],
        fresh = true,
        sourceRuns = line.snapshot().runs,
      ): ComputerResourcesView => ({
        computers: [
          { ...HOME, reading, load: { status: "fresh", runs: sourceRuns } },
          {
            ...destination,
            reading: fresh ? reading : { status: "unknown", reason: "stale" },
            load: { status: "fresh", runs: destinationRuns },
          },
        ],
      });
      const waiting = line.snapshot().runs;
      let latest = view();
      const watch = new LineWait({
        task: () => undefined,
        takesWork: () => true,
        moveDestinations: () => check.promise,
        snapshot: () => latest,
        notify,
        heard: () => [],
        now: () => now,
      });
      watch.observe(latest);
      expect(notify).not.toHaveBeenCalled();
      if (change === "source starts" || change === "destination fills")
        line.observe(reading.observation, rows, now);
      const running = line.snapshot().runs;
      latest =
        change === "destination fills"
          ? view(running, true, waiting)
          : view([], change !== "destination goes stale");
      check.resolve([destination]);
      await check.promise;
      await new Promise((resolve) => setTimeout(resolve, 0));
      watch.observe(latest);
      await new Promise((resolve) => setTimeout(resolve, 0));
      // INF-16813 part quiet-line-wakes: with no run left to move, or no room left, the
      // line offers no choice, so the first mate is not woken at all.
      if (change !== "nothing changes") expect(notify).not.toHaveBeenCalled();
      else
        expect(notify).toHaveBeenCalledExactlyOnceWith({
          once: `line-wait:home:line-move-home:${now}:479823ee`,
          facts: expect.objectContaining({
            movable: [
              {
                taskId: "479823ee",
                key: "479823ee",
                ageMs: WAIT,
                to: [{ ...destination, moveTo: "desktop-builder" }],
              },
            ],
          }),
        });
    } finally {
      line.dispose();
    }
  },
);

// INF-11501's pick "the first mate's line-wait wake shows the line's own room": at the
// Mac mini's jam the wake named 16.8 GB sampled free while the line had 2.5 GB for a
// 12.6 GB ask. Here a running 12 GiB declaration leaves the line far less than the
// 13.6 GiB the reading samples, and the wake names the line's room beside the ask.
it("names the room the line compares its first waiting run against, not the sampled room", async () => {
  const dir = scratchDir("line-wait-room-");
  let now = Date.parse("2026-11-30T05:59:00Z");
  const rows =
    processesFromPs(`  118 1 118 1:17.87 45040 Tue Oct 27 11:03:36 2026
  119 1 119 0:01.46 6320 Tue Oct 27 11:03:36 2026`) ?? [];
  const line = new LoadLine({
    stateFile: join(dir, "holds.json"),
    now: () => now,
    wallClock: () => now,
    processes: async () => rows,
    groupExists: () => true,
  });
  const notify = vi.fn();
  try {
    line.observe(reading.observation, rows, now);
    await line.forTask("c0ffee01").claim({ pid: 118, demand: { cpu: 4, memoryBytes: 12 * GIB } });
    line.observe(reading.observation, rows, now);
    const waiting = await line.forTask("479823ee").claim(ASK);
    now += WAIT;
    line.observe(reading.observation, rows, now);
    const builder = { computerId: "desktop-builder", label: "Desktop builder" };
    const view: ComputerResourcesView = {
      computers: [
        { ...HOME, reading, load: { status: "fresh", runs: line.snapshot().runs } },
        { ...builder, reading, load: { status: "fresh", runs: [] } },
      ],
    };
    new LineWait({
      task: (id) => ({ key: id === "479823ee" ? "INF-7904" : "INF-2413", taskState: "open" }),
      takesWork: () => true,
      moveDestinations: async () => [builder],
      snapshot: () => view,
      notify,
      heard: () => [],
    }).observe(view);
    await vi.waitFor(() => expect(notify).toHaveBeenCalled());
    const facts = notify.mock.calls[0]?.[0].facts;
    expect(line.snapshot().runs).toMatchObject([
      { state: "running" },
      { id: waiting.id, reason: "capacity" },
    ]);
    // 24 GiB installed, 8 GiB used and the 2.4 GiB margin sample 13.6 GiB (14,602,888,806
    // bytes); the running run's 12 GiB declaration less its measured 45,040 KiB is reserved.
    expect(facts.lineRoom).toEqual({
      id: waiting.id,
      key: "INF-7904",
      ask: ASK.demand,
      free: { cpu: 4.96, memoryBytes: 14_602_888_806 + 45_040 * 1024 - 12 * GIB },
    });
    expect(renderWake({ facts })).toContain(
      "name that room beside that ask, never a sampled reading of free memory.",
    );
  } finally {
    line.dispose();
  }
});

// INF-10198 finding 1: seven move cards in thirteen minutes for one line, and a
// click that refused six names before "this-mac" passed. Each long wait's wake
// offers every task waiting long in that line on one card, and names each
// destination by the value move_task takes.
it("offers every long wait in a computer's line on one card, each destination as move_task names it", async () => {
  const dir = scratchDir("line-wait-one-card-");
  let now = Date.parse("2026-12-07T09:40:00Z");
  const rows =
    processesFromPs(`  118 1 118 1:17.87 45040 Tue Oct 27 11:03:36 2026
  119 1 119 0:01.46 6320 Tue Oct 27 11:03:36 2026
  120 1 120 0:01.12 6110 Tue Oct 27 11:03:40 2026
  121 1 121 0:01.05 6050 Tue Oct 27 11:03:44 2026`) ?? [];
  const line = new LoadLine({
    stateFile: join(dir, "holds.json"),
    now: () => now,
    wallClock: () => now,
    processes: async () => rows,
    groupExists: () => true,
  });
  const notify = vi.fn();
  try {
    await line.forTask("c0ffee01").claim({ pid: 118, demand: ASK.demand });
    line.observe(reading.observation, rows, now);
    const big = { ...ASK.demand, cpu: 8 };
    const first = await line.forTask("479823ee").claim({ pid: 119, demand: big });
    now += 60_000;
    const second = await line.forTask("5eed5eed").claim({ pid: 120, demand: big });
    const third = await line.forTask("7a5c7a5c").claim({ pid: 121, demand: big });
    expect([first.state, second.state, third.state]).toEqual(["waiting", "waiting", "waiting"]);
    const view = (): ComputerResourcesView => ({
      computers: [
        {
          computerId: "mac-mini",
          label: "Mac mini",
          reading,
          load: { status: "fresh", runs: line.snapshot().runs },
        },
        { ...HOME, reading, load: { status: "fresh", runs: [] } },
      ],
    });
    const keys = new Map([
      ["479823ee", "INF-10094"],
      ["5eed5eed", "INF-10101"],
      ["7a5c7a5c", "INF-10102"],
    ]);
    const kept = new Set<string>();
    let thirdMoves = false;
    // The card store's read of the line's card id, which a reading inside the bound skips.
    let answered = false;
    const cardId = vi.fn((stable: string) => (answered ? `${stable}-2` : stable));
    const watch = new LineWait({
      task: (id) => ({ key: keys.get(id) ?? id, taskState: "open" }),
      takesWork: () => true,
      cardId,
      // The third task's move checks fail at first, as while its crewmate holds a browser.
      moveDestinations: async (task, computers) =>
        task !== "7a5c7a5c" || thirdMoves ? computers : [],
      kept: (taskId) => kept.has(taskId),
      snapshot: view,
      notify,
      heard: () => [],
      now: () => now,
    });
    now += WAIT;
    const firstWake = now;
    watch.observe(view());
    watch.observe(view());
    await vi.waitFor(() => expect(notify).toHaveBeenCalled());
    // INF-16813 part quiet-line-wakes: two runs past the bound in one line make one wake.
    const home = [{ computerId: null, label: "This computer", moveTo: "this-mac" }];
    expect(notify).toHaveBeenCalledExactlyOnceWith({
      once: `line-wait:mac-mini:line-move-mac-mini:${firstWake}:479823ee+5eed5eed`,
      facts: {
        kind: "line-wait",
        computerId: "mac-mini",
        label: "Mac mini",
        card: "line-move-mac-mini",
        movable: [
          { taskId: "479823ee", key: "INF-10094", ageMs: WAIT + 60_000, to: home },
          { taskId: "5eed5eed", key: "INF-10101", ageMs: WAIT, to: home },
        ],
      },
    });
    const words = renderWake({ facts: notify.mock.calls[0]?.[0].facts });
    expect(words).toContain("with id line-move-mac-mini");
    expect(words).toContain("revise it in place with the same id");

    // Once the third task's move checks pass inside the first wake's bound, it waits for that
    // bound; the first reading past it names all three once.
    thirdMoves = true;
    now += WAIT - 1;
    const cardReads = cardId.mock.calls.length;
    watch.observe(view());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(notify).toHaveBeenCalledTimes(1);
    expect(cardId).toHaveBeenCalledTimes(cardReads);
    now += 1;
    watch.observe(view());
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(2));
    expect(notify.mock.calls[1]?.[0].facts.movable.map(({ key }: { key: string }) => key)).toEqual([
      "INF-10094",
      "INF-10101",
      "INF-10102",
    ]);

    // Hours on, with nothing new, or with only a task the captain kept, the line stays quiet,
    // and its readings, one every few seconds, read the card store once in the bound.
    now += 4 * WAIT;
    const cardReadAt = now;
    const readsPastBound = cardId.mock.calls.length;
    for (let reading = 0; reading < 5; reading++) {
      watch.observe(view());
      now += 2_000;
    }
    expect(cardId).toHaveBeenCalledTimes(readsPastBound + 1);
    kept.add("5eed5eed");
    watch.observe(view());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(notify).toHaveBeenCalledTimes(2);

    // Once the captain answered the card, the same waiting tasks come back on the next id in the
    // series (docs/heavy-runs.md, "Capacity and pressure"), heard within a bound of the last read.
    answered = true;
    now = cardReadAt + WAIT - 1;
    watch.observe(view());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(notify).toHaveBeenCalledTimes(2);
    now = cardReadAt + WAIT;
    watch.observe(view());
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(3));
    expect(notify.mock.calls[2]?.[0].facts).toMatchObject({
      card: "line-move-mac-mini-2",
      movable: [{ key: "INF-10094" }, { key: "INF-10102" }],
    });
    expect(notify.mock.calls[2]?.[0].facts.movable).toHaveLength(2);
  } finally {
    line.dispose();
  }
});

// INF-16813 part quiet-line-wakes: 1,670 of the measured day's 2,077 wakes named only tasks the
// captain kept on that computer. A line whose every movable task is kept wakes nobody.
it("wakes nobody for a line whose every task that could move is kept", async () => {
  const dir = scratchDir("line-wait-kept-");
  let now = Date.parse("2026-12-22T09:00:00Z");
  const rows =
    processesFromPs(`  118 1 118 1:17.87 45040 Tue Oct 27 11:03:36 2026
  119 1 119 0:01.46 6320 Tue Oct 27 11:03:36 2026`) ?? [];
  const line = new LoadLine({
    stateFile: join(dir, "holds.json"),
    now: () => now,
    wallClock: () => now,
    processes: async () => rows,
    groupExists: () => true,
  });
  const notify = vi.fn();
  const checks = vi.fn(
    async (_task: string, computers: { computerId: string | null; label: string }[]) => computers,
  );
  try {
    await line.forTask("c0ffee01").claim({ pid: 118, demand: ASK.demand });
    line.observe(reading.observation, rows, now);
    await line.forTask("0b11061a").claim({ pid: 119, demand: { ...ASK.demand, cpu: 8 } });
    const view = (): ComputerResourcesView => ({
      computers: [
        {
          computerId: "mac-mini",
          label: "Mac mini",
          reading,
          load: { status: "fresh", runs: line.snapshot().runs },
        },
        { ...HOME, reading, load: { status: "fresh", runs: [] } },
      ],
    });
    const watch = new LineWait({
      task: (id) => ({ key: id, taskState: "open" }),
      takesWork: () => true,
      moveDestinations: checks,
      kept: (taskId, computerId) => taskId === "0b11061a" && computerId === "mac-mini",
      snapshot: view,
      notify,
      heard: () => [],
      now: () => now,
    });
    for (const step of [WAIT, WAIT, 2 * WAIT, 6 * WAIT]) {
      now += step;
      watch.observe(view());
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(line.snapshot().runs).toMatchObject([{ state: "running" }, { state: "waiting" }]);
    expect(notify).not.toHaveBeenCalled();
    expect(checks).not.toHaveBeenCalled();
  } finally {
    line.dispose();
  }
});
