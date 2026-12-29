import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ShortStory } from "@shared/changePresentation";
import { RISK_DIMENSIONS } from "@shared/risk";
import { describe, expect, it, vi } from "vitest";
import { AUTHOR_MEDIA } from "../../../tests/helpers/authorStory";
import { endTurn, fakeCrewTimersEachTest, tick } from "../../../tests/helpers/crewHarness";
import { type LocalTask, localTask } from "../../../tests/helpers/localMergeTask";
import { stageChangePresentation } from "../pi/changePresentation";
import type { MergeCardStop } from "./mergeCardSteps";
import { reportFromStory } from "./storyReport";

// Intent: INF-15990's approved plan, "One story, one report": a builder ends a change with one
// call of six short fields, the app reads the versions itself and draws the same merge card, and
// what the builder leaves open goes "in that one report and the first mate files them". A change
// the captain called careful keeps the full form.

// Real git, not about the utility-QoS clamp (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);
fakeCrewTimersEachTest();
// Each case starts a task in a real working copy (docs/test-cohorts.md).
vi.setConfig({ testTimeout: 10_000 });

const OPEN = "The gauge beside the meter still reads high.";
const SHORT = {
  title: "The meter reads true",
  why: "The meter read high.",
  changed: ["The meter shows the true value."],
  checked: [{ check: "Meter test", result: "3 passed." }],
  risk: {
    ...Object.fromEntries(RISK_DIMENSIONS.map((dimension) => [dimension, "low"])),
    behavior: "medium: Every reading changes.",
  } as Record<(typeof RISK_DIMENSIONS)[number], string>,
  open: [OPEN],
};

type Story = Omit<typeof SHORT, "views"> & { views?: ShortStory["views"] };
const stage = (lab: LocalTask, story: Partial<Story> = {}) =>
  stageChangePresentation(
    { ...SHORT, ...story },
    { taskId: lab.taskId, worktree: lab.worktree, dir: lab.media },
  );
const ledger = (lab: LocalTask) => lab.at.tasks.delivery.changePresentation(lab.taskId);
const reports = (lab: LocalTask) => lab.at.tasks.lastReportEntries(lab.taskId);
const asked = (lab: LocalTask) =>
  reports(lab).map(({ declared }) => (declared as { needsFirstmate?: string }).needsFirstmate);

/** The client says how many background jobs of its own it holds. */
const jobsRun = (lab: LocalTask, count: number) =>
  lab.crewmate.emit({ type: "background_work_changed", count });

/** A background job, the story's command unless another is named, exits. */
const commandEnds = (lab: LocalTask, jobId = "j7", command = "infinitary-change-axi merge-card") =>
  lab.at.supervisor.watch.deliverJobEnd({
    jobId,
    ownerId: lab.taskId,
    command,
    exitCode: 0,
    durationMs: 4_000,
    tail: "Story revision 1 is your report",
  });

