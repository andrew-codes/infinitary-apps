import { readFile } from "node:fs/promises";
import { request } from "node:http";
import { STOPS_COMMAND } from "@shared/leftoverPrograms";
import { LOAD_COMMAND } from "@shared/loadCommand";
import { Type } from "typebox";
import { BROWSER_COMMAND } from "../browser/commandWords";
import { SECRET_BRING_FLAGS, SECRETS_COMMAND } from "../secrets/commandWords";
import { serveAnswerFiles } from "../session/answerFiles";
import type { InsideFiles, SessionSpec, TaskShell } from "../session/session";
import { type BoundTool, boundTool, type ToolOutput } from "../session/tools";
import { CLAUDE_SEAT_TOOL_PREFIX } from "../storage/sessionReader";
import { type AppToolGrant, answerAppToolOp } from "./appToolCalls";
import { appToolAxi } from "./appToolCommands";
import {
  APP_TOOL_COMMANDS,
  type AppToolTable,
  appToolCommandSpec,
  appToolTable,
  type BridgedAppToolName,
  CREW_COMMAND_TABLE,
  TASK_AXI_COMMAND,
} from "./appToolRegistry";
import { appTool } from "./appToolWords";
import { answerTaskAxiLine, parseAxiArguments, quoteArgument } from "./cli";
import { NotPlainCommand, type PlainCommand, shellCommands } from "./commandLine";
import {
  APP_COMMAND_TOOL_NAME,
  AXI_ADDRESS_ENV,
  AXI_KEY_ENV,
  ownTaskCommand,
  TASK_COMMAND_NAME,
  taskCommandShown,
} from "./names";

/**
 * A crewmate's command tool, which takes the lines a shell takes and runs
 * each of the app's commands on them from the app's own process: one set of
 * commands, the same tables, help, checks and answers, for a seat whose
 * shell cannot carry them. It answers one of two ways.
 *
 * Over the task channel, for a Claude crewmate under a Claude Code policy
 * that requires every command to run in the client's sandbox with no way out
 * (docs/axi-commands.md, "Under a sandbox policy"). That sandbox refuses the
 * launcher's call to the task channel on 127.0.0.1, so the tool sends each
 * command to the same channel, as the launcher would. It starts no program,
 * and takes no command that would have the app start one outside the
 * client's sandbox: a stop, a protected secret run, a bring that runs its
 * source, a page's start or a program's script, nor the load wrapper's run or
 * its requests about its program's process group.
 *
 * Over the typed tools the session holds, for a seat with no channel
 * (docs/axi-commands.md, "With no task channel"): an unsafe data reader,
 * which has no shell, and a crewmate whose computer opened no task channel.
 * Each command's verb runs the held tool it names, through the same command
 * code as the channel's command process and the same dispatch to the tool
 * (`answerAppToolOp`), so the tool reaches exactly the tools the seat would
 * be served typed, and a reader's reads no file. Under the same sandbox policy
 * it refuses a program as the channel's does, as `sandboxedCrewSpec` serves it.
 */

/** How the tool is named to a Claude crewmate's model. */
export const CREW_COMMAND_TOOL = `${CLAUDE_SEAT_TOOL_PREFIX}${APP_COMMAND_TOOL_NAME}`;

// i18n-exempt: served to a crewmate's model in English
const SANDBOXED =
  "A Claude Code policy on this computer requires every command to run in its sandbox";

// i18n-exempt: served to a crewmate's model in English
export const CREW_COMMAND_LINE = `${SANDBOXED}, which cannot reach Infinitary: run each line of the app's commands your instructions list through ${CREW_COMMAND_TOOL}, never your shell; it takes the same lines.`;

/** The launcher's own bound on one request (`--max-time 120`). */
const REQUEST_MS = 120_000;

/** The typed tool behind `infinitary-task-axi program`, a start or a change to a program. */
const START_PROGRAM: BridgedAppToolName = "start_program";

/**
 * Why a program may not start or change here, naming the tool or the command
 * in the words the crewmate called it by. A program's script runs in the app's
 * program process, whose realm is no security boundary (docs/programs.md,
 * "The runner"), so it could start any program outside the sandbox.
 */
