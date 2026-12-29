import { APP_COMMAND_TOOL_NAME } from "../../../src/core/axi/names";
import type { Scenario } from "../mockProvider";

/**
 * A Claude crewmate that reports through its shell (docs/axi-commands.md, "Served as commands"): a
 * commission whose title carries this phrase calls `infinitary-task-axi report` in the Claude
 * client's own shell, then ends its turn once the call's answer comes back.
 */
export const CLAUDE_COMMANDS_MARKER = "through its shell commands";
export const CLAUDE_COMMAND_SUMMARY = "Counted the keel bolts: twelve, all tight.";

export const claudeCrewCommands: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream, hasToolResults, anthropicMessages }) => {
    if (isFirstmate || !wantsStream || !anthropicMessages) return undefined;
    if (!body.includes(CLAUDE_COMMANDS_MARKER)) return undefined;
    if (hasToolResults) return { text: "done" };
    return {
      calls: [
        {
          name: "bash",
          args: {
            command: `infinitary-task-axi report --text '${CLAUDE_COMMAND_SUMMARY}' --summary '${CLAUDE_COMMAND_SUMMARY}'`,
          },
        },
      ],
    };
  };

/**
 * A Claude crewmate whose computer has no task channel (docs/axi-commands.md, "With no task
 * channel"): a commission whose title carries this phrase calls `infinitary-task-axi report`
 * through the app's command tool, then ends its turn once the call's answer comes back.
 */
export const CLAUDE_COMMAND_TOOL_MARKER = "through its command tool";
export const CLAUDE_COMMAND_TOOL_SUMMARY = "Counted the rudder pins: eight, all sound.";

export const claudeCrewCommandTool: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream, hasToolResults, anthropicMessages }) => {
    if (isFirstmate || !wantsStream || !anthropicMessages) return undefined;
    if (!body.includes(CLAUDE_COMMAND_TOOL_MARKER)) return undefined;
    if (hasToolResults) return { text: "done" };
    return {
      calls: [
        {
          name: APP_COMMAND_TOOL_NAME,
          args: {
            command: `infinitary-task-axi report --text '${CLAUDE_COMMAND_TOOL_SUMMARY}' --summary '${CLAUDE_COMMAND_TOOL_SUMMARY}'`,
          },
        },
      ],
    };
  };
