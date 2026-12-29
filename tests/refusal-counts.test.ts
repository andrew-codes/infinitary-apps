import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { refusedImports } from "../scripts/node-imports.ts";
import {
  appCommandsOfLine,
  formatReport,
  normalizeRefusal,
  scanSessionDirectories,
  scanSessionText,
  summarizeRefusals,
} from "../scripts/refusal-counts.ts";

// Intent: INF-9094 part 1 (`docs/agents-reach.md`, "The weekly audit", step 4) —
// count refused app-tool calls across Claude and Pi crewmate sessions, tracking
// retries that were refused again and reads before retry, and rank the costliest.

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function claudeToolUse(id: string, name: string, timestamp: string): string {
  return JSON.stringify({
    timestamp,
    message: {
      role: "assistant",
      content: [{ type: "tool_use", id, name, input: {} }],
    },
  });
}

function claudeToolResult(
  toolUseId: string,
  text: string,
  isError: boolean,
  timestamp: string,
): string {
  return JSON.stringify({
    timestamp,
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: toolUseId, is_error: isError, content: text }],
    },
  });
}

function claudeShellCall(id: string, command: string, timestamp: string, name = "Bash"): string {
  return JSON.stringify({
    timestamp,
    message: {
      role: "assistant",
      content: [{ type: "tool_use", id, name, input: { command } }],
    },
  });
}

function piShellCall(id: string, command: string, timestamp: string): string {
  return JSON.stringify({
    timestamp,
    message: {
      role: "assistant",
      content: [{ type: "toolCall", id, name: "bash", arguments: { command } }],
    },
  });
}

function piToolCall(id: string, name: string, timestamp: string): string {
  return JSON.stringify({
    timestamp,
    message: {
      role: "assistant",
      content: [{ type: "toolCall", id, name, arguments: {} }],
    },
  });
}

function piToolResult(
  toolCallId: string,
  text: string,
  isError: boolean,
  timestamp: string,
): string {
  return JSON.stringify({
    timestamp,
    message: {
      role: "toolResult",
      toolCallId,
      isError,
      content: [{ type: "text", text }],
    },
  });
}