function programOutsideSandbox(): string {
  // i18n-exempt: served to a crewmate's model in English
  return `${SANDBOXED}, and Infinitary runs a program's script outside it, so ${appTool(START_PROGRAM)} takes nothing here: do its parts in turn yourself.`;
}

/** The load command's run and the requests only its wrapper makes about the run's process group. */
const LOAD_WRAPPER_VERBS = new Set(["run", "claim", "receipt", "peak"]);

/**
 * Whether a bring's `--from` names a file, or a key the task's own page
 * shows, read as its command reads it: the same flags, then JSON. Neither
 * starts a program. Anything else, a source that runs a program
 * or a line its command would refuse, is not.
 */
function bringRunsNothing(argv: readonly string[]): boolean {
  let from: unknown;
  try {
    from = JSON.parse(
      String(parseAxiArguments([...argv], { ...SECRET_BRING_FLAGS }).flags["--from"]),
    );
  } catch {
    return false;
  }
  const source =
    typeof from === "object" && from !== null && Object.hasOwn(from, "source")
      ? (from as { source: unknown }).source
      : undefined;
  return (
    typeof source === "object" &&
    source !== null &&
    !Array.isArray(source) &&
    (Object.hasOwn(source, "file") || Object.hasOwn(source, "page")) &&
    !Object.hasOwn(source, "run")
  );
}

/**
 * Why a command would have the app start a program outside the client's
 * sandbox, which this tool never does (docs/harness-policies.md: never run a
 * refused action another way); undefined for every other command. A command
 * is read by the name the channel runs it under, so Firstmate 3000's `fm-`
 * names are refused alike.
 */
function outsideSandbox(words: readonly string[]): string | undefined {
  const [typed = "", verb] = words;
  const command = ownTaskCommand(typed);
  // The command parser reads flags only before `--`, and `--help` there answers help alone.
  const flags = words.includes("--") ? words.slice(0, words.indexOf("--")) : words;
  // i18n-exempt: served to a crewmate's model in English
  if (command === STOPS_COMMAND)
    return `${SANDBOXED}, and a stop is a command Infinitary would run outside it, so ${STOPS_COMMAND} takes nothing here.`;
  if (startsProgram(words)) return programOutsideSandbox();
  // i18n-exempt: served to a crewmate's model in English
  if (command === LOAD_COMMAND && verb !== undefined && LOAD_WRAPPER_VERBS.has(verb))
    return `${SANDBOXED}, which keeps the ${LOAD_COMMAND} run wrapper from reaching Infinitary, and ${LOAD_COMMAND} ${verb} ${verb === "run" ? "is that wrapper, while this tool starts no program" : "is its own request about its program's process group"}, so nothing was sent: run the program in your shell without the wrapper.`;
  // i18n-exempt: served to a crewmate's model in English
  if (command === SECRETS_COMMAND && verb === "inject")
    return `${SANDBOXED}, and ${SECRETS_COMMAND} inject would start its program outside it, so nothing was asked.`;
  if (
    command === SECRETS_COMMAND &&
    verb === "bring" &&
    !flags.includes("--help") &&
    !bringRunsNothing(words.slice(2))
  )
    // i18n-exempt: served to a crewmate's model in English
    return `${SANDBOXED}, and Infinitary would start a source's run outside it, so ${SECRETS_COMMAND} bring takes only a --from whose source is {"file":"<absolute path>"} or {"page":"<ref>"} here, and nothing was asked.`;
  // The command parser takes `--start` and `--start=<command>` alike; `-start` is not one of its flags.
  if (command === BROWSER_COMMAND && flags.some((word) => /^--start(?:=|$)/.test(word)))
    // i18n-exempt: served to a crewmate's model in English
    return `${SANDBOXED}, and Infinitary would run a page's --start command outside it, so nothing opened: open the page without --start.`;
  return undefined;
}

/** How one command is answered: over the task channel, or by the tools the session holds. */
type Answerer = (words: readonly string[], signal: AbortSignal | undefined) => Promise<Answer>;

