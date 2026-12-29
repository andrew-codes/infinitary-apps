import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { describe, expect, it, vi } from "vitest";
import { setupWithFlagship } from "../../../tests/helpers/firstmateFlagship";
import { fakeClockEachTest, setup, tick } from "../../../tests/helpers/firstmateHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seatTool } from "../axi/appToolWords";
import { SEAT_TOOL_NAMES, type SeatToolName } from "../axi/seatRegistry";
import type { SessionSpec } from "../session/session";
import { AgentSql } from "../sql/agentSql";
import { seedProject } from "../workspace/seedProject";

// Intent: INF-10069's approved plan, part `firstmate-commands`, and direction d:d-ujycf8: the
// first mate reaches the app's tools only as commands, and "served words name commands".

fakeClockEachTest();

describe("the first mate's commands", () => {
  /** What the first mate on `backend` is served. */
  async function served(backend: "claude" | "pi"): Promise<SessionSpec> {
    const provider = backend === "claude" ? CLAUDE_PROVIDER_ID : "openai-codex";
    const model = backend === "claude" ? "claude-opus" : "gpt-5.5";
    const { agent, settings, specs } = setupWithFlagship({
      accounts: [{ id: "acct", providerId: provider, label: "One", enabled: true }],
      availableModels: [{ provider, id: model }],
      claudeSeat: true,
    });
    settings.setFirstmateModel({ provider, id: model });
    await agent.converse("hello");
    expect(specs[0]?.binding.backend).toBe(backend);
    return specs[0] as SessionSpec;
  }

  it.each(["claude", "pi"] as const)("are all it is served on %s", async (backend) => {
    const spec = await served(backend);
    expect(spec.tools.map((tool) => tool.name)).toEqual(["app_command", "read_more"]);
    const held = (spec.appCommands ?? []).map((tool) => tool.name);
    expect(held).toEqual(expect.arrayContaining(["emit_card", "spawn_crewmate", "app_state"]));
    for (const name of held)
      expect(spec.instructions.base, name).toContain(`\`${seatTool(name as SeatToolName)}`);
  });

  it("reads its wakes and its turn's state in commands", async () => {
    const { agent, session } = setup();
    await agent.notifyOp(
      {
        facts: {
          kind: "checks-settled",
          outcome: "first-failure",
          change: "PR #23",
          checks: [{ name: "unit", state: "failure" }],
        },
      },
      "agent",
    );
    await agent.converse("what is open?");
    await tick();
    expect(session.prompts.join("\n")).not.toMatch(
      /\b(?:emit_card|close_card|update_task|create_task|steer_crewmate|open_work|app_state|app_change)\b/,
    );
  });

  it("reads no bare tool name in its instructions, a verb's help or a refusal", async () => {
    const { agent, specs } = setup();
    await agent.converse("what is open?");
    const spec = specs[0] as SessionSpec;
    const run = async (command: string) => {
      const tool = spec.tools.find((entry) => entry.name === "app_command");
      try {
        return (await tool?.run({ command }))?.text ?? "";
      } catch (error) {
        return (error as Error).message;
      }
    };
    const refused = {
      "infinitary-crew-axi steer --task-id INF-9 --message 'go on'": "infinitary-crew-axi status",
      "infinitary-task-axi update --task INF-9 --title 'New name'": "infinitary-task-axi tasks",
      "infinitary-card-axi emit --title 'Done' --body '<p>Done.</p>' --task-id INF-9":
        "infinitary-task-axi tasks",
      "infinitary-crew-axi spawn --title 'A page' --goal 'Add it' --user-words 'what is open?' --shape '{\"runs_on_ask\":\"nowhere\"}'":
        "infinitary-app-axi state",
    };
    const refusals: string[] = [];
    for (const [line, way] of Object.entries(refused)) {
      const refusal = await run(line);
      expect(refusal, line).toContain(way);
      refusals.push(refusal);
    }
    const help = await run("infinitary-task-axi update --help");
    expect(help).toContain("infinitary-task-axi tasks with projects");
    // A name with an underscore is never an ordinary word; the others count only in a tool's wording.
    const names = SEAT_TOOL_NAMES.filter((name) => name.includes("_")).join("|");
    // The instructions' list gives each command beside its tool's name, as "tool: `command`".
    const bare = new RegExp(
      `(?<!-axi )\\b(?:(?:tasks|knowledge|integrations) (?:tool|query)|tasks (?:by key|with projects)|(?:one|never|[Uu]se) personalize|${names})\\b(?!: \`)`,
      "g",
    );
    for (const text of [spec.instructions.base, help, ...refusals])
      expect(
        [...text.matchAll(bare)].map((m) => text.slice(Math.max(0, m.index - 60), m.index + 60)),
      ).toEqual([]);
  });

  it("starts a crewmate from a command line, with the goal and words it was given", async () => {
    const { agent, specs, crewSpecs, tasks } = setup();
    await agent.converse("start the color work");
    await specs[0]?.tools
      .find((tool) => tool.name === "app_command")
      ?.run({
        command:
          "infinitary-crew-axi spawn --title 'Color audit' --goal 'Audit the colors with emit_card' --user-words 'start the color work'",
      });
    await vi.waitFor(() => expect(crewSpecs).toHaveLength(1));
    const task = tasks.list().find((entry) => entry.title === "Color audit");
    expect(task?.goal).toBe("Audit the colors with emit_card");
    expect(task?.intent?.userWords).toBe("start the color work");
  });
});

