import { validateToolArgs } from "../session/toolArgs";
import type { BoundTool } from "../session/tools";
import type { AppToolAnswer, AppToolOpInput } from "./appToolCommands";
import {
  type AppToolTable,
  appCommandForTool,
  appToolCommandSpec,
  CREW_COMMAND_TABLE,
} from "./appToolRegistry";

/** What a task's grant holds for its bridged app-tool commands (docs/axi-commands.md). */
export type AppToolGrant = {
  appTools?: readonly BoundTool[];
  appHome?: (command: string) => Record<string, unknown> | Promise<Record<string, unknown>>;
};

/**
 * One bridged app-tool operation, dispatched to the session's bound
 * `BoundTool.run` so every refusal stays with its owner. The task channel
 * answers every bridged command with it, and the evaluations' shell stand-in
 * (scripts/evals/commandShell.ts) and the first mate's command tool
 * (seatCommands.ts) answer through it too, so all run the same checks. `signal`
 * is a command tool's own call: once its client gives up, the tool withdraws
 * what it asked, as a typed call's does.
 */
export async function answerAppToolOp(
  grant: AppToolGrant,
  commandName: string,
  op: string,
  input: unknown,
  table: AppToolTable = CREW_COMMAND_TABLE,
  signal?: AbortSignal,
): Promise<AppToolAnswer> {
  const def = appToolCommandSpec(commandName, table);
  const bound = grant.appTools;
  if (!def || !bound || bound.length === 0) {
    // i18n-exempt: served to the crew in English
    return { text: `This task has no ${commandName} command.`, refused: "refused" };
  }
  if (op === "app.home") {
    const boundNames = new Set(bound.map((t) => t.name));
    const verbs = def.verbs.filter((entry) => boundNames.has(entry.tool)).map((e) => e.verb);
    const extra = grant.appHome ? await grant.appHome(commandName) : {};
    return {
      data: {
        command: commandName,
        verbs,
        ...extra,
      },
    };
  }
  if (op !== "app.call") {
    // i18n-exempt: served to the crew in English
    return { text: "That is not an app-tool operation.", refused: "invalid" };
  }
  const { tool: toolName, params } = (input ?? {}) as AppToolOpInput["app.call"];
  const owner = typeof toolName === "string" ? appCommandForTool(toolName, table) : undefined;
  if (!owner || owner.command !== commandName) {
    return {
      // i18n-exempt: served to the crew in English
      text: `${toolName || "That tool"} does not belong to ${commandName}.`,
      refused: "invalid",
    };
  }
  const target = bound.find((t) => t.name === toolName);
  if (!target) {
    return {
      // i18n-exempt: served to the crew in English
      text: `This task does not have ${commandName} ${owner.verb}.`,
      refused: "refused",
    };
  }
  const checked = validateToolArgs(target, params ?? {});
  if (!checked.ok) {
    return { text: checked.message, refused: "invalid" };
  }
  try {
    const output = await target.run(checked.data, signal);
    return { text: output.text };
  } catch (error) {
    return {
      text: error instanceof Error ? error.message : String(error),
      refused: "refused",
    };
  }
}
