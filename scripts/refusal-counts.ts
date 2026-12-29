/**
 * Counts refused Infinitary app-tool calls in crewmate sessions for the weekly
 * reach audit (`docs/agents-reach.md`, "The weekly audit", step 4).
 *
 * Reads session JSONL files in both the Claude (`tool_use` / `tool_result`) and
 * Pi (`toolCall` / `toolResult`) formats, pairs each refused app-tool call with
 * the next call to the same tool, and tallies how many were refused again on
 * the retry or read the task record or a file before retrying. Ranks the
 * costliest refusals so the audit can file each that leaves out what passes
 * (`docs/principles.md`, "A refusal carries what passes (captain, 2026-12-04)").
 *
 * A crewmate served the app's tools as commands (`docs/axi-commands.md`, "The
 * switch") calls a tool through a shell line or the `app_command` tool, and a
 * refusal reaches its session as that call's output, never as a failed call of
 * the tool. So each bridged command a line runs counts as a call of the tool
 * its verb calls, and an answer of code REFUSED (exit 1) or VALIDATION_ERROR
 * (exit 2) as that tool's refusal, in the words of its `error` line.
 *
 * Two answers reach a session later than their call. A Pi shell line that runs
 * past its limit answers with a background job's receipt, and its output comes
 * in the job's exit wake, a later user message. And a verb still answering at
 * the limit prints `running: <verb>`, its program keeps the answer, and the
 * next command of that program prints it instead of running
 * (`docs/axi-commands.md`, "A shell's limit"). Each counts on the call that
 * made it.
 *
 * The Claude client also records its own requests in a session, on lines whose `type` names
 * them (`api-request-blob` and its kin). They repeat calls and answers the conversation's own
 * lines already hold, so they are skipped and each call counts once.
 *
 * Read-only: writes nothing to user data. Plain Node 24 type stripping.
 *
 *   node scripts/refusal-counts.ts --since 2026-12-01
 *   node scripts/refusal-counts.ts --days 7 --top 10
 *   node scripts/refusal-counts.ts --dir /path/to/sessions --all --json
 */

import { type Dirent, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { appToolCommandSpec } from "../src/core/axi/appToolRegistry.ts";
import { defaultUserDataDir } from "./dispatch-corpus/userData.ts";

const APP_TOOL_PREFIX = "mcp__infinitary__";
/** Tools whose input is a line that may run the app's commands: a shell, and the app's command tool. */
const COMMAND_CARRIERS = new Set(["Bash", "bash", "app_command"]);
const RETRY_LOOKAHEAD = 40;
/**
 * What the Claude client records of its own requests and queue, as `claudeCutCopy.ts` leaves out
 * of a cut copy: never the conversation, though they repeat its calls and answers.
 */
const CLIENT_OWN_RECORDS = new Set([
  "api-request",
  "api-request-blob",
  "api-request-shape",
  "queue-operation",
  "last-prompt",
]);
const DEFAULT_DAYS = 7;
const DEFAULT_TOP = 10;

const BUILTIN_TOOLS = new Set([
  "bash",
  "read",
  "write",
  "edit",
  "grep",
  "ls",
  "find",
  "Bash",
  "Read",
  "Write",
  "Edit",
  "Grep",
  "Glob",
  "WebFetch",
  "WebSearch",
  "Agent",
  "Task",
  "TodoWrite",
  "Skill",
  "ToolSearch",
  "NotebookEdit",
  "Monitor",
  "TaskStop",
  "KillShell",
  "BashOutput",
]);

const LOOKUP_TOOLS = new Set([
  "tasks",
  "Read",
  "read",
  "Grep",
  "grep",
  "Glob",
  "glob",
  "github_read",
  "ls",
  "find",
]);

/** Refusals the app did not word (client, transport or interrupted calls). */
const NON_APP_REFUSAL_PATTERNS: readonly RegExp[] = [
  /^\s*$/,
  /No such tool available/,
  /doesn't want to proceed/,
  /had no answer after two attempts/,
  /could not be parsed as JSON/,
  /stopped before the computer/,
  /Command failed:/,
  /Tool call interrupted/,
  /No result was saved for this call/,
];

export type RefusalEvent = {
  task: string;
  file: string;
  tool: string;
  /** Whether the tool was called as itself or through one of the app's commands. */
  via: "tool" | "command";
  timestamp: string | null;
  response: string;
  retried: boolean;
  refusedAgain: boolean;
  readBeforeRetry: boolean;
  between: string[];
};

export type RefusalGroup = {
  tool: string;
  refusal: string;
  sample: string;
  refusals: number;
  tasks: number;
  retried: number;
  refusedAgain: number;
  readBeforeRetry: number;
  estimatedExtraCalls: number;
};

export type RefusalReport = {
  since: string | null;
  until: string | null;
  filesScanned: number;
  totalRefusals: number;
  excludedNonAppRefusals: number;
  appRefusals: number;
  /** Of `appRefusals`, those a tool answered when called through one of the app's commands. */
  commandRefusals: number;
  tasksAffected: number;
  retried: number;
  refusedAgain: number;
  readBeforeRetry: number;
  top: RefusalGroup[];
};

type ParsedCall = {
  tool: string;
  via: "tool" | "command";
  /** A call of one of the app's tools, whose refusal counts. */
  app: boolean;
  /**
   * A help read or bare look at one of the app's commands, or a command that printed an earlier
   * verb's kept answer instead of running: never a retry, always a read.
   */
  read: boolean;
  /** Reads the task record, a file or the app's commands, so counts as a read before a retry. */
  lookup: boolean;
  timestamp: string | null;
  isError: boolean;
  response: string;
  /** The app command a line ran, for a call made through one. */
  on?: AppCommandOnLine;
  /**
   * Refusals that no one command of a line can own, kept on the line's first command: the output
   * of a shell line does not say which command printed what, and a kept refusal whose call the
   * session does not show counts under its verb's tool.
   */
  unplaced?: { tool: string; response: string }[];
};

/** The calls one tool call made, and the app commands it ran when it carried a line of them. */
type AnsweredBy = {
  calls: ParsedCall[];
  line?: { commands: AppCommandOnLine[]; lastDecidesExit: boolean; others: string[] };
  /**
   * What a Pi shell's background job printed before its receipt: its exit wake's tail goes on
   * from here, or holds it again.
   */
  soFar?: string;
  /** Puts back what placing the line's last output changed, so a fuller output replaces it. */
  undo?: (() => void)[];
};

/** One of the app's bridged commands on a line, as `appCommandsOfLine` reads it. */
export type AppCommandOnLine = {
  /** The command's own name, such as `infinitary-card-axi`. */
  command: string;
  /** The verb it names, when its command has that verb. */
  verb?: string;
  /** The tool its verb calls; the command's name for a verb it does not have. */
  tool: string;
  /** Shown like the command tool's header for it, such as `infinitary-card-axi close`. */
  shown: string;
  read: boolean;
  /** A help read (`--help`, `-h` or `-v`), which answers without reaching the app. */
  help: boolean;
};

/** A refusal one of the app's commands printed (`docs/axi-commands.md`, "The runtime"). */
export type CommandRefusal = {
  code: "REFUSED" | "VALIDATION_ERROR";
  /** Its `error` line's words, the refusal as the tool worded it. */
  words: string;
  /** The command and verb the app's command tool printed it under, on a line of several. */
  under?: string;
  /** Whether its `code` line is the output's last, so the last command to fail printed it. */
  last: boolean;
  /**
   * An earlier verb's refusal that its program kept and this command printed instead of running:
   * that verb, and the verb or bare command its lead names as not run. `words` then leave out
   * the lead.
   */
  earlier?: { verb: string; notRun: string };
};

/**
 * What else a command printed about a kept answer, in output order beside its refusals: that its
 * verb is still answering and its program keeps the answer (`running`), or that it printed the
 * earlier verb's kept answer instead of running (`earlier`).
 */
type KeptAnswerMark =
  | { kind: "running"; command: string; verb: string; under?: string }
  | { kind: "earlier"; verb: string; notRun: string; under?: string };

function shortToolName(rawName: string): string {
  return rawName.startsWith(APP_TOOL_PREFIX) ? rawName.slice(APP_TOOL_PREFIX.length) : rawName;
}

const HEREDOC_TAG = /^<<-?[ \t]*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/;

/** Where a line goes on after the here-document bodies that start past the line break at `at`. */
function afterHeredocBodies(line: string, at: number, tags: readonly string[]): number {
  let start = at + 1;
  for (const tag of tags) {
    while (start <= line.length) {
      const end = line.indexOf("\n", start);
      const stop = end < 0 ? line.length : end;
      const body = line.slice(start, stop);
      start = stop + 1;
      if (body.replace(/^\t+/, "") === tag) break;
    }
  }
  return start;
}

/**
 * The index of the `)` that closes a `$(` whose words start at `from`: quotes, nested brackets and
 * here-document bodies inside it never close it, as a report's `"$(cat <<'EOF' ... EOF)"` holds
 * all three.
 */
function substitutionEnd(line: string, from: number): number {
  let depth = 0;
  let quote: '"' | "'" | null = null;
  const tags: string[] = [];
  for (let i = from; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) quote = null;
      else if (ch === "\\" && quote === '"') i += 1;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === "\\") {
      i += 1;
    } else if (ch === "<" && line[i + 1] === "<") {
      const tag = HEREDOC_TAG.exec(line.slice(i));
      if (tag) {
        tags.push(tag[2] ?? "");
        i += tag[0].length - 1;
      }
    } else if (ch === "\n" && tags.length > 0) {
      i = afterHeredocBodies(line, i, tags) - 1;
      tags.length = 0;
    } else if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      if (depth === 0) return i;
      depth -= 1;
    }
  }
  return line.length;
}