/** One way the tool answers: its answerer, what it refuses first, and what a line's refusal says of the rest. */
type Carrier = {
  answer: Answerer;
  /** Why a command may not run here, checked before any on its line runs. */
  refuses: (words: readonly string[]) => string | undefined;
  /** Where anything else runs, after a refusal's words: the seat's shell, or nowhere. */
  elsewhere: string;
};

/** The line's commands, each checked before any runs; throws when one may not. */
function planLine(carrier: Carrier, line: string): PlainCommand[] {
  let commands: PlainCommand[];
  try {
    commands = shellCommands(line);
  } catch (error) {
    if (!(error instanceof NotPlainCommand)) throw error;
    // i18n-exempt: served to a crewmate's model in English
    throw new Error(
      `This line has ${error.message}, so nothing ran. It takes only the app's commands, joined by ; or &&, with long text in single quotes or as "$(cat <<'EOF' ... EOF)"${carrier.elsewhere}.`,
    );
  }
  // i18n-exempt: served to a crewmate's model in English
  if (commands.length === 0) throw new Error("The line is empty, so nothing ran.");
  for (const { words } of commands) {
    const [program = ""] = words;
    const refused = TASK_COMMAND_NAME.test(program)
      ? carrier.refuses(words)
      : // i18n-exempt: served to a crewmate's model in English
        `${quoteArgument(program)} is not one of the app's commands, which this tool runs by name alone${carrier.elsewhere}.`;
    if (refused) throw new Error(ofTheLine(refused, commands));
  }
  return commands;
}

/** A command's refusal as the line's answer: with several, it says the rest did not run either. */
function ofTheLine(refused: string, commands: readonly PlainCommand[]): string {
  // i18n-exempt: served to a crewmate's model in English
  return commands.length > 1 ? `${refused} Nothing on this line ran.` : refused;
}

/** Whether a command is `infinitary-task-axi program`, read by the name the channel runs it under. */
function startsProgram(words: readonly string[]): boolean {
  return ownTaskCommand(words[0] ?? "") === TASK_AXI_COMMAND && words[1] === "program";
}

/**
 * A line holding `infinitary-task-axi program`, as the channel's tool answers
 * it: its first refusal of an app command, when that comes before any other
 * program on the line. Undefined otherwise, for the tool it guards to answer:
 * a line with no program, a line that is no plain command, and one whose first
 * refusal is of another program, all in its own words, which are the
 * channel's. The other commands the channel's tool refuses are none this seat
 * holds, so on a line with no program they fail as without the policy.
 */
function lineOutsideSandbox(line: string): string | undefined {
  let commands: PlainCommand[];
  try {
    commands = shellCommands(line);
  } catch (error) {
    if (error instanceof NotPlainCommand) return undefined;
    throw error;
  }
  if (!commands.some(({ words }) => startsProgram(words))) return undefined;
  for (const { words } of commands) {
    if (!TASK_COMMAND_NAME.test(words[0] ?? "")) return undefined;
    const refused = outsideSandbox(words);
    if (refused) return ofTheLine(refused, commands);
  }
  return undefined;
}

type Answer = { exitCode: number; stdout: string };

/** The key file's one header line, as the launcher's curl sends it. */
async function keyHeader(file: string): Promise<[string, string]> {
  const line = (await readFile(file, "utf8")).trim();
  const colon = line.indexOf(":");
  return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
}

/**
 * One command, sent as the launcher sends it (resources/axi-bin/infinitary-axi):
 * each word its own form field in order, the working copy as its folder, and
 * no shell's limit, as Claude's shell has none.
 */
