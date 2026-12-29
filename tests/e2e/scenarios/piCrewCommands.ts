import type { Scenario } from "../mockProvider";

/**
 * A Pi crewmate that reports through its shell (docs/axi-commands.md, "Served as commands"): a
 * commission whose title carries this phrase calls `infinitary-task-axi report` in Pi's own
 * `bash` tool, then ends its turn once the call's answer comes back.
 */
export const PI_COMMANDS_MARKER = "through its Pi shell commands";
export const PI_COMMAND_SUMMARY = "Counted the hatch hinges: six, all greased.";

export const piCrewCommands: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream, hasToolResults, anthropicMessages }) => {
    if (isFirstmate || !wantsStream || anthropicMessages) return undefined;
    if (!body.includes(PI_COMMANDS_MARKER)) return undefined;
    if (hasToolResults) return { text: "done" };
    return {
      calls: [
        {
          name: "bash",
          args: {
            command: `infinitary-task-axi report --text '${PI_COMMAND_SUMMARY}' --summary '${PI_COMMAND_SUMMARY}'`,
          },
        },
      ],
    };
  };