/**
 * The words of each command on a shell line, read loosely, as a model writes lines for its shell:
 * quotes come off, and `;`, `&`, `|`, `(`, `)`, a backtick and a line break outside quotes end a
 * command, so a pipe, a redirection or a variable beside an app command never hides it. A
 * here-document's body and a `$(...)` inside double quotes stay inside their word, since a card
 * body or a report may hold a line that names a command. `sequential` says only `;` and line
 * breaks part its commands, so each runs and the last one's exit status is the line's.
 */
export function commandWordsOf(line: string): { commands: string[][]; sequential: boolean } {
  const commands: string[][] = [];
  const tags: string[] = [];
  let sequential = true;
  let words: string[] = [];
  let word = "";
  let inWord = false;
  let quote: '"' | "'" | null = null;
  const endWord = (): void => {
    if (inWord) words.push(word);
    word = "";
    inWord = false;
  };
  const endCommand = (): void => {
    endWord();
    if (words.length > 0) commands.push(words);
    words = [];
  };
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i] ?? "";
    if (quote === '"' && ch === "$" && line[i + 1] === "(") {
      const end = substitutionEnd(line, i + 2);
      word += line.slice(i, end + 1);
      i = end;
    } else if (quote) {
      if (ch === quote) quote = null;
      else if (ch === "\\" && quote === '"' && i + 1 < line.length) word += line[++i];
      else word += ch;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      inWord = true;
    } else if (ch === "\\") {
      if (line[i + 1] !== "\n") {
        word += line[i + 1] ?? "";
        inWord = true;
      }
      i += 1;
    } else if (ch === "<" && line[i + 1] === "<" && line[i + 2] !== "<") {
      endWord();
      const tag = HEREDOC_TAG.exec(line.slice(i));
      if (tag) tags.push(tag[2] ?? "");
      i += tag ? tag[0].length - 1 : 1;
    } else if (ch === "\n") {
      endCommand();
      if (tags.length > 0) i = afterHeredocBodies(line, i, tags) - 1;
      tags.length = 0;
    } else if (ch === "&" && (line[i - 1] === ">" || line[i - 1] === "<")) {
      word += ch;
      inWord = true;
    } else if (";&|()`".includes(ch)) {
      if (ch !== ";") sequential = false;
      endCommand();
    } else if (ch === " " || ch === "\t") {
      endWord();
    } else if (ch === "#" && !inWord) {
      const end = line.indexOf("\n", i);
      i = (end < 0 ? line.length : end) - 1;
    } else {
      word += ch;
      inWord = true;
    }
  }
  endCommand();
  return { commands, sequential };
}