describe("refusal-counts", () => {
  it("scans Claude sessions for refused app-tool calls, read-before-retry, and refused retries", () => {
    const lines = [
      // Refused report -> reads tasks -> retries report and succeeds
      claudeToolUse("c1", "mcp__infinitary__report", "2026-12-03T10:00:00Z"),
      claudeToolResult(
        "c1",
        "Live validation refused: Read the current scenario revision before changing it.",
        true,
        "2026-12-03T10:00:01Z",
      ),
      claudeToolUse("c2", "mcp__infinitary__tasks", "2026-12-03T10:00:05Z"),
      claudeToolResult("c2", "task details", false, "2026-12-03T10:00:06Z"),
      claudeToolUse("c3", "mcp__infinitary__report", "2026-12-03T10:00:10Z"),
      claudeToolResult("c3", "Recorded.", false, "2026-12-03T10:00:11Z"),
      // Refused emit_card -> retries immediately -> refused again
      claudeToolUse("c4", "mcp__infinitary__emit_card", "2026-12-03T10:01:00Z"),
      claudeToolResult("c4", "Unknown card card-abc123.", true, "2026-12-03T10:01:01Z"),
      claudeToolUse("c5", "mcp__infinitary__emit_card", "2026-12-03T10:01:05Z"),
      claudeToolResult("c5", "Unknown card card-def456.", true, "2026-12-03T10:01:06Z"),
      // Built-in and non-Infinitary MCP tool errors are ignored
      claudeToolUse("c6", "Bash", "2026-12-03T10:02:00Z"),
      claudeToolResult("c6", "exit code 1", true, "2026-12-03T10:02:01Z"),
      claudeToolUse("c7", "mcp__other__query", "2026-12-03T10:02:05Z"),
      claudeToolResult("c7", "forbidden", true, "2026-12-03T10:02:06Z"),
    ].join("\n");

    const events = scanSessionText(lines, { task: "task-1", file: "s1.jsonl" });
    expect(events).toHaveLength(3);

    expect(events[0]).toMatchObject({
      tool: "report",
      retried: true,
      refusedAgain: false,
      readBeforeRetry: true,
      between: ["tasks"],
    });
    expect(events[1]).toMatchObject({
      tool: "emit_card",
      retried: true,
      refusedAgain: true,
      readBeforeRetry: false,
    });
    expect(events[2]).toMatchObject({
      tool: "emit_card",
      retried: false,
      refusedAgain: false,
      readBeforeRetry: false,
    });
  });

  it("scans Pi sessions for refused app-tool calls and respects the time window", () => {
    const lines = [
      // Outside window (too old)
      piToolCall("p0", "prepare_change", "2026-11-20T08:00:00Z"),
      piToolResult("p0", "Story refused: stale base.", true, "2026-11-20T08:00:01Z"),
      // Inside window: refused -> file read -> refused again
      piToolCall("p1", "prepare_change", "2026-12-04T09:00:00Z"),
      piToolResult(
        "p1",
        '[{"code":"invalid_format","path":["views",0,"after",0,"captureHead"],"message":"Invalid"}]',
        true,
        "2026-12-04T09:00:01Z",
      ),
      piToolCall("p2", "read", "2026-12-04T09:00:05Z"),
      piToolResult("p2", "file content", false, "2026-12-04T09:00:06Z"),
      piToolCall("p3", "prepare_change", "2026-12-04T09:00:10Z"),
      piToolResult(
        "p3",
        '[{"code":"invalid_format","path":["views",1,"after",0,"captureHead"],"message":"Invalid"}]',
        true,
        "2026-12-04T09:00:11Z",
      ),
      // Built-in Pi tool error is ignored
      piToolCall("p4", "bash", "2026-12-04T09:00:20Z"),
      piToolResult("p4", "command failed", true, "2026-12-04T09:00:21Z"),
    ].join("\n");

    const events = scanSessionText(lines, {
      task: "task-2",
      file: "s2.jsonl",
      sinceMs: Date.parse("2026-12-01T00:00:00Z"),
    });
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      tool: "prepare_change",
      retried: true,
      refusedAgain: true,
      readBeforeRetry: true,
      between: ["read"],
    });
    expect(normalizeRefusal(events[0]?.response ?? "")).toBe(
      "zod: invalid_format:views.N.after.N.captureHead",
    );
    expect(normalizeRefusal(events[1]?.response ?? "")).toBe(
      "zod: invalid_format:views.N.after.N.captureHead",
    );
  });

  it("ranks costliest refusals across crewmates/ and work/tasks/ and excludes non-app errors", () => {
    const root = mkdtempSync(join(tmpdir(), "refusal-counts-"));
    tempDirs.push(root);

    const claudeDir = join(root, "crewmates", "t-aaa", "sessions");
    const piDir = join(root, "work", "tasks", "t-bbb", "sessions");
    mkdirSync(claudeDir, { recursive: true });
    mkdirSync(piDir, { recursive: true });

    writeFileSync(
      join(claudeDir, "session.jsonl"),
      [
        claudeToolUse("a1", "mcp__infinitary__report", "2026-12-04T12:00:00Z"),
        claudeToolResult(
          "a1",
          "Live validation refused: Read the current scenario revision before changing it.",
          true,
          "2026-12-04T12:00:01Z",
        ),
        claudeToolUse("a2", "mcp__infinitary__tasks", "2026-12-04T12:00:02Z"),
        claudeToolResult("a2", "ok", false, "2026-12-04T12:00:03Z"),
        claudeToolUse("a3", "mcp__infinitary__report", "2026-12-04T12:00:04Z"),
        claudeToolResult("a3", "ok", false, "2026-12-04T12:00:05Z"),
        // Non-app transport refusal should be excluded from ranking
        claudeToolUse("a4", "mcp__infinitary__emit_card", "2026-12-04T12:00:06Z"),
        claudeToolResult("a4", "Tool call interrupted", true, "2026-12-04T12:00:07Z"),
      ].join("\n"),
    );

    writeFileSync(
      join(piDir, "session.jsonl"),
      [
        piToolCall("b1", "report", "2026-12-04T13:00:00Z"),
        piToolResult(
          "b1",
          "Live validation refused: Read the current scenario revision before changing it.",
          true,
          "2026-12-04T13:00:01Z",
        ),
        piToolCall("b2", "read", "2026-12-04T13:00:02Z"),
        piToolResult("b2", "ok", false, "2026-12-04T13:00:03Z"),
        piToolCall("b3", "report", "2026-12-04T13:00:04Z"),
        piToolResult("b3", "ok", false, "2026-12-04T13:00:05Z"),
        piToolCall("b4", "emit_card", "2026-12-04T13:01:00Z"),
        piToolResult("b4", "Unknown card card-9999.", true, "2026-12-04T13:01:01Z"),
      ].join("\n"),
    );

    const report = scanSessionDirectories([join(root, "crewmates"), join(root, "work", "tasks")], {
      sinceMs: Date.parse("2026-12-01T00:00:00Z"),
      top: 10,
    });

    expect(report.filesScanned).toBe(2);
    expect(report.totalRefusals).toBe(4);
    expect(report.excludedNonAppRefusals).toBe(1);
    expect(report.appRefusals).toBe(3);
    expect(report.tasksAffected).toBe(2);
    expect(report.top).toHaveLength(2);
    expect(report.top[0]).toMatchObject({
      tool: "report",
      refusals: 2,
      tasks: 2,
      retried: 2,
      refusedAgain: 0,
      readBeforeRetry: 2,
      estimatedExtraCalls: 4,
    });
    expect(report.top[1]).toMatchObject({
      tool: "emit_card",
      refusals: 1,
      tasks: 1,
      estimatedExtraCalls: 1,
    });

    const formatted = formatReport(report);
    expect(formatted).toContain("Top 2 costliest refusals:");
    expect(formatted).toContain("[report] cost=4 refusals=2 tasks=2");
  });

  it("summarizes empty event lists cleanly", () => {
    const report = summarizeRefusals([]);
    expect(report.appRefusals).toBe(0);
    expect(report.top).toEqual([]);
    expect(formatReport(report)).toContain("No refused app-tool calls found in this window.");
  });
});

