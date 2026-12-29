import { Type } from "typebox";
import { answerAppToolOp, type AppToolGrant } from "../../src/core/axi/appToolCalls.ts";
import { appToolAxi, type AppToolConnection, type JsonSchema } from "../../src/core/axi/appToolCommands.ts";
import { appToolCommandSpec } from "../../src/core/axi/appToolRegistry.ts";
import { runTaskAxiCli } from "../../src/core/axi/cli.ts";
import type { BoundTool, ToolOutput } from "../../src/core/session/tools.ts";
import { NotPlainCommand, type PlainCommand, shellCommands } from "../../src/core/axi/commandLine.ts";
import {
  SeatCommandRefusal,
  type SeatCommandStep,
  seatServing,
} from "../../src/core/axi/seatCommands.ts";
import { bridgedCommandOf } from "./commandCalls.ts";
import { ShellFiles } from "./shellFiles.ts";

/**
 * The shell stand-in (docs/account-evaluation.md, "The app's tools as commands"): an evaluated seat
 * has no shell of its own, so it is served this one tool, which runs only the bridged
 * task commands its grant holds, several on a line joined by `;` or `&&` as a shell runs them,
 * through the real bridge - the command's own parser
 * and help (`appToolAxi`), the launcher's answer path (`runTaskAxiCli`) and the channel's dispatch
 * to the granted tool (`answerAppToolOp`). Only the HTTP hop between the shell
 * and the app is left out. `mkdir` and `cat` keep
 * files in the folders the seat's messages name (`ShellFiles`), where real sessions write card
 * bodies.
 */

export const SHELL_STAND_IN = "bash";

/** What one stand-in call was, on its answer's `details.shell`, for the runner and the scorers. */
export type ShellCall = {
  exitCode: number;
  /**
   * A bridged verb ran (`call`), a command's help or home view was read, `cat` or `mkdir` ran on the
   * shell's files (`file`), or nothing could run.
   */
  kind: "call" | "help" | "home" | "file" | "malformed" | "refused-line";
  command?: string;
  verb?: string;
  /** The app tool the verb reached, with the parameters it was handed. */
  tool?: string;
  params?: Record<string, unknown>;
  /** A line of several commands: each command it ran, in order. */
  steps?: ShellCall[];
};

/** A call that reached its tool: what the tool answered, or the refusal it threw. */
export type ReachedTool = { tool: string; params: Record<string, unknown>; output?: ToolOutput; refusal?: string };

// i18n-exempt: served to the evaluated crew in English
const DESCRIPTION =
  "Run a command line in this task's shell. In this evaluation the shell runs only the task commands your instructions name, several on one line joined by ; or && as a shell runs them: it has no pipes, variables or other programs. Its only files are those you write in the folders your messages name, with mkdir -p and cat > FILE <<'EOF' ... EOF; cat FILE prints one back. Pass other long text inline in quotes, or as \"$(cat <<'EOF' ... EOF)\".";

/** The stand-in's input on a seat whose own client brings no shell tool to copy. */
const PLAIN_INPUT = Type.Object({
  command: Type.String({ description: "The command line to run" }),
  timeout: Type.Optional(Type.Number({ description: "Timeout in seconds" })),
});

/**
 * The input of the Bash tool Claude's own client serves a crewmate (2.1.346), in its words, so a
 * stand-in call costs what a real one does: crew sessions fill in `description` on every call. The
 * stand-in reads `command` alone.
 */
const CLAUDE_BASH_INPUT = Type.Object({
  command: Type.String({ description: "The command to execute" }),
  timeout: Type.Optional(
    Type.Number({
      description: "Optional timeout in milliseconds (max 259200000 for a foreground command)",
    }),
  ),
  description: Type.Optional(
    Type.String({
      description: `Clear, concise description of what this command does in active voice. Never use words like "complex" or "risk" in the description - just describe what it does.

Say what the command does in plain words: do not echo the command's text, its flags, or file paths - the user reads this description, often without seeing the command.

For simple commands (git, npm, standard CLI tools), keep it brief (5-10 words):
- ls → "List files in current directory"
- git status → "Show working tree status"
- npm install → "Install package dependencies"

For commands that are harder to parse at a glance (piped commands, obscure flags, etc.), add enough context to clarify what it does:
- find . -name "*.tmp" -exec rm {} \\; → "Find and delete all .tmp files recursively"
- git reset --hard origin/main → "Discard all local changes and match remote main"
- curl -s url | jq '.data[]' → "Fetch JSON from URL and extract data array elements"`,
    }),
  ),
  run_in_background: Type.Optional(
    Type.Boolean({
      description:
        "Set to true to run this command in the background. With it, `timeout` limits how long the command may run in the background before it is stopped (default 1800000 ms, max 259200000 ms). If a command needs longer, split it or first tell the user, who can raise the max with BASH_MAX_TIMEOUT_MS.",
    }),
  ),
  dangerouslyDisableSandbox: Type.Optional(
    Type.Boolean({
      description:
        "Set this to true to dangerously override sandbox mode and run commands without sandboxing.",
    }),
  ),
});

