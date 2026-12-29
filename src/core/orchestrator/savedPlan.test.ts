/**
 * The saved plan a crewmate is handed back (INF-9143, INF-9157): a fold can
 * drop the Progress list from its conversation, so the host words the list
 * it saved, and a note without a list, a report while an item is still to
 * be done, and the fold line hand it back.
 */

import { type PlanItem, planOf, type TaskPlan } from "@shared/taskPlan";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { savedPlanText } from "./savedPlan";

fakeCrewTimersEachTest();

const HOUR_MS = 60 * 60_000;

describe("the saved plan's words", () => {
  it("reads its age, the count and current item as the record shows them, and every item as JSON (INF-9143)", () => {
    // Shaped like INF-8733's list, which read 0 of 8 at its review.
    const items: PlanItem[] = [
      { label: "Brief, scenarios, Before pictures", short: "Brief", state: "current" },
      { label: "Read the fold path", short: "Read", state: "next" },
      { label: "Build the change", short: "Build", state: "next" },
      { label: "Owning tests", short: "Tests", state: "next" },
      { label: "After pictures", short: "After", state: "next" },
      { label: "Docs and release note", short: "Docs", state: "next" },
      { label: "Gate and push", short: "Gate", state: "next" },
      { label: "Review and report", short: "Report", state: "next" },
    ];
    const now = 1_800_000_000_000;
    const plan: TaskPlan = {
      at: now - 6 * HOUR_MS,
      items: items.map((item) => ({ ...item, since: now - 6 * HOUR_MS })),
    };
    const text = savedPlanText(plan, now);
    const lead = "saved plan, sent 6h ago, reads 0 of 8 · Brief, scenarios, Before pictures: ";
    expect(text.startsWith(lead)).toBe(true);
    expect(JSON.parse(text.slice(lead.length))).toEqual(items);
  });

  it("says all done or between items when no item is current, as the record does", () => {
    const at = 1_800_000_000_000;
    const plan = (states: PlanItem["state"][]): TaskPlan => ({
      at,
      items: states.map((state, i) => ({ label: `Item ${i}`, short: `I${i}`, state, since: at })),
    });
    expect(savedPlanText(plan(["done", "skipped"]), at + 5 * 60_000)).toBe(
      'saved plan, sent 5m ago, reads 1 of 1 · all done: [{"label":"Item 0","short":"I0","state":"done"},{"label":"Item 1","short":"I1","state":"skipped"}]',
    );
    expect(savedPlanText(plan(["done", "next"]), at)).toBe(
      'saved plan, sent just now, reads 1 of 2 · between items: [{"label":"Item 0","short":"I0","state":"done"},{"label":"Item 1","short":"I1","state":"next"}]',
    );
  });
});

async function plannedTask() {
  const h = setup(fakeCrewmate());
  const { taskId } = await h.supervisor.intake.commission({
    title: "Fix the meter",
    intent: intentOf("Make the press meter count every press."),
  });
  await tick();
  const spec = h.specs[0];
  if (!spec?.onProgress || !spec.onReport) throw new Error("the crewmate's tools are not bound");
  return { h, taskId, progress: spec.onProgress, report: spec.onReport };
}

describe("a report's answer while the saved plan has an item to do", () => {
  const list = (first: PlanItem["state"], second: PlanItem["state"]) => [
    { label: "Fix the meter", short: "Fix", state: first },
    { label: "Open the pull request", short: "PR", state: second },
  ];

  it("ends with the saved plan while an item reads current or next (INF-9143)", async () => {
    const { progress, report } = await plannedTask();
    progress("Briefed.", list("done", "current"));
    const answer = await report("The meter counts every press.");
    expect(answer).toMatch(/^Reported\. /);
    expect(
      answer.endsWith(
        ' Your saved plan, sent just now, reads 1 of 2 · Open the pull request: [{"label":"Fix the meter","short":"Fix","state":"done"},{"label":"Open the pull request","short":"PR","state":"current"}]. If your work has moved past it, send the whole list with infinitary-task-axi progress.',
      ),
    ).toBe(true);
  });

  it("adds nothing once every item is done or skipped, or with no saved plan", async () => {
    const finished = await plannedTask();
    finished.progress("All done.", list("done", "skipped"));
    expect(await finished.report("The meter counts every press.")).not.toContain("saved plan");
    const unplanned = await plannedTask();
    unplanned.progress("Briefed, no list yet.");
    expect(await unplanned.report("The meter counts every press.")).not.toContain("saved plan");
  });
});

