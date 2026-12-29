import { SHORT_TITLE_MAX, SHORT_TITLE_WORDS } from "@shared/taskTitle";
import { describe, expect, it } from "vitest";
import { CREWMATE_TOOLS, NOTE_PROGRESS_TOOL_DESCRIPTION } from "../pi/crewmateTaskTools";
import { verbCallTemplate } from "./appToolCommands";
import { appCommandLines, appCommandsNote } from "./servedAppCommands";

// Intent: INF-11054 item 7: a seat holding only some of a command's verbs was told the command
// files follow-ups or checks CI status, and its calls of those verbs were refused as unknown.
// INF-13056's approved plan, part `call-templates`: the lines carry one call template per held
// verb, its required flags with placeholders, and no longer order a help read before first use.
// The schemas are the crewmate's own tools, so each template below is worked out from them.
// INF-13348's approved plan, part `progress-plan-first-call`: in all 18 progress-cadence commands
// trials of INF-13089 progress was the first call, with no help read and no plan, and no trial
// called it between steps; so progress's template shows the plan with its shape, and
// note_progress's description, which says when to call it and to send the plan, sits whole under
// it.
// INF-13348's approved plan, part `templates-common-flags`: in INF-13089's Claude round the call
// after a help read added one flag the template did not show, tasks --key on 54 of 79 reads,
// forge read --fields on 62 of 62 and report --summary on 50 of 51; so those templates show that
// flag, a list's flag twice as help says to repeat it. Every other verb keeps its required flags
// only and no description.
// INF-13677's approved plan, part `commands-words-less-output`: a template's placeholder is its
// field's own description, word for word, when it fits in 64 characters, else the field's name,
// since commands sessions shown "<text>" wrote progress's first note at three times the tools
// length; and report shows --needs-firstmate with its value, in brackets as passed only when it
// applies, since Claude sent it as a bare switch and then sent each whole report again.
// INF-15111: on INF-14533's second alpha day, three tasks lines (Claude 200,000 twice, Pi 1,200)
// were refused for a --limit past 100, shown only "<limit>"; so tasks' --limit names its cap and
// its default (TASK_QUERY_MAX_LIMIT and TASK_QUERY_DEFAULT_LIMIT), typed as served text.
describe("appCommandLines", () => {
  const holding = (...names: string[]) =>
    CREWMATE_TOOLS.filter((tool) => names.includes(tool.name));

  it("says only what the held verbs do and gives each held verb's template", () => {
    expect(
      appCommandLines(holding("report", "note_progress", "start_program", "tasks", "emit_card")),
    ).toEqual([
      [
        "- `infinitary-task-axi`: Report finished work, note timeline progress, start programs, and query the task record.",
        '  - `infinitary-task-axi report --text "<The report: outcome first, then what you verified; plain prose>" --summary "<summary>" [--check-back-minutes <minutes> --check-back-waiting-for "<What you wait for.>"] [--needs-firstmate "<needs_firstmate>"]`',
        "  - `infinitary-task-axi progress --text \"<One line, sentence case, factual>\" --plan-json <{label: string; short: string; state: 'done'|'current'|'next'|'skipped'}[]>`",
        `    ${NOTE_PROGRESS_TOOL_DESCRIPTION}`,
        "  - `infinitary-task-axi program`",
        '  - `infinitary-task-axi tasks --key "<One task by key or id>" [--field "<field>"] [--text "<Words, ranked across tasks>"] [--limit <1-100 list rows (default 30) or history entries>]`',
      ].join("\n"),
      [
        "- `infinitary-card-axi`: Show cards to the captain.",
        '  - `infinitary-card-axi emit --title "<Short sentence-case title>" --id "<Stable kebab-case id>" --body-file "<body_file>" [--actions <json|@file>] [--asking]`',
        "    A decision gives 2 or 3 actions and marks exactly one default, the step you would take; every action closes the card, and changes come by reply, never a revise button.",
        '    A hand-off is a decision naming site and why, with exactly one action whose effect is { kind: "open", target: "browser" }, labeled as their step such as Open browser and sign in, beside one such as Leave waiting.',
      ].join("\n"),
    ]);
  });

  it("names a required field's allowed values, a number bare, a JSON value's forms and a shown list twice", () => {
    expect(
      appCommandLines(holding("github_read", "github_write", "read_workflow", "prepare_change")),
    ).toEqual([
      [
        "- `infinitary-change-axi`: Prepare change stories.",
        "  - `infinitary-change-axi prepare --story <json|@file>`",
      ].join("\n"),
      [
        "- `infinitary-forge-axi`: Read where your project lives, write where your project lives, and inspect CI workflow runs and logs.",
        '  - `infinitary-forge-axi read --path "<path>" --fields "<fields>" --fields "<fields>"`',
        '  - `infinitary-forge-axi write --method <POST|PATCH|PUT|DELETE> --path "<path>" [--body "<The request\'s JSON text>"] [--allowance "<allowance>"]`',
        "  - `infinitary-forge-axi workflow --run-id <runId> [--job-id <Job whose log to read; omit for a short run read.>] [--save] [--limit <Log lines per page: 1 to 500, default 200>]`",
      ].join("\n"),
    ]);
  });

  // INF-15099: on INF-14533's second alpha day, 23 Claude lines sent `--artifact-id 0 --list` to
  // list a run's artifacts and about 31 asked workflow for `--limit` 550 to 100,000, all refused;
  // so artifact's template says where its id comes from and that list needs it, and workflow's
  // names the cap.
  it("says where artifact's id comes from and workflow's line cap", () => {
    const held = CREWMATE_TOOLS.filter((tool) =>
      ["read_workflow", "download_artifact"].includes(tool.name),
    );
    expect(appCommandLines(held)).toEqual([
      [
        "- `infinitary-forge-axi`: Inspect CI workflow runs and logs and download CI artifacts.",
        "  - `infinitary-forge-axi workflow --run-id <runId> [--job-id <Job whose log to read; omit for a short run read.>] [--save] [--limit <Log lines per page: 1 to 500, default 200>]`",
        "  - `infinitary-forge-axi artifact --run-id <runId> --artifact-id <From read of run artifacts; list needs it> [--list]`",
      ].join("\n"),
    ]);
  });

  // A long description's title is INF-16711's: origin's 346-character rule showed as `<origin>`.
  it("shows a field's description as its placeholder only when it fits in 64 characters and the shell keeps it, else its title that does", () => {
    const at64 = "x".repeat(63) + ".";
    const parameters = {
      type: "object",
      properties: {
        fits: { type: "string", description: at64 },
        long: { type: "string", description: `${at64}y` },
        titled: { type: "string", title: "Short words", description: `${at64}y` },
        longTitle: { type: "string", title: `${at64}y`, description: `${at64}y` },
        quoted: { type: "string", description: 'Say "done"' },
        bare: { type: "string" },
        count: { type: "integer", description: "How many" },
        listed: { type: "array", items: { type: "string" }, description: "One name" },
      },
      required: ["fits", "long", "titled", "longTitle", "quoted", "bare", "count"],
    };
    expect(verbCallTemplate("cmd", "go", parameters, ["listed"])).toBe(
      `cmd go --fits "<${at64}>" --long "<long>" --titled "<Short words>" --long-title "<longTitle>" --quoted "<quoted>" --bare "<bare>" --count <How many> --listed "<One name>" --listed "<One name>"`,
    );
    expect(verbCallTemplate("cmd", "go", parameters, [], ["listed"])).toContain(
      '[--listed "<One name>" --listed "<One name>"]',
    );
  });

  // INF-9709's approved plan, part `command-templates`: on the alpha day 177 of 206 Claude build
  // sessions read help, most often for report, tasks, the change verbs and forge's workflow and
  // write; the flags their next call added now sit in brackets after the ones every call sends.
  it("writes a shown small object as a flag per field, a shown switch bare and a long shape as JSON", () => {
    const parameters = {
      type: "object",
      properties: {
        wait: {
          type: "object",
          properties: { minutes: { type: "number" }, why: { type: "string", description: "Why" } },
          required: ["minutes", "why"],
        },
        quiet: { type: "boolean" },
        story: {
          type: "object",
          properties: Object.fromEntries(
            Array.from({ length: 12 }, (_, i) => [`part_${i}`, { type: "string" }]),
          ),
        },
        name: { type: "string", description: "Name" },
      },
      required: ["name"],
    };
    expect(verbCallTemplate("cmd", "go", parameters, [], ["wait", "quiet", "story"])).toBe(
      'cmd go --name "<Name>" [--wait-minutes <minutes> --wait-why "<Why>"] [--quiet] [--story <json|@file>]',
    );
  });

  it("puts emit's action rules under its template, and the hand-off's only where the card can hand off", () => {
    const emit = CREWMATE_TOOLS.find((tool) => tool.name === "emit_card");
    if (!emit) throw new Error("emit_card missing");
    const rules = (lines: string[]) =>
      (lines[0] ?? "").split("\n").filter((line) => line.startsWith("    "));
    const decision =
      "    A decision gives 2 or 3 actions and marks exactly one default, the step you would take; every action closes the card, and changes come by reply, never a revise button.";
    expect(rules(appCommandLines([emit]))).toEqual([
      decision,
      '    A hand-off is a decision naming site and why, with exactly one action whose effect is { kind: "open", target: "browser" }, labeled as their step such as Open browser and sign in, beside one such as Leave waiting.',
    ]);
    // A crewmate whose task has no browser is bound emit_card without browser_handoff.
    const { browser_handoff: _handoff, ...properties } = (
      emit.parameters as unknown as { properties: Record<string, unknown> }
    ).properties;
    const plain = { ...emit, parameters: { ...emit.parameters, properties } };
    expect(rules(appCommandLines([plain]))).toEqual([decision]);
  });

  // Intent: outside issue #1521's fix: crewmates learned these from refusals, 18 short titles past
  // their room and 61 task searches by a guessed flag in one week.
  it("shows the short title's room and the task search", () => {
    const lines = appCommandLines(
      CREWMATE_TOOLS.filter((tool) => ["file_followup", "tasks"].includes(tool.name)),
    );
    const template = (verb: string) =>
      lines.find((line) => line.includes(`infinitary-task-axi ${verb} `)) ?? "";
    expect(template("followup")).toContain(
      `--short-title "<Max ${SHORT_TITLE_WORDS} words, ${SHORT_TITLE_MAX} chars>"`,
    );
    expect(template("tasks")).toContain('[--text "<Words, ranked across tasks>"]');
  });

  // INF-17646's plan, part followup-priority: "The guidance is served in the tool and in the
  // followup command", and a crewmate files from the template with no help read. The opening
  // sentence alone says only that one of these must be true, so the whole test sits there. Its
  // standing direction adds a finding an open task covers to that task, so the search sits there too.
  it("shows followup's priority and puts the search and the whole test for high under its template", () => {
    const [, template, search, rule, ...more] = (
      appCommandLines(holding("file_followup"))[0] ?? ""
    ).split("\n");
    expect(template).toMatch(/ \[--priority <high\|normal>\]`$/);
    expect(search).toBe(
      "    Search infinitary-task-axi tasks first (text, project); if matched, report its key instead.",
    );
    expect(rule).toMatch(/^ {4}A follow-up is normal unless/);
    expect(rule).toContain("have no reasonable way around it");
    expect(rule).toContain("security, privacy or compliance problem");
    expect(rule).toContain("holding up a release or approved work now");
    expect(more).toEqual([]);
  });

  // INF-13683's baseline: 58 of Claude's 81 failed commands lines were `tasks --key <key> --full`,
  // under a line saying to "add `--full`" with no verb beside it; it now names --full with --help.
  it("orders no help read and says when to read a verb's help", () => {
    const note = appCommandsNote(holding("report")) ?? "";
    expect(note).not.toContain("before first use");
    expect(note).toContain(
      "Call a verb from its template. Read `<command> <verb> --help` when you need a flag the template does not show, and `<command> <verb> --help --full` for a field's whole rule.",
    );
  });
});