async function send(
  shell: TaskShell,
  cwd: string,
  words: readonly string[],
  signal: AbortSignal | undefined,
): Promise<Answer> {
  const [tool = "", ...argv] = words;
  const address = shell.env[AXI_ADDRESS_ENV] ?? "";
  // A revoked grant deletes its key file: the launcher's words for a shell with no channel.
  const keyed = await keyHeader(shell.env[AXI_KEY_ENV] ?? "").catch(() => undefined);
  if (!keyed || !/^127\.0\.0\.1:\d+$/.test(address))
    return {
      exitCode: 1,
      // i18n-exempt: the launcher's own words, served to a model
      stdout: `error: this shell has no channel to an Infinitary task, so ${tool} cannot reach its task\ncode: NO_CHANNEL\nhelp[1]: Run ${tool} in the shell of a task that has it, while Infinitary is open\n`,
    };
  const [header, key] = keyed;
  try {
    const body = new URLSearchParams([
      ["tool", tool],
      ["bin", tool],
      ["cwd", cwd],
      ...argv.map((arg) => ["arg", arg]),
    ]).toString();
    const raw = await new Promise<string>((resolve, reject) => {
      const sent = request(
        `http://${address}/run`,
        {
          method: "POST",
          headers: {
            [header]: key,
            "content-type": "application/x-www-form-urlencoded",
            "content-length": Buffer.byteLength(body),
          },
          signal: AbortSignal.any([AbortSignal.timeout(REQUEST_MS), ...(signal ? [signal] : [])]),
        },
        (response) => {
          const chunks: Buffer[] = [];
          response.on("data", (chunk: Buffer) => chunks.push(chunk));
          response.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
          response.on("error", reject);
        },
      );
      sent.on("error", reject);
      sent.end(body);
    });
    // The launcher reads the answer through `$(...)`, which drops its last line breaks, then
    // prints all but the exit code's line with one line break: its words, to the character.
    const answer = raw.replace(/\n+$/, "");
    const end = answer.indexOf("\n");
    const code = end < 0 ? answer : answer.slice(0, end);
    if (!/^\d{1,2}$/.test(code)) throw new Error(code);
    return { exitCode: Number(code), stdout: end < 0 ? "" : `${answer.slice(end + 1)}\n` };
  } catch (error) {
    if (signal?.aborted) throw error;
    const reason = error instanceof Error ? error.message : String(error);
    // i18n-exempt: the launcher's own words for a channel it could not reach, served to a model
    return {
      exitCode: 1,
      stdout: `error: ${tool} could not reach Infinitary: ${reason}\ncode: NO_CHANNEL\n`,
    };
  }
}

/**
 * The line run as a shell would run it: in order, one after `&&` only when
 * the one before it exited 0, each answer under its command and verb when
 * there are several. A line whose every command failed is an error, as a
 * shell's failed call is.
 */
async function runLine(carrier: Carrier, line: string, signal?: AbortSignal): Promise<ToolOutput> {
  const plan = planLine(carrier, line);
  const answers: { name: string; answer: Answer }[] = [];
  let failed = false;
  for (const { words, after } of plan) {
    if (after === "&&" && failed) continue;
    signal?.throwIfAborted();
    const answer = await carrier.answer(words, signal);
    failed = answer.exitCode !== 0;
    answers.push({ name: taskCommandShown(words.slice(0, 2).join(" ")), answer });
  }
  const text =
    plan.length === 1
      ? (answers[0]?.answer.stdout ?? "")
      : [
          ...answers.map(
            ({ name, answer }) =>
              // i18n-exempt: served to a crewmate's model in English
              `[${name}${answer.exitCode === 0 ? "" : `, exit ${answer.exitCode}`}]\n${answer.stdout}`,
          ),
          // i18n-exempt: served to a crewmate's model in English
          ...(answers.length < plan.length
            ? [`${plan.length - answers.length} did not run: && waits on the one before.`]
            : []),
        ].join("\n");
  if (answers.every(({ answer }) => answer.exitCode !== 0)) throw new Error(text);
  return { text };
}

// i18n-exempt: served to a crewmate's model in English
const IN_YOUR_SHELL = "; run anything else in your shell";

/** The tool, described by what it does and where its commands go. */
function commandTool(carrier: Carrier, where: string, files: string): BoundTool {
  return boundTool({
    name: APP_COMMAND_TOOL_NAME,
    // i18n-exempt: the client's label for its own transcript, never shown in the app
    label: "App command",
    // i18n-exempt: served to a crewmate's model in English
    description: `Run the app's commands your instructions list, infinitary-<tool>-axi lines: one, or several joined by ; or &&.${where} It is no shell: it runs no other program and has no pipes, redirections or variables. Put text in single quotes, and text that holds them in "$(cat <<'EOF' ... EOF)". ${files}`,
    parameters: Type.Object({ command: Type.String() }),
    run: ({ command }, signal) => runLine(carrier, command, signal),
  }) as unknown as BoundTool;
}

