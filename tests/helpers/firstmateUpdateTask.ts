import type { CrewSupervisor } from "../../src/core/orchestrator/crewSupervisor";
import {
  type FirstmateTaskToolsHost,
  firstmateTaskTools,
} from "../../src/core/orchestrator/firstmateTaskTools";
import { createTaskTools } from "../../src/core/pi/taskTools";
import { piToolsOf } from "../../src/core/pi/toolSpec";
import type { TaskService } from "../../src/core/tasks/taskService";

/** The first mate's real update_task tool over a harness's supervisor, answering its text. */
export function firstmateUpdateTask(harness: { supervisor: CrewSupervisor; tasks: TaskService }) {
  const delegate = firstmateTaskTools({
    options: { supervisor: harness.supervisor, tasks: harness.tasks },
    turn: { replyFacts: {}, origin: "captain-turn" },
    asks: { attach: () => {} },
    noteDelivery: () => {},
  } as unknown as FirstmateTaskToolsHost);
  const tool = piToolsOf(createTaskTools(delegate)).find(
    (entry) => entry.name === "update_task",
  ) as unknown as {
    execute(id: string, params: unknown): Promise<{ content: { text: string }[] }>;
  };
  return async (params: unknown) => (await tool.execute("hold", params)).content[0]?.text;
}
