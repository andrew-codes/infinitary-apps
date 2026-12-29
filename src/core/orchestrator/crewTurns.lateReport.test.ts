/**
 * A report whose command outlived the turn that ran it (INF-15557, the
 * captain's ask "always enable commands everywhere, including first mate and
 * crewmates"): every crewmate reports through a shell command, and a slow one
 * becomes a background job, so its report can reach the host with no turn
 * running. It counts, and the task's next message still goes
 * (docs/inbox.md, "A report that comes after its turn").
 * Each case drives a real CrewSupervisor through the crew harness.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { endTurn, fakeCrewmate, fakeCrewTimersEachTest } from "../../../tests/helpers/crewHarness";
import { idleLadderHarness, settle } from "../../../tests/helpers/idleLadderHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ANTIGRAVITY_CONTROL_PROFILE } from "../antigravity/antigravitySession";
import { CLAUDE_CONTROL_PROFILE } from "../claude/claudeQueryCore";
import { crewmateHandoverDir } from "../paths";
import { PI_CONTROL_PROFILE } from "../pi/controlProfile";
import { keepHandoverFiles } from "../tasks/handoverFiles";

fakeCrewTimersEachTest();

const REPORT = "The clock rows are smaller now.";
const NEXT = "now the second clock";

describe("a report that comes with no turn running", () => {
  const { stopped } = idleLadderHarness();

  const backends = {
    pi: () =>
      fakeCrewmate({
        controlProfile: PI_CONTROL_PROFILE,
        resume: { backend: "pi", sessionFile: "/tmp/s1.jsonl" },
      }),
    // `PlacedSessions.factory` presents every backend there as `client`.
    "pi on another computer": () =>
      fakeCrewmate({
        controlProfile: { ...PI_CONTROL_PROFILE, backgroundWork: "client" },
        resume: { backend: "pi", sessionFile: "/tmp/s1.jsonl" },
      }),
    antigravity: () =>
      fakeCrewmate({
        controlProfile: ANTIGRAVITY_CONTROL_PROFILE,
        resume: { backend: "antigravity", sessionId: "s1" },
      }),
  };

  /** A crewmate whose turn closed on "done" while its report's command still ran. */
  async function turnOver(crewmate: ReturnType<typeof fakeCrewmate>) {
    const harness = await stopped({}, crewmate);
    const { supervisor, taskId, specs } = harness;
    await supervisor.steer.steerCrewmate(taskId, "make the rows smaller");
    await settle();
    await endTurn(crewmate, taskId, "done");
    const onReport = specs[0]?.onReport;
    if (!onReport) throw new Error("Missing production report callback");
    return { ...harness, onReport };
  }

  for (const [name, open] of Object.entries(backends)) {
    it(`counts and leaves the task free for its next message: ${name}`, async () => {
      const { supervisor, crewmate, taskId, tasks, onReport } = await turnOver(open());

      await onReport(REPORT, undefined, {});
      await settle();

      expect(tasks.get(taskId)?.outcome).toBe(REPORT);
      expect(tasks.get(taskId)?.activity).toBe("idle");
      await supervisor.steer.steerCrewmate(taskId, NEXT);
      await settle();
      expect(crewmate.promptCalls.at(-1)).toBe(NEXT);
    });
  }

  it("counts with a handed file, which is checked before the report is recorded", async () => {
    const { paths, crewmate, supervisor, taskId, tasks, onReport } = await turnOver(backends.pi());
    const made = join(scratchDir("infinitary-late-report-"), "clocks.csv");
    writeFileSync(made, "clock,rows\nwall,2\n");
    const files = await keepHandoverFiles([made], crewmateHandoverDir(paths, taskId));

    await onReport(REPORT, undefined, { files });
    await settle();

    expect(tasks.get(taskId)?.outcome).toContain(REPORT);
    expect(tasks.get(taskId)?.outcome).toContain("clocks.csv");
    await supervisor.steer.steerCrewmate(taskId, NEXT);
    await settle();
    expect(crewmate.promptCalls.at(-1)).toBe(NEXT);
  });

  it("leaves the task free when the report is refused", async () => {
    const { crewmate, supervisor, taskId, tasks, onReport } = await turnOver(backends.pi());
    const before = tasks.get(taskId)?.outcome;

    const missing = { file: "0123456789abcdef-clocks.csv", size: 18, sha256: "0".repeat(64) };
    await expect(
      Promise.resolve(onReport(REPORT, undefined, { files: [missing] })),
    ).rejects.toThrow("did not arrive whole");
    await settle();

    expect(tasks.get(taskId)?.outcome).toBe(before);
    await supervisor.steer.steerCrewmate(taskId, NEXT);
    await settle();
    expect(crewmate.promptCalls.at(-1)).toBe(NEXT);
  });

  it("delivers the end of the job that carried it as the next turn", async () => {
    const { crewmate, supervisor, taskId, inbox, onReport } = await turnOver(backends.pi());
    await onReport(REPORT, undefined, {});
    supervisor.watch.deliverJobEnd({
      jobId: "91508e6c",
      ownerId: taskId,
      startedAt: Date.now() - 6_000,
      command: "infinitary-task-axi report",
      exitCode: 0,
      durationMs: 6_000,
      tail: "Reported.",
    });
    await settle();

    expect(crewmate.promptCalls.at(-1)).toContain("91508e6c");
    await endTurn(crewmate, taskId, "");
    expect(inbox.allFor(taskId)).toEqual([]);
  });

  it("stays Claude's own turn until its client ends it", async () => {
    const { crewmate, taskId, tasks, onReport } = await turnOver(
      fakeCrewmate({
        controlProfile: CLAUDE_CONTROL_PROFILE,
        resume: { backend: "claude", sessionId: "s1" },
      }),
    );
    await onReport(REPORT, undefined, {});
    await settle();
    expect(tasks.get(taskId)?.activity).toBe("running");
    crewmate.emit({ type: "continuation_started" });
    crewmate.emit({ type: "continuation_ended" });
    await settle();
    expect(tasks.get(taskId)?.outcome).toBe(REPORT);
    expect(tasks.get(taskId)?.activity).toBe("idle");
  });
});