/** Why the seat's shell cannot carry the commands, and which of them it may not have run. */
type Apart = { why: string; refuses: Carrier["refuses"] };

const IN_A_SANDBOX: Apart = { why: SANDBOXED, refuses: outsideSandbox };

/** The command tool over the task channel `shell` names; relative paths read from `cwd`. */
export function crewCommandTool(shell: TaskShell, cwd: string, apart = IN_A_SANDBOX): BoundTool {
  return commandTool(
    {
      answer: (words, signal) => send(shell, cwd, words, signal),
      refuses: apart.refuses,
      elsewhere: IN_YOUR_SHELL,
    },
    // i18n-exempt: served to a crewmate's model in English
    ` ${apart.why}, which cannot reach Infinitary, so run them here and never in your shell.`,
    // i18n-exempt: served to a crewmate's model in English
    "A relative file path is read from your working copy.",
  );
}

/** The commands a seat with no task channel holds, and whether it may name files. */
export type HeldCommands = {
  /** The tools its commands run. */
  tools: readonly BoundTool[];
  /**
   * Its command may read a file a flag names, from `cwd`, as the channel's does; an unsafe data
   * reader's never does, since its fence lets it read only through its own reads.
   */
  files: boolean;
  /** The seat has a shell, where anything else runs. */
  shell: boolean;
  /** This task's state a bare command shows, as the channel's grant keeps it (`AppToolGrant`). */
  home?: AppToolGrant["appHome"];
  /**
   * Verbs the seat is refused, by tool, each with words saying why and what
   * passes instead: an unsafe data reader's record reads (`READER_RECORD_REFUSALS`).
   */
  refused?: Readonly<Record<string, string>>;
};

/**
 * An unsafe data reader's refusal of the record's reads (docs/agents-reach.md,
 * "An unsafe data reader"): what it read could carry the task record or the
 * captain's own words out, so it asks the first mate for the facts instead.
 */
// i18n-exempt: served to a crewmate's model in English
export const READER_RECORD_REFUSAL =
  "An unsafe data reader cannot read the task record or the captain's conversation with the first mate, since words anyone can write reach it. Ask the first mate with infinitary-task-axi report --needs-firstmate for each fact you need; your own report, progress and followup still pass.";

/** The reads an unsafe data reader's command tool refuses, by tool. */
export const READER_RECORD_REFUSALS: Readonly<Record<string, string>> = {
  tasks: READER_RECORD_REFUSAL,
  conversation: READER_RECORD_REFUSAL,
};

/** The command tables a held seat reads, with and without file flags. */
const HELD_TABLES: Readonly<Record<"files" | "none", AppToolTable>> = {
  files: CREW_COMMAND_TABLE,
  none: appToolTable(APP_TOOL_COMMANDS, false),
};

/**
 * One command answered by the held tools, as the channel's command process
 * answers it: the command's own code over the held tools' specs, and each
 * call dispatched to its tool. A command the seat holds no verb of answers
 * as one the app does not run, naming those it holds.
 */
function heldAnswer(held: HeldCommands, cwd: string): Answerer {
  const table = HELD_TABLES[held.files ? "files" : "none"];
  const grant: AppToolGrant = {
    appTools: held.tools,
    ...(held.home ? { appHome: held.home } : {}),
  };
  const names = new Set(held.tools.map((tool) => tool.name));
  const commands = table.commands.filter((def) => def.verbs.some(({ tool }) => names.has(tool)));
  return async (words, signal) => {
    const [typed = "", ...argv] = words;
    const def = appToolCommandSpec(typed, table);
    const verb = def?.verbs.find((entry) => entry.verb === argv[0]);
    const refusal = verb ? held.refused?.[verb.tool] : undefined;
    if (refusal)
      // i18n-exempt: served to a crewmate's model in English
      return { exitCode: 1, stdout: `error: ${refusal}\ncode: REFUSED\n` };
    if (!def || !commands.includes(def))
      return {
        exitCode: 1,
        // i18n-exempt: served to a crewmate's model in English
        stdout: `error: ${typed} is not one of this task's commands: ${commands.map(({ command }) => command).join(", ")}\ncode: UNKNOWN_TOOL\n`,
      };
    const specs = held.tools
      .filter((tool) => def.verbs.some((verb) => verb.tool === tool.name))
      .map((tool) => ({
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters as unknown as Record<string, unknown>,
      }));
    const cli = appToolAxi(
      def.command,
      specs,
      "",
      async () => ({
        call: async (_verb, op, input) => ({
          kind: "answer" as const,
          answer: await answerAppToolOp(grant, def.command, op, input, table, signal),
        }),
      }),
      cwd,
      table,
    );
    return answerTaskAxiLine(cli, argv);
  };
}

