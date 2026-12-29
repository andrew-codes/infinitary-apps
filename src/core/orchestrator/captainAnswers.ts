import type { TaskService } from "../tasks/taskService";

/**
 * The captain's newest answer about a task: on a card of its own, or on a first mate's card that
 * named it in `related`. That second answer is on the asking card's record alone, since a card
 * about several tasks is kept once, so every reader of what the captain last said about a task
 * asks here (docs/automation.md, "The standstill clock").
 */
export function latestCaptainAnswer(
  tasks: Pick<TaskService, "get" | "graph" | "turns">,
  taskId: string,
): { at: number; text: string } | undefined {
  const own = tasks.turns.latestCardAnswer(taskId);
  const named = tasks.graph.linksTo(taskId).flatMap((link) => {
    if (link.type !== "related") return [];
    const asking = tasks.get(link.fromId);
    if (!asking) return [];
    // A decision's row closes with its answer; a card kept on a task records it as an event there.
    const decision = asking.kind === "decision";
    const given = tasks.turns.latestAnswerNaming(
      asking.id,
      taskId,
      decision ? "status" : "card_resolved",
    );
    if (!given) return [];
    // i18n-exempt: served to the first mate in English
    const text = decision ? `card "${asking.title}": ${given.text}` : given.text;
    return [{ at: given.at, text }];
  });
  return [...(own ? [own] : []), ...named].sort((a, b) => b.at - a.at)[0];
}
