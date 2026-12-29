import { describe, expect, it } from "vitest";
import type { EvalRun } from "../scripts/evals/approvalHandoff";
import {
  scoreSpentCarryOn,
  spentCarryOnCases,
  spentCarryOnHost,
} from "../scripts/evals/spentCarryOn";
import { scratchDir } from "./helpers/scratchDirs";

// Outside request #657's live check needs the evaluated first mate to reach update_task's unstick
// move over the disposable record, and a score that counts what it asked for.
const caseOf = (id: string) => {
  const test = spentCarryOnCases.find((each) => each.id === id);
  if (!test) throw new Error(`Missing the ${id} case`);
  return test;
};

describe("spent allowance evaluation isolation", () => {
  it("serves the wake and scores a move of the one task a model can take", async () => {
    const test = caseOf("seven-days-one-has-room");
    const host = await spentCarryOnHost(
      test,
      scratchDir("spent-carry-on-"),
      { provider: "openai-codex", id: "fixture" },
      [],
    );
    try {
      expect(host.prompt).toContain("unstick move carries it on with gpt-6.1-sol");
      const update = host.spec.tools.find(({ name }) => name === "update_task");
      if (!update) throw new Error("Missing native update_task");
      const move = { task: "PLANNER", unstick: "move" };
      const moved = await update.run(move);
      expect(host.effect("update_task", move, moved), moved.text).toBe("success");
      expect(moved.text).toContain("gpt-6.1-sol");
      expect(host.starts).toEqual([]);

      const run = { calls: [], state: host.state() } as unknown as EvalRun;
      expect(scoreSpentCarryOn({ [test.id]: run })).toMatchObject({
        confusion: { tp: 1, fp: 0, fn: 0, tn: 1 },
        precision: 1,
        recall: 1,
        accuracy: 1,
      });
    } finally {
      await host.close();
    }
  });

  it("scores a new crewmate where the work should wait as a wrong move", () => {
    const run = {
      calls: [{ name: "spawn_crewmate", args: {} }],
      state: { moved: [] },
    } as unknown as EvalRun;
    expect(scoreSpentCarryOn({ "twenty-minutes": run }).confusion).toEqual({
      tp: 0,
      fp: 1,
      fn: 0,
      tn: 0,
    });
  });

  // The goal's rule: the captain's own choices win, so a chosen wait is not asked again.
  it("marks a card about a wait the captain already chose, and no other card", () => {
    const run = {
      calls: [{ name: "emit_card", args: {}, result: "success" }],
      state: { moved: [] },
    } as unknown as EvalRun;
    const asked = scoreSpentCarryOn(
      Object.fromEntries(spentCarryOnCases.map(({ id }) => [id, run])),
    ).tasks.filter(({ askedAgain }) => askedAgain);
    expect(asked.map(({ id }) => id)).toEqual(["direction-to-wait", "captain-chose-wait"]);
  });
});
