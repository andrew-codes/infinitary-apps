/**
 * INF-16413: on a long record the idle pass's next-move check read each
 * open part's start go, links, live parts and stop line one task at a time:
 * 714 main-thread stalls, 58 s in all, in 33 hours on the captain's computer. The
 * pass reads them ahead, one statement per kind, but a write earlier in the
 * pass, such as an idle crewmate's nudge, cleared what it read. Each case
 * drives a real CrewSupervisor through the crew harness and counts the
 * statements SQLite ran.
 */

import { describe, expect, it } from "vitest";
import { fakeCrewTimersEachTest } from "../../../tests/helpers/crewHarness";
import { idleLadderHarness } from "../../../tests/helpers/idleLadderHarness";
import { statementsDuring } from "../../../tests/helpers/statementRuns";
import { seedTask } from "../tasks/seedTask";
import { STALL_WAKE_MS } from "./idleLadder";

fakeCrewTimersEachTest();

describe("the idle pass's reads of open parts", () => {
  const { stopped } = idleLadderHarness();

  /**
   * An idle crewmate due its nudge, and begun work with `parts` parts filed
   * on request just now, so the check reads them all and none has settled.
   */
  async function world(parts: number) {
    const h = await stopped();
    const filed = h.idleSince + STALL_WAKE_MS;
    const main = seedTask(h.tasks, {
      id: "secrets-main",
      title: "Move secrets behind one owner",
      status: "queued",
      startPolicy: "on-request",
      createdAt: filed,
    });
    seedTask(h.tasks, {
      id: "secrets-owner",
      title: "Add the secrets owner",
      parentId: main.id,
      status: "running",
      createdAt: filed,
    });
    const ids = Array.from({ length: parts }, (_, n) => {
      const part = seedTask(h.tasks, {
        id: `secrets-read-${n}`,
        title: `Read secret store ${n} through the owner`,
        parentId: main.id,
        status: "queued",
        startPolicy: "on-request",
        createdAt: filed,
      });
      return part.id;
    });
    return { ...h, filed, ids };
  }

  /** How many times each statement ran in the pass at the nudge's time. */
  function passRuns(h: Awaited<ReturnType<typeof world>>) {
    const { runs } = statementsDuring(h.db, () => h.supervisor.watch.reconcileIdle(h.filed));
    const counts = new Map<string, number>();
    for (const { source } of runs) counts.set(source, (counts.get(source) ?? 0) + 1);
    return counts;
  }

  it("reads each open part's start go, links, live parts and stop line once a pass, after a nudge earlier in the pass", async () => {
    const few = await world(3);
    const fewRuns = passRuns(few);
    const many = await world(9);
    const manyRuns = passRuns(many);
    // The nudge is a write inside the loop over started work, before the check.
    expect([few, many].map((h) => h.tasks.get(h.taskId)?.recoveryRung)).toEqual([1, 1]);
    // The statements a part's own reads run when nothing was read ahead.
    const part = many.ids[0] ?? "";
    const own = statementsDuring(many.db, () => {
      many.tasks.starts.goAt(part);
      many.tasks.starts.latestStopAt(part);
      many.tasks.graph.linksTo(part);
      many.tasks.graph.linksFrom(part);
      many.tasks.graph.openChildren(part);
    }).runs.map((run) => run.source);
    expect(own.length).toBeGreaterThan(0);
    for (const source of new Set(own))
      expect({ source, runs: manyRuns.get(source) ?? 0 }).toEqual({
        source,
        runs: fewRuns.get(source) ?? 0,
      });
    // Every part was one the check reads: once settled, each is news to the first mate.
    await many.at(many.filed - many.idleSince + STALL_WAKE_MS);
    expect(
      many.sorts
        .filter((row) => row.rule === "next-move-wake")
        .map((row) => row.taskId)
        .toSorted(),
    ).toEqual(many.ids.toSorted());
  });
});
