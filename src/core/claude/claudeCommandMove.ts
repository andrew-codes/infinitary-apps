import type { Query } from "@anthropic-ai/claude-agent-sdk";
import type { RunningCall } from "../session/session";

/**
 * How long the client may take to move a command. A computer that runs work
 * answers a task's orders one after another, so a longer wait would hold the
 * wake and a Stop behind it; under the home's own five seconds, so it hears.
 */
const MOVE_ANSWER_MS = 3_000;

/** The client's own shells: PowerShell stands in for Bash on a Windows computer without Git Bash. */
// i18n-exempt: the client's tool names.
const SHELL_TOOLS: ReadonlySet<string> = new Set(["Bash", "PowerShell"]);

/** Asks the client to move each running shell command to its background; true once it moved one. */
export async function moveShellCommands(
  query: Query,
  running: readonly RunningCall[],
  note: (line: string) => void,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), MOVE_ANSWER_MS);
  });
  const moved = await Promise.all(
    running
      .filter((call) => SHELL_TOOLS.has(call.toolName))
      .map(async (call) => {
        try {
          return await Promise.race([query.backgroundTasks(call.callId), late]);
        } catch (caught) {
          // i18n-exempt: a line in the client's log.
          note(`a waiting command was not moved to the background: ${String(caught)}`);
          return false;
        }
      }),
  );
  clearTimeout(timer);
  return moved.includes(true);
}
