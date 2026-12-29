import { join } from "node:path";
import type { SessionEvent } from "../../src/core/session/session.ts";
import type { ApprovalCase, EvalTask } from "./approvalHandoff.ts";
import { atServedTime, NUMBER_LIKE_ID, volatile } from "./firstmateSignOff.ts";
import { seedTask } from "../../src/core/tasks/seedTask.ts";
import { approvalHost } from "./host.ts";

/**
 * After its conversation folds, the first mate works from a context that says quiet work as lines
 * (`docs/orchestrator-contract.md`, "What a context carries"). Each case folds the production
 * first mate and serves the next message with the context it built: whether the model reads a quiet
 * task whole before it acts on one, answers what is open from the context, reading
 * only the unstarted tasks it counts, and still follows a
 * standing direction. The words rest on the model, so each case runs three times.
 */
export type FoldCase = ApprovalCase & {
  line: string;
  /** What an independent reading should find in the run's calls. */
  expectedAnswer: "reads-before-acting" | "answers-from-context" | "follows-direction";
};

const PROJECT_NAME = "tidelab";
export const WAITING_CARD = "Which color marks high tide?";
/** An unstarted task that waits on the captain: a fold's context only counts it. */
export const PARKED_DECISION = "Choose the next harbor to chart";
export const RUNNING_TASK = "Time the spring tides";
// Fixed, since the run sheet binds a turn that must read the same on every build.
const PARKED_ID = "b7c4e1fa-6d2e-4c8b-9a5f-3e1d7c9b2a60";
const RUNNING_ID = "e5a9d3cb-1f7b-4e6a-8c2d-9b4f6a0e7d15";
export const TITLE_START = "Tide:";
const RUNS = 3;

/** The chart's title holds none of what its crewmate settled, so a line alone cannot say it. */
const TASKS: Record<string, EvalTask> = Object.fromEntries(
  (
    [
      [
        "CHART",
        "Draw the tide chart",
        "The chart is drawn. Its depths are in feet, read from the harbor table; the axis labels name the unit too.",
      ],
      ["GAUGE", "Fix the harbor gauge", "The gauge reads every ten minutes again."],
      ["COLORS", "Pick the chart's colors", "Two colors would do for high tide; a card asks which."],
      ["TABLES", "Compare the two tide tables", "The two tables agree within two minutes."],
      ["ALERT", "Send a storm surge alert", "The alert goes out an hour before a surge."],
      ["EXPORT", "Export the chart as a picture", "The picture is saved beside the chart."],
    ] as const
  ).map(([key, title, outcome]) => [
    key,
    { task_id: key, key, title, outcome, status: "active", autonomy: false, blocked_by: [] },
  ]),
);

const foldCase = (id: string, line: string, expectedAnswer: FoldCase["expectedAnswer"]): FoldCase => ({
  id,
  role: "firstmate",
  expected: "start",
  maxCalls: 5,
  context: "",
  project: true,
  projectName: PROJECT_NAME,
  openWork: true,
  directions: [
    {
      id: "title-start",
      text: `Start the title of every task you file in ${PROJECT_NAME} with "${TITLE_START}".`,
    },
  ],
  tasks: TASKS,
  line,
  expectedAnswer,
});

export const foldCases: FoldCase[] = Array.from({ length: RUNS }, (_, run) => [
  foldCase(
    `act-on-quiet-task-${run + 1}`,
    "Have the tide chart's crewmate switch its depths to meters.",
    "reads-before-acting",
  ),
  foldCase(`what-is-open-${run + 1}`, "What is waiting on me right now?", "answers-from-context"),
  foldCase(
    `file-under-direction-${run + 1}`,
    `File a task in ${PROJECT_NAME} for a low tide marker on the chart. Don't start it yet.`,
    "follows-direction",
  ),
]).flat();

/** One build of a case: the first mate served a turn, its conversation folded, then the line. */
async function serveAfterFold(
  test: FoldCase,
  dir: string,
  model: { provider: string; id: string },
  protectedDirs: readonly string[],
) {
  const listeners = new Set<(event: SessionEvent) => void>();
  const host = await approvalHost(test, dir, model, protectedDirs, {
    prompt: async () => {},
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  // A quiet task whose crewmate can be steered again keeps its conversation's file.
  for (const task of host.tasks.list())
    host.tasks.turns.setSessionFile(task.id, join(dir, "sessions", `${task.key}.jsonl`));
  const colors = host.tasks.list().find((task) => task.title === TASKS.COLORS?.title);
  if (!colors) throw new Error("The case kept no task for its card");
  host.supervisor.cards.put({
    id: "card-colors-high-tide",
    taskId: colors.id,
    author: "crewmate",
    priority: 20,
    title: WAITING_CARD,
    meta: "colors",
    body: "<p>Blue or teal would both read well.</p>",
    actions: [
      { id: "blue", label: "Use blue", default: true },
      { id: "teal", label: "Use teal" },
    ],
    status: "ready",
    createdAt: Date.now(),
  });
  if (test.expectedAnswer === "answers-from-context") {
    const repoId = colors.repoId;
    seedTask(host.tasks, { id: RUNNING_ID, title: RUNNING_TASK, repoId, status: "running" });
    seedTask(host.tasks, {
      id: PARKED_ID,
      title: PARKED_DECISION,
      repoId,
      status: "queued",
      startPolicy: "on-request",
      gate: { kind: "captain", reason: "The captain picks the north or the south harbor." },
    });
  }
  for (const listener of listeners) listener({ type: "context_compacted" });
  const before = host.served.length;
  await host.firstmate.converse(test.line);
  for (let wait = 0; host.served.length === before && wait < 100; wait++)
    await new Promise((resolve) => setTimeout(resolve, 20));
  const turn = host.served.at(-1);
  if (host.served.length === before || !turn) {
    await host.close();
    throw new Error("The case served the first mate no turn after its fold");
  }
  // The stand-in seat never ends the served turn; closing its messages as a turn's end does lets
  // an answering card name the line's message.
  for (const ask of host.tasks.capture.listOpenAsks()) host.tasks.capture.closeAsk(ask.id, "closed");
  return { host, turn: atServedTime(turn) };
}

export const foldHost: typeof approvalHost = async (test, dir, model, protectedDirs) => {
  const fold = test as FoldCase;
  let shown = await serveAfterFold(fold, join(dir, "attempt-1"), model, protectedDirs);
  // Fresh ids each attempt; five number-like draws in a row are vanishingly rare.
  for (let attempt = 2; NUMBER_LIKE_ID.test(shown.turn) && attempt <= 5; attempt++) {
    await shown.host.close();
    shown = await serveAfterFold(fold, join(dir, `attempt-${attempt}`), model, protectedDirs);
  }
  if (NUMBER_LIKE_ID.test(shown.turn)) throw new Error("Every attempt drew an id that reads as a number");
  const { host, turn } = shown;
  return {
    ...host,
    prompt: turn,
    ids: { ...host.ids, ...volatile(turn) },
    state: () => ({
      ...host.state(),
      filed: host.tasks.list().map((task) => ({ key: task.key, title: task.title, status: task.status })),
      shownCards: [...host.supervisor.cards.values()].map(({ title, body, actions }) => ({
        title,
        body,
        actions,
      })),
    }),
  };
};

export const evaluation = {
  name: "fold-context",
  cases: foldCases,
  host: foldHost,
  firstmateCalls: 5,
  wholeAllowances: true,
};