/**
 * The app's bridged commands a shell line or a command tool's line runs, in order, each with the
 * tool its verb calls. The browser's, the integrations' and the other task commands call no app
 * tool, so they are left out. `lastDecidesExit` says the line's exit status is its last app
 * command's: every command runs, and that call is the line's last command. `others` names the
 * line's other `-axi` programs run with a verb, such as `infinitary-browser-axi screenshot`, which
 * print their refusals in the same `error`/`code` shape (`docs/axi-commands.md`, "The runtime");
 * a bare or help read of one is left out, like the app's own, which take no refusal.
 */
export function appCommandsOfLine(line: string): {
  commands: AppCommandOnLine[];
  lastDecidesExit: boolean;
  others: string[];
} {
  const found: AppCommandOnLine[] = [];
  const read = commandWordsOf(line);
  let lastIsCall = false;
  const others = new Set<string>();
  for (const words of read.commands) {
    lastIsCall = false;
    const start = words.findIndex((item) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(item));
    if (start < 0) continue;
    const rest = words.slice(start);
    const first = rest[0] ?? "";
    const base = first.slice(Math.max(first.lastIndexOf("/"), first.lastIndexOf("\\")) + 1);
    const name = base.toLowerCase().endsWith(".cmd") ? base.slice(0, -4) : base;
    const spec = appToolCommandSpec(name);
    const verbWord = rest[1];
    const flags = rest.slice(1, rest.includes("--") ? rest.indexOf("--") : undefined);
    const help = verbWord === "-v" || flags.includes("--help") || flags.includes("-h");
    const helpRead = verbWord === undefined || help;
    if (!spec) {
      if (name.endsWith("-axi") && !helpRead) others.add(name);
      continue;
    }
    const verb = spec.verbs.find((entry) => entry.verb === verbWord);
    found.push({
      command: spec.command,
      ...(verb ? { verb: verb.verb } : {}),
      tool: verb?.tool ?? spec.command,
      shown: verb ? `${spec.command} ${verb.verb}` : spec.command,
      read: helpRead,
      help,
    });
    lastIsCall = !helpRead;
  }
  return { commands: found, lastDecidesExit: read.sequential && lastIsCall, others: [...others] };
}

/** A TOON value as text: a quoted one takes JSON's escapes, which TOON's quoting shares. */
function toonText(value: string): string {
  if (!value.startsWith('"')) return value;
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === "string" ? parsed : value;
  } catch {
    return value;
  }
}

/** The lead of an answer a program kept for its next command (`renderAppToolReply`'s `earlier`). */
const EARLIER_LEAD =
  /^Your earlier (\S+) finished, so this (\S+) was not run; run it again if you still need it(?:: ([\s\S]*))?$/;
/** The note under `running: <verb>`, naming the program that keeps the answer. */
const KEPT_FOR = /its answer is kept for your next `([^`]+)` command/;

type AnswerMark = { kind: "refusal"; refusal: CommandRefusal } | KeptAnswerMark;

/**
 * What the app's commands printed in a call's output, in order: each refusal, an `error` line
 * followed by its `code` line, and each word about a kept answer. The command tool heads each
 * answer of a line of several with `[<command> <verb>, exit <n>]`, which names the command; a
 * shell prints no such head.
 */
function answerMarksOf(output: string): AnswerMark[] {
  const lines = output.split(/\r?\n/);
  const marks: AnswerMark[] = [];
  const lastCode = lines.findLastIndex((line) => /^code: \S+\s*$/.test(line));
  let under: string | undefined;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const head = /^\[([^\],]+?)(?:, exit \d+)?\]$/.exec(line);
    if (head) {
      under = head[1];
      continue;
    }
    const placed = under !== undefined ? { under } : {};
    const running = /^running: (\S+)\s*$/.exec(line);
    const keptFor = running ? KEPT_FOR.exec(lines[i + 1] ?? "") : null;
    if (running && keptFor) {
      marks.push({ kind: "running", command: keptFor[1] ?? "", verb: running[1] ?? "", ...placed });
      continue;
    }
    const earlier = /^earlier: (.*)$/.exec(line);
    const answered = earlier ? EARLIER_LEAD.exec(toonText(earlier[1] ?? "")) : null;
    if (answered) {
      marks.push({
        kind: "earlier",
        verb: answered[1] ?? "",
        notRun: answered[2] ?? "",
        ...placed,
      });
      continue;
    }
    const code = /^code: (REFUSED|VALIDATION_ERROR)\s*$/.exec(line);
    const error = /^error: (.*)$/.exec(lines[i - 1] ?? "");
    if (!code || !error) continue;
    const words = toonText(error[1] ?? "");
    const kept = EARLIER_LEAD.exec(words);
    const keptWords = kept?.[3];
    marks.push({
      kind: "refusal",
      refusal: {
        code: code[1] as CommandRefusal["code"],
        words: keptWords ?? words,
        ...placed,
        last: i === lastCode,
        ...(kept && keptWords !== undefined
          ? { earlier: { verb: kept[1] ?? "", notRun: kept[2] ?? "" } }
          : {}),
      },
    });
  }
  return marks;
}

/** Each refusal the app's commands printed in a call's output, in order. */
export function commandRefusalsOf(output: string): CommandRefusal[] {
  return answerMarksOf(output).flatMap((mark) => (mark.kind === "refusal" ? [mark.refusal] : []));
}

/** The exit code each refusal's command exits with (`docs/axi-commands.md`, "The runtime"). */
const EXIT_OF_CODE = { REFUSED: 1, VALIDATION_ERROR: 2 } as const;

/** A line's exit status as Claude's shell (`Exit code 1`) or Pi's (`exit 1`) heads its output. */
function exitStatusOf(output: string): number | undefined {
  const head = /^(?:Exit code|exit) (\d+)\r?\n/.exec(output);
  return head ? Number(head[1]) : undefined;
}

/** A Pi shell's answer to a line past its limit (`backgroundJobReceipt`, src/core/pi/bashWords.ts). */
const JOB_RECEIPT =
  /^Still running as background job ([0-9a-f]{8}); you will receive the result when it exits\.(?: To stop it early, run `[^`\n]*`\.)?(?: Output so far:\n([\s\S]*))?$/;

