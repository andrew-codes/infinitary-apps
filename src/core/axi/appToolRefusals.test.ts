import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decode } from "@toon-format/toon";
import { describe, expect, it } from "vitest";
import { CREWMATE_TOOLS } from "../pi/crewmateTaskTools";
import {
  type AppToolAnswer,
  type AppToolConnection,
  appToolAxi,
  type BridgeToolSpec,
  type JsonSchema,
} from "./appToolCommands";
import { isBridgedAppTool } from "./appToolRegistry";
import { parseAxiArguments, runTaskAxiCli } from "./cli";
import { appCommandsNote } from "./servedAppCommands";

/**
 * Intent: INF-13056's approved plan, part `forgiving-calls`, after principles
 * 3, 6 and 9 of axi.md. In INF-11344's Claude run 8 of 14 malformed calls gave
 * a lone required text without its flag (`progress "..."`, `report "..."`),
 * a refusal sent the crewmate to read help before its retry, one refusal
 * echoed a 1,569-character argument whole, and every answer ended by
 * pointing at help. Each rule here is a closed fact of the tool's schema.
 */

const SPECS: readonly BridgeToolSpec[] = CREWMATE_TOOLS.filter((tool) =>
  isBridgedAppTool(tool.name),
).map((tool) => ({
  name: tool.name,
  description: tool.description,
  parameters: tool.parameters as unknown as JsonSchema,
}));

type Call = { tool: string; params: Record<string, unknown> };

async function run(
  command: string,
  argv: string[],
  answer: AppToolAnswer = { text: JSON.stringify({ ok: true }) },
): Promise<{ exitCode: number; out: Record<string, unknown>; stdout: string; calls: Call[] }> {
  const calls: Call[] = [];
  const connect = async (): Promise<AppToolConnection> => ({
    call: async (_command, _op, input) => {
      if ("tool" in input) calls.push(input);
      return { kind: "answer", answer };
    },
  });
  const saved = process.exitCode;
  process.exitCode = 0;
  let stdout = "";
  try {
    await runTaskAxiCli(appToolAxi(command, SPECS, "9.9.9-test", connect), argv, {
      write: (chunk) => {
        stdout += chunk;
      },
    });
    const out = decode(stdout) as Record<string, unknown>;
    return { exitCode: Number(process.exitCode ?? 0), out, stdout, calls };
  } finally {
    process.exitCode = saved;
  }
}

/** A report's text as INF-11344's runs wrote one, 1,569 characters long. */
const LONG_REPORT = (() => {
  const sentence =
    "Intent: keep the release notes check green. Verified: pnpm check:changed passed and the journey ran three times. ";
  const text = sentence.repeat(14);
  return text.slice(0, 1569);
})();

describe("a lone required text given without its flag", () => {
  it("fills the one required string field of progress, report, close and read", async () => {
    for (const [command, argv, expected] of [
      [
        "infinitary-task-axi",
        ["progress", "Tests pass on the branch"],
        { text: "Tests pass on the branch" },
      ],
      [
        "infinitary-task-axi",
        ["report", "Done", "--summary", "Shipped"],
        { text: "Done", summary: "Shipped" },
      ],
      ["infinitary-card-axi", ["close", "card-plan-1"], { card_id: "card-plan-1" }],
      ["infinitary-forge-axi", ["read", "/repos/o/r/pulls/12"], { path: "/repos/o/r/pulls/12" }],
    ] as const) {
      const res = await run(command, [...argv]);
      expect(res.exitCode, argv.join(" ")).toBe(0);
      expect(
        res.calls.map((call) => call.params),
        argv.join(" "),
      ).toEqual([expected]);
    }
  });

  it("still refuses two arguments, a verb with other required fields, one with none, and the value given twice", async () => {
    const twice = await run("infinitary-task-axi", ["progress", "One", "Two"]);
    expect(twice.exitCode).toBe(2);
    expect(twice.out.error).toBe(
      'progress takes at most one argument, its --text: unexpected "Two"',
    );

    // reply needs card_id and text; file_followup title, goal and why.
    for (const argv of [
      ["infinitary-card-axi", "reply", "Looks good"],
      ["infinitary-task-axi", "followup", "Flaky test"],
      ["infinitary-task-axi", "tasks", "intake"],
    ]) {
      const [command = "", ...rest] = argv;
      const res = await run(command, rest);
      expect(res.exitCode, argv.join(" ")).toBe(2);
      expect(String(res.out.error), argv.join(" ")).toContain(
        "takes flags rather than positional arguments",
      );
      expect(res.calls, argv.join(" ")).toEqual([]);
    }

    const both = await run("infinitary-task-axi", ["progress", "One", "--text", "Two"]);
    expect(both.exitCode).toBe(2);
    expect(both.out.error).toBe("Give --text once: as a flag or as the one argument, not both");
    expect(both.calls).toEqual([]);
  });
});

