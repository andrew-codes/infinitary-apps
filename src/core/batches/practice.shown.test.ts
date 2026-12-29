import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BatchChange } from "@shared/batches";
import { describe, expect, it, vi } from "vitest";
import { change, type Host, host, run, write } from "../../../tests/helpers/combineHost";
import { practiceAt, report } from "../../../tests/helpers/practiceAt";
import { practicePanel } from "../../../tests/helpers/practicePanel";
import type { CombineInput } from "./combine";
import { LEFT_OUT_WORDS } from "./leftOutWords";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Integration budget (docs/test-cohorts.md): real git against a bare host, six lines a case.
vi.setConfig({ testTimeout: 60_000 });

// Intent: the captain's ask "why the 7 not checked stay not checked for a long time?" (INF-19268,
// approved plan, "Fit result shown"). As one rule: each approved waiting change reads as being
// tried while its first try runs, shows its result as soon as its own try ends, whatever is still
// to be tried, and keeps that result while the tip is built again until its own next try ends.
// Bounded check: every order of three changes, two that clash with each other and one that adds
// nothing, through the first tries and through each way the tip is built again.

const NOTHING = `refused: ${LEFT_OUT_WORDS.nothing}`;

/** Two changes that write the same line, and one the branch work goes into already holds. */
function three(at: Host) {
  return {
    "task-tax": report(at, "task-tax", "'date', 'total', 'tax'", 1_000),
    "task-fee": report(at, "task-fee", "'date', 'total', 'fee'", 2_000),
    "task-same": {
      ...change(at, {
        taskId: "task-same",
        title: "docs(report): name the rows",
        files: { "src/same.ts": "export const same = true;\n" },
        approvedAt: 3_000,
      }),
    },
  };
}
type Id = keyof ReturnType<typeof three>;
const ORDERS: Id[][] = [
  ["task-tax", "task-fee", "task-same"],
  ["task-tax", "task-same", "task-fee"],
  ["task-fee", "task-tax", "task-same"],
  ["task-fee", "task-same", "task-tax"],
  ["task-same", "task-tax", "task-fee"],
  ["task-same", "task-fee", "task-tax"],
];

function land(at: Host, path: string, text: string): void {
  run(at.work, "checkout", "--quiet", "-B", "landed", "origin/main");
  write(at.work, path, text);
  run(at.work, "add", "-A");
  run(at.work, "commit", "--quiet", "-m", "feat(report): land a file");
  run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");
  run(at.work, "fetch", "--quiet", "origin");
}

/** A project whose branch already holds what `task-same` adds. */
function project() {
  const at = host();
  const changes = three(at);
  land(at, "src/same.ts", "export const same = true;\n");
  return { at, changes };
}

/** What each change of `order` reads as once its own try ended, before any crewmate is told. */
function results(order: readonly Id[]): Record<Id, string> {
  const [first, second] = order.filter((id) => id !== "task-same") as [Id, Id];
  return {
    "task-same": NOTHING,
    [first]: "fits",
    [second]: `clashes with ${first}`,
  } as Record<Id, string>;
}

/** An app run that notes what the panel shows as each try is about to end. */
function watched(at: Host, start: Parameters<typeof practiceAt>[1], stopAt?: number) {
  const reads: CombineInput[] = [];
  const steps: { trying: string; shown: Record<string, string> }[] = [];
  const home: ReturnType<typeof practiceAt> = practiceAt(
    at,
    start,
    reads,
    undefined,
    undefined,
    undefined,
    () => {
      steps.push({
        trying: reads.at(-1)?.changes[0]?.taskId as string,
        shown: shownBy(home),
      });
      if (steps.length === stopAt) throw new Error("the app closed");
    },
  );
  return { home, steps };
}

const shownBy = (home: ReturnType<typeof practiceAt>): Record<string, string> =>
  Object.fromEntries(practicePanel(home.record(), home).line as [string, string][]);

const lineOf = (order: readonly Id[], changes: Record<Id, BatchChange>) =>
  order.map((id) => changes[id]);