/** A job's exit wake as its owner hears it (`renderJobExit`, src/core/orchestrator/jobWakes.ts). */
const JOB_EXIT_HEAD = /^\[(?:job|fm-op)\] background job ([0-9a-f]{8}) (?:finished|stopped): /gm;
const JOB_EXIT_STATUS =
  /(?:" exited|, and it exited) (\d+|by signal)(?: after (?:\d+h \d+m|\d+m \d+s|\d+s))?(\. Output tail:\n| with no output)/;
/** The line a capped tail opens with (`capWithOverflow`, src/core/overflow.ts, or the job's own). */
const CUT_TAIL =
  /^\[(?:truncated \d+ earlier characters; full text: |earlier output truncated; full output: )[^\n]*\]\n/;

const OVERLAP_PROBE = 64;

/** Each job exit a user message holds: a wake may carry several, one after another. */
function jobExitsOf(text: string): { jobId: string; exit?: number; tail: string }[] {
  const heads = [...text.matchAll(JOB_EXIT_HEAD)];
  return heads.flatMap((head, index) => {
    const segment = text.slice(head.index, heads[index + 1]?.index ?? text.length);
    const status = JOB_EXIT_STATUS.exec(segment);
    if (!status || !head[1]) return [];
    return [
      {
        jobId: head[1],
        ...(status[1] !== "by signal" ? { exit: Number(status[1]) } : {}),
        tail:
          status[2] === " with no output" ? "" : segment.slice(status.index + status[0].length),
      },
    ];
  });
}

/**
 * A job's output from what it printed before its receipt and its exit's tail: the tail alone
 * when it is whole, which holds the start again; otherwise the start, then the tail from where
 * the two stop overlapping, so a refusal both show counts once.
 */
function jobOutput(soFar: string, tail: string): string {
  const cut = CUT_TAIL.exec(tail);
  if (!cut || !soFar) return tail;
  const end = tail.slice(cut[0].length);
  if (!end) return soFar;
  const joined = (at: number): string | undefined =>
    end.startsWith(soFar.slice(at)) ? soFar + end.slice(soFar.length - at) : undefined;
  // A receipt and a tail each run to tens of thousands of characters, so a long overlap is
  // found by the tail's opening words, and only a short one is tried place by place.
  const probe = end.slice(0, OVERLAP_PROBE);
  const from = Math.max(0, soFar.length - end.length);
  for (let at = soFar.indexOf(probe, from); at >= 0; at = soFar.indexOf(probe, at + 1)) {
    const whole = joined(at);
    if (whole !== undefined) return whole;
  }
  for (let at = Math.max(from, soFar.length - probe.length + 1); at < soFar.length; at += 1) {
    const whole = joined(at);
    if (whole !== undefined) return whole;
  }
  return `${soFar}\n${end}`;
}

/** A line of app commands once answered, numbered in the order its session answered lines. */
type LineAnswer = AnsweredBy & { answered: number };

/** Where a session's kept answers stand: the call each program keeps one for, and its last line. */
type KeptAnswers = {
  parked: Map<string, ParsedCall>;
  /** Each program's latest answered line, by `AnsweredBy.answered`. */
  lastAnswered: Map<string, number>;
};

/**
 * Gives each refusal on a line of app commands to the command that printed it: by the command
 * tool's head, or to the line's one call; on a line whose last call decides its exit status, the
 * last refusal to that call when the status is its code's and nothing failed after it; and the
 * rest one each when calls and refusals match in number. Any other refusal stays unplaced on the
 * line's first call, since a shell's output does not say which command printed what. On a line
 * that also runs another program printing refusals in the same shape, a refusal under that
 * program's head, or one the exit status shows no app command printed, is left out; any other
 * is counted under the line's app tools and that program together, never as one call's.
 *
 * A verb that printed `running:` is the one its program keeps an answer for, unless a later line
 * of that program was already answered, which took the answer. A command that printed an earlier
 * verb's kept answer did not run, so it is a read, never a retry, and a kept refusal goes to the
 * call that printed `running:`, or under the earlier verb's tool when the session has no such call.
 */
function placeCommandRefusals(
  made: LineAnswer,
  output: string,
  exitStatus: number | undefined,
  kept: KeptAnswers,
): void {
  const { calls, line } = made;
  if (!line) return;
  const undo: (() => void)[] = [];
  made.undo = undo;
  // A later line may change the same call, such as a kept refusal for a verb this line parked,
  // so undoing puts back only what still holds this line's value.
  const change = (call: ParsedCall, next: Partial<ParsedCall>): void => {
    const target = call as Record<string, unknown>;
    const set = Object.entries(next);
    const before = set.map(([key]) => [key, target[key]] as const);
    Object.assign(call, next);
    undo.push(() => {
      for (const [index, [key, value]] of before.entries()) {
        if (target[key] === set[index]?.[1]) target[key] = value;
      }
    });
  };
  const keep = (command: string, call: ParsedCall | undefined): void => {
    const before = kept.parked.get(command);
    if (call) kept.parked.set(command, call);
    else kept.parked.delete(command);
    undo.push(() => {
      if (kept.parked.get(command) !== call) return;
      if (before) kept.parked.set(command, before);
      else kept.parked.delete(command);
    });
  };
  const own = (owner: ParsedCall, refusal: CommandRefusal): void =>
    change(owner, { isError: true, response: refusal.words });
  const hasVerb = (command: string, verb: string): boolean =>
    appToolCommandSpec(command)?.verbs.some((entry) => entry.verb === verb) === true;

  const refusals: CommandRefusal[] = [];
  const unplacedTools: { tool: string; response: string }[] = [];
  const marked = new Set<ParsedCall>();
  for (const mark of answerMarksOf(output)) {
    if (mark.kind === "refusal" && !mark.refusal.earlier) {
      refusals.push(mark.refusal);
      continue;
    }
    if (mark.kind === "running") {
      const call = calls.find(
        (item) =>
          !item.read &&
          !marked.has(item) &&
          item.on?.command === mark.command &&
          item.on.verb === mark.verb &&
          (mark.under === undefined || item.on.shown === mark.under),
      );
      if (!call) continue;
      marked.add(call);
      if ((kept.lastAnswered.get(mark.command) ?? 0) <= made.answered) keep(mark.command, call);
      continue;
    }
    const earlier =
      mark.kind === "earlier"
        ? mark
        : { ...(mark.refusal.earlier ?? { verb: "", notRun: "" }), under: mark.refusal.under };
    const printer = calls.find(
      (item) =>
        !marked.has(item) &&
        item.on !== undefined &&
        !item.on.help &&
        hasVerb(item.on.command, earlier.verb) &&
        (earlier.under !== undefined
          ? item.on.shown === earlier.under
          : (item.on.verb ?? item.on.command) === earlier.notRun),
    );
    // The browser's commands keep answers in the same words, and one of its verbs may share a
    // name with an app verb, so only an app command of the line that names both verbs printed one.
    const command = printer?.on?.command;
    if (!printer || command === undefined) {
      if (mark.kind === "refusal") refusals.push(mark.refusal);
      continue;
    }
    marked.add(printer);
    change(printer, { read: true, lookup: true });
    const parked = kept.parked.get(command);
    keep(command, undefined);
    if (mark.kind !== "refusal") continue;
    if (parked?.on?.verb === earlier.verb) own(parked, mark.refusal);
    else
      unplacedTools.push({
        tool:
          appToolCommandSpec(command)?.verbs.find((entry) => entry.verb === earlier.verb)?.tool ??
          earlier.verb,
        response: mark.refusal.words,
      });
  }

  const callable = calls.filter((call) => !call.read);
  const unplaced: CommandRefusal[] = [];
  /** Refusals an app call or another program on the line may have printed, under both names. */
  const doubtful: { tool: string; response: string }[] = [];
  if (refusals.some((refusal) => refusal.under !== undefined)) {
    const open = [...callable];
    for (const refusal of refusals) {
      const at = open.findIndex((call) => call.on?.shown === refusal.under);
      const owner = at >= 0 ? open.splice(at, 1)[0] : undefined;
      if (owner) own(owner, refusal);
      else if (!isOthersHead(refusal.under)) unplaced.push(refusal);
    }
  } else if (refusals.length > 0) {
    const open = [...callable];
    const left = [...refusals];
    const lastRefusal = left.at(-1);
    const lastCall = open.at(-1);
    const lastDecides = line.lastDecidesExit && lastCall !== undefined && lastCall === calls.at(-1);
    const decided =
      lastDecides && lastRefusal?.last === true && exitStatus === EXIT_OF_CODE[lastRefusal.code];
    if (line.others.length > 0) {
      // Another program prints refusals in the same shape, so neither the line's one call nor
      // matching numbers say who printed one; only the exit status of a last app command does,
      // and a refusing app command exits 1 or 2.
      if (decided && lastCall && lastRefusal) {
        own(lastCall, lastRefusal);
        open.pop();
        left.pop();
      } else if (lastDecides && exitStatus !== undefined && exitStatus !== 1 && exitStatus !== 2) {
        open.pop();
      }
      const names = [...new Set([...open.map((call) => call.tool), ...line.others])].join(" or ");
      if (open.length > 0) {
        doubtful.push(...left.map((refusal) => ({ tool: names, response: refusal.words })));
      }
    } else {
      if (open.length === 1 && lastCall && left[0]) {
        own(lastCall, left[0]);
        open.length = 0;
        left.shift();
      } else if (decided && lastCall && lastRefusal) {
        own(lastCall, lastRefusal);
        open.pop();
        left.pop();
      }
      if (open.length === left.length) {
        open.forEach((call, index) => {
          const refusal = left[index];
          if (refusal) own(call, refusal);
        });
      } else {
        unplaced.push(...left);
      }
    }
  }
  const first = calls[0];
  if ((unplaced.length === 0 && unplacedTools.length === 0 && doubtful.length === 0) || !first) {
    return;
  }
  const tools = [...new Set(callable.map((call) => call.tool))];
  change(first, {
    unplaced: [
      ...unplacedTools,
      ...unplaced.map((refusal) => ({
        tool: tools.length > 0 ? tools.join(" or ") : (line.commands[0]?.command ?? "app command"),
        response: refusal.words,
      })),
      ...doubtful,
    ],
  });
}

/** Whether a command tool's head names another `-axi` program, such as the browser's. */
function isOthersHead(under: string | undefined): boolean {
  const program = under?.split(" ")[0];
  return program !== undefined && program.endsWith("-axi") && !appToolCommandSpec(program);
}

export function isAppTool(rawName: string): boolean {
  if (!rawName || BUILTIN_TOOLS.has(rawName)) return false;
  if (rawName.startsWith("mcp__") && !rawName.startsWith(APP_TOOL_PREFIX)) return false;
  return true;
}

export function isExcludedRefusal(text: string): boolean {
  return NON_APP_REFUSAL_PATTERNS.some((pattern) => pattern.test(text));
}

function textOfContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content) {
    if (
      block &&
      typeof block === "object" &&
      (block as { type?: unknown }).type === "text" &&
      typeof (block as { text?: unknown }).text === "string"
    ) {
      parts.push((block as { text: string }).text);
    }
  }
  return parts.join("\n");
}