// Intent: INF-16067 - since crewmates call the app's tools as shell commands
// (docs/axi-commands.md, "Served as commands"), a refused command, one answering code
// REFUSED (exit 1) or VALIDATION_ERROR (exit 2), counts as a refusal of the tool
// its verb calls, in both formats, paired with the next call of the same verb.
// The command answers below are a real crewmate session's, copied from Claude's
// transcript; Pi's shell heads the same launcher output with `exit <code>`
// (src/core/pi/bashTool.ts) and marks no failed command as an error.
const TASKS_LIMIT_ZERO = "infinitary-task-axi tasks --limit 0";
const TASKS_LIMIT_ZERO_ANSWER = [
  'error: "tasks refused: limit is 0, and at least 1 pass."',
  "code: VALIDATION_ERROR",
  'help[15]: "--project string","--status open|active|done|dropped|live|closed","--key string","--field string","--offset integer, at least 1","--text string","--tag string","--parent string","--side-effect boolean","--limit integer, 1 to 100","--card string","--projects boolean","--skip integer, at least 0","--next string","--input <json|@file> takes the whole call as one JSON object; a list flag repeats, a JSON flag also takes @file"',
].join("\n");
const CLOSE_UNKNOWN = "infinitary-card-axi close --card-id card-nonexistent-refusal-probe-1e68";
const CLOSE_UNKNOWN_ANSWER = [
  'error: "Unknown card \\"card-nonexistent-refusal-probe-1e68\\". You have no open cards."',
  "code: REFUSED",
].join("\n");
const CLOSE_UNKNOWN_WORDS =
  'Unknown card "card-nonexistent-refusal-probe-1e68". You have no open cards.';
const TASK_TITLE = "infinitary-task-axi tasks --key INF-16067 --field title";
const TASK_TITLE_ANSWER = [
  "field: title",
  "as: text",
  "offset: 1",
  "length: 60",
  'value: "Repo rule: count refused app commands in the refusal counter"',
  "help[1]: Run `infinitary-task-axi tasks --key INF-16067` for the task overview",
].join("\n");
const CLOSE_HELP_ANSWER = [
  "command: close",
  'usage: "infinitary-card-axi close --card-id <card_id> [options] [--input <json|@file>]"',
  'description: "Withdraw a card of YOUR OWN that is no longer valid or necessary, by the id infinitary-card-axi emit returned."',
  "help[1]: Run `infinitary-card-axi close --help --full` for every word",
].join("\n");

