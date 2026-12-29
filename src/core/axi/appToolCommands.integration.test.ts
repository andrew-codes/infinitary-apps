import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { decode } from "@toon-format/toon";
import { describe, expect, it, vi } from "vitest";
import { firstmateTools } from "../../../tests/helpers/firstmateTools";
import {
  bashQuote,
  generateForSchema,
  mulberry32,
  serializeAppToolCall,
} from "../../../tests/helpers/generatedCalls";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { CREWMATE_TOOLS } from "../pi/crewmateTaskTools";
import { crewGuideText } from "../prompts/crewGuides";
import { openInMemoryDatabase } from "../storage/db";
import { SessionCompletionStore } from "../storage/sessionCompletionStore";
import { TaskRepetitionStore } from "../storage/taskRepetitionStore";
import { transcriptLines } from "../tasks/crewTranscript";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import {
  type AppToolConnection,
  appToolAxi,
  type BridgeToolSpec,
  collectFieldDescriptions,
  fieldToKebab,
  type JsonSchema,
  parseAppToolParams,
} from "./appToolCommands";
import {
  APP_TOOL_COMMANDS,
  appCommandForTool,
  bridgedToolFromShellCommand,
  isBridgedAppTool,
} from "./appToolRegistry";
import { parseAxiArguments, runTaskAxiCli } from "./cli";
import { seatToolSpec } from "./seatCommands";
import { seatCommandWords } from "./seatRegistry";

// Measured Mac run: 250 seeded cases in three forms, two quoted through bash + PowerShell, complete in ~11 s.
vi.setConfig({ testTimeout: 30_000 });

const AXI_BIN = resolve(__dirname, "../../../resources/axi-bin");
const WIN_LAUNCH = join(AXI_BIN, "infinitary-win-launch");

const BRIDGED_SPECS: readonly BridgeToolSpec[] = CREWMATE_TOOLS.filter((tool) =>
  isBridgedAppTool(tool.name),
).map((tool) => ({
  name: tool.name,
  description: tool.description,
  parameters: tool.parameters as unknown as JsonSchema,
}));

/**
 * Windows PowerShell 5.1 Legacy `NeedQuotes` serialization (matches
 * `windowsLauncher.integration.test.ts`).
 */
function serializePowerShellLegacy(arg: string): string {
  if (arg === "") return '""';
  let quoteCount = 0;
  let needQuotes = false;
  for (let i = 0; i < arg.length; i++) {
    const ch = arg[i];
    if (ch === '"') quoteCount++;
    else if ((ch === " " || ch === "\t") && quoteCount % 2 === 0) needQuotes = true;
  }
  return needQuotes ? `"${arg}"` : arg;
}

