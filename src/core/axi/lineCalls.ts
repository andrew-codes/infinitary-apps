import { bridgedToolFromShellCommand } from "./appToolRegistry.ts";
import { NotPlainCommand, type PlainCommand, shellCommands } from "./commandLine.ts";

/** An app tool a command line ran, with the fields its flags gave as written. */
export type LineCall = { tool: string; args: Record<string, unknown> };

/**
 * The app tools a command line ran, in order, and whether it ran anything
 * else (docs/axi-commands.md); `toolOf` names the tool a command and its verb
 * run, a crewmate's unless the caller reads another seat's. None for a line a plain reading
 * cannot follow, such as one with a pipe. The tool's schema is not read, so a
 * number or switch given as a flag stays text; fields that name a file
 * instead of holding their words count the command among the others.
 */
export function lineCalls(
  line: string,
  toolOf = (words: string) => bridgedToolFromShellCommand(words)?.tool,
): { calls: LineCall[]; others: boolean } {
  let commands: PlainCommand[];
  try {
    commands = shellCommands(line);
  } catch (error) {
    if (error instanceof NotPlainCommand) return { calls: [], others: true };
    throw error;
  }
  const calls = commands.flatMap(({ words: [command = "", verb = "", ...flags] }) => {
    const tool = toolOf(`${command} ${verb}`);
    const args = tool && !flags.includes("--help") ? fieldsOf(flags) : undefined;
    return tool && args ? [{ tool, args }] : [];
  });
  return { calls, others: calls.length < commands.length };
}

/** The fields `flags` give; undefined when some JSON does not parse, as when it names a file. */
function fieldsOf(flags: readonly string[]): Record<string, unknown> | undefined {
  const fields: Record<string, unknown> = {};
  for (let at = 0; at < flags.length; at++) {
    const word = flags[at] ?? "";
    if (!word.startsWith("--")) continue;
    const equals = word.indexOf("=");
    const flag = word.slice(2, equals < 0 ? undefined : equals);
    const next = flags[at + 1];
    const value =
      equals >= 0
        ? word.slice(equals + 1)
        : next !== undefined && !next.startsWith("--")
          ? flags[++at]
          : undefined;
    if (flag !== "input" && !flag.endsWith("-json")) {
      fields[flag.replaceAll("-", "_")] = value ?? true;
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(value ?? "");
    } catch {
      return undefined;
    }
    if (flag !== "input") fields[flag.slice(0, -"-json".length).replaceAll("-", "_")] = parsed;
    else if (parsed && typeof parsed === "object") Object.assign(fields, parsed);
  }
  return fields;
}
