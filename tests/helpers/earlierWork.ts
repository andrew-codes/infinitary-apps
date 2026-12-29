import { CardService } from "../../src/core/orchestrator/cardService";
import { CardStore } from "../../src/core/storage/cardStore";
import type { AppDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import type { TaskService } from "../../src/core/tasks/taskService";
import type { Card, CardAnswer } from "../../src/shared/cards";
import type { TaskMatchPlace } from "../../src/shared/taskMatch";

/** The word every part below holds, once each. */
export const EARLIER_WORD = "parquet";

/** One finished task for each place a word can match, by that place: its id is `earlier-<place>` in words. */
export const EARLIER_WORK: Readonly<
  Record<Exclude<TaskMatchPlace, "key">, { id: string; title: string; words: string }>
> = {
  title: { id: "earlier-title", title: "Export the record as parquet", words: "" },
  goal: {
    id: "earlier-goal",
    title: "Choose the archive's format",
    words: "Pick between parquet and plain lines for the nightly archive.",
  },
  report: {
    id: "earlier-report",
    title: "Shrink the nightly archive",
    words:
      "Compared three formats on a month of records.\n\nColumnar parquet came out at a fifth of the size, and reading one day back took under a second.",
  },
  card: {
    id: "earlier-card",
    title: "Plan the storage move",
    words: "Move the archive to parquet files on the storage box?",
  },
  "card answer": {
    id: "earlier-answer",
    title: "Decide how exports are written",
    words: "Use parquet, one file for each month.",
  },
  "captain's message": {
    id: "earlier-message",
    title: "Tidy the export folder",
    words: "Can we delete the old parquet exports from March?",
  },
  "thread reply": {
    id: "earlier-reply",
    title: "Check the backup's size",
    words: "Count the parquet files too, please.",
  },
};

/** A running task whose report holds the word: a live row is found by its key and title alone. */
export const LIVE_WORK = { id: "live-report", title: "Read the archive back" };

/**
 * Finished work whose word sits in one part of each record, through the
 * record's own writers. `tasks` runs on a clock far enough back that every
 * one closed before the board's seven days.
 */
export function seedEarlierWork(
  db: AppDatabase,
  tasks: TaskService,
  now: () => number,
  repoId: string | null = null,
): void {
  const store = new CardStore(db);
  const cards = new CardService({
    now,
    tasks,
    cardStore: store,
    syncCaptainGate: () => {},
    closeAnsweredTask: () => false,
    settleFacts: () => undefined,
    followupNotice: () => undefined,
    broadcastCrewCounts: () => {},
    broadcastEvent: () => {},
    broadcastCards: () => {},
    broadcastThread: () => {},
  });
  const raise = (taskId: string, title: string, body: string): Card => {
    const id = cards.emitCrewmateCard(
      taskId,
      {
        id: "question",
        title,
        body: `<p>${body}</p>`,
        actions: [
          { id: "go", label: "Go ahead", default: true },
          { id: "wait", label: "Wait" },
        ],
      },
      "Card",
      "GPT-6 Sol",
    );
    return store.get(id) as Card;
  };
  const start = (place: keyof typeof EARLIER_WORK, goal?: string) => {
    const { id, title } = EARLIER_WORK[place];
    seedTask(tasks, { id, title, repoId, status: "idle", ...(goal ? { goal } : {}) });
    return EARLIER_WORK[place];
  };
  start("title");
  start("goal", EARLIER_WORK.goal.words);
  const report = start("report");
  tasks.turns.recordReport(report.id, { text: report.words, summary: "Compared the formats" });
  const card = start("card");
  cards.resolve(raise(card.id, "Where the archive goes", card.words), "go", "go");
  const answer = start("card answer");
  const answers: CardAnswer[] = [
    {
      name: "format",
      values: ["other"],
      labels: ["Something else"],
      changed: true,
      written: answer.words,
    },
  ];
  cards.resolve(raise(answer.id, "Which format", "Which file format?"), "go", "go", answers);
  const message = start("captain's message");
  tasks.capture.openAsk({ id: "earlier-ask", text: message.words });
  tasks.capture.attachAsk("earlier-ask", message.id, "tool:spawn_crewmate");
  // Left open, it wakes the first mate at launch to answer it, and with no
  // signed-in model that raises a sign-in card too (see LIVE_WORK's row below).
  tasks.capture.closeAsk("earlier-ask", "closed");
  tasks.capture.markAnswered("earlier-ask", null);
  const reply = start("thread reply");
  const asked = raise(reply.id, "How large it may grow", "Is a tenth more room enough?");
  cards.addMessage(asked.id, "captain", reply.words);
  cards.resolve(store.get(asked.id) as Card, "go", "go");
  for (const { id } of Object.values(EARLIER_WORK))
    tasks.close(id, { status: "done", reason: "finished", actor: "host" });

  // A launch puts this row back in the backlog, since it has no working copy.
  // On request, it waits there: started, it fails with no signed-in model and
  // raises a sign-in card at no set moment, whose page can cost a journey the
  // words it types next (docs/e2e-contracts.md).
  seedTask(tasks, { ...LIVE_WORK, repoId, status: "running", startPolicy: "on-request" });
  tasks.turns.recordReport(LIVE_WORK.id, {
    text: "Read one parquet file back.",
    summary: "Read one file back",
  });
}
