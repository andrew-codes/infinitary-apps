import { browserShellMessages } from "../browserScript";
import type { Scenario } from "../mockProvider";
import { providerMessages } from "../providerRequest";

/**
 * A Pi crewmate that reads a review window through its shell (docs/axi-commands.md, "Reading a
 * review window"): a commission whose title carries this phrase reads the last day's tasks and
 * the captain's conversation in a `bash` call each, then reports once both answers come back.
 */
export const REVIEW_WINDOW_MARKER = "through the review window reads";
// No apostrophe: the report command quotes it in single quotes for the shell.
export const REVIEW_WINDOW_SUMMARY = "Read the tasks and conversation of the last day.";
/**
 * One command a call: where the first outlasts the shell's limit, the app hands its answer to the
 * next command instead of running that one.
 */
export const REVIEW_WINDOW_READS = [
  "infinitary-task-axi tasks --since 1",
  "infinitary-task-axi conversation --since 1",
] as const;

export const crewReviewWindow: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream, anthropicMessages }) => {
    if (isFirstmate || !wantsStream || anthropicMessages) return undefined;
    if (!body.includes(REVIEW_WINDOW_MARKER)) return undefined;
    const shell = browserShellMessages(providerMessages(body));
    if (shell.pending) return { text: "The command is still running." };
    const last = shell.readings.findLast((message) => message.role === "tool")?.text ?? "";
    // The bare command brings a kept answer; the next read in its place would not run.
    if (/^running: |^code: BUSY$/m.test(last))
      return { calls: [{ name: "bash", args: { command: "infinitary-task-axi" } }] };
    const read = REVIEW_WINDOW_READS.find((command) => !body.includes(command));
    if (read) return { calls: [{ name: "bash", args: { command: read } }] };
    if (!body.includes(`--summary '${REVIEW_WINDOW_SUMMARY}'`))
      return {
        calls: [
          {
            name: "bash",
            args: {
              command: `infinitary-task-axi report --text '${REVIEW_WINDOW_SUMMARY}' --summary '${REVIEW_WINDOW_SUMMARY}'`,
            },
          },
        ],
      };
    return { text: "done" };
  };
