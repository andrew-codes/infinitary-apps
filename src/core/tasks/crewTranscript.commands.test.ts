import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { TaskRecord } from "../storage/taskRecords";
import { CrewTranscripts } from "./crewTranscript";

const SESSION = "5a1d2c3e-0f00-4bcd-8e11-2a6f0c9d7b10";
const TASK = { id: "t1", worktreeDir: "/work/theme-toggle" } as TaskRecord;
const T0 = Date.parse("2026-10-09T10:00:00.000Z");
const iso = (seconds: number) => new Date(T0 + seconds * 1000).toISOString();

describe("the Crewmate tab's transcript of the app's commands", () => {
  // Intent: docs/task-card-tabs.md, "The Crewmate tab": the app's own tools read as blocks. A
  // crewmate runs them as commands, and every such call read as a shell line instead.
  it("draws a command that runs one of the app's own tools as its block, beside whatever else its line ran", () => {
    const root = scratchDir("infinitary-crew-transcript-commands-");
    const dir = join(root, TASK.id, "sessions");
    mkdirSync(dir, { recursive: true });
    const transcripts = new CrewTranscripts({
      recordDirOf: (taskId) => join(root, taskId, "sessions"),
    });
    const shell = (at: number, id: string, command: string, name = "Bash") => ({
      type: "assistant",
      sessionId: SESSION,
      uuid: `a${at}`,
      timestamp: iso(at),
      message: {
        id,
        role: "assistant",
        content: [{ type: "tool_use", id: `${id}-call`, name, input: { command } }],
      },
    });
    writeFileSync(
      join(dir, `${SESSION}.jsonl`),
      [
        {
          type: "user",
          sessionId: SESSION,
          uuid: "u1",
          timestamp: iso(1),
          message: { role: "user", content: "Goal: add a Theme toggle to Settings." },
        },
        shell(
          2,
          "m1",
          `infinitary-task-axi progress --text "Fixing it's sort" --plan-json '[{"label":"Fix the sort","short":"Fix","state":"current"}]'; infinitary-card-axi emit --id=sort-fix --title 'Which order?' --body-file sort.html`,
        ),
        shell(3, "m2", "git push && infinitary-change-axi open --title 'fix: sort by name'"),
        shell(
          4,
          "m3",
          `infinitary-task-axi report --input '{"text":"Sorted.\\nAll checks pass.","summary":"Sorted"}'`,
          "mcp__infinitary__app_command",
        ),
        shell(5, "m4", "infinitary-task-axi report --help | head -5"),
      ]
        .map((line) => `${JSON.stringify(line)}\n`)
        .join(""),
    );
    const { lines } = transcripts.of(TASK, [], false);
    expect(lines).toMatchObject([
      { kind: "brief" },
      {
        kind: "plan",
        text: "Fixing it's sort",
        items: [{ label: "Fix the sort", state: "current" }],
      },
      { kind: "card", title: "Which order?", cardId: "sort-fix" },
      { kind: "change", title: "fix: sort by name" },
      { kind: "tool", name: "Bash" },
      { kind: "report", summary: "Sorted", text: "Sorted.\nAll checks pass." },
      { kind: "tool" },
    ]);
    expect(new Set(lines.map(({ id }) => id)).size).toBe(lines.length);
  });
});
