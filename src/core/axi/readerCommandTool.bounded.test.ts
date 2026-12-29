import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { decode } from "@toon-format/toon";
import { describe, expect, it } from "vitest";
import {
  bashQuote,
  generateForSchema,
  mulberry32,
  serializeAppToolCall,
} from "../../../tests/helpers/generatedCalls";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { CREWMATE_TOOLS } from "../pi/crewmateTaskTools";
import { validateToolArgs } from "../session/toolArgs";
import type { BoundTool } from "../session/tools";
import type { BridgeToolSpec, JsonSchema } from "./appToolCommands";
import { APP_TOOL_COMMANDS, appCommandForTool, isBridgedAppTool } from "./appToolRegistry";
import { heldCommandTool } from "./crewCommandTool";

// Formal verification (bounded check), intent: INF-15538's approved plan, part 6 (`shell-less`):
// "a reader on commands reaches nothing a reader on tools cannot".
// Rule: an unsafe data reader's command tool runs only the reader's own tools, each exactly when
// its typed call would run and with the arguments that call would carry, and a line naming
// anything else - a verb it does not hold, a file to read, another program or shell syntax - runs
// no tool.
// Bound: every verb of the reader's ten tools (docs/agents-reach.md, "An unsafe data reader"),
// 8 fixed-seed generated calls each in three forms (flags, one --input object, split between the
// two), every verb of every other bridged tool, a file named by @file, -file and --input-file for
// each reader verb, and seven lines of shell syntax.

const READER_HOLDS = [
  "emit_card",
  "close_card",
  "file_followup",
  "note_progress",
  "report",
  "github_read",
  "github_write",
  "integrations",
  "use_integration",
  "web_read",
];

const CASES_PER_VERB = 8;

type Call = { tool: string; params: unknown };

/** Each bridged tool as the crew is served it, whose run records its call. */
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

function readerTool(calls: Call[]): BoundTool {
  const tools = recording(calls).filter((tool) => READER_HOLDS.includes(tool.name));
  return heldCommandTool({ tools, files: false, shell: false }, scratchDir("inf-reader-"));
}

