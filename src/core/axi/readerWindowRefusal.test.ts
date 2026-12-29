import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { CREWMATE_TOOLS } from "../pi/crewmateTaskTools";
import type { BoundTool } from "../session/tools";
import { isBridgedAppTool } from "./appToolRegistry";
import { heldCommandTool, READER_RECORD_REFUSAL, READER_RECORD_REFUSALS } from "./crewCommandTool";

// INF-16678's approved plan, part review-window-reads: "An unsafe data
// reader is refused both reads, and the refusal says what passes." A
// reader's command tool is built with `READER_RECORD_REFUSALS` wherever its
// spec is fenced (`crewSession.ts`, `sessionHostOpen.ts`).

type Call = { tool: string; params: unknown };

/** Every bridged tool, the record's reads included, whose run records its call. */
function recording(calls: Call[]): BoundTool[] {
  return CREWMATE_TOOLS.filter((tool) => isBridgedAppTool(tool.name)).map((tool) => ({
    name: tool.name,
    label: tool.name,
    description: tool.description,
    parameters: tool.parameters,
    run: async (params: unknown) => {
      calls.push({ tool: tool.name, params });
      return { text: `${tool.name} ran` };
    },
  }));
}

/** A line's answer, or the words a line whose every command failed throws with. */
async function run(tool: BoundTool, command: string): Promise<string> {
  try {
    return (await tool.run({ command }, new AbortController().signal)).text;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

describe("an unsafe data reader's review window reads", () => {
  it("refuses tasks and conversation, naming the report that asks the first mate, and still runs its report", async () => {
    const calls: Call[] = [];
    const reader = heldCommandTool(
      { tools: recording(calls), files: false, shell: false, refused: READER_RECORD_REFUSALS },
      scratchDir("inf-reader-window-"),
    );
    for (const command of [
      "infinitary-task-axi tasks --since 7",
      "infinitary-task-axi tasks --since 2026-12-14 --until 2026-12-21",
      "infinitary-task-axi tasks --key INF-1",
      "infinitary-task-axi conversation --since 7",
      'infinitary-task-axi conversation --next "e30"',
    ]) {
      const answer = await run(reader, command);
      expect(answer, command).toContain(READER_RECORD_REFUSAL);
      expect(answer, command).toContain("code: REFUSED");
    }
    expect(READER_RECORD_REFUSAL).toContain("infinitary-task-axi report --needs-firstmate");
    expect(calls).toEqual([]);
    await run(reader, 'infinitary-task-axi report --text "Read the issues." --summary "Read"');
    expect(calls.map((call) => call.tool)).toEqual(["report"]);
  });

  it("leaves both reads to a crewmate that is not a reader", async () => {
    const calls: Call[] = [];
    const crewmate = heldCommandTool(
      { tools: recording(calls), files: false, shell: false },
      scratchDir("inf-crew-window-"),
    );
    await run(crewmate, "infinitary-task-axi tasks --since 7");
    await run(crewmate, "infinitary-task-axi conversation --since 7 --limit 5");
    expect(calls).toEqual([
      { tool: "tasks", params: { since: "7" } },
      { tool: "conversation", params: { since: "7", limit: 5 } },
    ]);
  });
});
