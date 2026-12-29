import type { AppToolGrant } from "../../src/core/axi/appToolCalls.ts";
import { appCommandForTool, isBridgedAppTool } from "../../src/core/axi/appToolRegistry.ts";
import {
  appTool,
  type BridgedAppToolName,
  DISTINCTIVE_BRIDGED_APP_TOOLS,
  inSeatCommands,
} from "../../src/core/axi/appToolWords.ts";
import { CREW_COMMAND_TOOL, heldCommandTool } from "../../src/core/axi/crewCommandTool.ts";
import { APP_COMMAND_TOOL_NAME } from "../../src/core/axi/names.ts";
import { SEAT_COMMAND_TOOL_NAME, seatCommandsNote } from "../../src/core/axi/seatCommands.ts";
import { SEAT_COMMAND_TABLE, seatCommandWords } from "../../src/core/axi/seatRegistry.ts";
import { appCommandsNote } from "../../src/core/axi/servedAppCommands.ts";
import type { BoundTool } from "../../src/core/session/tools.ts";
import { commandShell, ownShell, SHELL_STAND_IN, seatShell } from "./commandShell.ts";
import { ShellFiles } from "./shellFiles.ts";

type SeatRole = "firstmate" | "builder";

/**
 * Why a prepared seat does not reach the app's tools as commands, or undefined when it does
 * (docs/account-evaluation.md, "The app's tools as commands"): a builder has the shell stand-in, or
 * else its own shell's task commands (`own`), and no bridged app tool; a first mate its command
 * tool alone; and a fenced reader its command tool and no bridged app tool. Neither a reader nor a
 * first mate gets the stand-in. A module that adds a tool after its seat is served is refused here
 * rather than run as a seat no app serves.
 */
export function commandsMismatch(
  role: SeatRole,
  tools: readonly { name: string }[],
  fenced = false,
  own = false,
): string | undefined {
  const shell = tools.some((tool) => tool.name === SHELL_STAND_IN);
  const bridged = tools.filter((tool) => isBridgedAppTool(tool.name)).map((tool) => tool.name);
  const seat = fenced ? "fenced reader" : role === "firstmate" ? "first mate" : "builder";
  if ((role === "firstmate" || fenced) && shell)
    return `A ${seat} seat was served the shell stand-in`;
  if (fenced) {
    if (bridged.length > 0)
      return `A fenced reader seat was still served ${bridged.join(", ")} as tools`;
    return tools.some((tool) => tool.name === APP_COMMAND_TOOL_NAME)
      ? undefined
      : "A fenced reader seat was not served its command tool";
  }
  if (role === "firstmate") {
    const typed = tools
      .filter((tool) => tool.name !== SEAT_COMMAND_TOOL_NAME)
      .map((tool) => tool.name);
    return typed.length > 0
      ? `A first mate seat was still served ${typed.join(", ")} as tools`
      : undefined;
  }
  if (shell && own) return "A builder seat was served the shell stand-in beside its own shell";
  if (!shell && !own) return "A builder seat was not served the shell stand-in";
  return bridged.length > 0
    ? `A builder seat was still served ${bridged.join(", ")} as tools`
    : undefined;
}

/**
 * Each distinctive bridged tool name (`note_progress`, never `report`, which prose uses too) in
 * `text` named as its command, as the app names it to a crewmate. Text the app already rendered
 * names no tool, so it passes unchanged.
 */
export function inCommandWords(text: string): string {
  let out = text;
  for (const name of DISTINCTIVE_BRIDGED_APP_TOOLS)
    out = out.replace(
      new RegExp(`(?<![A-Za-z0-9_-])(?:mcp__infinitary__)?${name}(?![A-Za-z0-9_])`, "g"),
      appTool(name as BridgedAppToolName),
    );
  return out;
}

/**
 * A fixture's `text` with its `fixture` words on having no shell replaced by `served`, since every
 * builder is handed a shell that runs the task commands. Throws when `text` no longer holds
 * `fixture`, so a reworded fixture cannot keep telling a seat it has no shell.
 */
export function withTaskShell(text: string, fixture: string, served: string): string {
  if (!text.includes(fixture)) throw new Error(`The fixture no longer says: ${fixture}`);
  return text.replace(fixture, served);
}