describe("a flag written with underscores", () => {
  it("resolves to the dashed flag of the same field, with a value after a space or =", async () => {
    const spaced = await run("infinitary-card-axi", [
      "reply",
      "--card_id",
      "card-1",
      "--text",
      "Yes",
    ]);
    expect(spaced.exitCode).toBe(0);
    expect(spaced.calls[0]?.params).toEqual({ card_id: "card-1", text: "Yes" });

    const joined = await run("infinitary-task-axi", ["tasks", "--side_effect=false"]);
    expect(joined.exitCode).toBe(0);
    expect(joined.calls[0]?.params).toEqual({ side_effect: false });
  });

  it("stays refused where a command does not ask for it, as the browser's commands do not", () => {
    expect(() => parseAxiArguments(["--card_id", "card-1"], { "--card-id": "value" })).toThrow(
      "Unknown flag: --card_id",
    );
  });
});

describe("a refused call", () => {
  it("lists the verb's flags with their types, required first, in place of a help read", async () => {
    const res = await run("infinitary-card-axi", ["reply", "--card", "card-1", "--text", "Yes"]);
    expect(res.exitCode).toBe(2);
    expect(res.out.error).toBe("Unknown flag: --card");
    const help = res.out.help as string[];
    expect(help.slice(0, 2)).toEqual(["--card-id string (required)", "--text string (required)"]);
    expect(help).toContain("--answers-message integer, at least 1");
    expect(help.some((line) => line.includes("--help"))).toBe(false);
    expect(help.some((line) => line.startsWith("--text-file"))).toBe(false);
  });

  it("lists them on a positional refusal and on a refusal of the tool's own schema, never on the tool's own refusal", async () => {
    const positional = await run("infinitary-task-axi", ["tasks", "intake"]);
    expect(positional.out.help).toContain("--key string");

    const schema = await run("infinitary-task-axi", ["progress", "--text", "x"], {
      text: "note_progress refused: plan[0].state: expected one of done, current, next, skipped",
      refused: "invalid",
    });
    expect(schema.exitCode).toBe(2);
    expect((schema.out.help as string[])[0]).toBe("--text string (required)");

    const owner = await run("infinitary-change-axi", ["open", "--title", "fix: x"], {
      text: "Push first.",
      refused: "refused",
    });
    expect(owner.exitCode).toBe(1);
    expect(owner.out.help).toBeUndefined();
  });

  it("quotes at most the first 80 characters of an argument", async () => {
    const res = await run("infinitary-task-axi", ["tasks", LONG_REPORT]);
    expect(res.exitCode).toBe(2);
    expect(res.out.error).toBe(
      `tasks takes flags rather than positional arguments: unexpected ${JSON.stringify(LONG_REPORT.slice(0, 80))}... (1569 characters)`,
    );
    expect(res.stdout).not.toContain(LONG_REPORT.slice(0, 81));

    const number = await run("infinitary-forge-axi", ["workflow", "--run-id", LONG_REPORT]);
    expect(number.out.error).toBe(
      `Invalid integer for --run-id: ${JSON.stringify(LONG_REPORT.slice(0, 80))}... (1569 characters)`,
    );
  });
});