type ShellGrant = AppToolGrant & { appTools: readonly BoundTool[] };

/**
 * The stand-in for a seat whose `tools` are the session's granted bridged app tools, its files kept
 * in `files`, its input Claude's own Bash input on a seat Claude's client runs.
 */
export function commandShell(
  grant: ShellGrant,
  { files = new ShellFiles(), claude = false }: { files?: ShellFiles; claude?: boolean } = {},
): BoundTool {
  return {
    name: SHELL_STAND_IN,
    label: SHELL_STAND_IN,
    description: DESCRIPTION,
    parameters: claude ? CLAUDE_BASH_INPUT : PLAIN_INPUT,
    run: async (raw) => runLine(grant, files, String((raw as { command?: unknown }).command ?? "")),
  };
}

async function runLine(grant: ShellGrant, files: ShellFiles, line: string): Promise<ToolOutput> {
  let commands: PlainCommand[];
  try {
    commands = shellCommands(line, { files: true });
    // Only a file command reads a here-document or redirects: the line is refused before any of it runs.
    if (commands.some(({ words, files: given }) => given && words[0] !== "cat" && words[0] !== "mkdir"))
      throw new NotPlainCommand("a shell operator or expansion");
  } catch (error) {
    if (!(error instanceof NotPlainCommand)) throw error;
    return answer(
      `This shell runs only task commands, several on one line joined by ; or &&, and cat and mkdir on your files; this line has ${error.message}.`,
      { exitCode: 2, kind: "refused-line" },
      [],
    );
  }
  if (commands.length <= 1) {
    const ran = await runCommand(grant, files, commands[0] ?? { words: [] });
    return answer(ran.stdout, ran.shell, ran.reached ? [ran.reached] : []);
  }
  // As a shell runs a list: each command in order, one after `&&` only when the status so far is 0,
  // and the line's status is the last command run's.
  const steps: ShellCall[] = [];
  const printed: string[] = [];
  const reached: ReachedTool[] = [];
  let status = 0;
  for (const command of commands) {
    if (command.after === "&&" && status !== 0) continue;
    const ran = await runCommand(grant, files, command);
    steps.push(ran.shell);
    if (ran.stdout || ran.shell.kind !== "file") printed.push(ran.stdout.replace(/\n$/, ""));
    if (ran.reached) reached.push(ran.reached);
    status = ran.shell.exitCode;
  }
  return answer(printed.join("\n"), { exitCode: status, kind: lineKind(steps), steps }, reached);
}

/**
 * What a line of several commands was, for the runner and the ledger: a call when any command
 * reached a tool, a help read when every one read help, a home view when every one read help or a
 * home view, otherwise the first command that failed before reaching a tool, and a file command when
 * none failed. A `mkdir` beside other commands says nothing of what the line was for, so a help read
 * after one is still a help read.
 */
function lineKind(all: readonly ShellCall[]): ShellCall["kind"] {
  const others = all.filter((step) => !(step.kind === "file" && step.command === "mkdir"));
  const steps = others.length ? others : all;
  if (steps.some((step) => step.kind === "call")) return "call";
  if (steps.every((step) => step.kind === "help")) return "help";
  if (steps.every((step) => step.kind === "help" || step.kind === "home")) return "home";
  return steps.find((step) => step.kind === "malformed" || step.kind === "refused-line")?.kind ?? "file";
}

/**
 * One plain command of a line: what it printed, its record, and the tool it reached. Without
 * `files` the command is a seat's own shell's (`ownShell`): it reads the files it names from the
 * real disk at `cwd`, as the app's command process does.
 */