function isoTimestampOf(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) {
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? null : new Date(ms).toISOString();
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  return null;
}

/**
 * Extracts a task id from a session path like `.../<taskId>/sessions/<file>.jsonl`,
 * falling back to the file's parent directory name.
 */
export function taskIdFromSessionPath(filePath: string): string {
  const parent = dirname(filePath);
  if (basename(parent) === "sessions") {
    return basename(dirname(parent)) || "unknown";
  }
  return basename(parent) || "unknown";
}

/**
 * Parses one session file's JSONL lines (Claude or Pi format) and returns every
 * refused app-tool call with its retry and read-before-retry outcome, a call
 * through one of the app's commands included.
 */
export function scanSessionText(
  text: string,
  meta: { task: string; file: string; sinceMs?: number; untilMs?: number },
): RefusalEvent[] {
  const calls: ParsedCall[] = [];
  // A typed call is one entry; a line is one entry per app command it runs, or one for the line.
  const byId = new Map<string, AnsweredBy>();
  const byJob = new Map<string, LineAnswer>();
  const kept: KeptAnswers = { parked: new Map(), lastAnswered: new Map() };
  let answered = 0;

  /**
   * Records a call's answer: a typed call takes its error flag, and a line of app commands takes
   * the refusals its output holds, since a shell's exit status speaks for the whole line and Pi's
   * shell marks no failed command as an error. A Pi shell's receipt holds what the line printed
   * before it became a job, and the job's exit wake places the line again from its whole output.
   */
  const answerCall = (made: AnsweredBy | undefined, isError: boolean, response: string): void => {
    if (!made) return;
    if (!made.line) {
      for (const call of made.calls) {
        call.isError = isError;
        call.response = response;
      }
      return;
    }
    answered += 1;
    const line = Object.assign(made, { answered });
    const receipt = JOB_RECEIPT.exec(response);
    if (receipt?.[1]) {
      line.soFar = receipt[2] ?? "";
      byJob.set(receipt[1], line);
    }
    placeCommandRefusals(
      line,
      receipt ? (line.soFar ?? "") : response,
      receipt ? undefined : exitStatusOf(response),
      kept,
    );
    for (const command of made.line.commands) {
      if (!command.help) kept.lastAnswered.set(command.command, answered);
    }
  };

  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== "object") continue;
    const entry = parsed as { type?: unknown; timestamp?: unknown; message?: unknown };
    if (typeof entry.type === "string" && CLIENT_OWN_RECORDS.has(entry.type)) continue;
    const message = entry.message;
    if (!message || typeof message !== "object") continue;
    const msg = message as {
      role?: unknown;
      content?: unknown;
      toolCallId?: unknown;
      isError?: unknown;
      timestamp?: unknown;
    };
    const role = msg.role;
    const ts = isoTimestampOf(entry.timestamp ?? msg.timestamp);

    if (role === "assistant" && Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (!block || typeof block !== "object") continue;
        const item = block as {
          type?: unknown;
          id?: unknown;
          name?: unknown;
          input?: unknown;
          arguments?: unknown;
        };
        if (item.type !== "tool_use" && item.type !== "toolCall") continue;
        if (typeof item.name !== "string" || typeof item.id !== "string") continue;
        const tool = shortToolName(item.name);
        const input = (item.type === "tool_use" ? item.input : item.arguments) as
          | { command?: unknown }
          | undefined;
        const commandLine =
          COMMAND_CARRIERS.has(tool) && typeof input?.command === "string" ? input.command : "";
        const onLine = commandLine ? appCommandsOfLine(commandLine) : undefined;
        const commands = onLine?.commands ?? [];
        const made: ParsedCall[] =
          commands.length > 0
            ? commands.map((command) => ({
                tool: command.read ? `${command.command} help` : command.tool,
                via: "command",
                app: !command.read,
                read: command.read,
                lookup: command.read || LOOKUP_TOOLS.has(command.tool),
                timestamp: ts,
                isError: false,
                response: "",
                on: command,
              }))
            : [
                {
                  tool,
                  via: "tool",
                  app: isAppTool(item.name),
                  read: false,
                  lookup: LOOKUP_TOOLS.has(tool),
                  timestamp: ts,
                  isError: false,
                  response: "",
                },
              ];
        calls.push(...made);
        byId.set(item.id, {
          calls: made,
          ...(onLine && commands.length > 0 ? { line: onLine } : {}),
        });
      }
      continue;
    }

    if (role === "user" && Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (!block || typeof block !== "object") continue;
        const item = block as {
          type?: unknown;
          tool_use_id?: unknown;
          is_error?: unknown;
          content?: unknown;
        };
        if (item.type !== "tool_result" || typeof item.tool_use_id !== "string") continue;
        answerCall(byId.get(item.tool_use_id), Boolean(item.is_error), textOfContent(item.content));
      }
    } else if (role === "toolResult" && typeof msg.toolCallId === "string") {
      answerCall(byId.get(msg.toolCallId), Boolean(msg.isError), textOfContent(msg.content));
    }
    if (role === "user") {
      for (const exit of jobExitsOf(textOfContent(msg.content))) {
        const job = byJob.get(exit.jobId);
        if (!job) continue;
        byJob.delete(exit.jobId);
        for (const step of [...(job.undo ?? [])].reverse()) step();
        placeCommandRefusals(job, jobOutput(job.soFar ?? "", exit.tail), exit.exit, kept);
      }
    }
  }

  const events: RefusalEvent[] = [];
  const inWindow = (timestamp: string | null): boolean => {
    if (timestamp === null) return true;
    const callMs = Date.parse(timestamp);
    if (meta.sinceMs !== undefined && callMs < meta.sinceMs) return false;
    if (meta.untilMs !== undefined && callMs > meta.untilMs) return false;
    return true;
  };
  for (let i = 0; i < calls.length; i += 1) {
    const call = calls[i];
    if (!call || !inWindow(call.timestamp)) continue;
    for (const refusal of call.unplaced ?? []) {
      events.push({
        task: meta.task,
        file: meta.file,
        tool: refusal.tool,
        via: "command",
        timestamp: call.timestamp,
        response: refusal.response,
        retried: false,
        refusedAgain: false,
        readBeforeRetry: false,
        between: [],
      });
    }
    if (!call.isError || !call.app) continue;

    let nextIndex = -1;
    const limit = Math.min(calls.length, i + RETRY_LOOKAHEAD);
    for (let j = i + 1; j < limit; j += 1) {
      const later = calls[j];
      if (later && !later.read && later.tool === call.tool) {
        nextIndex = j;
        break;
      }
    }

    const nextCall = nextIndex >= 0 ? calls[nextIndex] : undefined;
    const betweenCalls = nextIndex >= 0 ? calls.slice(i + 1, nextIndex) : [];

    events.push({
      task: meta.task,
      file: meta.file,
      tool: call.tool,
      via: call.via,
      timestamp: call.timestamp,
      response: call.response,
      retried: nextCall !== undefined,
      refusedAgain: nextCall !== undefined && nextCall.isError,
      readBeforeRetry: betweenCalls.some((item) => item.lookup),
      between: betweenCalls.map((item) => item.tool),
    });
  }

  return events;
}