// Intent: INF-10069's approved plan, part `firstmate-reads`: "two read-only commands inside the
// project, read a file and search", built "as command verbs, not typed tools".
describe("the first mate's reads of a project", () => {
  it("are verbs of its command tool that read the project's folder", async () => {
    const seat = setup();
    const repo = seedProject(seat.db, {
      id: "repo-meterlab",
      name: "meterlab",
      path: scratchDir("infinitary-meterlab-"),
    });
    writeFileSync(join(repo.path, "README.md"), "# meterlab\n\nReads a water meter's pulses.\n");
    await seat.agent.converse("what does meterlab's README say?");
    const spec = seat.specs[0] as SessionSpec;
    expect(spec.instructions.base).toContain("`infinitary-project-axi read --");
    expect(spec.instructions.base).toContain("`infinitary-project-axi search --");
    const command = spec.tools.find((tool) => tool.name === "app_command");
    const read = await command?.run({
      command: "infinitary-project-axi read --project meterlab --path README.md",
    });
    expect(read?.text).toContain("3\tReads a water meter's pulses.");
    const search = await command?.run({
      command: `infinitary-project-axi search --project ${repo.id} --text 'water meter'`,
    });
    expect(search?.text).toContain("README.md,3,Reads a water meter's pulses.");
  });
});

// Intent: INF-16650's plan, part 1 (`agent-sql`): the first mate holds `infinitary-task-axi sql`
// with no `--out` and no typed tool.
describe("the first mate's record query", () => {
  const agentSql = new AgentSql({
    service: {
      query: async () => ({
        columns: ["project_key", "merged"],
        rows: [
          { project_key: "INF", merged: 41 },
          { project_key: "MTR", merged: 3 },
        ],
        truncated: false,
        elapsedMs: 9,
      }),
    },
    holds: () => ({ held: {}, mark: "" }),
  });

  it("is a verb of its command tool that answers a table", async () => {
    const seat = setup({ agentSql });
    await seat.agent.converse("how many tasks merged last week in each project?");
    const spec = seat.specs[0] as SessionSpec;
    expect(spec.instructions.base).toContain("`infinitary-task-axi sql --query");
    expect(spec.tools.map((tool) => tool.name)).not.toContain("sql");
    const command = spec.tools.find((tool) => tool.name === "app_command");
    const answer = await command?.run({
      command:
        "infinitary-task-axi sql --query \"SELECT project_key, COUNT(*) AS merged FROM v_tasks_v1 WHERE closed_reason = 'merged' GROUP BY project_key\"",
    });
    expect(answer?.text).toContain("row_count: 2");
    expect(answer?.text).toContain("rows[2]{project_key,merged}:");
    expect(answer?.text).toContain("INF,41");
    await expect(
      command?.run({ command: "infinitary-task-axi sql --query 'SELECT 1 AS n' --out rows.jsonl" }),
    ).rejects.toThrow("Unknown flag: --out");
  });
});
