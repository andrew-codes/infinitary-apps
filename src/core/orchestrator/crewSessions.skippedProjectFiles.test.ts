import type { SkippedProjectFile } from "@shared/skippedProjectFiles";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reboot,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { SessionSpec } from "../session/session";
import { seedProject } from "../workspace/seedProject";

// Intent: a person who linked AGENTS.md or a skill to a file outside the
// project is told plainly, on the task's timeline, which file was left out
// (docs/delivery-rigor.md, "Why instruction first"), and is not told again
// each time the conversation reopens.

fakeCrewTimersEachTest();

const AGENTS: SkippedProjectFile = { path: "AGENTS.md", why: "outside" };
const POLISH: SkippedProjectFile = { path: ".claude/skills/polish", why: "outside" };
const HELD: SkippedProjectFile = { path: "CLAUDE.md", why: "held" };

/** A conversation that opens without `skipped`, as every backend's session says it. */
function opening(crewmate: ReturnType<typeof fakeCrewmate>, skipped: SkippedProjectFile[]) {
  return vi.fn(async (spec: SessionSpec) => {
    if (skipped.length > 0) spec.projectFilesSkipped?.(skipped);
    return crewmate;
  });
}

async function task() {
  const crewmate = fakeCrewmate();
  const h = setup(crewmate);
  seedProject(h.db, {
    id: "meterlab",
    name: "Meterlab",
    path: scratchDir("inf-skipped-project-files-"),
    origin: "https://github.com/octo/meterlab.git",
    delivery: "queue-pr",
  });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Load saved readings whole",
    intent: intentOf("a saved meter reading loses its unit"),
    repoId: "meterlab",
    shape: { kind: "fix" },
  });
  await vi.waitFor(() => expect(crewmate.promptCalls).toHaveLength(1));
  crewmate.finishPrompt();
  await tick();
  await h.supervisor.disposeAll();
  return {
    /** Opens the conversation again, as an app restart does, leaving `skipped` out. */
    reopen: async (skipped: SkippedProjectFile[]) => {
      const boot = fakeCrewmate();
      const fresh = reboot(h, opening(boot, skipped));
      await fresh.steer.steerCrewmate(taskId, "carry on");
      await vi.waitFor(() => expect(boot.promptCalls).toHaveLength(1));
      boot.finishPrompt();
      await tick();
      await fresh.disposeAll();
    },
    lines: () =>
      h.tasks
        .timeline(taskId)
        .map((event) => event.text)
        .filter((text) => /Not loaded|took too long/.test(text)),
  };
}

describe("the timeline of a task whose conversation opened without some project files", () => {
  it("names each file left out once, however often the conversation reopens", async () => {
    const { reopen, lines } = await task();
    await reopen([]);
    expect(lines()).toEqual([]);
    const both =
      "Not loaded, because a link leads outside the project: AGENTS.md, .claude/skills/polish. To use it here, put a copy inside the project.";
    await reopen([AGENTS, POLISH]);
    await reopen([AGENTS, POLISH]);
    expect(lines()).toEqual([both]);
    await reopen([AGENTS, POLISH, HELD]);
    expect(lines()).toEqual([
      both,
      "Reading CLAUDE.md took too long, so this conversation opened without some of the project's own instructions and skills.",
    ]);
  });
});