/**
 * Intent: INF-14424, then INF-14533's approved part `json-array`. On INF-9709's
 * alpha day ten crewmate sessions passed `report --files '["/abs/x.md"]'`; the
 * bridge sent the array's text as one path. INF-14424 refused it, and on the
 * second alpha day that refusal still fired on 12 of Claude's 94 refused reports
 * and cards and 3 of Pi's 11, so one JSON array of strings given alone now runs
 * as the flag's -json form, and every other array is still refused.
 */
describe("a list flag given a JSON array", () => {
  const REPORT = ["report", "--text", "Done", "--summary", "Shipped"];

  it("runs one array of strings given alone as the flag's -json form", async () => {
    const files = await run("infinitary-task-axi", [
      ...REPORT,
      "--files",
      '["/Users/me/evidence/rules.md","/Users/me/evidence/summary.txt"]',
    ]);
    expect(files.exitCode).toBe(0);
    expect(files.calls[0]?.params.files).toEqual([
      "/Users/me/evidence/rules.md",
      "/Users/me/evidence/summary.txt",
    ]);

    const waits = await run("infinitary-task-axi", [...REPORT, "--waits-on", '["INF-1"]']);
    const waitsJson = await run("infinitary-task-axi", [...REPORT, "--waits-on-json", '["INF-1"]']);
    expect(waits.exitCode).toBe(0);
    expect(waits.calls[0]?.params.waits_on).toEqual(["INF-1"]);
    expect(waits.calls).toEqual(waitsJson.calls);
  });

  it("refuses an array whose items are not all strings, naming the passing forms", async () => {
    const res = await run("infinitary-task-axi", [
      ...REPORT,
      "--files",
      '["/Users/me/evidence/rules.md", 2]',
    ]);
    expect(res.exitCode).toBe(2);
    expect(res.out.error).toBe(
      `--files takes one item each time it is given, or one JSON array of strings given alone: repeat --files for each item, or give the array to --files-json`,
    );
    expect(res.calls).toEqual([]);
  });

  it("refuses an array given beside other items of the same flag", async () => {
    const res = await run("infinitary-task-axi", [
      ...REPORT,
      "--files",
      '["/Users/me/evidence/rules.md"]',
      "--files",
      "/Users/me/evidence/summary.txt",
    ]);
    expect(res.exitCode).toBe(2);
    expect(res.out.error).toBe(
      `--files takes one item each time it is given, or one JSON array of strings given alone: repeat --files for each item, or give the array to --files-json`,
    );
    expect(res.calls).toEqual([]);
  });

  it("still takes repeated items and the array through its -json form", async () => {
    const repeated = await run("infinitary-task-axi", [
      ...REPORT,
      "--files",
      "/Users/me/evidence/rules.md",
      "--files",
      "/Users/me/evidence/summary.txt",
    ]);
    const json = await run("infinitary-task-axi", [
      ...REPORT,
      "--files-json",
      '["/Users/me/evidence/rules.md","/Users/me/evidence/summary.txt"]',
    ]);
    for (const res of [repeated, json]) {
      expect(res.exitCode).toBe(0);
      expect(res.calls[0]?.params.files).toEqual([
        "/Users/me/evidence/rules.md",
        "/Users/me/evidence/summary.txt",
      ]);
    }
  });
});

describe("a success that answers the call", () => {
  it("ends without a line pointing at help", async () => {
    const progress = await run("infinitary-task-axi", ["progress", "Tests pass"], {
      text: "Noted on your task's timeline.",
    });
    expect(progress.exitCode).toBe(0);
    expect(progress.out).toEqual({ noted: true });

    const closed = await run("infinitary-card-axi", ["close", "card-1"], {
      text: "Closed card-1.",
    });
    expect(closed.out).toEqual({ result: "Closed card-1." });
  });
});