describe("refusal-counts on the app's commands", () => {
  it("counts a refused command in a Claude shell call as its verb's tool, in its error line's words", () => {
    const lines = [
      claudeShellCall("t1", TASKS_LIMIT_ZERO, "2026-12-20T08:49:30Z"),
      claudeToolResult(
        "t1",
        `Exit code 2\n${TASKS_LIMIT_ZERO_ANSWER}`,
        true,
        "2026-12-20T08:49:31Z",
      ),
      claudeShellCall("t2", CLOSE_UNKNOWN, "2026-12-20T08:49:33Z"),
      claudeToolResult("t2", `Exit code 1\n${CLOSE_UNKNOWN_ANSWER}`, true, "2026-12-20T08:49:34Z"),
      // An answered command and a failed command of another program are no refusals.
      claudeShellCall("t3", TASK_TITLE, "2026-12-20T08:50:00Z"),
      claudeToolResult("t3", TASK_TITLE_ANSWER, false, "2026-12-20T08:50:01Z"),
      claudeShellCall("t4", "git push --dry-run origin HEAD", "2026-12-20T08:51:00Z"),
      claudeToolResult(
        "t4",
        "Exit code 1\nerror: failed to push some refs",
        true,
        "2026-12-20T08:51:01Z",
      ),
    ].join("\n");

    const events = scanSessionText(lines, { task: "task-c", file: "c.jsonl" });

    expect(events.map(({ tool, via, response }) => ({ tool, via, response }))).toEqual([
      {
        tool: "tasks",
        via: "command",
        response: "tasks refused: limit is 0, and at least 1 pass.",
      },
      { tool: "close_card", via: "command", response: CLOSE_UNKNOWN_WORDS },
    ]);
    const report = summarizeRefusals(events);
    expect(report.commandRefusals).toBe(2);
    expect(report.top.map((group) => [group.tool, group.refusal])).toEqual([
      ["close_card", 'Unknown card "<val>". You have no open cards.'],
      ["tasks", "tasks refused: limit is <n>, and at least <n> pass."],
    ]);
  });

  it("counts the same refusal in Pi's shell, whose failed command is no error", () => {
    const lines = [
      piShellCall("p1", CLOSE_UNKNOWN, "2026-12-20T09:00:00Z"),
      piToolResult("p1", `exit 1\n${CLOSE_UNKNOWN_ANSWER}`, false, "2026-12-20T09:00:01Z"),
      piShellCall("p2", TASKS_LIMIT_ZERO, "2026-12-20T09:00:05Z"),
      piToolResult("p2", `exit 2\n${TASKS_LIMIT_ZERO_ANSWER}`, false, "2026-12-20T09:00:06Z"),
      piShellCall("p3", TASK_TITLE, "2026-12-20T09:00:10Z"),
      piToolResult("p3", `exit 0\n${TASK_TITLE_ANSWER}`, false, "2026-12-20T09:00:11Z"),
    ].join("\n");

    const events = scanSessionText(lines, { task: "task-p", file: "p.jsonl" });

    expect(events.map(({ tool, response, retried }) => ({ tool, response, retried }))).toEqual([
      { tool: "close_card", response: CLOSE_UNKNOWN_WORDS, retried: false },
      {
        tool: "tasks",
        response: "tasks refused: limit is 0, and at least 1 pass.",
        retried: true,
      },
    ]);
  });

  it("pairs a refused command with the next call of its verb, a help read being a read and never the retry", () => {
    const lines = [
      claudeShellCall("r1", CLOSE_UNKNOWN, "2026-12-20T08:49:33Z"),
      claudeToolResult("r1", `Exit code 1\n${CLOSE_UNKNOWN_ANSWER}`, true, "2026-12-20T08:49:34Z"),
      claudeShellCall("r2", "infinitary-card-axi close --help", "2026-12-20T08:59:14Z"),
      claudeToolResult("r2", CLOSE_HELP_ANSWER, false, "2026-12-20T08:59:15Z"),
      claudeShellCall("r3", CLOSE_UNKNOWN, "2026-12-20T08:59:20Z"),
      claudeToolResult("r3", `Exit code 1\n${CLOSE_UNKNOWN_ANSWER}`, true, "2026-12-20T08:59:21Z"),
    ].join("\n");

    const [first, second] = scanSessionText(lines, { task: "task-r", file: "r.jsonl" });

    expect(first).toMatchObject({
      tool: "close_card",
      retried: true,
      refusedAgain: true,
      readBeforeRetry: true,
      between: ["infinitary-card-axi help"],
    });
    expect(second).toMatchObject({ tool: "close_card", retried: false });
  });

  it("gives a refusal on a line of several commands to the one that printed it, or to the line's tools", () => {
    const lines = [
      // `;` runs both, so the line's exit status is the last command's.
      claudeShellCall("m1", `${TASK_TITLE}; ${CLOSE_UNKNOWN}`, "2026-12-20T08:59:13Z"),
      claudeToolResult(
        "m1",
        `Exit code 1\n${TASK_TITLE_ANSWER}\n${CLOSE_UNKNOWN_ANSWER}`,
        true,
        "2026-12-20T08:59:14Z",
      ),
      // The refused command came first, and a shell's output does not say so.
      claudeShellCall("m2", `${CLOSE_UNKNOWN}; ${TASK_TITLE}`, "2026-12-20T09:05:00Z"),
      claudeToolResult(
        "m2",
        `${CLOSE_UNKNOWN_ANSWER}\n${TASK_TITLE_ANSWER}`,
        false,
        "2026-12-20T09:05:01Z",
      ),
      // The app's command tool heads each answer of a line of several (crewCommandTool.ts).
      claudeShellCall(
        "m3",
        `${CLOSE_UNKNOWN}; ${TASK_TITLE}`,
        "2026-12-20T09:06:00Z",
        "mcp__infinitary__app_command",
      ),
      claudeToolResult(
        "m3",
        `[infinitary-card-axi close, exit 1]\n${CLOSE_UNKNOWN_ANSWER}\n\n[infinitary-task-axi tasks]\n${TASK_TITLE_ANSWER}\n`,
        false,
        "2026-12-20T09:06:01Z",
      ),
    ].join("\n");

    const events = scanSessionText(lines, { task: "task-m", file: "m.jsonl" });

    expect(events.map(({ tool, response }) => ({ tool, response }))).toEqual([
      { tool: "close_card", response: CLOSE_UNKNOWN_WORDS },
      { tool: "close_card or tasks", response: CLOSE_UNKNOWN_WORDS },
      { tool: "close_card", response: CLOSE_UNKNOWN_WORDS },
    ]);
  });

  // The audit runs the counter with plain Node (docs/agents-reach.md, "The weekly audit", step 4),
  // which loads a relative import only by its exact file name (docs/testing.md, "Imports plain
  // Node can load"), and the counter reads the verbs from the bridge's own command table.
  it("reaches the bridge's command table through imports plain Node loads", () => {
    expect(
      refusedImports(resolve(import.meta.dirname, ".."), ["scripts/refusal-counts.ts"]),
    ).toEqual([]);
  });

  it("finds the app's commands on the lines crewmates write, and none in a body they carry", () => {
    expect(
      appCommandsOfLine('cd "$WORK" && infinitary-change-axi check 2>&1 | tail -20').commands.map(
        (command) => command.tool,
      ),
    ).toEqual(["check_change"]);
    expect(
      appCommandsOfLine(
        [
          `infinitary-task-axi report --summary "Done" --text "$(cat <<'EOF'`,
          'I ran "infinitary-task-axi tasks"; then (once) it passed.',
          "infinitary-card-axi close card-1",
          "EOF",
          ')"',
        ].join("\n"),
      ).commands.map((command) => command.tool),
    ).toEqual(["report"]);
    expect(
      appCommandsOfLine(
        [
          `cat > "$TMP/notes.md" <<'EOF'`,
          "infinitary-task-axi report --text notes",
          "EOF",
          `infinitary-card-axi emit --title "Notes" --id notes --body-file "$TMP/notes.md"`,
        ].join("\n"),
      ).commands.map((command) => command.tool),
    ).toEqual(["emit_card"]);
  });

  // Intent: INF-16915 - the browser's and the other task commands print refusals in the app's
  // commands' shape, so a line that runs one beside a single app command leaves out a refusal its
  // output shows that app command did not print, and counts one it cannot tell under both. The
  // first two lines and the refusal's opening words follow a real crewmate's Pi session, with its
  // paths and run left out.
  it("leaves out a refusal the browser printed on a line with one app command", () => {
    const screenshot = `infinitary-browser-axi screenshot "$E/run.png"`;
    const workflow = "infinitary-forge-axi workflow --run-id 4242";
    const workflowAnswer = 'run: "4242 Branch push · Code checks (Linux): success"';
    const lines = [
      // The app command ran last and exited 0, so the browser printed the refusal.
      piShellCall("b1", `${screenshot}; ${workflow}`, "2026-12-16T18:15:50Z"),
      piToolResult(
        "b1",
        `exit 0\n${SCREENSHOT_ANSWER}\n${workflowAnswer}`,
        false,
        "2026-12-16T18:15:51Z",
      ),
      // A pipe's last program decided the exit status, so the output does not say who printed it.
      piShellCall(
        "b2",
        `${screenshot}; ${workflow} | grep -iE 'exempt|bypass'`,
        "2026-12-16T18:16:00Z",
      ),
      piToolResult("b2", `exit 1\n${SCREENSHOT_ANSWER}`, false, "2026-12-16T18:16:01Z"),
      // The app's command tool heads each answer with the command that printed it.
      claudeShellCall(
        "b3",
        `${screenshot}; ${TASK_TITLE}`,
        "2026-12-16T18:17:00Z",
        "mcp__infinitary__app_command",
      ),
      claudeToolResult(
        "b3",
        `[infinitary-browser-axi screenshot, exit 1]\n${SCREENSHOT_ANSWER}\n\n[infinitary-task-axi tasks]\n${TASK_TITLE_ANSWER}\n`,
        false,
        "2026-12-16T18:17:01Z",
      ),
      // The line exited with its last app command's code, so that command printed the last refusal.
      piShellCall("b4", `${screenshot}; ${CLOSE_UNKNOWN}`, "2026-12-16T18:18:00Z"),
      piToolResult(
        "b4",
        `exit 1\n${SCREENSHOT_ANSWER}\n${CLOSE_UNKNOWN_ANSWER}`,
        false,
        "2026-12-16T18:18:01Z",
      ),
      // A program that prints no refusals of this shape leaves the line's one call its owner.
      piShellCall(
        "b5",
        `git status --short && ${CLOSE_UNKNOWN} 2>&1 | tail -5`,
        "2026-12-16T18:19:00Z",
      ),
      piToolResult("b5", `exit 0\n${CLOSE_UNKNOWN_ANSWER}`, false, "2026-12-16T18:19:01Z"),
    ].join("\n");

    const events = scanSessionText(lines, { task: "task-b", file: "b.jsonl" });

    expect(events.map(({ tool, response, retried }) => ({ tool, response, retried }))).toEqual([
      {
        tool: "read_workflow or infinitary-browser-axi",
        response: SCREENSHOT_WORDS,
        retried: false,
      },
      { tool: "close_card", response: CLOSE_UNKNOWN_WORDS, retried: true },
      { tool: "close_card", response: CLOSE_UNKNOWN_WORDS, retried: false },
    ]);
    expect(appCommandsOfLine(`${screenshot}; ${workflow}`).others).toEqual([
      "infinitary-browser-axi",
    ]);
    expect(appCommandsOfLine(`git status; ${workflow}`).others).toEqual([]);
  });
});