/**
 * The command tool over `held`, for a seat with no task channel; a file a
 * flag names is read from `cwd` where `held.files` allows it.
 */
export function heldCommandTool(held: HeldCommands, cwd: string): BoundTool {
  return commandTool(
    {
      answer: heldAnswer(held, cwd),
      refuses: () => undefined,
      elsewhere: held.shell ? IN_YOUR_SHELL : "",
    },
    "",
    held.files
      ? // i18n-exempt: served to a crewmate's model in English
        "A relative file path is read from your working copy."
      : // i18n-exempt: served to a crewmate's model in English
        "It reads no file: give every value on the line.",
  );
}

/**
 * A tool the crewmate already holds, as a client whose policy requires its
 * sandbox for every command serves it: the command tool over the tools it
 * holds answers a line holding a program as the channel's tool does, and runs
 * nothing on it; a typed start_program refuses every call; any other tool is
 * as it was.
 */
function servedUnderSandbox(tool: BoundTool): BoundTool {
  // Before the channel's command tool is added below, the only tool by its name
  // a crewmate's spec holds is the one over the tools it holds (`heldCommandTool`).
  if (tool.name === APP_COMMAND_TOOL_NAME)
    return {
      ...tool,
      run: async (params, signal) => {
        const line = (params as { command?: unknown } | undefined)?.command;
        const refused = typeof line === "string" ? lineOutsideSandbox(line) : undefined;
        if (refused) throw new Error(refused);
        return tool.run(params, signal);
      },
    };
  return tool;
}

/**
 * A crewmate's spec as a client whose policy requires its sandbox for every
 * command serves it: its tools, its command tool starting no program (`servedUnderSandbox`),
 * and the command tool, with its instructions saying to run its commands
 * there. A spec whose shell has no task channel has no commands to carry, so
 * it gets no command tool and no line. The command tool's long answers go to
 * the task's temporary folder as its other tools' do (docs/claude-client.md),
 * since it is added after they were served.
 */
export function sandboxedCrewSpec(spec: SessionSpec): SessionSpec {
  if (spec.shell?.enter) throw new Error(SANDBOX_AND_CONTAINER);
  const tools = spec.tools.map(servedUnderSandbox);
  const shell = spec.shell;
  if (!shell?.env[AXI_ADDRESS_ENV] || !shell.env[AXI_KEY_ENV]) return { ...spec, tools };
  const tool = crewCommandTool(shell, spec.cwd);
  return {
    ...spec,
    tools: [...tools, ...(spec.scratch ? serveAnswerFiles([tool], spec.scratch) : [tool])],
    instructions: {
      ...spec.instructions,
      base: `${spec.instructions.base}\n\n${CREW_COMMAND_LINE}`,
    },
  };
}

// i18n-exempt: why a session did not open, said to the first mate
const SANDBOX_AND_CONTAINER = `${SANDBOXED}, and that sandbox cannot start a command in a container. Start this task with another provider's model, or set its project to run in a working copy.`;

// i18n-exempt: served to a crewmate's model in English
const CONTAINED = "Your shell runs in this task's own container";

/**
 * Why a command may not run for a crewmate whose shell is in a container: one
 * that would start a program on the computer, or that is about a run or a job
 * there. A stop and a page's `--start` run inside, so they pass.
 */
