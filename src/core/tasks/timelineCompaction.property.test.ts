import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import type { TaskEvent, TaskEventActor } from "../storage/taskEventStore";
import { seedTask } from "./seedTask";
import { TaskService } from "./taskService";
import { TIMELINE_CAP } from "./timelineCompaction";

/**
 * Timeline compaction and the lines the app reads back (#1110, #1784, and
 * the captain's ask of Dec 25, 2026, to check the other guards for the same
 * fault; docs/task-retention.md, "Ordinary timeline history";
 * docs/report-sort.md, "The next-move check"), checked over seeded random
 * histories of real writes on a started task and an unstarted one, each
 * long enough to pass the cap several times:
 *
 * 1. However many lines a task's timeline holds, compaction never removes or
 *    changes a card's raised line or a line that stopped or started the
 *    task: a move into or out of the backlog, an edit of its start policy,
 *    a record of the captain's stop, or a failed start back on request; nor
 *    the line that attached a message to it, nor a note a once-only guard
 *    looks for before it writes the note again; nor a line of any kind but
 *    the few that grow with the work, nor a note saving where the work is.
 * 2. Of the facts whose newest line alone is read, that newest line stays
 *    whole: a kept report, a fold and that it was told, a working copy's
 *    start, a failed turn, and a stopped call that no later verdict on the
 *    same call ended.
 * 3. Every other ordinary line still folds: after each write the timeline
 *    holds at most TIMELINE_CAP lines, or at most one line compaction may
 *    fold (the compacted head, or a lone ordinary line).
 */

const SEED = 1110;
const CASES = 6;
const STEPS = 1400;
const STARTED = "started";
const UNSTARTED = "unstarted";

/** The kinds docs/task-retention.md says may fold, typed here rather than read from the code under test. */
const FOLDS = new Set([
  "created",
  "note",
  "progress",
  "ci",
  "review",
  "failed",
  "replied",
  "compacted",
]);

/**
 * The data each once-only note's own writer saves, typed here rather than
 * read from the code under test.
 */
const GUARD_NOTES: Record<string, unknown>[] = [
  { cardId: "card-merge", sentBackAt: 7, held: "checks", reworkHeld: "card-merge@7" },
  { tempRemoved: 1_900, bytes: 4096 },
  { tempKept: 1_900, bytes: 4096, keptUntil: null },
  { tempPending: "its computer is out of reach" },
  { keptFiles: ["evidence"], bytes: 4096, keptUntil: null, deviceId: "mini", closedAt: 1_900 },
  { removedFiles: ["sessions"], bytes: 10, deviceId: "mini", closedAt: 1_900 },
  {
    leftoverPrograms: { stops: [], programs: [] },
    leftoversComputerId: null,
    leftoversUnresolved: true,
  },
  { startAgain: "TNB-42" },
  { startedRun: { kind: "automation", ruleId: "nightly-sweep", run: 4 } },
  { modelWait: "openai-codex/sol" },
  { rerouted: { from: "openai-codex/sol", to: "openai-codex/terra" } },
  { lostQuestion: { cardId: "card-1", title: "Make the charts public?", choices: ["Yes"] } },
  { mainCheckReadProblem: { problem: "GitHub answered 403" } },
  { saved: { ref: "refs/infinitary/kept/started", sha: "a".repeat(40) } },
  { startGo: { by: "captain" } },
  { crewStarted: true },
  { changes: { policies: { autonomy: true } } },
  { mergeAuthorization: "approval-7", generation: 2 },
];
const GUARD_KEYS = [
  "reworkHeld",
  "tempRemoved",
  "tempKept",
  "tempPending",
  "keptFiles",
  "removedFiles",
  "leftoversComputerId",
  "startAgain",
  "startedRun",
  "modelWait",
  "rerouted",
  "lostQuestion",
  "mainCheckReadProblem",
  "saved",
  "startGo",
  "crewStarted",
  "changes",
  "mergeAuthorization",
];

/** A guard line as the documents name it, read from the line's own kind and data. */
function isGuardLine(event: TaskEvent): boolean {
  if (!FOLDS.has(event.kind)) return true;
  if (event.kind === "note" && GUARD_KEYS.some((key) => event.data?.[key] !== undefined))
    return true;
  // The policy a task was filed with, which its Timeline tab reads (docs/task-record.md, "Where a task's time went").
  if (event.kind === "created") return event.data?.startPolicy !== undefined;
  if (event.kind !== "note") return false;
  const data = event.data ?? {};
  const changes = data.changes as { startPolicy?: unknown } | undefined;
  return (
    data.backlog !== undefined ||
    data.startPolicy !== undefined ||
    changes?.startPolicy !== undefined ||
    data.captainStop !== undefined
  );
}

/** What a line says of which only the newest is read back, as the documents name it. */
function newestFacts(event: TaskEvent): string[] {
  if (event.kind === "failed") return ["failed turn"];
  if (event.kind !== "note") return [];
  const facts = ["heldReport", "fold", "foldTold", "base"].filter(
    (key) => event.data?.[key] !== undefined,
  );
  const verdict = event.data?.actionGate as { key: string } | undefined;
  return verdict ? [...facts, `call ${verdict.key}`] : facts;
}

