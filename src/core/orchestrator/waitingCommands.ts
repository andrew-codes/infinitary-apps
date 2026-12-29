import type { CrewCore } from "./crewCore";

/** How long the home waits to hear whether a command moved: the client's own three seconds and a work computer's link. */
const MOVE_COMMANDS_MS = 5_000;

/**
 * Moves the shell commands a running turn waits on to the background, when a
 * steer would enter that turn now: a Claude crewmate reads nothing until the
 * command it waits on ends or its client moves it. True once one moved; the
 * rest are steered as any.
 */
export async function moveWaitingCommands(
  core: CrewCore,
  taskId: string,
): Promise<true | undefined> {
  const task = core.tasks.get(taskId);
  if (!task?.session?.backgroundCommands || !task.turn.running || task.turn.closing) return;
  if (
    task.session.controlProfile.steer === "followup-queue" ||
    core.reviewBuilderOf(core.options.tasks.get(taskId)) !== undefined ||
    core.facts.outOfReach(taskId) ||
    core.updates.heldForUpdate(taskId) ||
    core.facts.inBacklog(taskId)
  )
    return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), MOVE_COMMANDS_MS);
  });
  try {
    const moved = task.session.backgroundCommands().catch(() => false);
    return (await Promise.race([moved, late])) || undefined;
  } finally {
    clearTimeout(timer);
  }
}