/**
 * A field path a refusal names, such as `story.risk.evidence.why` or `parts[0].short_title`, up to
 * its last name: one limit holds for each field ending in that name, such as a risk reason's 100
 * characters for every risk dimension.
 */
const FIELD_PATH = /(?<![\w./-])(?:[A-Za-z_]\w*(?:\[[^\]\s]*\])*\.)+(?=[A-Za-z_])/g;

/**
 * Normalizes a refusal's text into a grouping key so calls that hit the same
 * refusal with different ids, numbers, quoted values or fields count together.
 * A refusal naming several fields over one limit repeats a sentence once the
 * fields are gone, so a sentence an earlier one ends with is dropped.
 */
export function normalizeRefusal(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed) && parsed.length > 0 && typeof parsed[0] === "object") {
        const signatures = new Set<string>();
        for (const item of parsed) {
          if (!item || typeof item !== "object") continue;
          const issue = item as { code?: unknown; path?: unknown };
          const code = typeof issue.code === "string" ? issue.code : "issue";
          const path = Array.isArray(issue.path)
            ? issue.path.map((seg) => (typeof seg === "number" ? "N" : String(seg))).join(".")
            : "";
          signatures.add(`${code}:${path}`);
        }
        if (signatures.size > 0) {
          return `zod: ${[...signatures].sort().join("; ")}`;
        }
      }
    } catch {
      // Fall through to text normalization for truncated JSON.
    }
  }

  const firstLine = trimmed.split(/\r?\n/).find((line) => line.trim()) ?? trimmed;
  const sentences = firstLine
    .replace(/"[^"]{0,200}"/g, '"<val>"')
    .replace(/\bINF-\d+\b/g, "<task>")
    .replace(/\bcard-[a-z0-9-]+\b/gi, "<card>")
    .replace(/\b[0-9a-f]{7,64}\b/g, "<sha>")
    .replace(FIELD_PATH, "<field>.")
    .replace(/\b\d+\b/g, "<n>")
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=\.) /);
  const kept = sentences.filter(
    (sentence, index) => !sentences.slice(0, index).some((earlier) => earlier.endsWith(sentence)),
  );
  return kept.join(" ").slice(0, 140);
}