async function runCommand(
  grant: ShellGrant,
  files: ShellFiles | undefined,
  { words, files: given }: PlainCommand,
  cwd = "",
): Promise<{ stdout: string; shell: ShellCall; reached?: ReachedTool }> {
  const onFiles = files?.run(words, given ?? {});
  if (onFiles)
    return {
      stdout: onFiles.stdout,
      shell: {
        exitCode: onFiles.exitCode,
        kind: onFiles.exitCode === 0 ? "file" : "refused-line",
        command: words[0]!,
      },
    };
  const named = bridgedCommandOf(words);
  const def = named ? appToolCommandSpec(named.command) : undefined;
  const held = def ? grant.appTools.filter((tool) => def.verbs.some((entry) => entry.tool === tool.name)) : [];
  if (!named || held.length === 0)
    return { stdout: `${words[0] ?? ""}: command not found`, shell: { exitCode: 127, kind: "refused-line" } };
  let reached: ReachedTool | undefined;
  const tools = held.map((tool) => ({
    ...tool,
    run: async (sent: unknown, signal?: AbortSignal) => {
      const params = files
        ? files.withCardBody(tool.name, sent as Record<string, unknown>)
        : (sent as Record<string, unknown>);
      reached = { tool: tool.name, params };
      try {
        reached.output = await tool.run(params, signal);
        return reached.output;
      } catch (error) {
        reached.refusal = error instanceof Error ? error.message : String(error);
        throw error;
      }
    },
  }));
  const connection: AppToolConnection = {
    call: async (_command, op, input) => ({
      kind: "answer",
      answer: await answerAppToolOp({ ...grant, appTools: tools }, named.command, op, input),
    }),
  };
  const cli = appToolAxi(
    named.command,
    held.map((tool) => ({
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters as unknown as JsonSchema,
    })),
    "evaluation",
    async () => connection,
    cwd,
  );
  const verbTool = def!.verbs.find((entry) => entry.verb === named.verb)?.tool;
  const fields = held.find((tool) => tool.name === verbTool)?.parameters as
    | { properties?: Record<string, { type?: unknown }> }
    | undefined;
  const argv = files ? files.inline(words.slice(1), fields?.properties ?? {}) : words.slice(1);
  const { stdout, exitCode } = await runCli(cli, argv);
  const help = argv.includes("--help") || argv.includes("-h");
  const verb = named.verb && Object.hasOwn(cli.commands, named.verb) ? named.verb : undefined;
  const kind: ShellCall["kind"] = help
    ? "help"
    : argv.length === 0
      ? "home"
      : reached
        ? "call"
        : "malformed";
  return {
    stdout,
    shell: {
      exitCode,
      kind,
      command: named.command,
      ...(verb ? { verb } : {}),
      ...(reached ? { tool: reached.tool, params: reached.params } : {}),
    },
    ...(reached ? { reached } : {}),
  };
}

/**
 * One bridged task command, run as the stand-in runs it, for a seat whose own shell also runs
 * other programs (the intake list seat's, scripts/evals/intakeScripts.ts): what it printed, its
 * exit code, and whether it reached its tool, which a help view or a refused flag does not. That
 * seat's shell keeps its own files on disk, so the command reads none of the stand-in's: its file
 * store starts empty and names no file.
 */
export async function runTaskCommand(
  grant: ShellGrant,
  words: string[],
): Promise<{ stdout: string; exitCode: number; reached: boolean }> {
  const ran = await runCommand(grant, new ShellFiles(), { words });
  return { stdout: ran.stdout, exitCode: ran.shell.exitCode, reached: ran.reached !== undefined };
}

/** The name a seat's own shell's task commands are recorded under (`ownShell`). */
export const OWN_SHELL = "own_shell";

/** One task command a seat's own shell ran: its launcher's name, its words and its folder. */
const OWN_INPUT = Type.Object({
  command: Type.String(),
  argv: Type.Array(Type.String()),
  cwd: Type.String(),
});

/**
 * The task commands of a seat whose client brings its own shell (Antigravity's coding tools):
 * never served to the model, it answers each command that shell's launchers send
 * the case's own channel (`openCaseChannel`), one command a call, through the stand-in's bridge, its
 * files read from the real disk at the command's folder. A command the grant does not hold is
 * refused as the app's channel refuses it.
 */
export function ownShell(grant: ShellGrant): BoundTool {
  return {
    name: OWN_SHELL,
    label: OWN_SHELL,
    description: "One task command a seat's own shell ran",
    parameters: OWN_INPUT,
    run: async (raw) => {
      const { command, argv, cwd } = raw as { command: string; argv: string[]; cwd: string };
      const named = bridgedCommandOf([command]);
      const def = named ? appToolCommandSpec(named.command) : undefined;
      const held = def && grant.appTools.some((tool) => def.verbs.some((entry) => entry.tool === tool.name));
      if (!held)
        return {
          text: `error: This task has no ${command} command: it runs only where its task has that tool.\ncode: NO_TOOL\n`,
          details: { shell: { exitCode: 1, kind: "refused-line", command } satisfies ShellCall },
        };
      const ran = await runCommand(grant, undefined, { words: [command, ...argv] }, cwd);
      return {
        text: ran.stdout,
        details: { shell: ran.shell, ...(ran.reached ? { reached: [ran.reached] } : {}) },
      };
    },
  };
}