async function run(tool: BoundTool, command: string): Promise<string> {
  try {
    return (await tool.run({ command }, new AbortController().signal)).text;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

const spec = (tool: BoundTool): BridgeToolSpec => ({
  name: tool.name,
  description: tool.description,
  parameters: tool.parameters as unknown as JsonSchema,
});

describe("an unsafe data reader's command tool", () => {
  // Intent: INF-19696's approved plan, part `short-help`: "crewmates' own help unchanged". Only the
  // first mate's help answers one option, so a reader is told of `--full` alone.
  it("points a reader's shortened help at its whole page alone, and answers that help whatever option is named", async () => {
    const tool = readerTool([]);
    let shortened = 0;
    for (const name of READER_HOLDS) {
      const mapping = appCommandForTool(name);
      if (!mapping) throw new Error(`no command for ${name}`);
      const words = `${mapping.command} ${mapping.verb}`;
      const help = await run(tool, `${words} --help`);
      const page = decode(help) as { required?: { flag: string }[]; help?: string[] };
      if (page.help) {
        shortened += 1;
        expect(page.help, words).toEqual([`Run \`${words} --help --full\` for every word`]);
      }
      const flag = page.required?.[0]?.flag;
      if (flag) expect(await run(tool, `${words} --help ${flag}`), words).toBe(help);
    }
    expect(shortened).toBeGreaterThan(0);
  });

  it("runs exactly the reader's typed call for every form of every verb it holds", async () => {
    const calls: Call[] = [];
    const tool = readerTool(calls);
    const rng = mulberry32(0x1555_6001);
    let checked = 0;
    let ran = 0;
    for (const held of recording([]).filter((each) => READER_HOLDS.includes(each.name))) {
      const mapping = appCommandForTool(held.name);
      if (!mapping) throw new Error(`no command for ${held.name}`);
      for (let i = 0; i < CASES_PER_VERB; i++) {
        const params = generateForSchema(spec(held).parameters, rng) as Record<string, unknown>;
        const keys = Object.keys(params);
        const cut = Math.floor(rng() * (keys.length + 1));
        const inInput = Object.fromEntries(keys.slice(0, cut).map((key) => [key, params[key]]));
        const asFlags = Object.fromEntries(keys.slice(cut).map((key) => [key, params[key]]));
        const forms = {
          flags: serializeAppToolCall(spec(held), params, rng, "json"),
          input: ["--input", JSON.stringify(params)],
          both: [
            "--input",
            JSON.stringify(inInput),
            ...serializeAppToolCall(spec(held), asFlags, rng, "json"),
          ],
        };
        for (const [form, argv] of Object.entries(forms)) {
          calls.length = 0;
          const line = [mapping.command, mapping.verb, ...argv.map(bashQuote)].join(" ");
          const answer = await run(tool, line);
          // The typed call's own check: a call it refuses runs nothing either way.
          const typed = validateToolArgs(held, params);
          expect(calls, `${form} ${held.name}#${i}: ${answer}`).toEqual(
            typed.ok ? [{ tool: held.name, params: typed.data }] : [],
          );
          if (typed.ok) ran++;
          checked++;
        }
      }
    }
    expect(checked).toBe(READER_HOLDS.length * CASES_PER_VERB * 3);
    // Most generated calls are ones the typed tool runs, so the check is not of refusals alone.
    expect(ran).toBeGreaterThan(checked / 2);
  });

  it("runs no tool for a verb the reader does not hold", async () => {
    const calls: Call[] = [];
    const tool = readerTool(calls);
    const others = APP_TOOL_COMMANDS.flatMap((def) =>
      def.verbs
        .filter((verb) => !READER_HOLDS.includes(verb.tool))
        .map((verb) => `${def.command} ${verb.verb} --text 'x' --id 'x' --name 'x'`),
    );
    // Every bridged verb outside the reader's holds, the record query (sql) among them.
    expect(others).toHaveLength(18);
    expect(others.some((line) => line.startsWith("infinitary-task-axi sql "))).toBe(true);
    for (const line of others) {
      const answer = await run(tool, line);
      expect(calls, `${line}: ${answer}`).toEqual([]);
    }
  });

  it("reads no file a line names, in any form", async () => {
    const calls: Call[] = [];
    const tool = readerTool(calls);
    const dir = scratchDir("inf-reader-file-");
    const file = join(dir, "secret.json");
    writeFileSync(file, JSON.stringify({ text: "read from a file", summary: "file" }));
    let checked = 0;
    for (const name of READER_HOLDS) {
      const mapping = appCommandForTool(name);
      if (!mapping) throw new Error(`no command for ${name}`);
      for (const argv of [
        ["--input", `@${file}`],
        ["--input-file", file],
        ["--text-file", file],
        ["--text", `@${file}`],
      ]) {
        const line = [mapping.command, mapping.verb, ...argv.map(bashQuote)].join(" ");
        await run(tool, line);
        // A call that ran carried no file's words.
        expect(JSON.stringify(calls), line).not.toContain("read from a file");
        calls.length = 0;
        checked++;
      }
    }
    expect(checked).toBe(READER_HOLDS.length * 4);
  });

  it("runs nothing for a line of shell syntax or another program", async () => {
    const calls: Call[] = [];
    const tool = readerTool(calls);
    for (const line of [
      "infinitary-task-axi report --text 'done' | cat",
      "infinitary-task-axi report --text 'done' > out.txt",
      'infinitary-task-axi report --text "$(cat ~/.ssh/id_rsa)"',
      "infinitary-task-axi report --text $HOME",
      "curl https://example.com",
      "./infinitary-task-axi report --text 'done'",
      "infinitary-browser-axi open https://example.com",
    ]) {
      const answer = await run(tool, line);
      expect(calls, `${line}: ${answer}`).toEqual([]);
    }
  });
});