/** The lines whose fact no later line says again, a call's only while it stands stopped. */
function newestLines(timeline: readonly TaskEvent[]): Map<string, TaskEvent> {
  const newest = new Map<string, TaskEvent>();
  for (const event of timeline) for (const fact of newestFacts(event)) newest.set(fact, event);
  for (const [fact, event] of newest)
    if ((event.data?.actionGate as { run: boolean } | undefined)?.run) newest.delete(fact);
  return newest;
}

function mayFold(event: TaskEvent): boolean {
  return event.data?.journal !== true && !isGuardLine(event);
}

function random(seed: number) {
  let state = seed;
  return (n: number) => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    // The high bits: the low bits of this generator repeat with a short period.
    return (state >>> 16) % n;
  };
}

type Op = {
  name: string;
  task: string;
  /** Runs the write and answers how many guard lines it wrote. */
  run: () => number;
};

function history(seed: number) {
  const pick = random(seed);
  const db = freshDatabase();
  let now = 1_000;
  let messages = 0;
  // A line saying a call ran may fold in the write that adds it, so each run
  // is told here rather than read off the timeline.
  const ran: string[] = [];
  const tasks = new TaskService({ db, now: () => now });
  seedTask(tasks, {
    id: STARTED,
    title: "Watch the nightly build",
    status: "idle",
    createdAt: now,
  });
  seedTask(tasks, {
    id: UNSTARTED,
    title: "Read secrets through the owner",
    status: "queued",
    startPolicy: "on-request",
    createdAt: now,
  });
  const actor = (): TaskEventActor => (pick(2) === 0 ? "captain" : "firstmate");
  const ordinary = (task: string): Op[] => [
    {
      name: "report",
      task,
      run: () => {
        tasks.turns.recordReport(task, { text: `Still watching the nightly run at ${now}.` });
        return 1;
      },
    },
    {
      name: "progress",
      task,
      run: () => {
        tasks.noteProgress(task, `Checked the build log at ${now}.`);
        return 0;
      },
    },
    {
      name: "note",
      task,
      run: () => {
        tasks.note(task, "The job is still running.", { news: false });
        return 0;
      },
    },
    {
      name: "card",
      task,
      run: () => {
        tasks.capture.recordCardRaised(task, {
          cardId: `card-next-move-${task}-${pick(3)}`,
          kind: "decision",
          title: "Start it?",
          actor: "host",
        });
        return 1;
      },
    },
    {
      name: "once-only note",
      task,
      run: () => {
        tasks.note(task, "Said once.", {
          news: false,
          data: { ...GUARD_NOTES[pick(GUARD_NOTES.length)] },
        });
        return 1;
      },
    },
    {
      name: "newest-only fact",
      task,
      run: () => {
        const call = `call-${pick(4)}`;
        const verdict = { tool: "Bash", key: call, mode: "ask" as const, step: "ask" as const };
        [
          () => tasks.turns.holdReport(task, { text: `The nightly run at ${now} is green.` }),
          () => tasks.turns.holdFold(task, `conversation-${now}`),
          () => tasks.turns.foldTold(task, `conversation-${now}`),
          () => tasks.turns.recordTurnFailure(task, `The provider refused at ${now}.`),
          () =>
            tasks.note(task, "Its working copy is ready.", {
              news: false,
              data: { worktree: "/w", base: { ref: "main", sha: "b".repeat(40) } },
            }),
          () =>
            tasks.noteActionVerdict(
              task,
              { ...verdict, run: false, input: "rm build" },
              "Stopped.",
            ),
          () => {
            tasks.noteActionVerdict(task, { ...verdict, run: true }, "Ran on a yes.");
            ran.push(`call ${call}`);
          },
        ][pick(7)]?.();
        return 0;
      },
    },
    {
      name: "message",
      task,
      run: () => {
        const askId = `m-${messages++}`;
        tasks.capture.openAsk({ id: askId, text: "Did the nightly build pass?" });
        tasks.capture.attachAsk(askId, task, "tool:steer_crewmate");
        return 1;
      },
    },
  ];
  const ops: Op[] = [
    ...ordinary(STARTED),
    {
      name: "backlog",
      task: STARTED,
      run: () => {
        if (tasks.get(STARTED)?.backlogSince == null) {
          const moved = tasks.starts.setQueued(STARTED, "unqueue-task", { actor: actor() });
          return moved.ok && moved.changed ? 1 : 0;
        }
        return tasks.starts.leaveBacklog(STARTED, { actor: actor() }) ? 1 : 0;
      },
    },
    {
      name: "captain-stop",
      task: STARTED,
      run: () => {
        const stopped = tasks.starts.declareCaptainStop(STARTED, "firstmate");
        return stopped.ok && stopped.changed ? 1 : 0;
      },
    },
    ...ordinary(UNSTARTED),
    {
      name: "queue",
      task: UNSTARTED,
      run: () => {
        const policy = tasks.get(UNSTARTED)?.startPolicy;
        const queued = tasks.starts.setQueued(
          UNSTARTED,
          policy === "on-request" ? "queue-task" : "unqueue-task",
          { actor: actor() },
        );
        return queued.ok && queued.changed ? 1 : 0;
      },
    },
    {
      name: "policy-edit",
      task: UNSTARTED,
      run: () => {
        const policy = tasks.get(UNSTARTED)?.startPolicy;
        const next = policy === "on-request" ? "when-ready" : "on-request";
        return tasks.updateFields(UNSTARTED, { startPolicy: next }, actor()).length > 0 ? 1 : 0;
      },
    },
    {
      name: "failed-start",
      task: UNSTARTED,
      run: () => {
        if (!tasks.starts.claimForDispatch(UNSTARTED)) return 0;
        tasks.starts.returnStart(UNSTARTED, { kind: "failed", reason: "no account served it" });
        // The claim's own line, and the failure's.
        return 2;
      },
    },
    {
      name: "captain-stop",
      task: UNSTARTED,
      run: () => {
        const stopped = tasks.starts.declareCaptainStop(UNSTARTED, "firstmate");
        return stopped.ok && stopped.changed ? 1 : 0;
      },
    },
  ];
  // Each history leans on its own mix, so some pass the cap on reports
  // alone and fold every other line as it is written, as #1110's task did.
  const weights = ops.map((op) => (op.name === "report" ? 1 + pick(40) : 1 + pick(8)));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const next = (): Op => {
    let roll = pick(total);
    for (const [index, op] of ops.entries()) {
      roll -= weights[index] ?? 0;
      if (roll < 0) return op;
    }
    return ops[0] as Op;
  };
  // Some writes share a millisecond, as a burst of lines does, so a fold
  // takes whole timestamps (compactTimeline).
  const tick = () => {
    now += pick(2);
  };
  return { db, tasks, next, tick, ran };
}