function answer(text: string, shell: ShellCall, reached: ReachedTool[]): ToolOutput {
  return {
    text: shell.exitCode === 0 ? text : `${text}\nCommand exited with code ${shell.exitCode}`,
    details: { shell, ...(reached.length ? { reached } : {}) },
  };
}

/** A refusal of the first mate's command tool with what its line did, which the runner reads before handing it on. */
export class RecordedRefusal extends Error {
  constructor(
    message: string,
    readonly details: { shell: ShellCall; reached: ReachedTool[] },
  ) {
    super(message);
  }
}

/**
 * The first mate's own command tool over its typed `tools`, as the app serves it, each answer
 * recorded as the shell stand-in records a crewmate's, so one runner and one scorer read both.
 */
export function seatShell(tools: readonly BoundTool[]): BoundTool {
  return {
    ...(seatServing(tools, undefined).tools[0] as BoundTool),
    run: async (raw, signal) => {
      const reached: ReachedTool[] = [];
      const recorded = tools.map(
        (tool): BoundTool => ({
          ...tool,
          run: async (params, inner) => {
            const call: ReachedTool = { tool: tool.name, params: params as Record<string, unknown> };
            reached.push(call);
            try {
              call.output = await tool.run(params, inner);
              return call.output;
            } catch (error) {
              call.refusal = error instanceof Error ? error.message : String(error);
              throw error;
            }
          },
        }),
      );
      const command = seatServing(recorded, undefined).tools[0] as BoundTool;
      try {
        const output = await command.run(raw, signal);
        const steps = output.details?.commands as SeatCommandStep[];
        return { ...output, details: { ...output.details, shell: seatCall(steps), reached } };
      } catch (error) {
        if (!(error instanceof SeatCommandRefusal)) throw error;
        throw new RecordedRefusal(error.message, { shell: seatCall(error.steps), reached });
      }
    },
  };
}

/** What one line of the first mate's commands was, in the stand-in's own terms. */
function seatCall(steps: readonly SeatCommandStep[]): ShellCall {
  const calls = steps.map(
    ({ kind, command, verb, tool, params, refused }): ShellCall => ({
      exitCode: kind === "malformed" || refused ? 1 : 0,
      kind,
      command,
      ...(verb ? { verb } : {}),
      ...(tool ? { tool } : {}),
      ...(params ? { params } : {}),
    }),
  );
  if (calls.length === 0) return { exitCode: 2, kind: "refused-line" };
  if (calls.length === 1) return calls[0]!;
  return { exitCode: calls.at(-1)!.exitCode, kind: lineKind(calls), steps: calls };
}

/** The run of the command before this one; the next waits for it (see `runCli`). */
let running: Promise<unknown> = Promise.resolve();

/**
 * The launcher's own run of one command, its words and exit code captured: axi-sdk-js writes
 * `process.exitCode`, which is put back so the evaluation's own process keeps its own. That code
 * is the whole process's, so commands run one at a time: a runtime that runs a message's calls
 * side by side would otherwise read one command's exit code on another's answer.
 */
function runCli(cli: ReturnType<typeof appToolAxi>, argv: string[]): Promise<{ stdout: string; exitCode: number }> {
  const run = running.then(() => runOne(cli, argv));
  running = run.catch(() => undefined);
  return run;
}

async function runOne(
  cli: ReturnType<typeof appToolAxi>,
  argv: string[],
): Promise<{ stdout: string; exitCode: number }> {
  const saved = process.exitCode;
  process.exitCode = 0;
  let stdout = "";
  try {
    await runTaskAxiCli(cli, argv, {
      write: (chunk) => {
        stdout += chunk;
      },
    });
    return { stdout, exitCode: Number(process.exitCode ?? 0) };
  } finally {
    process.exitCode = saved;
  }
}

/** A stand-in call's record, when `output` answered one. */
export function shellCallOf(output: ToolOutput | undefined): ShellCall | undefined {
  return output?.details?.shell as ShellCall | undefined;
}

/** The tools a stand-in call reached, in order, and what each answered. */
export function reachedToolsOf(output: ToolOutput | undefined): ReachedTool[] {
  return (output?.details?.reached as ReachedTool[] | undefined) ?? [];
}
