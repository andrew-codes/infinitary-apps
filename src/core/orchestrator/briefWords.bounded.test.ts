import { expect, it, vi } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
} from "../../../tests/helpers/crewHarness";
import { kept, REPAIRED, repair, repairTurn } from "../../../tests/helpers/crewHarnessGit";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { APP_TOOL_COMMANDS } from "../axi/appToolRegistry";
import { DISTINCTIVE_BRIDGED_APP_TOOLS } from "../axi/appToolWords";
import { seedProject } from "../workspace/seedProject";

// Intent: the captain's answer on INF-9705's review (fix-here), "write each
// brief in its reader's words", and direction d:d-ujycf8: every seat reaches
// the app's tools only as commands, so a brief one task files for another
// names them by command. A bounded check of every case: brief kind (review,
// repair assessment, escalation) x where the reader runs its commands (its
// shell, its command tool) = 6 cases, each filed and minted through the real
// supervisor. A repair assessment's brief names no app tool of its own today,
// so its cases hold only that the sections minted around it name none.

// Integration budget (docs/test-cohorts.md): the repair assessment's cases
// drive real git; the whole check's fastest of three runs on an Apple
// silicon Mac was 2.26 s.
vi.setConfig({ testTimeout: 15_000 });

fakeCrewTimersEachTest();

type Kind = "review" | "assessment" | "escalation";
const KINDS: Kind[] = ["review", "assessment", "escalation"];
const COMMANDS = APP_TOOL_COMMANDS.map((def) => `${def.command} `);
const grants = {
  grant: () => ({ env: {}, path: [] }),
  grantAppTools: () => ({ env: {}, path: [] }),
};

/** The reader's first brief, its commands run in its shell through `channel` or by its command tool. */
async function readerBrief(kind: Kind, channel: boolean): Promise<string> {
  const taskCommands = channel ? { taskCommands: grants } : {};
  if (kind === "assessment") {
    const h = await kept(taskCommands);
    await repairTurn(h, async () => {
      h.forge.headSha = REPAIRED;
      await h.declare(repair("unknown"));
    });
    await vi.waitFor(() => expect(h.reviewer.promptCalls).toHaveLength(1));
    return h.reviewer.promptCalls[0] ?? "";
  }
  const builder = fakeCrewmate();
  const reader = fakeCrewmate();
  const h = setup(builder, {
    crewmates: [reader],
    ...taskCommands,
  });
  seedProject(h.db, {
    id: "meterlab",
    name: "Meterlab",
    path: scratchDir("inf-brief-words-"),
    origin: "https://github.com/octo/meterlab.git",
    delivery: "queue-pr",
  });
  const first = await h.supervisor.intake.commission({
    title: "Load saved readings whole",
    intent: intentOf("a saved meter reading loses its unit"),
    repoId: "meterlab",
  });
  await vi.waitFor(() => expect(builder.promptCalls).toHaveLength(1));
  await endTurn(builder, first.taskId);
  vi.mocked(h.workspace.branchHead).mockResolvedValue("a".repeat(40));
  const key = h.tasks.get(first.taskId)?.key ?? first.taskId;
  await (kind === "review"
    ? h.supervisor.intake.commissionReview(
        { title: "Review: Load saved readings whole", intent: intentOf("review it") },
        first.taskId,
      )
    : h.supervisor.intake.commission({
        title: "Load saved readings whole again",
        intent: intentOf("a saved meter reading loses its unit"),
        shape: { escalate_from: key },
      }));
  await vi.waitFor(() => expect(reader.promptCalls).toHaveLength(1));
  return reader.promptCalls[0] ?? "";
}

it("names the app's tools by command in every brief, across every bounded case", async () => {
  let cases = 0;
  for (const kind of KINDS)
    for (const channel of [false, true]) {
      cases++;
      const at = `${kind}, commands run ${channel ? "in the shell" : "by the command tool"}`;
      const brief = await readerBrief(kind, channel);
      const named = DISTINCTIVE_BRIDGED_APP_TOOLS.filter((name) =>
        new RegExp(`\\b${name}\\b`).test(brief),
      );
      expect(brief, at).not.toContain("{{tool:");
      expect(named, at).toEqual([]);
      if (kind !== "assessment")
        expect(
          COMMANDS.some((command) => brief.includes(command)),
          at,
        ).toBe(true);
    }
  expect(cases).toBe(6);
});