describe("each waiting change's own result", () => {
  it.each(ORDERS)("shows as its own try ends, in the order %s, %s, %s", async (...order) => {
    const { at, changes } = project();
    const { home, steps } = watched(at, { line: lineOf(order, changes) });
    await home.run();

    const own = results(order);
    expect(steps.map((step) => step.trying)).toEqual(order);
    steps.forEach(({ shown }, step) => {
      for (const [place, id] of order.entries())
        expect(shown[id], `${id} while try ${step + 1} runs`).toBe(
          place < step ? own[id] : place === step ? "being tried" : "not checked yet",
        );
    });
    const [first, second] = order.filter((id) => id !== "task-same") as [Id, Id];
    expect(shownBy(home)).toEqual({
      "task-same": NOTHING,
      [first]: "fits",
      [second]: `rebuilding, clashed with ${first}`,
    });
  });

  const REBUILT: Record<string, (at: Host) => void> = {
    "the app starts again and its clone kept no tip": () => {},
    "the branch work goes into gained a clashing edit": (at) =>
      land(at, "src/report.ts", "export const rows = ['date', 'net'];\n"),
  };
  it.each(Object.keys(REBUILT))("stays until its own next try ends when %s", async (way) => {
    let retried = 0;
    for (const order of ORDERS) {
      const { at, changes } = project();
      const before = practiceAt(at, { line: lineOf(order, changes) });
      await before.run();
      const last = shownBy(before);
      REBUILT[way]?.(at);
      run(at.home, "update-ref", "-d", "refs/infinitary/practice/tip");

      const { home, steps } = watched(at, before.record());
      await home.run();
      retried += steps.length;
      steps.forEach(({ shown }, step) => {
        const ended = steps.slice(0, step).map(({ trying }) => trying);
        for (const id of order)
          if (!ended.includes(id)) expect(shown[id], `${order}: ${id}`).toBe(last[id]);
      });
      expect(Object.values(shownBy(home)), String(order)).not.toContain("not checked yet");
    }
    // The change that fits and the one that adds nothing, at the least, in each of six orders.
    expect(retried).toBeGreaterThanOrEqual(12);
  });

  it.each([1, 2, 3])("survives the app closing during try %i", async (stopAt) => {
    for (const order of ORDERS) {
      const { at, changes } = project();
      const closed = watched(at, { line: lineOf(order, changes) }, stopAt);
      await expect(closed.home.run()).rejects.toThrow("the app closed");
      const own = results(order);
      const ended = (id: Id) => order.indexOf(id) < stopAt - 1;
      const expected = Object.fromEntries(
        order.map((id) => [id, ended(id) ? own[id] : "not checked yet"]),
      );
      // The run stopped, so nothing is being tried, in this app run or from the saved record.
      expect(shownBy(closed.home), String(order)).toEqual(expected);
      expect(
        Object.fromEntries(practicePanel(closed.home.record()).line as [string, string][]),
        String(order),
      ).toEqual(expected);

      const again = watched(at, closed.home.record());
      await again.home.run();
      again.steps.forEach(({ trying, shown }, step) => {
        const redone = again.steps.slice(0, step).map((each) => each.trying);
        for (const id of order)
          if (!redone.includes(id))
            expect(shown[id], `${order}: ${id}`).toBe(
              ended(id) ? own[id] : id === trying ? "being tried" : "not checked yet",
            );
      });
    }
  });

  // The goal names being rebuilt as a state to show: a clash is not the only way to be told.
  it("reads as rebuilding once its crewmate is told its parent merged separately", async () => {
    const { at, changes } = project();
    const parent = (text: string) =>
      change(at, {
        taskId: "task-rates",
        title: "feat(rates): read the rates",
        files: { "src/rates.ts": text },
        approvedAt: 100,
      });
    const old = parent("export const rate = 1;\n");
    const merged = parent("export const rate = 1.5;\n");
    land(at, "src/rates.ts", "export const rate = 1.5;\n");
    const landed = run(at.bare, "rev-parse", "main");
    const child: BatchChange = {
      ...change(at, {
        taskId: "task-round",
        title: "feat(rates): round the rates",
        files: { "src/round.ts": "export const round = Math.round;\n" },
        approvedAt: 500,
        from: old.head,
      }),
      after: old.taskId,
      base: old.branch,
    };
    child.admission = {
      approval: "round",
      base: old.head,
      parent: {
        child: child.taskId,
        task: old.taskId,
        branch: old.branch,
        permission: "rates",
        head: old.head,
        base: old.head,
      },
    };
    const shown: Record<string, string>[] = [];
    const home: ReturnType<typeof practiceAt> = practiceAt(
      at,
      { line: [child, changes["task-tax"]] },
      [],
      (taskId) => (taskId === old.taskId ? merged.head : undefined),
      () => true,
      undefined,
      () => shown.push(shownBy(home)),
      undefined,
      () => ({ versions: [old.head], landed }),
    );
    await home.run();

    expect(home.told.map(({ taskId, told }) => [taskId, told.members])).toEqual([
      [child.taskId, []],
    ]);
    expect(shown[1]).toEqual({ [child.taskId]: "rebuilding", "task-tax": "being tried" });
    expect(shownBy(home)).toEqual({ [child.taskId]: "rebuilding", "task-tax": "fits" });
  });

  it("keeps naming the change it clashes with when the host refuses the version to rebuild on", async () => {
    const { at, changes } = project();
    const hook = join(at.bare, "hooks", "pre-receive");
    writeFileSync(hook, "#!/bin/sh\nexit 1\n");
    chmodSync(hook, 0o755);
    const home = practiceAt(at, { line: [changes["task-tax"], changes["task-fee"]] });
    await home.run();
    expect(home.told).toEqual([]);
    expect(shownBy(home)).toEqual({
      "task-tax": "fits",
      "task-fee": "clashes with task-tax",
    });
  });
});