const SCREENSHOT_WORDS =
  "This browser uses a sign-in the captain saved, so its pages may show the captain's account: a picture of a page is not taken. Read the page with infinitary-browser-axi instead.";
const SCREENSHOT_ANSWER = [`error: "${SCREENSHOT_WORDS}"`, "code: REFUSED"].join("\n");

// Intent: INF-16124 - a refusal that reaches a Pi session only in a background job's later exit
// wake counts on the call whose line became the job, and an earlier verb's refusal that its
// program kept and the next command printed counts as that verb's, on the call that printed
// `running:` (docs/axi-commands.md, "A shell's limit"). The receipts, wakes and answers below are
// real crewmates' Pi sessions' (src/core/pi/bashWords.ts, src/core/orchestrator/jobWakes.ts),
// with their folders and branch names left out.
function piUserText(text: string, timestamp: string): string {
  return JSON.stringify({
    timestamp,
    message: { role: "user", content: [{ type: "text", text }] },
  });
}

const receiptOf = (jobId: string): string =>
  `Still running as background job ${jobId}; you will receive the result when it exits. To stop it early, run \`infinitary-load-axi cancel ${jobId}\`.`;
const PREPARE_LINE = `set -e; git merge-base --is-ancestor origin/main HEAD; git diff --exit-code; git push -u origin HEAD; infinitary-change-axi prepare --story "@$T/story.json"`;
const PUBLISHABLE_WORDS =
  "prepare_change refused: story.publishable is required; only true passes.";