/**
 * Aggregates refusal events into ranked refusal groups, excluding non-app
 * transport/client errors from the ranking while counting them separately.
 */
export function summarizeRefusals(
  events: readonly RefusalEvent[],
  options: {
    since?: string | null;
    until?: string | null;
    filesScanned?: number;
    top?: number;
  } = {},
): RefusalReport {
  const topLimit = options.top ?? DEFAULT_TOP;
  let excludedNonAppRefusals = 0;
  let appRefusals = 0;
  let commandRefusals = 0;
  let retried = 0;
  let refusedAgain = 0;
  let readBeforeRetry = 0;
  const tasksAll = new Set<string>();

  type Acc = {
    tool: string;
    refusal: string;
    sample: string;
    refusals: number;
    tasks: Set<string>;
    retried: number;
    refusedAgain: number;
    readBeforeRetry: number;
  };
  const groups = new Map<string, Acc>();

  for (const event of events) {
    if (isExcludedRefusal(event.response)) {
      excludedNonAppRefusals += 1;
      continue;
    }
    appRefusals += 1;
    if (event.via === "command") commandRefusals += 1;
    tasksAll.add(event.task);
    if (event.retried) retried += 1;
    if (event.refusedAgain) refusedAgain += 1;
    if (event.readBeforeRetry) readBeforeRetry += 1;

    const refusal = normalizeRefusal(event.response);
    const key = `${event.tool}\0${refusal}`;
    let acc = groups.get(key);
    if (!acc) {
      const sample = event.response.replace(/\s+/g, " ").trim().slice(0, 240);
      acc = {
        tool: event.tool,
        refusal,
        sample,
        refusals: 0,
        tasks: new Set(),
        retried: 0,
        refusedAgain: 0,
        readBeforeRetry: 0,
      };
      groups.set(key, acc);
    }
    acc.refusals += 1;
    acc.tasks.add(event.task);
    if (event.retried) acc.retried += 1;
    if (event.refusedAgain) acc.refusedAgain += 1;
    if (event.readBeforeRetry) acc.readBeforeRetry += 1;
  }

  const ranked: RefusalGroup[] = [...groups.values()]
    .map((acc) => ({
      tool: acc.tool,
      refusal: acc.refusal,
      sample: acc.sample,
      refusals: acc.refusals,
      tasks: acc.tasks.size,
      retried: acc.retried,
      refusedAgain: acc.refusedAgain,
      readBeforeRetry: acc.readBeforeRetry,
      estimatedExtraCalls: acc.refusals + acc.readBeforeRetry,
    }))
    .sort(
      (a, b) =>
        b.estimatedExtraCalls - a.estimatedExtraCalls ||
        b.refusedAgain - a.refusedAgain ||
        b.refusals - a.refusals ||
        b.tasks - a.tasks ||
        a.tool.localeCompare(b.tool) ||
        a.refusal.localeCompare(b.refusal),
    )
    .slice(0, topLimit);

  return {
    since: options.since ?? null,
    until: options.until ?? null,
    filesScanned: options.filesScanned ?? 0,
    totalRefusals: events.length,
    excludedNonAppRefusals,
    appRefusals,
    commandRefusals,
    tasksAffected: tasksAll.size,
    retried,
    refusedAgain,
    readBeforeRetry,
    top: ranked,
  };
}

/**
 * Collects `.jsonl` session files from task roots (`<root>/<taskId>/sessions/*.jsonl`),
 * a `sessions/` directory, or a folder holding `.jsonl` files directly, without
 * descending into unrelated task folders (`temp/`, `evidence/`, `staged/`, `antigravity/`).
 */
export function discoverSessionFiles(roots: readonly string[], sinceMs?: number): string[] {
  const files: string[] = [];
  const collectDirectJsonl = (dir: string): void => {
    if (!existsSync(dir)) return;
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
      const full = join(dir, entry.name);
      if (sinceMs !== undefined) {
        try {
          if (statSync(full).mtimeMs < sinceMs) continue;
        } catch {
          continue;
        }
      }
      files.push(full);
    }
  };

  for (const root of roots) {
    if (!existsSync(root)) continue;
    let entries: Dirent[];
    try {
      entries = readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = join(root, entry.name);
      if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        if (sinceMs !== undefined) {
          try {
            if (statSync(full).mtimeMs < sinceMs) continue;
          } catch {
            continue;
          }
        }
        files.push(full);
      } else if (entry.isDirectory()) {
        if (entry.name === "sessions") {
          collectDirectJsonl(full);
        } else {
          collectDirectJsonl(join(full, "sessions"));
        }
      }
    }
  }
  return files.sort();
}