describe("a change ended with a short story", () => {
  it("shows the merge card and records the story as the report, once", async () => {
    const lab = await localTask();
    const answer = await lab.showMergeCard("merge-meter", await stage(lab));

    expect(answer).toContain("Showed the merge card from story revision 1");
    expect(answer).toContain("Story revision 1 is your report");
    await tick();
    const card = lab.at.cards().find((shown) => shown.title === SHORT.title);
    expect(card?.body).toContain("The meter shows the true value.");
    expect(card?.body).toContain(OPEN);
    // Why and What changed already say them.
    expect(card?.body).not.toContain("<strong>Before:</strong>");
    expect(card?.risk?.declared.behavior).toEqual({
      level: "medium",
      why: "Every reading changes.",
    });
    expect(ledger(lab)?.revisions[0]).toMatchObject({ base: lab.start, head: lab.oldHead });

    // A report counts when its turn ends.
    await endTurn(lab.crewmate, lab.taskId);
    expect(reports(lab)).toHaveLength(1);
    const [report] = reports(lab);
    expect(report?.text).toBe(
      `## Intent\n\nThe meter read high.\n\n## What changed\n\n- The meter shows the true value.\n\n## Verified\n\n- Meter test: 3 passed.\n\n## Risk\n\n- Behavior, medium: Every reading changes.\n\n## Not done\n\n- ${OPEN}`,
    );
    expect(asked(lab)[0]).toContain(OPEN);

    const again = await lab.showMergeCard("merge-meter", await stage(lab));
    expect(again).toContain("Story revision 1 is your report");
    await endTurn(lab.crewmate, lab.taskId);
    expect(reports(lab)).toHaveLength(1);
  });

  it("asks the first mate to file only what a later story newly leaves open", async () => {
    const lab = await localTask();
    await lab.showMergeCard("merge-meter", await stage(lab));
    await endTurn(lab.crewmate, lab.taskId);
    await lab.at.supervisor.steer.steerCrewmate(lab.taskId, "Look at the dial too.");
    await tick();
    const dial = "The dial has no test.";
    await lab.showMergeCard("merge-meter", await stage(lab, { open: [OPEN, dial] }));
    await endTurn(lab.crewmate, lab.taskId);

    expect(reports(lab)).toHaveLength(2);
    expect(asked(lab).at(-1)).toContain(dial);
    expect(asked(lab).at(-1)).not.toContain(OPEN);
  });

  it("records no report while the crewmate still has a step to do", async () => {
    const lab = await localTask();
    await lab.spec.onPrepareChange?.(await stage(lab));
    lab.commit(lab.worktree, "meter.ts", "export const meter = 2;\n", "fix(meter): again");

    expect(await lab.showMergeCard("merge-meter")).toContain("Pass story again at this version");
    expect(ledger(lab)?.revisions[0]?.brief).toBe(true);
    await endTurn(lab.crewmate, lab.taskId);
    expect(reports(lab)).toEqual([]);
  });

  // The answer of each such stop asks the crewmate to report it, so the story may not stand as its
  // one report (docs/forge.md, "The short story").
  it.each([
    ["captain", 0],
    ["reviewer", 0],
    ["first-mate", 0],
    ["checks", 1],
  ] as const)("at a stop the %s supplies, records %i reports", async (by, count) => {
    const lab = await localTask();
    await lab.spec.onPrepareChange?.(await stage(lab));
    const stop: MergeCardStop = { step: "sign-in", missing: "It waits.", by };
    const record = vi.fn(() => "");
    const { said } = await reportFromStory(
      lab.at.tasks,
      lab.taskId,
      { branch: lab.own, stop },
      record,
    );
    expect(record).toHaveBeenCalledTimes(count);
    expect(said.includes("is your report")).toBe(count === 1);
  });

  it("names no other branch's short story when the walk's own branch has none", async () => {
    const lab = await localTask();
    await lab.spec.onPrepareChange?.(await stage(lab));
    const record = vi.fn(() => "");
    expect((await reportFromStory(lab.at.tasks, lab.taskId, {}, record)).said).toBe("");
    expect(record).not.toHaveBeenCalled();
  });

  it("keeps a changed screen's pictures, each at the version it shows", async () => {
    const lab = await localTask(false, "quick", "release");
    for (const name of ["before", "after"] as const)
      writeFileSync(join(lab.worktree, `${name}.png`), AUTHOR_MEDIA[name].bytes);
    const media = (path: string) => ({ path, alt: "The meter", inspected: true as const });
    const story = await stage(lab, {
      views: [
        {
          id: "meter",
          caption: "Meter",
          kind: "changed",
          before: [media("before.png")],
          after: [{ ...media("after.png"), faults: [] }],
        },
      ],
    });
    // Measured from main at first; the task goes into a branch one commit past it.
    expect(story.base).not.toBe(lab.start);
    expect(await lab.showMergeCard("merge-meter", story)).toContain("Showed the merge card");

    const [saved] = ledger(lab)?.revisions ?? [];
    expect(saved).toMatchObject({ base: lab.start, head: lab.oldHead });
    expect(saved?.noPicture).toBeUndefined();
    expect(saved?.views[0]?.before[0]).toMatchObject({ captureHead: lab.start, alt: "The meter" });
    expect(saved?.views[0]?.after[0]).toMatchObject({ captureHead: lab.oldHead });
    await tick();
    const card = lab.at.cards().find((shown) => shown.title === SHORT.title);
    expect(card?.body.match(/<img /g)).toHaveLength(2);
  });

  it.each([
    ["counts the report", SHORT.why, 1],
    // A Cyrillic letter inside a Latin word, which the report check sets aside.
    ["has its report refused", "The m\u0435ter read high.", 0],
  ])(
    "%s and still hears the job end when the command finished between turns",
    async (_, why, count) => {
      const lab = await localTask();
      await endTurn(lab.crewmate, lab.taskId);

      await lab.showMergeCard("merge-meter", await stage(lab, { why }));
      expect(reports(lab)).toHaveLength(count);
      commandEnds(lab);
      await tick();
      expect(lab.crewmate.promptCalls.filter((prompt) => prompt.includes("j7"))).toHaveLength(1);
    },
  );

  // The scripted crewmate of tests/e2e/short-story-card.spec.ts ends so: its command runs in the
  // background, and it says one line once it hears the end.
  it("stays the one report when the crewmate's turn only hears its background command end", async () => {
    const lab = await localTask();
    await endTurn(lab.crewmate, lab.taskId);
    for (const said of ["The card is up.", "I wait for the merge."]) {
      jobsRun(lab, 1);
      await lab.showMergeCard("merge-meter", await stage(lab));
      commandEnds(lab);
      await tick();
      await endTurn(lab.crewmate, lab.taskId, said);
    }
    expect(reports(lab)).toHaveLength(1);

    await lab.at.supervisor.steer.steerCrewmate(lab.taskId, "Is the gauge right?");
    await tick();
    await endTurn(lab.crewmate, lab.taskId, "The gauge reads high.");
    expect(reports(lab).map(({ text }) => text)).toContain("The gauge reads high.");
  });

  it("keeps the answer to a message that arrives before the background command's end", async () => {
    const lab = await localTask();
    await endTurn(lab.crewmate, lab.taskId);
    jobsRun(lab, 1);
    await lab.showMergeCard("merge-meter", await stage(lab));
    await lab.at.supervisor.steer.steerCrewmate(lab.taskId, "Is the gauge right?");
    await tick();
    await endTurn(lab.crewmate, lab.taskId, "The gauge reads high.");
    expect(reports(lab).map(({ text }) => text)).toContain("The gauge reads high.");
  });

  // Found in review: another job's result was lost with the turn that heard it.
  it("keeps what the crewmate says of another job that ends beside the command", async () => {
    const lab = await localTask();
    await endTurn(lab.crewmate, lab.taskId);
    jobsRun(lab, 2);
    await lab.showMergeCard("merge-meter", await stage(lab));
    commandEnds(lab, "j8", "pnpm test");
    await tick();
    await endTurn(lab.crewmate, lab.taskId, "Two meter tests fail.");
    expect(reports(lab).map(({ text }) => text)).toContain("Two meter tests fail.");
  });

  it("keeps it too when the client hears that job end by itself, with no row", async () => {
    const lab = await localTask();
    await endTurn(lab.crewmate, lab.taskId);
    jobsRun(lab, 2);
    await lab.showMergeCard("merge-meter", await stage(lab));
    lab.crewmate.emit({ type: "continuation_started" });
    await endTurn(lab.crewmate, lab.taskId, "Two meter tests fail.");
    lab.crewmate.emit({ type: "continuation_ended" });
    await tick();
    expect(reports(lab).map(({ text }) => text)).toContain("Two meter tests fail.");
  });

  it("keeps what is said of a job whose end waits for a second try", async () => {
    const lab = await localTask();
    await endTurn(lab.crewmate, lab.taskId);
    commandEnds(lab, "j8", "pnpm test");
    await tick();
    const error = "The other computer quit before this turn finished.";
    lab.crewmate.emit({ type: "turn_failed", taskId: lab.taskId, error, cut: true });
    await endTurn(lab.crewmate, lab.taskId);
    jobsRun(lab, 1);
    await lab.showMergeCard("merge-meter", await stage(lab));
    vi.setSystemTime(Date.now() + 120_000);
    commandEnds(lab);
    await tick();
    expect(lab.crewmate.promptCalls.at(-1)).toContain("pnpm test");
    await endTurn(lab.crewmate, lab.taskId, "Two meter tests fail.");
    expect(reports(lab).map(({ text }) => text)).toContain("Two meter tests fail.");
  });

  it("keeps the first base for a later story after the branch moved onto a newer main", async () => {
    const lab = await localTask();
    await lab.showMergeCard("merge-meter", await stage(lab));
    lab.commit(lab.dir, "release.txt", "0.8.18\n", "chore(release): newer release");
    lab.git(lab.worktree, "rebase", "-q", "main");
    const later = await lab.showMergeCard("merge-meter", await stage(lab));

    expect(later).toContain("Showed the merge card from story revision 2");
    expect(ledger(lab)?.revisions.at(-1)).toMatchObject({ revision: 2, base: lab.start });
  });

  it("starts from the approved version its task was built on, not from main", async () => {
    const lab = await localTask();
    lab.at.tasks.graph.startedOn = () => ({
      task: lab.at.tasks.get(lab.taskId) as NonNullable<ReturnType<typeof lab.at.tasks.get>>,
      branch: "inf/earlier-part",
      head: lab.oldHead,
    });
    lab.commit(lab.worktree, "gauge.ts", "export const gauge = 1;\n", "fix(gauge): read true");
    await lab.showMergeCard("merge-meter", await stage(lab));

    expect(ledger(lab)?.revisions[0]?.base).toBe(lab.oldHead);
  });

  it("keeps the full story form for Careful work", async () => {
    const lab = await localTask(false, "reviewed");
    const answer = await lab.showMergeCard("merge-meter", await stage(lab));

    expect(answer).toContain("This task is Careful, so its story keeps the full form");
    expect(ledger(lab)).toBeUndefined();
    expect(reports(lab)).toEqual([]);
    expect(lab.at.cards().some((card) => card.title === SHORT.title)).toBe(false);
  });

  it("shows no card from a short story once its task was raised to Careful", async () => {
    const lab = await localTask();
    const staged = await stage(lab);
    await lab.spec.onPrepareChange?.(staged);
    expect(ledger(lab)?.revisions).toHaveLength(1);
    lab.at.tasks.updateFields(lab.taskId, { policies: { rigor: "reviewed" } }, "firstmate");
    const answer = await lab.showMergeCard("merge-meter");

    expect(answer).toContain("This task is Careful, so its story keeps the full form");
    expect(answer).toContain(`keep its base ${lab.start}`);
    expect(reports(lab)).toEqual([]);
    expect(lab.at.cards().some((card) => card.title === SHORT.title)).toBe(false);
  });
});
