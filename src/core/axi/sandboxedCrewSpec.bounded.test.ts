import { describe, expect, it } from "vitest";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { CREWMATE_TOOLS } from "../pi/crewmateTaskTools";
import type { TaskShell } from "../session/session";
import type { BoundTool } from "../session/tools";
import { isBridgedAppTool } from "./appToolRegistry";
import { AXI_ADDRESS_ENV, AXI_KEY_ENV } from "./channel";
import { crewCommandTool, heldCommandTool, sandboxedCrewSpec } from "./crewCommandTool";

// Formal verification (bounded check), intent: INF-15680's goal - a crewmate on the command tool
// over the tools it holds (no task channel), under a Claude Code policy whose sandbox lets no
// command out, is refused infinitary-task-axi program, as the channel's command tool refuses it
// (docs/programs.md, "The runner": a program's script runs outside the sandbox).
// Rule: under such a policy a Claude crewmate starts or changes no program through any tool it
// holds, and every other line or call runs as it would without the policy.
// Bound: every line of up to three commands of nine kinds, joined by ; or &&, through the
// command tool of a crewmate with no task channel.

type Call = { tool: string; params: unknown };

/** Each bridged tool as the crew is served it, whose run records its call; a reply saying "fails" fails. */
function recording(calls: Call[]): BoundTool[] {
  return CREWMATE_TOOLS.filter((tool) => isBridgedAppTool(tool.name)).map((tool) => ({
    name: tool.name,
    label: tool.name,
    description: tool.description,
    parameters: tool.parameters,
    run: async (params: unknown) => {
      calls.push({ tool: tool.name, params });
      if ((params as { text?: unknown }).text === "fails") throw new Error("The card is closed.");
      return { text: `${tool.name} ran` };
    },
  }));
}

/** What a call of `tool` answered: its text, or the text it failed with. */
async function answered(tool: BoundTool, params: unknown): Promise<{ ok: boolean; text: string }> {
  try {
    return { ok: true, text: (await tool.run(params, new AbortController().signal)).text };
  } catch (error) {
    return { ok: false, text: error instanceof Error ? error.message : String(error) };
  }
}

/** The spec of a crewmate whose computer opened no task channel, its commands on the held tool. */
function channelLess(calls: Call[]) {
  const held = heldCommandTool(
    { tools: recording(calls), files: true, shell: true },
    scratchDir("inf-held-sandbox-"),
  );
  return codingSpec({
    binding: { backend: "claude", accountId: "acct-1" },
    cwd: scratchDir("inf-held-sandbox-cwd-"),
    tools: [held],
  });
}

/** The one tool `spec` serves by `name`. */
function served(spec: { tools: readonly BoundTool[] }, name: string): BoundTool {
  const tool = spec.tools.find((each) => each.name === name);
  if (!tool) throw new Error(`no ${name} served`);
  return tool;
}

const PROGRAM_REFUSED =
  "A Claude Code policy on this computer requires every command to run in its sandbox, and Infinitary runs a program's script outside it, so infinitary-task-axi program takes nothing here: do its parts in turn yourself.";

