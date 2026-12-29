import * as m from "@shared/i18n/messages.generated";
import type { TASK_CARD_VIA } from "@shared/provenance";
import { inSeatCommands } from "../axi/appToolWords";
import type { TaskRecord } from "../storage/taskRecords";
import { FIRSTMATE_TASK_CLOSE_WORDS } from "../tasks/firstmateTasks";
import type { CrewCore } from "./crewCore";

/**
 * Hands a task assigned to the first mate to it (docs/task-graph.md, "A task
 * assigned to the first mate"), for every start path: the task stays open
 * with no session, and a start the first mate did not make itself wakes it
 * with the task's key, goal and how to close it. The answer is for whoever
 * started it: the first mate's tools read English, the captain the catalog.
 */
export function handToFirstmate(
  core: CrewCore,
  record: TaskRecord,
  start: { by: "captain" | "firstmate" | "host"; from?: typeof TASK_CARD_VIA; panel?: string },
  handle = `${record.key || record.id} "${record.title}"`,
): string {
  const { by, from, panel } = start;
  if (!core.options.tasks.starts.handToFirstmate(record.id, by, from, panel))
    return by === "firstmate"
      ? // i18n-exempt: served to the first mate's start tools
        `${handle} was handed to you already. ${inSeatCommands(FIRSTMATE_TASK_CLOSE_WORDS)}`
      : m.taskStartWithFirstmate({ task: handle });
  if (by !== "firstmate")
    core.hooks().notifyOp(
      {
        facts: {
          kind: "firstmate-task-handed",
          task: { id: record.id, key: record.key || record.id, title: record.title },
          goal: record.goal ?? "",
          by,
        },
      },
      "agent",
      record.id,
    );
  core.facts.broadcastCrewCounts();
  core.intake.graphChanged();
  return by === "firstmate"
    ? // i18n-exempt: served to the first mate's start tools
      `${handle} is assigned to you, so it is yours now and no crewmate starts on it. ${inSeatCommands(FIRSTMATE_TASK_CLOSE_WORDS)}`
    : m.taskHandedToFirstmate({ task: handle });
}