describe("timeline compaction keeps the lines the app reads back (#1110, #1784)", () => {
  it("never folds a line the app reads back, and still folds every other ordinary line", () => {
    let longest = 0;
    let guardsPastCap = 0;
    for (let index = 0; index < CASES; index += 1) {
      const { db, tasks, next, tick, ran } = history(SEED + index);
      try {
        const kept = new Map(
          [STARTED, UNSTARTED].map((task) => [
            task,
            new Map(
              tasks
                .timeline(task)
                .filter(isGuardLine)
                .map((event) => [event.id, JSON.stringify(event)]),
            ),
          ]),
        );
        const newest = new Map(
          [STARTED, UNSTARTED].map((task) => [task, new Map<string, string>()]),
        );
        const read = new Map([STARTED, UNSTARTED].map((task) => [task, 0]));
        for (let step = 0; step < STEPS; step += 1) {
          tick();
          const op = next();
          const wrote = op.run();
          const where = `case ${index}, step ${step}, ${op.name} on ${op.task}`;
          const timeline = tasks.timeline(op.task);
          const guards = kept.get(op.task) as Map<number, string>;
          const present = new Map(
            timeline.filter(isGuardLine).map((event) => [event.id, JSON.stringify(event)]),
          );
          for (const [id, line] of guards)
            expect(present.get(id), `${where}: guard line ${id} kept whole`).toBe(line);
          expect(present.size, `${where}: every guard line written is on the timeline`).toBe(
            guards.size + wrote,
          );
          for (const [id, line] of present) guards.set(id, line);
          const facts = newest.get(op.task) as Map<string, string>;
          const since = read.get(op.task) as number;
          for (const [fact, line] of newestLines(timeline.filter(({ id }) => id > since)))
            facts.set(fact, JSON.stringify(line));
          for (const call of ran.splice(0)) facts.delete(call);
          read.set(op.task, Math.max(...timeline.map(({ id }) => id)));
          const standing = newestLines(timeline);
          expect(
            Object.fromEntries([...standing].map(([fact, line]) => [fact, JSON.stringify(line)])),
            `${where}: the newest line of each fact, and of no fact that ended`,
          ).toEqual(Object.fromEntries(facts));
          const held = new Set(standing.values());
          const foldable = timeline.filter((event) => mayFold(event) && !held.has(event)).length;
          if (timeline.length > TIMELINE_CAP) {
            expect(
              foldable,
              `${where}: past the cap only one foldable line stays`,
            ).toBeLessThanOrEqual(1);
            guardsPastCap += wrote;
          }
          longest = Math.max(longest, timeline.length);
        }
      } finally {
        db.close();
      }
    }
    // The histories reached the case #1110 needs: guard lines written while
    // the exempt lines alone held the timeline past the cap.
    expect(longest).toBeGreaterThan(TIMELINE_CAP + 100);
    expect(guardsPastCap).toBeGreaterThan(100);
  });
});