describe("a Claude crewmate with no task channel under a sandbox policy", () => {
  it("is refused a program through its command tool in the channel's tool's words, and nothing starts", async () => {
    const calls: Call[] = [];
    const line = `infinitary-task-axi program --title 'Two parts' --script 'await Promise.all([task({goal:"a"}), task({goal:"b"})])'`;
    const unsandboxed = channelLess(calls);
    expect(await answered(served(unsandboxed, "app_command"), { command: line })).toMatchObject({
      ok: true,
    });
    expect(calls.map((call) => call.tool)).toEqual(["start_program"]);
    calls.length = 0;
    const sandboxed = sandboxedCrewSpec(channelLess(calls));
    expect(await answered(served(sandboxed, "app_command"), { command: line })).toEqual({
      ok: false,
      text: PROGRAM_REFUSED,
    });
    expect(calls).toEqual([]);
    expect(sandboxed.instructions.base).toBe(unsandboxed.instructions.base);
  });

  it("runs every line of up to three commands as without the policy, and none naming a program", async () => {
    // The channel's tool, whose refusals the held one's must match; it refuses before sending,
    // and anything it would send finds no key and goes nowhere.
    const channelShell: TaskShell = {
      env: { [AXI_ADDRESS_ENV]: "127.0.0.1:9", [AXI_KEY_ENV]: scratchDir("inf-no-key-") },
      path: [],
    };
    const channelTool = crewCommandTool(channelShell, scratchDir("inf-channel-sandbox-"));
    const calls: Call[] = [];
    const tool = served(sandboxedCrewSpec(channelLess(calls)), "app_command");
    const unsandboxed = served(channelLess([]), "app_command");

    /** A command, and what it calls when its line runs: its tool call and whether that failed. */
    type Kind = {
      line: string;
      runs?: { call?: Call; fails: boolean };
      /** The channel's tool refuses it under the policy as starting a program outside the sandbox. */
      program?: true;
    };
    const kinds: Kind[] = [
      {
        line: "infinitary-task-axi progress --text ok",
        runs: { call: { tool: "note_progress", params: { text: "ok" } }, fails: false },
      },
      {
        line: "infinitary-card-axi reply --card-id c1 --text fails",
        runs: { call: { tool: "reply", params: { card_id: "c1", text: "fails" } }, fails: true },
      },
      { line: "infinitary-task-axi --help", runs: { fails: false } },
      {
        line: `infinitary-task-axi program --title 'Two parts' --script 'await task({goal:"a"})'`,
        program: true,
      },
      { line: "fm-task-axi program --program INF-7 --stop true", program: true },
      { line: "infinitary-task-axi program --help", program: true },
      { line: "git status" },
      { line: "infinitary-task-axi progress --text ok > progress.txt" },
      // The channel's tool refuses a stop under the policy too, but this seat holds no stops
      // command, so a stop fails here as it does without the policy and the line goes on.
      { line: "infinitary-stops-axi add --label 'Stop it' true", runs: { fails: true } },
    ];
    const joins = ["; ", " && "] as const;
    let cases = 0;
    let programLines = 0;
    for (let size = 1; size <= 3; size++) {
      for (let pick = 0; pick < kinds.length ** size; pick++) {
        const chosen = Array.from(
          { length: size },
          (_, at) => kinds[Math.floor(pick / kinds.length ** at) % kinds.length] as Kind,
        );
        for (let joined = 0; joined < 2 ** (size - 1); joined++) {
          const between = Array.from(
            { length: size - 1 },
            (_, at) => joins[(joined >> at) & 1] as (typeof joins)[number],
          );
          const line = chosen
            .map((kind, at) => (at === 0 ? kind.line : `${between[at - 1]}${kind.line}`))
            .join("");
          // A shell's reading of the line: any refused command stops all of it; otherwise each
          // runs in turn, skipped after && while the last that ran failed.
          const expected: Call[] = [];
          let failed = false;
          let anySucceeded = false;
          if (chosen.every((kind) => kind.runs)) {
            chosen.forEach((kind, at) => {
              if (at > 0 && between[at - 1] === " && " && failed) return;
              const runs = kind.runs as NonNullable<Kind["runs"]>;
              if (runs.call) expected.push(runs.call);
              failed = runs.fails;
              anySucceeded ||= !failed;
            });
          }
          calls.length = 0;
          const answer = await answered(tool, { command: line });
          expect({ line, calls, ok: answer.ok }).toEqual({
            line,
            calls: expected,
            ok: anySucceeded,
          });
          // A line holding a program is refused in the channel's tool's own words, and any other
          // refused line in the words it has without the policy.
          const program = chosen.some((kind) => kind.program);
          if (!chosen.every((kind) => kind.runs))
            expect({ line, text: answer.text }).toEqual({
              line,
              text: (await answered(program ? channelTool : unsandboxed, { command: line })).text,
            });
          if (program) programLines++;
          cases++;
        }
      }
    }
    expect(cases).toBe(9 + 9 ** 2 * 2 + 9 ** 3 * 4);
    expect(programLines).toBe(3 + (9 ** 2 - 6 ** 2) * 2 + (9 ** 3 - 6 ** 3) * 4);
  });
});