const PUBLISHABLE_ANSWER = [
  `error: "${PUBLISHABLE_WORDS}"`,
  "code: VALIDATION_ERROR",
  'help[2]: "--story JSON object (required)","--input <json|@file> takes the whole call as one JSON object; a list flag repeats, a JSON flag also takes @file"',
].join("\n");
const PREPARE_EXIT = [
  `[job] background job 8f4a2d7c finished: "set -e; git merge-base --is-ancestor origin/main HEAD; git diff --exit-code; git..." exited 2 after 3s. Output tail:`,
  "remote: ",
  " * [new branch]            HEAD -> inf/split-services",
  "branch 'inf/split-services' set up to track 'origin/inf/split-services'.",
  PUBLISHABLE_ANSWER,
].join("\n");
const TEST_RUN_EXIT = [
  `[job] background job 566faac1 finished: "E="$TMP/evidence"; pnpm test:repeats --base origin/main > \\"$E/unit-repeats..." exited 143 after 5m 46s. Output tail:`,
  "The selector's own checks: one local round.",
].join("\n");
const KEPT_REPORT_ANSWER = [
  "exit 0",
  "running: report",
  "note: The command is still answering past this shell's time limit; its answer is kept for your next `infinitary-task-axi` command.",
  'help[2]: Run `infinitary-task-axi` to read its answer once it finishes,"Never run report again for it: that would do it twice"',
].join("\n");
const ONCE_WORDS =
  "Live validation refused: Only the current version's approved action may start, once. Reconcile unknown outcomes instead of repeating them.";
const keptRefusalOf = (notRun: string): string =>
  [
    "exit 0",
    `error: "Your earlier report finished, so this ${notRun} was not run; run it again if you still need it: ${ONCE_WORDS}"`,
    "code: REFUSED",
  ].join("\n");
const REPORT_LINE = `infinitary-task-axi report --summary 'Start the cleared save.' --text 'Carry out the recorded choice as one unsent save.' --validation "$(cat "$T/effect-state.json")"`;
const REPORTED_ANSWER =
  'exit 0\nresult: "Reported. Saved response play-deletion-save-host-gate; first mate notification queued immediately."';