/** What `servedAsCommands` reads and rewrites of a prepared case host. */
type CaseSeat = {
  spec: {
    tools: readonly BoundTool[];
    instructions: { base: string };
    builtins?: string;
    binding?: { backend: string };
  };
  prompt: string;
  fenced?: boolean;
  /**
   * The home view the app granted a crewmate's shell, and the commands note its production prompt
   * carries, which gives way to the note for the tools the case serves.
   */
  commands?:
    | { home?: AppToolGrant["appHome"] | undefined; note?: string | undefined }
    | undefined;
  /** A real folder the module's own tools read card body files from, which keeps the shell's too. */
  cardBodiesDir?: string | undefined;
  /** The files the seat's shell stand-in keeps. */
  files?: ShellFiles | undefined;
  /** The task commands the seat's own shell runs (`ownShell`). */
  ownShell?: BoundTool | undefined;
};

/** The commands a seat's tools belong to, with the verbs it holds of each. */
function heldVerbs(role: SeatRole, host: CaseSeat): Map<string, string[]> {
  const verbs = new Map<string, string[]>();
  for (const tool of host.spec.tools) {
    const owner =
      role === "firstmate"
        ? appCommandForTool(tool.name, SEAT_COMMAND_TABLE)
        : isBridgedAppTool(tool.name)
          ? appCommandForTool(tool.name)
          : undefined;
    if (owner) verbs.set(owner.command, [...(verbs.get(owner.command) ?? []), owner.verb]);
  }
  return verbs;
}

/**
 * The help reads a seat's first use of its commands may take: one per command its tools belong to.
 * INF-9584's approved plan counts one extra request at a command's first use as the form's own
 * cost, so a case's request allowance carries them.
 */
export function firstUseReads(role: SeatRole, host: CaseSeat): number {
  return heldVerbs(role, host).size;
}

/**
 * The bytes of every help a seat's commands print: each command's own (`<command> --help`) and each
 * verb's it holds (`<command> <verb> --help`), read through the seat's served shell. The runner
 * serves help reads whole, so each request's tool-result allowance carries these bytes on top of
 * its module's (docs/account-evaluation.md, "The app's tools as commands").
 */
export async function commandHelpBytes(
  role: SeatRole,
  host: CaseSeat,
  served: CaseSeat,
): Promise<number> {
  const seat = role === "firstmate";
  const shell = served.spec.tools.find(
    (tool) =>
      tool.name ===
      (seat ? SEAT_COMMAND_TOOL_NAME : host.fenced ? APP_COMMAND_TOOL_NAME : SHELL_STAND_IN),
  );
  const own = served.ownShell;
  const read = own
    ? (line: string) => {
        const [command, ...argv] = line.split(" ");
        return own.run({ command, argv, cwd: "" });
      }
    : shell
      ? (line: string) => shell.run({ command: line })
      : undefined;
  if (!read) return 0;
  // The first mate's prompt names a verb's whole help for a field's whole rule, so its allowance
  // carries the whole help.
  const whole = seat ? " --full" : "";
  let bytes = 0;
  for (const [command, held] of heldVerbs(role, host))
    for (const line of [
      `${command} --help`,
      ...held.map((verb) => `${command} ${verb} --help${whole}`),
    ])
      bytes += Buffer.byteLength((await read(line)).text);
  return bytes;
}

/**
 * `base` with the note the production prompt carries, for every command the app gave the seat, in
 * the words of `note`, for the ones this case serves. A module that bound no shared tool has no
 * note to replace, so it gains one. `reword` names the module's own words' tools as commands.
 */
function withNote(
  base: string,
  old: string | undefined,
  note: string,
  reword: (text: string) => string,
): string {
  return old && base.includes(old)
    ? base.split(old).map(reword).join(note)
    : `${reword(base)}\n\n${note}`;
}

/**
 * A first mate seat as the app serves it (docs/axi-commands.md, "The first mate's commands"): its
 * one command tool over the tools the case holds, after its module wrapped them, the app's prompt
 * listing exactly those, and the module's own words naming them as commands.
 */