function outsideContainer(words: readonly string[]): string | undefined {
  const [typed = "", verb] = words;
  const command = ownTaskCommand(typed);
  const flags = words.includes("--") ? words.slice(0, words.indexOf("--")) : words;
  if (flags.includes("--help")) return undefined;
  // i18n-exempt: served to a crewmate's model in English
  if (startsProgram(words))
    return `${CONTAINED}, and Infinitary runs a program's script on the computer, so nothing started: do its parts in turn yourself.`;
  // i18n-exempt: served to a crewmate's model in English
  if (command === LOAD_COMMAND)
    return `${CONTAINED}, whose processors and memory were counted once when it started, so no command in it waits in line: run the program in your shell without ${LOAD_COMMAND}.`;
  // i18n-exempt: served to a crewmate's model in English
  if (command === STOPS_COMMAND && verb === "keep")
    return `${CONTAINED}, which goes when the task closes with everything running in it, so no job can be kept past the close.`;
  if (command === SECRETS_COMMAND && verb === "bring" && !bringRunsNothing(words.slice(2)))
    // i18n-exempt: served to a crewmate's model in English
    return `${CONTAINED}, and a source's run would start on the computer, so ${SECRETS_COMMAND} bring takes only a --from whose source is {"file":"<absolute path>"} or {"page":"<ref>"} here, and nothing was asked.`;
  return undefined;
}

// i18n-exempt: served to a crewmate's model in English
const SHARED_FILES =
  "your file tools read and write the same working copy and task folders on the computer. A path outside them, a program installed on the computer and its loopback ports are not there.";

// i18n-exempt: served to a crewmate's model in English
const FILES_INSIDE =
  "your working copy and task folders are in it too, at the paths your instructions name: your file tools work there, and an app command finds a file you name there and puts there what it writes. No other file of the computer, no program installed on it and none of its loopback ports are there. The skills your instructions list are on the computer: read them with your file tools, not your shell. A git repository you make inside your working copy is kept only as the commit it is at, so commit work in your own repository or copy it to a task folder.";

/** How a crewmate's shell reads when its commands run in a container (`TaskEnvironments`). */
// i18n-exempt: served to a crewmate's model in English
const containerWords = (runtime: string, files: string) =>
  `${CONTAINED} (${runtime}, Linux), and ${files} Install what you need inside; it goes when the task closes, and may go when the computer restarts. The shell cannot reach Infinitary: run each line of the app's commands your instructions list through your ${APP_COMMAND_TOOL_NAME} tool, never your shell; it takes the same lines. A page you serve on the container's 127.0.0.1 opens in this task's browser at that address. Git reaches the project's code host with no sign-in inside. Nothing here waits in the line of heavy runs. A protected run with a secret starts inside too: name its program, folder and files by their paths there.`;

/**
 * A crewmate's spec with its commands in a container: every command enters
 * through `enter`, and the app's commands ride the command tool, over the
 * task channel whose address and key stay on the computer. A spec with no
 * channel already holds its commands as a tool, which runs none outside.
 */
export function containedCrewSpec(
  spec: SessionSpec,
  environment: { enter: string; runtime: string; inside?: InsideFiles },
): SessionSpec {
  const { shell } = spec;
  const channel = shell?.env[AXI_ADDRESS_ENV] && shell.env[AXI_KEY_ENV] ? shell : undefined;
  const tool =
    channel && crewCommandTool(channel, spec.cwd, { why: CONTAINED, refuses: outsideContainer });
  const added = !tool ? [] : spec.scratch ? serveAnswerFiles([tool], spec.scratch) : [tool];
  return {
    ...spec,
    // A program's script runs in the app's own process, on the computer.
    tools: [...spec.tools.filter((one) => one.name !== START_PROGRAM), ...added],
    shell: {
      env: {},
      path: [],
      ...shell,
      enter: environment.enter,
      ...(environment.inside ? { inside: environment.inside } : {}),
    },
    instructions: {
      ...spec.instructions,
      base: `${spec.instructions.base}\n\n${containerWords(environment.runtime, environment.inside ? FILES_INSIDE : SHARED_FILES)}`,
    },
  };
}