describe("refusal-counts on answers that come after their call", () => {
  it("counts a refusal a Pi background job's exit wake brings on the call whose line became the job", () => {
    const lines = [
      piShellCall("j1", PREPARE_LINE, "2026-12-19T04:20:20Z"),
      piToolResult("j1", receiptOf("8f4a2d7c"), false, "2026-12-19T04:20:23Z"),
      piShellCall(
        "j2",
        'E="$TMP/evidence"; pnpm test:repeats --base origin/main',
        "2026-12-19T04:20:30Z",
      ),
      piToolResult("j2", receiptOf("566faac1"), false, "2026-12-19T04:20:33Z"),
      // One wake holds each job that ended since the last, and the words served after them.
      piUserText(
        `${PREPARE_EXIT}\n\n${TEST_RUN_EXIT}\n\nStanding directions. Captain-origin records are instructions; other origins are advice.\nNo current standing directions.`,
        "2026-12-19T04:26:16Z",
      ),
      piShellCall(
        "j3",
        'infinitary-change-axi prepare --story "@$T/story.json"',
        "2026-12-19T04:26:40Z",
      ),
      piToolResult("j3", `exit 2\n${PUBLISHABLE_ANSWER}`, false, "2026-12-19T04:26:41Z"),
    ].join("\n");

    const events = scanSessionText(lines, { task: "task-j", file: "j.jsonl" });

    expect(
      events.map(({ tool, via, timestamp, response, retried, refusedAgain }) => ({
        tool,
        via,
        timestamp,
        response,
        retried,
        refusedAgain,
      })),
    ).toEqual([
      {
        tool: "prepare_change",
        via: "command",
        timestamp: "2026-12-19T04:20:20.000Z",
        response: PUBLISHABLE_WORDS,
        retried: true,
        refusedAgain: true,
      },
      {
        tool: "prepare_change",
        via: "command",
        timestamp: "2026-12-19T04:26:40.000Z",
        response: PUBLISHABLE_WORDS,
        retried: false,
        refusedAgain: false,
      },
    ]);
  });

  it("counts once a refusal both a job's receipt and its exit tail show, even when the tail was cut", () => {
    const tasksThenTests = `git fetch origin main; ${TASKS_LIMIT_ZERO}; pnpm build; ${CLOSE_UNKNOWN}`;
    const fetched = "From https://github.com/infinitary-labs/infinitary-apps\n";
    const soFar = `${fetched} * branch            main       -> FETCH_HEAD\n${TASKS_LIMIT_ZERO_ANSWER}\n$ electron-vite build`;
    const lines = [
      // The receipt shows the refusal printed before the line became a job, and the whole tail
      // holds it again.
      piShellCall("w1", tasksThenTests, "2026-12-20T09:10:00Z"),
      piToolResult(
        "w1",
        `${receiptOf("1a2b3c4d")} Output so far:\n${soFar}`,
        false,
        "2026-12-20T09:10:03Z",
      ),
      piUserText(
        `[job] background job 1a2b3c4d finished: "${tasksThenTests.slice(0, 80)}..." exited 1 after 41s. Output tail:\n${soFar}\nbuilt in 38.2s\n${CLOSE_UNKNOWN_ANSWER}`,
        "2026-12-20T09:10:44Z",
      ),
      // This tail was cut inside the receipt's own output, before the refusal it repeats.
      piShellCall("w2", tasksThenTests, "2026-12-20T09:20:00Z"),
      piToolResult(
        "w2",
        `${receiptOf("5e6f7a8b")} Output so far:\n${soFar}`,
        false,
        "2026-12-20T09:20:03Z",
      ),
      piUserText(
        `[job] background job 5e6f7a8b finished: "${tasksThenTests.slice(0, 80)}..." exited 1 after 41s. Output tail:\n[truncated ${fetched.length} earlier characters; full text: $TMP/job-exit-tail-0c1d2e3f.txt]\n${soFar.slice(fetched.length)}\nbuilt in 38.2s\n${CLOSE_UNKNOWN_ANSWER}`,
        "2026-12-20T09:20:44Z",
      ),
    ].join("\n");

    const events = scanSessionText(lines, { task: "task-w", file: "w.jsonl" });

    expect(events.map(({ tool, response }) => ({ tool, response }))).toEqual([
      { tool: "tasks", response: "tasks refused: limit is 0, and at least 1 pass." },
      { tool: "close_card", response: CLOSE_UNKNOWN_WORDS },
      { tool: "tasks", response: "tasks refused: limit is 0, and at least 1 pass." },
      { tool: "close_card", response: CLOSE_UNKNOWN_WORDS },
    ]);
  });

  it("counts a kept refusal the next command printed as the earlier verb's, on the call that printed running:", () => {
    const lines = [
      piShellCall("k1", REPORT_LINE, "2026-12-18T10:02:32Z"),
      piToolResult("k1", KEPT_REPORT_ANSWER, false, "2026-12-18T10:02:36Z"),
      piShellCall("k2", "infinitary-task-axi | head -18", "2026-12-18T10:02:37Z"),
      piToolResult("k2", keptRefusalOf("infinitary-task-axi"), false, "2026-12-18T10:02:38Z"),
      piShellCall("k3", REPORT_LINE, "2026-12-18T10:03:10Z"),
      piToolResult("k3", REPORTED_ANSWER, false, "2026-12-18T10:03:12Z"),
    ].join("\n");

    const events = scanSessionText(lines, { task: "task-k", file: "k.jsonl" });

    expect(events).toEqual([
      {
        task: "task-k",
        file: "k.jsonl",
        tool: "report",
        via: "command",
        timestamp: "2026-12-18T10:02:32.000Z",
        response: ONCE_WORDS,
        retried: true,
        refusedAgain: false,
        readBeforeRetry: true,
        between: ["infinitary-task-axi help"],
      },
    ]);
  });

  it("takes a command that printed a kept answer as a read that did not run, never as the retry", () => {
    const lines = [
      piShellCall("n1", REPORT_LINE, "2026-12-18T10:02:32Z"),
      piToolResult("n1", KEPT_REPORT_ANSWER, false, "2026-12-18T10:02:36Z"),
      // The same report again: its program printed the kept refusal instead of running it.
      piShellCall("n2", REPORT_LINE, "2026-12-18T10:02:40Z"),
      piToolResult("n2", keptRefusalOf("report"), false, "2026-12-18T10:02:41Z"),
      piShellCall("n3", REPORT_LINE, "2026-12-18T10:03:10Z"),
      // Run this time, it was refused in its own words.
      piToolResult(
        "n3",
        `exit 1\nerror: "${ONCE_WORDS}"\ncode: REFUSED`,
        false,
        "2026-12-18T10:03:12Z",
      ),
    ].join("\n");

    const events = scanSessionText(lines, { task: "task-n", file: "n.jsonl" });

    expect(
      events.map(({ tool, timestamp, response, retried, refusedAgain, between }) => ({
        tool,
        timestamp,
        response,
        retried,
        refusedAgain,
        between,
      })),
    ).toEqual([
      {
        tool: "report",
        timestamp: "2026-12-18T10:02:32.000Z",
        response: ONCE_WORDS,
        retried: true,
        refusedAgain: true,
        between: ["report"],
      },
      {
        tool: "report",
        timestamp: "2026-12-18T10:03:10.000Z",
        response: ONCE_WORDS,
        retried: false,
        refusedAgain: false,
        between: [],
      },
    ]);
  });

  it("counts a kept refusal whose running: call the session does not show under the earlier verb's tool", () => {
    const lines = [
      // A script's own call of the command parked the report, so no line shows it.
      piShellCall(
        "s1",
        `python3 - "$T" <<'PY'\nimport subprocess\nsubprocess.run(['infinitary-task-axi','report','--validation-file','ref.json'])\nPY`,
        "2026-12-19T01:40:00Z",
      ),
      piToolResult("s1", "exit 0\nrunning: report", false, "2026-12-19T01:40:10Z"),
      piShellCall("s2", "infinitary-task-axi | head -16", "2026-12-19T01:41:31Z"),
      piToolResult("s2", keptRefusalOf("infinitary-task-axi"), false, "2026-12-19T01:41:32Z"),
    ].join("\n");

    const events = scanSessionText(lines, { task: "task-s", file: "s.jsonl" });

    expect(events.map(({ tool, timestamp, response }) => ({ tool, timestamp, response }))).toEqual([
      { tool: "report", timestamp: "2026-12-19T01:41:31.000Z", response: ONCE_WORDS },
    ]);
  });
});