/** PowerShell 7 Standard / CommandLineToArgvW serialization. */
function serializeCommandLineStandard(arg: string): string {
  if (arg === "") return '""';
  if (!/[ \t"]/.test(arg)) return arg;
  let out = '"';
  let backslashes = 0;
  for (const ch of arg) {
    if (ch === "\\") {
      backslashes++;
    } else if (ch === '"') {
      out += `${"\\".repeat(backslashes * 2 + 1)}"`;
      backslashes = 0;
    } else {
      out += "\\".repeat(backslashes) + ch;
      backslashes = 0;
    }
  }
  out += `${"\\".repeat(backslashes * 2)}"`;
  return out;
}

function roundTripBash(argv: readonly string[]): string[] {
  const script = `printf '%s\\0' ${argv.map(bashQuote).join(" ")}`;
  const res = spawnSync("/bin/bash", ["-c", script], { encoding: "utf8" });
  if (res.status !== 0) throw new Error(`bash failed: ${res.stderr}`);
  return res.stdout === "" ? [] : res.stdout.slice(0, -1).split("\0");
}

function roundTripWinLaunch(
  command: string,
  argv: readonly string[],
  mode: "legacy" | "standard",
): string[] {
  const self = `C:\\Program Files\\Infinitary\\resources\\axi-bin\\${command}.cmd`;
  const serialized = argv
    .map((arg) =>
      mode === "legacy" ? serializePowerShellLegacy(arg) : serializeCommandLineStandard(arg),
    )
    .join(" ");
  const cmdline = `C:\\Windows\\system32\\cmd.exe /c ""${self}"${serialized ? ` ${serialized}` : ""}"`;
  const res = spawnSync("/bin/bash", [WIN_LAUNCH, "--parse-only"], {
    env: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      INFINITARY_WIN_TOOL: command,
      INFINITARY_WIN_DIR: AXI_BIN,
      INFINITARY_WIN_SELF: self,
      INFINITARY_WIN_CMDLINE: cmdline,
    },
    encoding: "utf8",
  });
  if (res.status !== 0) {
    throw new Error(`win-launch (${mode}) exited ${res.status}: ${res.stderr} for ${cmdline}`);
  }
  return res.stdout === "" ? [] : res.stdout.slice(0, -1).split("\0");
}

async function runCli(
  commandName: string,
  specs: readonly BridgeToolSpec[],
  argv: string[],
  connect: () => Promise<AppToolConnection>,
  cwd = "",
): Promise<{ stdout: string; exitCode: number }> {
  const saved = process.exitCode;
  process.exitCode = 0;
  let stdout = "";
  try {
    await runTaskAxiCli(appToolAxi(commandName, specs, "9.9.9-test", connect, cwd), argv, {
      write: (chunk) => {
        stdout += chunk;
      },
    });
    return { stdout, exitCode: Number(process.exitCode ?? 0) };
  } finally {
    process.exitCode = saved;
  }
}

describe("schema-driven AXI bridge (INF-9584 part 1, Layer 1)", () => {
  // Intent (INF-15538's approved plan, part 6): an unsafe data reader's own three tools are
  // commands too, under the first mate's names for the same tools.
  it("maps all 28 bridged crewmate tools across the 7 commands, the reader's 3 among them", () => {
    expect(BRIDGED_SPECS).toHaveLength(28);
    expect(APP_TOOL_COMMANDS).toHaveLength(7);
    const totalVerbs = APP_TOOL_COMMANDS.reduce((sum, cmd) => sum + cmd.verbs.length, 0);
    expect(totalVerbs).toBe(28);
    for (const reader of ["web_read", "integrations", "use_integration"]) {
      expect(appCommandForTool(reader)?.command).toBe("infinitary-app-axi");
    }
  });

  /**
   * Layer 1 help-sentence check: every sentence of every tool's description
   * and every field description (top-level and nested) appears word for word
   * in its verb's whole help (`--help --full`).
   */
  it("carries every sentence of every tool description and every field description verbatim in a verb's --full help", async () => {
    const neverConnect = async (): Promise<AppToolConnection> => {
      throw new Error("help must not connect");
    };
    for (const spec of BRIDGED_SPECS) {
      const mapping = appCommandForTool(spec.name);
      expect(mapping, spec.name).toBeDefined();
      if (!mapping) continue;
      const { command, verb } = mapping;
      const cmdSpecs = BRIDGED_SPECS.filter((s) => appCommandForTool(s.name)?.command === command);

      const verbHelp = await runCli(command, cmdSpecs, [verb, "--help", "--full"], neverConnect);
      expect(verbHelp.exitCode, `${command} ${verb} --help --full`).toBe(0);
      const verbDecoded = decode(verbHelp.stdout) as {
        description?: string;
        required?: Array<{ description?: string }>;
        optional?: Array<{ description?: string }>;
        fields?: Array<{ path: string; description: string }>;
      };
      expect(verbDecoded.description, `${command} ${verb} description`).toBe(spec.description);

      // Every sentence of the tool description must appear verbatim.
      const sentences = spec.description
        .split(/(?<=[.!?])\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
      expect(sentences.length, `${spec.name} sentences`).toBeGreaterThan(0);
      for (const sentence of sentences) {
        expect(verbDecoded.description, `${spec.name} missing sentence`).toContain(sentence);
      }

      // Every top-level and nested field description must appear verbatim.
      const fieldDescs = collectFieldDescriptions(spec.parameters);
      const renderedText = JSON.stringify(verbDecoded);
      for (const { path, description } of fieldDescs) {
        expect(
          renderedText.includes(JSON.stringify(description).slice(1, -1)),
          `${spec.name}.${path} description missing from help`,
        ).toBe(true);
      }
    }
  });

  /**
   * Formal verification (fixed-seed property test, Layer 1):
   * Rule: Every valid parameter object for any of the 28 bridged crewmate
   * tools parses back to the identical parameter object, whether it is
   * written as flags (each boolean bare, as `--no-<flag>`, or with true or
   * false after a space or `=`), as one inline `--input` object, or split
   * between the two, and whether it is passed straight or, for a command a
   * shell runs, through bash and PowerShell quoting via the real launchers
   * (the flags form in every case, one of the two `--input` forms in turn).
   * The reader's command has no launcher: only its command tool runs it.
   * INF-9707's evaluation saw `--side-effect true` and inline `--input` JSON
   * refused.
   * Rule (INF-9709 part command-templates): every small object a bridged
   * tool takes, written as one flag per field (`--check-back-minutes`), parses
   * to exactly the object its JSON form gives; a separately seeded generator
   * writes each such object that way, so the cases above stay as they were.
   */
  it("round-trips 280 fixed-seed schema-generated calls across all 28 tools as flags, inline --input and both, through bash and PowerShell quoting where a launcher runs them", () => {
    const rng = mulberry32(0x9584_0001);
    const flatRng = mulberry32(0x9709_0001);
    const CASES_PER_TOOL = 10;
    let totalChecked = 0;
    let flatObjects = 0;

    for (const spec of BRIDGED_SPECS) {
      const mapping = appCommandForTool(spec.name);
      if (!mapping) throw new Error(`Missing mapping for ${spec.name}`);
      const cli = appToolAxi(
        mapping.command,
        [spec],
        "9.9.9-test",
        async () => {
          throw new Error("parser-only check");
        },
        "",
      );
      const verbCmd = cli.commands[mapping.verb];
      if (!verbCmd) throw new Error(`Missing verb ${mapping.verb}`);
      const parse = (argv: string[]) =>
        parseAppToolParams(
          mapping.command,
          mapping.verb,
          spec,
          parseAxiArguments(argv, verbCmd.flags, verbCmd.flagHelp),
          "",
        );

      // A small object's flag per field is registered with help naming `<field>.<member>`, so
      // the call is written from the verb's own flags, not from a second copy of the rule.
      const flatCall = (params: Record<string, unknown>) => {
        const rest: Record<string, unknown> = {};
        const argv: string[] = [];
        for (const [key, value] of Object.entries(params)) {
          const members =
            value && typeof value === "object" && !Array.isArray(value)
              ? Object.entries(value)
              : [];
          const flags = members.map(
            ([member, item]) => [`--${fieldToKebab(key)}-${fieldToKebab(member)}`, item] as const,
          );
          const flat =
            flags.length > 0 &&
            flags.every(([flag]) => verbCmd.flagHelp?.[flag]?.startsWith(`${key}.`) === true);
          if (!flat) {
            rest[key] = value;
            continue;
          }
          flatObjects++;
          for (const [flag, item] of flags) {
            const text = String(item);
            if (typeof item === "boolean" || text.startsWith("--")) argv.push(`${flag}=${text}`);
            else argv.push(flag, text);
          }
        }
        return [...serializeAppToolCall(spec, rest, flatRng), ...argv];
      };

      for (let i = 0; i < CASES_PER_TOOL; i++) {
        const generated = generateForSchema(spec.parameters, rng) as Record<string, unknown>;
        const keys = Object.keys(generated);
        const split = Math.floor(rng() * (keys.length + 1));
        const inInput = Object.fromEntries(keys.slice(0, split).map((k) => [k, generated[k]]));
        const asFlags = Object.fromEntries(keys.slice(split).map((k) => [k, generated[k]]));
        const forms: Record<string, string[]> = {
          flags: serializeAppToolCall(spec, generated, rng),
          input: ["--input", JSON.stringify(generated)],
          both: ["--input", JSON.stringify(inInput), ...serializeAppToolCall(spec, asFlags, rng)],
        };

        expect(parse(flatCall(generated)), `flat ${spec.name}#${i}`).toEqual(generated);

        for (const [index, [form, argv]] of Object.entries(forms).entries()) {
          const at = `${form} ${spec.name}#${i}`;
          // 1. Direct parse round-trip.
          expect(parse(argv), `direct ${at}`).toEqual(generated);
          // Each process spawn costs about 10 ms, so quoting takes the flags form in every
          // case and one of the two --input forms in turn.
          if (index !== 0 && index !== 1 + (i % 2)) continue;
          if (!existsSync(join(AXI_BIN, mapping.command))) continue;

          // 2. Real /bin/bash quoting round-trip.
          const bashArgv = roundTripBash([mapping.verb, ...argv]);
          expect(bashArgv[0]).toBe(mapping.verb);
          expect(parse(bashArgv.slice(1)), `bash ${at}`).toEqual(generated);

          // 3. Real infinitary-win-launch PowerShell Standard quoting (every single-line
          //    non-metacharacter case; cmd.exe /c rejects newlines and unquoted & | < >).
          const fullArgv = [mapping.verb, ...argv];
          const cmdSafe = fullArgv.every(
            (a) => !a.includes("\n") && !a.includes("\r") && !/[&|<>]/.test(a),
          );
          if (cmdSafe) {
            const psStd = roundTripWinLaunch(mapping.command, fullArgv, "standard");
            expect(psStd, `ps7 ${at}`).toEqual(fullArgv);
            // PowerShell 5.1 Legacy handles args without raw `"` inside non-JSON plain strings.
            const legacySafe = fullArgv.every(
              (a) => !a.includes('"') || a.startsWith("{") || a.startsWith("["),
            );
            if (legacySafe) {
              const psLegacy = roundTripWinLaunch(mapping.command, fullArgv, "legacy");
              expect(psLegacy, `ps5 ${at}`).toEqual(fullArgv);
            }
          }
        }
        totalChecked++;
      }
    }
    expect(totalChecked).toBe(BRIDGED_SPECS.length * CASES_PER_TOOL);
    expect(flatObjects).toBeGreaterThan(0);
  });

  // Intent: INF-16001's approved plan, answer `rules`: a builder reads a moved rule in the
  // same words the prompt carried, so the command prints a guide unescaped and whole.
  it("prints a guide as it is written", async () => {
    const guide = BRIDGED_SPECS.find((spec) => spec.name === "guide");
    if (!guide) throw new Error("no guide");
    const written = crewGuideText("cards", { folders: { evidenceDir: "/tasks/meter/evidence" } });
    const res = await runCli("infinitary-task-axi", [guide], ["guide", "cards"], async () => ({
      call: async () => ({ kind: "answer", answer: { text: written } }),
    }));
    expect(res.exitCode).toBe(0);
    expect(res.stdout).toContain(written);
  });

  it("supports --input file.json, --<flag>-file, @file.json, --no-<bool>, and exits 2 naming the field on malformed input", async () => {
    const dir = scratchDir("infinitary-bridge-files-");
    const reportSpec = BRIDGED_SPECS.find((s) => s.name === "report");
    const followupSpec = BRIDGED_SPECS.find((s) => s.name === "file_followup");
    if (!reportSpec || !followupSpec) throw new Error("Missing report or file_followup spec");
    const received: Array<{ tool: string; params: Record<string, unknown> }> = [];
    const connect = async (): Promise<AppToolConnection> => ({
      call: async (_cmd, _op, input) => {
        if ("tool" in input) received.push(input);
        return { kind: "answer", answer: { text: JSON.stringify({ ok: true }) } };
      },
    });

    // --text-file + --work-wait @file.json + --no-finished
    writeFileSync(join(dir, "report.md"), "Intent\nVerified end to end.\n");
    writeFileSync(
      join(dir, "wait.json"),
      JSON.stringify({ observation: "CI running", cheapestWay: "Wait for completion" }),
    );
    const res1 = await runCli(
      "infinitary-task-axi",
      [reportSpec, followupSpec],
      [
        "report",
        "--summary",
        "Done",
        "--text-file",
        "report.md",
        "--work-wait",
        "@wait.json",
        "--no-finished",
      ],
      connect,
      dir,
    );
    expect(res1.exitCode).toBe(0);
    expect(received[0]).toEqual({
      tool: "report",
      params: {
        summary: "Done",
        text: "Intent\nVerified end to end.\n",
        work_wait: { observation: "CI running", cheapestWay: "Wait for completion" },
        finished: false,
      },
    });

    // --input whole-call JSON file
    writeFileSync(
      join(dir, "call.json"),
      JSON.stringify({
        title: "Fix flake",
        goal: "Stabilize test",
        why: "Fails on main",
        test_failure: true,
        test_path: "src/a.test.ts",
      }),
    );
    const res2 = await runCli(
      "infinitary-task-axi",
      [reportSpec, followupSpec],
      ["followup", "--input", "call.json"],
      connect,
      dir,
    );
    expect(res2.exitCode).toBe(0);
    expect(received[1]).toEqual({
      tool: "file_followup",
      params: {
        title: "Fix flake",
        goal: "Stabilize test",
        why: "Fails on main",
        test_failure: true,
        test_path: "src/a.test.ts",
      },
    });

    // Malformed call: missing required field exits 2 and names the field + its help.
    const missing = await runCli(
      "infinitary-task-axi",
      [reportSpec],
      ["report", "--summary", "No text"],
      connect,
      dir,
    );
    expect(missing.exitCode).toBe(2);
    expect(missing.stdout).toContain("code: VALIDATION_ERROR");
    expect(missing.stdout).toContain("text");
    expect(missing.stdout).toContain("--text");

    // Refusal from tool owner exits 1.
    const refused = await runCli(
      "infinitary-task-axi",
      [reportSpec],
      ["report", "--text", "Done"],
      async () => ({
        call: async () => ({
          kind: "answer",
          answer: { text: "Report refused: missing summary.", refused: "refused" },
        }),
      }),
      dir,
    );
    expect(refused.exitCode).toBe(1);
    expect(refused.stdout).toContain("code: REFUSED");
    expect(refused.stdout).toContain("Report refused: missing summary.");
  });

  /**
   * INF-9707's evaluation: crewmates wrote `tasks --side-effect true`, refused
   * as a stray positional argument, and passed `--input` inline JSON, refused
   * 10 times as a missing file.
   */
  it("takes a boolean's true or false after a space or =, and a whole call's JSON inline, @file or as a path", async () => {
    const dir = scratchDir("infinitary-bridge-forms-");
    const tasksSpec = BRIDGED_SPECS.find((s) => s.name === "tasks");
    const followupSpec = BRIDGED_SPECS.find((s) => s.name === "file_followup");
    if (!tasksSpec || !followupSpec) throw new Error("Missing tasks or file_followup spec");
    const specs = [tasksSpec, followupSpec];
    const received: Array<Record<string, unknown>> = [];
    const connect = async (): Promise<AppToolConnection> => ({
      call: async (_cmd, _op, input) => {
        if ("tool" in input) received.push(input.params);
        return { kind: "answer", answer: { text: JSON.stringify({ ok: true }) } };
      },
    });
    const run = (argv: string[]) => runCli("infinitary-task-axi", specs, argv, connect, dir);

    for (const [argv, sideEffect] of [
      [["tasks", "--side-effect", "true", "--status", "open"], true],
      [["tasks", "--side-effect", "false", "--status", "open"], false],
      [["tasks", "--side-effect=false", "--status", "open"], false],
      [["tasks", "--side-effect", "--status", "open"], true],
    ] as const) {
      const res = await run([...argv]);
      expect(res.exitCode, argv.join(" ")).toBe(0);
      expect(received.pop(), argv.join(" ")).toEqual({ side_effect: sideEffect, status: "open" });
    }

    const wrong = await run(["tasks", "--side-effect=yes"]);
    expect(wrong.exitCode).toBe(2);
    expect(wrong.stdout).toContain("Flag --side-effect takes true, false or no value");

    const call = { title: "Fix flake", goal: "Stabilize test", why: "Fails on main" };
    writeFileSync(join(dir, "call.json"), JSON.stringify(call));
    for (const input of [JSON.stringify(call), "@call.json", "call.json"]) {
      const res = await run(["followup", "--input", input]);
      expect(res.exitCode, input).toBe(0);
      expect(received.pop(), input).toEqual(call);
    }

    const broken = await run(["followup", "--input", '{"title": "Fix flake",']);
    expect(broken.exitCode).toBe(2);
    expect(broken.stdout).toContain("--input is not valid JSON");
    expect(broken.stdout).toContain("inline, @file or a file path");
  });

  // Intent: INF-14004's goal, built in INF-15552: "a crew command line whose --input object names a
  // field the verb does not have runs nothing and says which field it did not know, or takes the
  // field's flag spelling as that field". Before, the argument check dropped the field and the call
  // ran without it.
  it("refuses an --input key the verb lacks, naming it and any field it belongs in, its own flag's spelling included, and takes a flag spelling", async () => {
    const dir = scratchDir("infinitary-bridge-input-keys-");
    const reportSpec = BRIDGED_SPECS.find((s) => s.name === "report");
    if (!reportSpec) throw new Error("Missing report spec");
    const received: Array<Record<string, unknown>> = [];
    const connect = async (): Promise<AppToolConnection> => ({
      call: async (_cmd, _op, input) => {
        if ("tool" in input) received.push(input.params);
        return { kind: "answer", answer: { text: JSON.stringify({ ok: true }) } };
      },
    });
    const run = (call: Record<string, unknown>) =>
      runCli(
        "infinitary-task-axi",
        [reportSpec],
        ["report", "--input", JSON.stringify(call)],
        connect,
        dir,
      );

    const unknown = await run({ text: "Done", summary: "Done", repo_id: "infinitary" });
    expect(unknown.exitCode).toBe(2);
    expect(unknown.stdout).toContain('--input names \\"repo_id\\", which is no field of report');

    const misplaced = await run({ text: "Done", summary: "Done", minutes: 20 });
    expect(misplaced.exitCode).toBe(2);
    expect(misplaced.stdout).toContain(
      '--input names \\"minutes\\" at its top, but report takes it inside check_back, as check_back.minutes',
    );
    expect(misplaced.stdout).toContain("It also takes its own flag, --check-back-minutes");
    for (const key of ["check-back-minutes", "check_back_minutes"]) {
      const asFlag = await run({ text: "Done", summary: "Done", [key]: 20 });
      expect(asFlag.exitCode).toBe(2);
      expect(asFlag.stdout).toContain(
        `--input names \\"${key}\\" at its top, but report takes it inside check_back, as check_back.minutes`,
      );
    }
    expect(received).toEqual([]);

    const spelled = await run({ text: "Done", summary: "Done", "needs-firstmate": "Run the gate" });
    expect(spelled.exitCode).toBe(0);
    expect(received).toEqual([{ text: "Done", summary: "Done", needs_firstmate: "Run the gate" }]);
  });

  it("attributes bridged command+verb bash calls to their tool in repetition tracking and transcript view", async () => {
    expect(bridgedToolFromShellCommand("infinitary-forge-axi read --path /repos/o/r")).toEqual({
      command: "infinitary-forge-axi",
      verb: "read",
      tool: "github_read",
    });
    expect(
      bridgedToolFromShellCommand("C:\\bin\\infinitary-task-axi.cmd progress --text hi"),
    ).toEqual({
      command: "infinitary-task-axi",
      verb: "progress",
      tool: "note_progress",
    });
    expect(bridgedToolFromShellCommand("infinitary-task-axi")).toEqual({
      command: "infinitary-task-axi",
    });

    // SessionCompletionStore -> TaskRepetitionStore attributes 3 failed repeats to `github_read`.
    const dir = scratchDir("infinitary-bridge-rep-");
    const sessionFile = join(dir, "session.jsonl");
    const cmd = "infinitary-forge-axi read --path /repos/o/r/issues";
    const lines = [1, 2, 3].flatMap((n) => [
      JSON.stringify({
        type: "message",
        id: `a${n}`,
        timestamp: 1000 + n * 10,
        message: {
          role: "assistant",
          content: [{ type: "toolCall", id: `c${n}`, name: "bash", arguments: { command: cmd } }],
        },
      }),
      JSON.stringify({
        type: "message",
        id: `r${n}`,
        timestamp: 1005 + n * 10,
        message: {
          role: "toolResult",
          toolCallId: `c${n}`,
          isError: true,
          content: [{ type: "text", text: "error: 404\ncode: REFUSED" }],
        },
      }),
    ]);
    writeFileSync(sessionFile, `${lines.join("\n")}\n`);

    const db = openInMemoryDatabase();
    const tasks = new TaskService({ db });
    seedTask(tasks, { id: "bridge-rep-task", title: "Test", status: "running" });
    const completion = await SessionCompletionStore.open(join(dir, "comp.db"));
    const rep = new TaskRepetitionStore(db);
    const notices: Array<{ toolName: string; count: number }> = [];
    try {
      await completion.activate(sessionFile, 0);
      await completion.scan(sessionFile, (event) => {
        rep.consume("bridge-rep-task", event, (notice) => notices.push(notice));
      });
    } finally {
      await completion.close();
      db.close();
    }
    expect(notices).toEqual([
      expect.objectContaining({ toolName: "github_read", count: 3, outcome: "failed" }),
    ]);

    // Transcript view reads bridged command+verb as its tool name without leaking raw arguments.
    const entries = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    const rendered = transcriptLines([{ file: "session.jsonl", entries }], dir, [], [], false);
    const toolLines = rendered.filter((line) => line.kind === "tool");
    expect(toolLines).toHaveLength(3);
    expect(toolLines[0]).toMatchObject({
      kind: "tool",
      name: "github_read",
      target: "infinitary-forge-axi read",
    });
  });
});

// Bounded check of one rule: on either seat's commands, an --input key reaches the tool as the
// verb's field it names, by its name or its flag's spelling, and any other key runs nothing and is
// named in the refusal. Bound: every verb of the crew's and the first mate's commands, each with one
// --input key taken from every field's name and flag spelling, every name inside an object field two
// levels down, and keys first mate lines have written on verbs that lack them. The expected answer is
// read from the verb's schema, never from the parser.
describe("an --input key on any verb of either seat", () => {
  const WRITTEN_UNKNOWN = [
    "repo_id",
    "project",
    "repository",
    "pattern",
    "direction",
    "path",
    "repo",
  ];

  function inner(schema: JsonSchema, depth: number): string[] {
    const members = [schema, ...((schema.anyOf ?? schema.oneOf ?? []) as JsonSchema[])];
    return members.flatMap((member) =>
      Object.entries((member.properties ?? {}) as Record<string, JsonSchema>).flatMap(
        ([name, child]) => [name, ...(depth > 1 ? inner(child, depth - 1) : [])],
      ),
    );
  }

  async function seats(): Promise<{ seat: string; spec: BridgeToolSpec; files: boolean }[]> {
    const held = await firstmateTools();
    const byName = new Map(held.map((tool) => [tool.name, tool]));
    return [
      ...BRIDGED_SPECS.map((spec) => ({ seat: "crew", spec, files: true })),
      ...held
        .filter((tool) => seatCommandWords(tool.name) !== undefined)
        .map((tool) => ({ seat: "first mate", spec: seatToolSpec(tool, byName), files: false })),
    ];
  }

  it("reaches the tool as the field it names, or runs nothing and names the key", async () => {
    let cases = 0;
    let reached = 0;
    let refused = 0;
    for (const { seat, spec, files } of await seats()) {
      const fields = Object.keys((spec.parameters.properties ?? {}) as Record<string, unknown>);
      const spelled = new Map<string, string>();
      for (const name of fields) {
        spelled.set(name, name);
        spelled.set(fieldToKebab(name), name);
      }
      const keys = new Set([
        ...spelled.keys(),
        ...Object.values((spec.parameters.properties ?? {}) as Record<string, JsonSchema>).flatMap(
          (child) => inner(child, 2),
        ),
        ...WRITTEN_UNKNOWN,
      ]);
      const required = (spec.parameters.required ?? []) as string[];
      for (const key of keys) {
        cases += 1;
        const at = `${seat} ${spec.name} ${key}`;
        const field = spelled.get(key);
        // --input's values reach the tool's own check unread, so a placeholder fills each other
        // required field and the call reads to its end.
        const others = required.filter((name) => name !== field).map((name) => [name, "other"]);
        const input = { ...Object.fromEntries(others), [key]: "x" };
        const args = parseAxiArguments(["--input", JSON.stringify(input)], { "--input": "value" });
        const read = () => parseAppToolParams("command", "verb", spec, args, "", files);
        if (field) {
          expect(read()[field], at).toBe("x");
          reached += 1;
        } else {
          expect(read, at).toThrow(`names ${JSON.stringify(key)}`);
          refused += 1;
        }
      }
    }
    expect(cases).toBeGreaterThan(1000);
    expect(reached).toBeGreaterThan(cases / 4);
    expect(refused).toBeGreaterThan(cases / 4);
  });
});