export function defaultSessionRoots(userDataDir = defaultUserDataDir()): string[] {
  return [join(userDataDir, "crewmates"), join(userDataDir, "work", "tasks")];
}

export function scanSessionDirectories(
  roots: readonly string[],
  options: { sinceMs?: number; untilMs?: number; top?: number } = {},
): RefusalReport {
  const files = discoverSessionFiles(roots, options.sinceMs);
  const events: RefusalEvent[] = [];
  for (const file of files) {
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const task = taskIdFromSessionPath(file);
    events.push(
      ...scanSessionText(text, {
        task,
        file,
        sinceMs: options.sinceMs,
        untilMs: options.untilMs,
      }),
    );
  }
  return summarizeRefusals(events, {
    since: options.sinceMs !== undefined ? new Date(options.sinceMs).toISOString() : null,
    until: options.untilMs !== undefined ? new Date(options.untilMs).toISOString() : null,
    filesScanned: files.length,
    top: options.top,
  });
}

function pct(part: number, whole: number): string {
  if (whole === 0) return "0%";
  return `${Math.round((100 * part) / whole)}%`;
}

export function formatReport(report: RefusalReport): string {
  const lines: string[] = [];
  const windowLabel =
    report.since && report.until
      ? `${report.since} to ${report.until}`
      : report.since
        ? `since ${report.since}`
        : report.until
          ? `until ${report.until}`
          : "all time";
  lines.push(`Refusal counts (${windowLabel})`);
  lines.push(
    `Sessions scanned: ${report.filesScanned} | App refusals: ${report.appRefusals} across ${report.tasksAffected} tasks (through app commands: ${report.commandRefusals}; excluded non-app: ${report.excludedNonAppRefusals})`,
  );
  lines.push(
    `Retried: ${report.retried} (${pct(report.retried, report.appRefusals)}) | Refused again: ${report.refusedAgain} (${pct(report.refusedAgain, report.appRefusals)}) | Read before retry: ${report.readBeforeRetry} (${pct(report.readBeforeRetry, report.appRefusals)})`,
  );
  if (report.top.length === 0) {
    lines.push("No refused app-tool calls found in this window.");
    return lines.join("\n");
  }
  lines.push("");
  lines.push(`Top ${report.top.length} costliest refusals:`);
  report.top.forEach((group, index) => {
    lines.push(
      `${index + 1}. [${group.tool}] cost=${group.estimatedExtraCalls} refusals=${group.refusals} tasks=${group.tasks} refusedAgain=${group.refusedAgain} (${pct(group.refusedAgain, group.refusals)}) readBeforeRetry=${group.readBeforeRetry} (${pct(group.readBeforeRetry, group.refusals)})`,
    );
    lines.push(`   ${group.refusal}`);
  });
  return lines.join("\n");
}

function parseArgs(argv: readonly string[]): {
  dirs: string[];
  userData?: string;
  sinceMs?: number;
  untilMs?: number;
  top: number;
  json: boolean;
  help: boolean;
} {
  const dirs: string[] = [];
  let userData: string | undefined;
  let sinceArg: string | undefined;
  let untilArg: string | undefined;
  let days = DEFAULT_DAYS;
  let all = false;
  let top = DEFAULT_TOP;
  let json = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--all") {
      all = true;
    } else if (arg === "--dir" && argv[i + 1]) {
      dirs.push(resolve(argv[++i] ?? ""));
    } else if (arg === "--user-data" && argv[i + 1]) {
      userData = resolve(argv[++i] ?? "");
    } else if (arg === "--since" && argv[i + 1]) {
      sinceArg = argv[++i];
    } else if (arg === "--until" && argv[i + 1]) {
      untilArg = argv[++i];
    } else if (arg === "--days" && argv[i + 1]) {
      const parsed = Number(argv[++i]);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new Error(`--days must be a positive number; got "${argv[i]}"`);
      }
      days = parsed;
    } else if (arg === "--top" && argv[i + 1]) {
      const parsed = Number(argv[++i]);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new Error(`--top must be a positive integer; got "${argv[i]}"`);
      }
      top = parsed;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  let sinceMs: number | undefined;
  if (!all) {
    if (sinceArg !== undefined) {
      sinceMs = Date.parse(sinceArg);
      if (Number.isNaN(sinceMs)) {
        throw new Error(`--since must be a valid ISO date or timestamp; got "${sinceArg}"`);
      }
    } else {
      sinceMs = Date.now() - days * 24 * 60 * 60 * 1000;
    }
  }

  let untilMs: number | undefined;
  if (untilArg !== undefined) {
    untilMs = Date.parse(untilArg);
    if (Number.isNaN(untilMs)) {
      throw new Error(`--until must be a valid ISO date or timestamp; got "${untilArg}"`);
    }
  }

  return { dirs, userData, sinceMs, untilMs, top, json, help };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.help) {
    console.log(
      [
        "Usage: node scripts/refusal-counts.ts [options]",
        "  --since <ISO>       Count refusals on or after this timestamp (default: 7 days ago)",
        "  --until <ISO>       Count refusals on or before this timestamp",
        "  --days <n>          Look back this many days when --since is omitted (default: 7)",
        "  --all               Scan all timestamps with no cutoff",
        "  --top <n>           Number of costliest refusals to list (default: 10)",
        "  --dir <path>        Session root directory to scan (repeatable)",
        "  --user-data <path>  Infinitary userData directory (scans crewmates/ and work/tasks/)",
        "  --json              Print the report as JSON",
      ].join("\n"),
    );
  } else {
    const roots = parsed.dirs.length > 0 ? parsed.dirs : defaultSessionRoots(parsed.userData);
    const report = scanSessionDirectories(roots, {
      sinceMs: parsed.sinceMs,
      untilMs: parsed.untilMs,
      top: parsed.top,
    });
    console.log(parsed.json ? JSON.stringify(report, null, 2) : formatReport(report));
  }
}