function firstmateServed<H extends CaseSeat>(host: H): H {
  const held = host.spec.tools.filter((tool) => seatCommandWords(tool.name) !== undefined);
  const { base } = host.spec.instructions;
  const old = host.commands?.note;
  if (!old || !base.includes(old))
    throw new Error("The first mate's case host does not serve the app's own prompt");
  const served = (host.spec.instructions as { served?: { text: string; sha: string } }).served;
  const instructions = {
    ...host.spec.instructions,
    base: withNote(base, old, seatCommandsNote(held), inSeatCommands),
    ...(served ? { served: { ...served, text: inSeatCommands(served.text) } } : {}),
  };
  return {
    ...host,
    spec: { ...host.spec, instructions, tools: [seatShell(held)] },
    prompt: inSeatCommands(host.prompt),
  };
}

/**
 * A fenced reader seat as the app serves it (docs/axi-commands.md, "With no task channel"): one
 * command tool over the bridged tools the case holds, after its module wrapped them, reading no
 * file and showing no home view, the commands note for that tool, and the module's own words naming
 * them as commands.
 */
function readerServed<H extends CaseSeat>(host: H): H {
  const held = host.spec.tools.filter((tool) => isBridgedAppTool(tool.name));
  if (held.length === 0) return host;
  const kept = host.spec.tools.filter((tool) => !isBridgedAppTool(tool.name));
  const tool = heldCommandTool({ tools: held, files: false, shell: false }, "");
  const name = host.spec.binding?.backend === "claude" ? CREW_COMMAND_TOOL : APP_COMMAND_TOOL_NAME;
  const note = appCommandsNote(held, { kind: "tool", name, files: false }) ?? "";
  const instructions = {
    ...host.spec.instructions,
    base: withNote(host.spec.instructions.base, host.commands?.note, note, inCommandWords),
  } as H["spec"]["instructions"];
  return {
    ...host,
    spec: { ...host.spec, instructions, tools: [...kept, tool] },
    prompt: inCommandWords(host.prompt),
  };
}

/**
 * A seat as the app serves it, after its module added and wrapped its own tools. Every bridged tool
 * a builder holds, the shared host's and the module's alike, moves into the shell stand-in, the
 * commands note names exactly those, and the module's own words name them as commands. A builder
 * whose client brings its own shell gains no stand-in: its bridged tools move into `ownShell`
 * instead, which the runner answers its shell's task commands with (`openCaseChannel`). The
 * stand-in keeps the files the seat writes, which the seat carries so the runner reads a card
 * call's body file from them.
 * A first mate is served its own commands (`firstmateServed`), and a fenced reader its command tool
 * (`readerServed`).
 */
export function servedAsCommands<H extends CaseSeat>(
  role: SeatRole,
  host: H,
): H & Pick<CaseSeat, "ownShell"> {
  if (host.fenced) return readerServed(host);
  if (role === "firstmate") return firstmateServed(host);
  const held = host.spec.tools.filter((tool) => isBridgedAppTool(tool.name));
  if (held.length === 0) return host;
  const kept = host.spec.tools.filter((tool) => !isBridgedAppTool(tool.name));
  const grant = {
    appTools: held,
    ...(host.commands?.home ? { appHome: host.commands.home } : {}),
  };
  const instructions = Object.fromEntries(
    Object.entries(host.spec.instructions as Record<string, unknown>).map(([key, value]) => [
      key,
      typeof value === "string" && key !== "base" ? inCommandWords(value) : value,
    ]),
  ) as H["spec"]["instructions"];
  instructions.base = withNote(
    instructions.base,
    host.commands?.note,
    appCommandsNote(held) ?? "",
    inCommandWords,
  );
  const prompt = inCommandWords(host.prompt);
  if (host.spec.builtins === "coding")
    return {
      ...host,
      spec: { ...host.spec, instructions, tools: kept },
      prompt,
      ownShell: ownShell(grant),
    };
  const files = new ShellFiles(host.cardBodiesDir);
  const shell = commandShell(grant, {
    files,
    claude: host.spec.binding?.backend === "claude",
  });
  return {
    ...host,
    spec: { ...host.spec, instructions, tools: [...kept, shell] },
    prompt,
    files,
  };
}