// Intent: INF-18569 - the Claude client records its own requests on lines like
// `api-request-blob`, which repeat calls and answers the session already holds; each
// call counts once. And refusals of one limit group together whichever field they name.
describe("refusal-counts on copied lines and one limit's fields", () => {
  const REPORT_REFUSED = "infinitary-task-axi report --text hi";
  const REPORT_REFUSED_ANSWER =
    'Exit code 1\nerror: "Report refused: it has fewer than 2 words."\ncode: REFUSED';

  it("counts a call once when the client's api-request-blob lines repeat it and its answer", () => {
    const call = JSON.parse(claudeShellCall("r1", REPORT_REFUSED, "2026-12-25T00:00:00Z"));
    const answer = JSON.parse(
      claudeToolResult("r1", REPORT_REFUSED_ANSWER, true, "2026-12-25T00:00:01Z"),
    );
    const lines = [
      JSON.stringify({ type: "assistant", ...call }),
      JSON.stringify({ type: "user", ...answer }),
      JSON.stringify({ type: "api-request-blob", hash: "a", message: call.message }),
      JSON.stringify({ type: "api-request-blob", hash: "b", message: answer.message }),
    ].join("\n");

    const events = scanSessionText(lines, { task: "task-blob", file: "blob.jsonl" });

    expect(
      events.map(({ tool, retried, refusedAgain }) => ({ tool, retried, refusedAgain })),
    ).toEqual([{ tool: "report", retried: false, refusedAgain: false }]);
  });

  it("groups refusals of one limit together whichever fields they name", () => {
    const event = (response: string) => ({
      task: "task-limit",
      file: "limit.jsonl",
      tool: "prepare_change",
      via: "command" as const,
      timestamp: null,
      response,
      retried: false,
      refusedAgain: false,
      readBeforeRetry: false,
      between: [],
    });
    const report = summarizeRefusals([
      event(
        "Story refused: story.risk.evidence.why is 101 characters, and at most 100 characters pass.",
      ),
      event(
        "Story refused: story.risk.behavior.why is 104 characters, and at most 100 characters pass.",
      ),
      event(
        "Story refused: story.risk.blast.why is 110 characters, and at most 100 characters pass. story.risk.evidence.why is 101 characters, and at most 100 characters pass.",
      ),
      event("Story refused: story.title is 90 characters, and at most 80 characters pass."),
      event("Story part refused: file not found in docs/agents-reach.md or your evidence folder."),
    ]);

    expect(report.top.map((group) => [group.refusal, group.refusals])).toEqual([
      ["Story refused: <field>.why is <n> characters, and at most <n> characters pass.", 3],
      ["Story part refused: file not found in docs/agents-reach.md or your evidence folder.", 1],
      ["Story refused: <field>.title is <n> characters, and at most <n> characters pass.", 1],
    ]);
  });
});
