import type { BatchSendBackFact } from "@shared/batches";
import { describe, expect, it } from "vitest";
import batch3211 from "../../../tests/fixtures/batches/batch-checks-3211.json";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import { SettleFacts } from "./settleCardFacts";

const NOW = Date.parse("2026-12-28T09:00:00Z");
const HEAD = "4a4a55cffa2e7b1c5d6e7f8a9b0c1d2e3f4a5b6c";
const SENT_BACK: BatchSendBackFact = {
  head: "1f2e3d4c5b6a79880f1e2d3c4b5a69788f7e6d5c",
  reason: "It broke the typecheck.",
  at: NOW - 3_600_000,
  notRun: [...batch3211.cancelled, "Release notes"],
  skipped: ["Release notes"],
};

function strip(...sentBack: BatchSendBackFact[]): string {
  const db = openInMemoryDatabase();
  const tasks = new TaskService({ db, strict: true, now: () => NOW });
  seedTask(tasks, { id: "t1", title: "Count the meter's days", status: "completed" });
  seedDelivery(tasks, "t1", {
    mode: "queue-pr",
    headSha: HEAD,
    ci: "green",
    ciAt: NOW,
    checks: {
      headSha: HEAD,
      absenceDeclared: false,
      items: [{ name: "unit-tests", state: "success" }],
    },
    queueStatus: { head: HEAD, sentBack },
  });
  const facts = new SettleFacts(
    { tasks, repos: { get: () => undefined } } as unknown as CrewSupervisorOptions,
    { now: () => NOW, taskDelivery: () => "queue-pr", reviewOpen: () => false },
  );
  return facts.strip("t1") ?? "";
}

/** What the fold of one send-back holds, its own line first. */
const foldOf = (html: string) =>
  /<details data-never-ran[^>]*>(.*)<\/details>/s.exec(html)?.[1] ?? "";

/**
 * A merge card's checks that never ran on a sent-back version. Intent: the approved plan for the
 * captain's ask about a held batch's wall of 63 check names: no card lists them in a row.
 */
describe("a sent-back change's checks that never ran", () => {
  it("folds a long list to its kinds, without the checks the project skipped", () => {
    const html = strip(SENT_BACK);
    const fold = foldOf(html);
    expect(fold.replace(/<[^>]+>/g, " ").trim()).toMatch(/^61 checks never ran there /);
    // Each kind is a stop the keyboard opens to its checks' whole names, all 61 of them.
    expect(fold.match(/<li><details [^>]*><summary>/g)).toHaveLength(15);
    expect(fold).toContain("<summary>Desktop journeys · 13</summary>");
    for (const name of batch3211.cancelled) expect(fold).toContain(`<li>${name}</li>`);
    expect(html).not.toContain("Release notes");
  });

  // A short name on the merge card never costs its whole one.
  it("opens a few to their whole names where the short ones leave words out", () => {
    const few = batch3211.cancelled.slice(0, 3);
    const fold = foldOf(strip({ ...SENT_BACK, notRun: few }));
    expect(fold.replace(/<[^>]+>/g, " ").trim()).toMatch(/^3 checks never ran there /);
    for (const name of few) expect(fold).toContain(`<li>${name}</li>`);
  });

  // The strip is refreshed while it is read, and the frame's bridge closes an opened fold unless it
  // carries the same `data-inf-disclosure` before and after (`morphAttributes`, frameScript.ts).
  it("gives the reasons and every fold in them a name of its own that another send-back leaves as it was", () => {
    const names = (html: string) =>
      [...html.matchAll(/<details([^>]*)>/g)].map(
        ([, attributes = ""]) => /data-inf-disclosure="([^"]+)"/.exec(attributes)?.[1],
      );
    const once = names(strip(SENT_BACK));
    expect(once).toHaveLength(17);
    expect(once).not.toContain(undefined);
    const again = { ...SENT_BACK, reason: "It broke again.", at: NOW - 600_000 };
    const twice = names(strip(SENT_BACK, again));
    expect(twice.slice(0, 17)).toEqual(once);
    expect(new Set(twice).size).toBe(33);
  });
});
