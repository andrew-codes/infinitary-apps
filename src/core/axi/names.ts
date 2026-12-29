/**
 * A task command's name (docs/axi-commands.md, "The launcher"): every
 * `infinitary-<tool>-axi` in `resources/axi-bin` is a copy of the one
 * launcher, and so is the `fm-<tool>-axi` name Firstmate 3000 gave it,
 * kept for a crewmate whose instructions predate the Infinitary rename. The
 * name it ran as says which command it is.
 */
export const TASK_COMMAND_NAME = /^(infinitary|fm)-[a-z][a-z0-9-]*-axi$/;

/**
 * The program Claude's client and the Windows `.cmd` task command launchers
 * run through (`resources/axi-bin/infinitary-crew-shell`, docs/axi-commands.md,
 * "Never the crew's"), and the name its message on the task channel carries.
 * It is no command of a crewmate's: it only names its shell's process group.
 */
export const CREW_SHELL_PROGRAM = "infinitary-crew-shell";

/**
 * The search path a Claude crewmate's session hands its client, which the
 * crew shell program puts back ahead of each command on a Mac or Linux
 * (docs/claude-client.md, "A crewmate's shell"): the person's start-up files,
 * which may set another `PATH`, leave this name alone.
 */
export const CREW_SHELL_PATH_ENV = "INFINITARY_CREW_SHELL_PATH";
/** Names the program that runs each command in the task's container (`TaskShell.enter`). */
export const CREW_ENTER_ENV = "INFINITARY_CREW_ENTER";

/**
 * The one tool that carries a line of the app's commands where no shell can
 * reach the app: the first mate's (`seatCommands.ts`), and a crewmate's
 * (`crewCommandTool.ts`) when it is a Claude crewmate under a Claude Code
 * policy that requires its sandbox for every command, an unsafe data reader,
 * or one whose computer has no task channel.
 */
export const APP_COMMAND_TOOL_NAME = "app_command";

/**
 * The variables a task's shell carries (`resources/axi-bin/infinitary-axi`
 * and its Windows `.cmd` launchers read them). They live here, not in
 * `channel.ts`, because a Claude crewmate's command tool reads them and the
 * Claude session imports that tool: `channel.ts` loads the Pi SDK, which a
 * Claude-only process such as the kind scorer must never load.
 */
export const AXI_ADDRESS_ENV = "INFINITARY_AXI_ADDRESS";
export const AXI_KEY_ENV = "INFINITARY_AXI_KEY";
export const AXI_VERSION_ENV = "INFINITARY_AXI_VERSION";
export const AXI_BASH_ENV = "INFINITARY_AXI_BASH";

export function ownTaskCommand(name: string): string {
  return name.startsWith("fm-") ? `infinitary-${name.slice("fm-".length)}` : name;
}

/**
 * Whether a shell command line runs one of the app's own task commands:
 * its first word is one. A crewmate's record leaves such a call out, as it
 * leaves out the app's own tools (docs/task-record.md, "A crewmate's
 * actions"), so what a crewmate types into a page never reaches its lines.
 */
export function runsTaskCommand(commandLine: string): boolean {
  const first = commandLine.trim().split(/\s+/, 1)[0] ?? "";
  return TASK_COMMAND_NAME.test(first.slice(first.lastIndexOf("/") + 1));
}

/**
 * A task command line as a transcript names it: the command and what it was
 * asked to do (`infinitary-browser-axi fill`), never its other words, which may
 * hold what a crewmate types into a page.
 */
export function taskCommandShown(commandLine: string): string {
  const [first = "", second] = commandLine.trim().split(/\s+/, 2);
  const name = first.slice(first.lastIndexOf("/") + 1);
  return second && /^[a-z][a-z-]*$/.test(second) ? `${name} ${second}` : name;
}
