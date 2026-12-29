import type { Theme } from "@shared/preferences";
import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import { SettingsStore } from "../../../src/core/storage/settingsStore";
import { seedTask } from "../../../src/core/tasks/seedTask";
import { TaskService } from "../../../src/core/tasks/taskService";
import type { HomeRead } from "../browserFreshHome";

export const WORKING_TASK = "working-before-thread";
export const WORKING_CARD = "working-before-thread-card";
export const FIRSTMATE_CARD = "working-before-thread-firstmate";

type Input = {
  theme?: Theme;
  /** The crewmate's card, its plan for the captain. */
  title: string;
  /** The first mate's own card, under it in the stack. */
  firstmateTitle: string;
  /** What the crewmate wrote on its timeline during the turn that runs. */
  doing: string;
};

/** Each card's thread and the crewmate's record, read while its card shows. */
export const asked: HomeRead[] = [
  ["inf:cards:thread", [WORKING_CARD]],
  ["inf:cards:thread", [FIRSTMATE_CARD]],
  ["inf:tasks:detail", [WORKING_TASK]],
];

/**
 * A crewmate whose turn runs on the plan card it raised, which nobody replied
 * under yet, so the card has no thread; and a first mate card beside it.
 */
export default function seed(
  userDataDir: string,
  { theme, title, firstmateTitle, doing }: Input,
): void {
  const db = openDatabase(userDataDir);
  try {
    if (theme) {
      const settings = new SettingsStore(db);
      settings.setAppearance({ ...settings.getAppearance(), theme });
    }
    const tasks = new TaskService({ db, strict: true });
    seedTask(tasks, { id: WORKING_TASK, title: "Bigger preview", status: "running" });
    tasks.noteProgress(WORKING_TASK, doing);
    const cards = new CardStore(db);
    cards.upsert({
      id: WORKING_CARD,
      author: "crewmate",
      taskId: WORKING_TASK,
      meta: "Bigger preview",
      model: "Mock Model",
      priority: 40,
      title,
      body: "<p>Draw the preview at 1280 px so its words read at their real size.</p>",
      status: "ready",
      createdAt: Date.now(),
      actions: [
        { id: "later", label: "Save and defer", variant: "secondary" },
        { id: "build", label: "Approve and build", variant: "primary", default: true },
      ],
    });
    cards.upsert({
      id: FIRSTMATE_CARD,
      author: "firstmate",
      meta: "firstmate",
      priority: 30,
      title: firstmateTitle,
      body: "<p>Ship the login fix on Tuesday, or wait a week so billing lands with it.</p>",
      status: "ready",
      createdAt: Date.now(),
      actions: [{ id: "go", label: "Approve", variant: "primary", default: true }],
    });
  } finally {
    db.close();
  }
}
