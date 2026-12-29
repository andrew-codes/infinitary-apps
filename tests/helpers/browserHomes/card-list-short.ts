import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import { seedTask } from "../../../src/core/tasks/seedTask";
import { TaskService } from "../../../src/core/tasks/taskService";
import type { HomeRead } from "../browserFreshHome";

/**
 * The card-list-short test's story: decisions waiting on the stage and more
 * crewmates' cards put aside than the opened fold shows at once.
 */
type Input = { waiting: string[]; aside: string[] };

const WAITING_COUNT = 5;
const waitingId = (index: number) => `short-waiting-${index + 1}`;

/** Each waiting card's thread, read when the stage under the list shows or prepares it. */
export const asked: HomeRead[] = Array.from({ length: WAITING_COUNT }, (_, index) => [
  "inf:cards:thread",
  [waitingId(index)],
]);

export default function seed(userDataDir: string, { waiting, aside }: Input): void {
  if (waiting.length !== WAITING_COUNT)
    throw new Error(`The seed stacks exactly ${WAITING_COUNT} waiting cards`);
  const db = openDatabase(userDataDir);
  try {
    const tasks = new TaskService({ db, strict: true });
    const cards = new CardStore(db);
    const decision = [
      { id: "yes", label: "Approve", default: true },
      { id: "no", label: "Not now" },
    ];
    const put = (titles: string[], kind: "waiting" | "aside", from: number) =>
      titles.forEach((title, index) => {
        const task = seedTask(tasks, {
          id: `short-${kind}-task-${index + 1}`,
          title: `Work behind ${kind} ${index + 1}`,
          status: "idle",
        });
        cards.upsert({
          id: kind === "waiting" ? waitingId(index) : `short-aside-${index + 1}`,
          author: "crewmate",
          meta: "crewmate",
          taskId: task.id,
          priority: 20,
          title,
          body: `<p>${title}.</p>`,
          actions: decision,
          status: "ready",
          ...(kind === "aside" ? { minimized: true } : {}),
          createdAt: from + index,
        });
      });
    put(waiting, "waiting", 10_000);
    put(aside, "aside", 5_000);
  } finally {
    db.close();
  }
}