describe("the prompt block for commands", () => {
  it("says several task commands may share one line joined by ;", () => {
    const note =
      appCommandsNote(
        CREWMATE_TOOLS.filter((tool) => tool.name === "report" || tool.name === "note_progress"),
      ) ?? "";
    expect(note.split("\n").at(-1)).toBe(
      "Several of these commands may share one shell line joined by `;`, and each answers in turn.",
    );
  });
});

/**
 * Intent: INF-9709's approved plan, part `command-templates`: on the alpha day five calls were
 * refused for an unknown flag such as `--check-back-minutes`, and seven for JSON that did not
 * parse, most often report's check_back. A small object's fields now take a flag each.
 */
describe("a small object's fields given a flag each", () => {
  it("builds report's check_back from --check-back-minutes and --check-back-waiting-for", async () => {
    const res = await run("infinitary-task-axi", [
      "report",
      "Waiting on CI",
      "--summary",
      "CI runs",
      "--check-back-minutes",
      "30",
      "--check-back-waiting-for",
      "The verify run on my branch",
    ]);
    expect(res.exitCode).toBe(0);
    expect(res.calls.map((call) => call.params)).toEqual([
      {
        text: "Waiting on CI",
        summary: "CI runs",
        check_back: { minutes: 30, waiting_for: "The verify run on my branch" },
      },
    ]);
  });

  it("refuses the fields beside the object's JSON, and a minutes value that is no number", async () => {
    const both = await run("infinitary-task-axi", [
      "report",
      "Waiting",
      "--check-back",
      '{"minutes":30,"waiting_for":"CI"}',
      "--check-back-minutes",
      "30",
    ]);
    expect(both.exitCode).toBe(2);
    expect(both.out.error).toBe(
      "Pass only one of --check-back, --check-back-file, --check-back-minutes with --check-back-waiting-for",
    );
    expect(both.calls).toEqual([]);

    const words = await run("infinitary-task-axi", [
      "report",
      "Waiting",
      "--check-back-minutes",
      "half an hour",
      "--check-back-waiting-for",
      "CI",
    ]);
    expect(words.exitCode).toBe(2);
    expect(words.out.error).toBe('Invalid number for --check-back-minutes: "half an hour"');
    expect(words.calls).toEqual([]);
  });

  it("names the fields' flags in the refusal's flag list and in help, and gives a big object none", async () => {
    const refused = await run("infinitary-task-axi", ["report", "--nope", "x"]);
    expect(refused.out.help as string[]).toContain(
      "--check-back JSON object (or --check-back-minutes, --check-back-waiting-for)",
    );

    const help = await run("infinitary-task-axi", ["report", "--help"]);
    expect((help.out.forms as Record<string, string>).flat).toBe(
      "a small object's fields also take a flag each, --waiting-on-captain-<field>, such as --waiting-on-captain-reason, in place of its JSON",
    );

    // A merge-card story has many fields, so it is written as JSON alone.
    const story = await run("infinitary-change-axi", [
      "merge-card",
      "--id",
      "merge-1",
      "--story-title",
      "Fix",
    ]);
    expect(story.exitCode).toBe(2);
    expect(story.out.error).toBe("Unknown flag: --story-title");
  });
});

describe("a JSON flag given @file", () => {
  // Intent: INF-9709 part command-templates. Help's forms say a JSON flag also takes @file, and
  // screening sessions sent emit's `--parts-json @parts.json`, which was refused as invalid JSON.
  it("reads progress's --plan-json from the file it names", async () => {
    const dir = mkdtempSync(join(tmpdir(), "plan-json-"));
    try {
      const plan = [
        { label: "Templates, flat flags, emit rule", short: "Build", state: "done" },
        { label: "Command evaluation and replay gate", short: "Evaluate", state: "current" },
      ];
      writeFileSync(join(dir, "plan.json"), JSON.stringify(plan));
      const res = await run("infinitary-task-axi", [
        "progress",
        "Screening round two scored",
        "--plan-json",
        `@${join(dir, "plan.json")}`,
      ]);
      expect(res.exitCode).toBe(0);
      expect(res.calls.map((call) => call.params)).toEqual([
        { text: "Screening round two scored", plan },
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
