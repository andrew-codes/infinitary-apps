import { appCommandForTool } from "@core/axi/appToolRegistry";
import { APP_COMMAND_TOOL_NAME } from "@core/axi/names";
import { SEAT_COMMAND_TOOL_NAME } from "@core/axi/seatCommands";
import { seatCommandWords } from "@core/axi/seatRegistry";
import type { ClaudeCodingBuiltinCall } from "@core/claude/claudeTaskTools";
import type { buildFirstmateTools } from "@core/orchestrator/firstmateTools";
import type { CREWMATE_TOOLS } from "@core/pi/crewmateTaskTools";
import type { PiCodingBuiltinCall } from "@core/pi/session";
import type { ToolCallOf } from "@core/session/tools";
import type { ActionName, ActionValue } from "@shared/actions";

/**
 * A tool call a stand-in model scripts, typed against the live tool set:
 * the Firstmate's tools as `buildFirstmateTools` builds them, every crewmate
 * tool in `CREWMATE_TOOLS`, and the coding builtins of Pi and of the
 * Claude client. Each call's
 * arguments are the static type of that tool's own parameter schema, and
 * an `app_change` value is the one its action-catalog line accepts. A
 * script that names a retired tool, argument or action fails `pnpm
 * typecheck` in the PR checks instead of only the Mac e2e run.
 */
export type ScriptedCall =
  | FirstmateCall
  | SeatCommandCall
  | CrewmateCall
  | PiCodingBuiltinCall
  | ClaudeCodingBuiltinCall;

type FirstmateTool = ReturnType<typeof buildFirstmateTools>[number];
type CrewmateBoundTool = NonNullable<ReturnType<(typeof CREWMATE_TOOLS)[number]["bind"]>>;

/** app_change's value is an open object on the wire; the catalog line types it per action. */
type AppChangeCall = {
  [A in ActionName]: {
    name: "app_change";
    args: { action: A; value: ActionValue<A>; evidence: string; on_words?: boolean };
  };
}[ActionName];

export type FirstmateCall =
  | Exclude<ToolCallOf<FirstmateTool>, { name: "app_change" }>
  | AppChangeCall;
/** A line of commands as a first mate served commands writes it (docs/axi-commands.md). */
export type SeatCommandCall = {
  name: typeof SEAT_COMMAND_TOOL_NAME;
  args: { command: string };
};
export type CrewmateCall = ToolCallOf<CrewmateBoundTool>;

export type ScriptedArgs<N extends ScriptedCall["name"]> = Extract<
  ScriptedCall,
  { name: N }
>["args"];

/** A crewmate's emit_card arguments: each scripted merge card is a crewmate's. */
export type CrewmateCardArgs = Extract<CrewmateCall, { name: "emit_card" }>["args"];

export type ScriptedCardAction = NonNullable<CrewmateCardArgs["actions"]>[number];

/**
 * The line that runs a scripted app tool as its command (docs/axi-commands.md),
 * its arguments whole as `--input`: the one translation of a stand-in model's
 * script. Undefined for a tool that is no command.
 */
export function appCommandLine(
  call: { name: string; args: unknown },
  isFirstmate: boolean,
): string | undefined {
  const entry = isFirstmate ? undefined : appCommandForTool(call.name);
  const words = isFirstmate
    ? seatCommandWords(call.name)
    : entry && `${entry.command} ${entry.verb}`;
  return words && `${words} --input '${JSON.stringify(call.args).replaceAll("'", "'\\''")}'`;
}

/**
 * A scripted call as a seat offered `offered` makes it: whole while the seat
 * still holds the tool, else as the tool's command, through the shell a
 * builder holds or the first mate's command tool.
 */
export function servedCall(
  call: { name: string; args: Record<string, unknown> },
  offered: readonly string[],
): { name: string; args: Record<string, unknown> } {
  if (offered.some((name) => name.endsWith(call.name))) return call;
  const shell = offered.find((name) => /(?:^|__)bash$/i.test(name));
  const tool = shell ?? offered.find((name) => name.endsWith(APP_COMMAND_TOOL_NAME));
  const command = appCommandLine(call, shell === undefined);
  if (!tool || !command) throw new Error(`No command of this seat runs ${call.name}`);
  return { name: tool, args: { command } };
}

/**
 * A scripted call as a crewmate makes it: an app tool's through its command
 * tool, or through its shell where `offered` holds no command tool.
 */
export function throughCommandTool(
  call: { name: string; args: Record<string, unknown> },
  offered: readonly string[] = [],
): {
  name: string;
  args: Record<string, unknown>;
} {
  const command = appCommandLine(call, false);
  if (!command) return call;
  const tool = offered.some((name) => name.endsWith(APP_COMMAND_TOOL_NAME))
    ? undefined
    : offered.find((name) => /^bash$/i.test(name));
  return { name: tool ?? APP_COMMAND_TOOL_NAME, args: { command } };
}

/** A Firstmate call in Ollama's native wire shape, for a local-model stand-in. */
export function nativeCall(id: string, call: FirstmateCall) {
  const command = appCommandLine(call, true);
  if (!command) throw new Error(`The first mate runs ${call.name} through no command`);
  return { id, function: { name: SEAT_COMMAND_TOOL_NAME, arguments: { command } } };
}