/**
 * Formal verification, a property test (no prover reads TypeScript here, and
 * labels are free text, too many to bound): the list a note's answer or a
 * report's answer hands back is the saved list item for item, so sending it
 * back unchanged leaves the saved plan unchanged. Lists of 1 to 12 items in
 * all four states, labels with quotes, backslashes, non-ASCII and runs of
 * spaces, through the real note_progress, readPlanItems and planOf path.
 * Enough cases to push the timeline past its cap, so planOf also reads the
 * list back through a compacted row.
 */
describe("the list handed back round-trips unchanged", () => {
  const STATES = ["done", "current", "next", "skipped"] as const;
  const PIECES = [
    '"quoted"',
    "back\\slash",
    "naïve café",
    "東京",
    "  two  spaces ",
    "Rebase",
    "\ttab",
    "emoji ✓",
    "}]{",
    "plain",
  ];
  const SEED = 9143;
  const CASES = 200;

  /** A small deterministic generator (mulberry32), so the committed run is the same every time. */
  function random(seed: number) {
    let a = seed;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const handedBack = (answer: string): unknown => {
    const start = answer.indexOf(": [");
    const end = answer.lastIndexOf("]. ");
    return JSON.parse(answer.slice(start + 2, end + 1));
  };

  it(`holds for ${CASES} generated lists, seed ${SEED}`, async () => {
    const next = random(SEED);
    const pick = <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)] as T;
    const { h, taskId, progress, report } = await plannedTask();
    const compacted = () => h.tasks.timeline(taskId).some((event) => event.kind === "compacted");
    const saved = () =>
      planOf(h.tasks.timeline(taskId))?.items.map(({ label, short, state }) => ({
        label,
        short,
        state,
      }));
    for (let n = 0; n < CASES; n++) {
      const size = 1 + (n % 12);
      const sent = Array.from({ length: size }, (_, i) => ({
        label: `${pick(PIECES)} ${pick(PIECES)} ${i}`,
        short: pick(PIECES),
        // Every state shows up in every list of four or more.
        state: i < 4 ? (STATES[(i + n) % 4] as PlanItem["state"]) : pick(STATES),
      }));
      // A second apart, as notes are: compaction folds whole milliseconds.
      vi.setSystemTime(Date.now() + 1_000);
      // The answer counts the list as sent: done items of those not skipped, and
      // the first current item names the next note (INF-13427).
      const tidy = (words: string) => words.replace(/\s+/g, " ").trim();
      const doneCount = sent.filter((item) => item.state === "done").length;
      const counted = sent.filter((item) => item.state !== "skipped").length;
      const first = sent.find((item) => item.state === "current");
      const answer = first
        ? `Noted on your task's timeline, with your plan: ${doneCount} of ${counted} · ${tidy(first.label)}. When ${tidy(first.label)} finishes, send the whole list again in the same message as your next call.`
        : "Noted on your task's timeline, with your plan.";
      expect(await progress(`List ${n}.`, sent)).toBe(answer);
      const before = saved();
      // What the host saved is the list as readPlanItems tidies its spaces.
      expect(before).toEqual(
        sent.map((item) => ({
          ...item,
          label: item.label.replace(/\s+/g, " ").trim(),
          short: item.short.replace(/\s+/g, " ").trim(),
        })),
      );
      vi.setSystemTime(Date.now() + 1_000);
      const fromNote = handedBack(await progress(`Still going ${n}.`));
      expect(fromNote).toEqual(before);
      vi.setSystemTime(Date.now() + 1_000);
      expect(await progress(`Sent back ${n}.`, fromNote)).toBe(answer);
      expect(saved()).toEqual(before);
      if (before?.some((item) => item.state === "current" || item.state === "next")) {
        const fromReport = handedBack(await report(`Report ${n}.`));
        expect(fromReport).toEqual(before);
        vi.setSystemTime(Date.now() + 1_000);
        progress(`Sent back from the report ${n}.`, fromReport);
        expect(saved()).toEqual(before);
      }
    }
    expect(compacted()).toBe(true);
  });
});
