import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { crewFacts, FirstRunService } from "@core/firstRun";
import { AnswerDeliveryCheck } from "@core/orchestrator/answerDeliveryCheck";
import { CrewSupervisor } from "@core/orchestrator/crewSupervisor";
import { FirstmateAgent } from "@core/orchestrator/firstmateAgent";
import { RuleNotes } from "@core/orchestrator/ruleNotes";
import { Scheduler } from "@core/orchestrator/scheduler";
import { TICK_PERIOD_MS, Ticker } from "@core/orchestrator/ticker";
import { appPathsFor } from "@core/paths";
import { PI_CONTROL_PROFILE } from "@core/pi/controlProfile";
import type { ModelRuntime } from "@core/pi/types";
import { PlacedSessions } from "@core/placed/placedSessions";
import { WorkDevices } from "@core/placed/workDevices";
import { CardStore } from "@core/storage/cardStore";
import { InboxStore } from "@core/storage/inboxStore";
import { ScheduleStore } from "@core/storage/scheduleStore";
import { SettingsStore } from "@core/storage/settingsStore";
import { TaskEventStore } from "@core/storage/taskEventStore";
import { UsageStore } from "@core/storage/usageStore";
import { ClosedTaskFiles } from "@core/tasks/closedTaskFiles";
import { seedTask } from "@core/tasks/seedTask";
import { BOARD_PUSH_COALESCE_MS, TaskProtocol } from "@core/tasks/taskProtocol";
import { TaskService } from "@core/tasks/taskService";
import { TaskTempFiles } from "@core/tasks/taskTemp";
import { PRESENTATION_WAIT_MS, WorkPresentation } from "@core/tasks/workPresentation";
import { RepoRegistry } from "@core/workspace/repoRegistry";
import { seedProject } from "@core/workspace/seedProject";
import type { WorkspaceService } from "@core/workspace/workspaceService";
import type { Card } from "@shared/cards";
import { taskBoardDeltaSchema, taskBoardSchema } from "@shared/tasks";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CAPTAIN_RECORD as LONG } from "./e2e/captainSizedRecord";
import { computerSelectors } from "./helpers/accountSelectors";
import { freshDatabase } from "./helpers/database";
import { fakeBinding, fakeSessionFactory } from "./helpers/fakeSession";
import { type BatchSample, lineGrowth, measureBatches } from "./helpers/scaleBatches";
import { seedClosedReadings, seedWaitingCrew, seedWaitingReviews } from "./helpers/scaleLooks";
import { measureLogins, measureTracker } from "./helpers/scaleOutside";
import { measureProjects } from "./helpers/scaleProjects";
import { growth, liveDebt, scaleMeter } from "./helpers/scaleWork";
import { scratchDir } from "./helpers/scratchDirs";
import { seedOutsideCensus } from "./helpers/statementCheck";

const gitProcesses = vi.hoisted(() => ({ started: 0 }));
vi.mock("@core/workspace/gitProcess", async (importOriginal) => {
  const real = await importOriginal<typeof import("@core/workspace/gitProcess")>();
  return {
    ...real,
    runGitProcess: (...args: Parameters<typeof real.runGitProcess>) => {
      gitProcesses.started += 1;
      return real.runGitProcess(...args);
    },
  };
});

// B1: repeat the same triggers on independently seeded records so the first
// refill belongs to the trigger that paid for it, never to a warm-up run.
vi.setConfig({ testTimeout: 300_000 });

/**
 * The captain's record when INF-2059 was measured: 160,094 task events
 * over about 3,400 tasks (INF-940), so about 47 events a task, and 33 open
 * messages in 13 chains.
 */
const CLOSED_TASKS = 3_400;
const EVENTS_PER_TASK = 47;
const OPEN_CHAINS = 13;
const OPEN_MESSAGES = 33;
/** The live work beside them: running crew, queued work and the last week's closed work. */
const RUNNING = OPEN_CHAINS;
const QUEUED = 20;
const RECENTLY_CLOSED = 40;
/**
 * Closed tasks that ran on a computer that runs work, whose folders are
 * still there: what its roster lists at each contact (INF-3040's reach turn).
 */
const PLACED_CLOSED = 40;
const WORK_COMPUTER = "work-computer";
/** An outside reader of one project, the round its automation run started. */
const READER = { id: "reader", repoId: "reader-project" };
/**
 * The rule whose runs filed work: one closed task in this many came from an
 * earlier run of it, and the running round is the reader with its queued
 * neighbours and a program's part (`RuleNotes.roundOf`).
 */
const RUN_FILED_EVERY = 10;
const ROUND_QUEUED = 2;
/**
 * The quiet looks' population among the running crew (`quietLook.ts`):
 * Claude crewmates held until a time, and builders with reviewers waiting on
 * them, each about a fifth of the large record's started tasks.
 */
const WAITING_CREW = { small: 4, large: 16 };
const REVIEW_PAIRS = { small: 2, large: 8 };

/** Closed tasks seeded per transaction; see addClosedHistory. */
const SEED_BATCH = 200;

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 9, 31, 17, 0, 0);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

it("bounds repeated work per shown row as closed history and live work grow independently", async () => {
  const base = await sample(false, CLOSED_TASKS);
  const history = await sample(false, 4 * CLOSED_TASKS);
  const live = await sample(true, CLOSED_TASKS);
  expect({ history: growth(base, history), live: growth(base, live, liveDebt) }).toEqual({
    history: {},
    live: {},
  });
});

// INF-17854's approved part "batch tests at real size": the batch code's work grows no faster
// than the line waiting behind a held batch, and a crewmate's write starts within one pass.
it("keeps the batch code's work within the line's growth, with a crewmate's write one pass away", async () => {
  // Git runs as real processes, whose time limits need real timers.
  vi.useRealTimers();
  const shorter = await measureBatches(15, () => gitProcesses.started);
  const longer = await measureBatches(60, () => gitProcesses.started);
  console.info("scale batches", JSON.stringify([shorter, longer]));
  expect({
    passesAheadOfCrewWrite: [shorter.passesAheadOfCrewWrite, longer.passesAheadOfCrewWrite],
    growth: lineGrowth(shorter, longer),
  }).toEqual({ passesAheadOfCrewWrite: [0, 0], growth: {} });
  // INF-19268's approved plan, "Fit on approval": an approval tries only the approved change, on
  // the tip. Finding the change it clashes with takes one read more each time the line doubles.
  const oneMore = (sample: BatchSample) => sample.work["one more approval"].git;
  expect(oneMore(longer) - oneMore(shorter)).toBeLessThanOrEqual(2);
});

async function sample(large: boolean, closed: number) {
  const paths = appPathsFor(scratchDir("infinitary-scale-check-"));
  const db = freshDatabase();
  const now = () => Date.now();
  const repos = new RepoRegistry(db, paths.fleetDir);
  const tasks = new TaskService({ db, repos, strict: true, now });
  const cardStore = new CardStore(db);
  const inbox = new InboxStore(db, { now });
  const settings = new SettingsStore(db);
  const taskEvents = new TaskEventStore(db);
  const usage = new UsageStore(db);
  vi.setSystemTime(NOW);
  const scheduler = new Scheduler({
    store: new ScheduleStore(db),
    notify: () => {},
    broadcastEvent: () => {},
    now,
  });
  const rule = scheduler.create(
    { kind: "daily", hour: 9, minute: 0, timeZone: "America/New_York" },
    "Triage the waiting issues.",
    true,
    "Issue triage",
  );
  const ruleNotes = new RuleNotes(
    tasks,
    scheduler,
    async () => {
      throw new Error("The round's read hands out no file");
    },
    () => {},
  );

  let closedSeeded = 0;
  /**
   * Closed work from before the board's week: tasks, their events, cards,
   * threads and answered messages. The app's writers prepare about 120
   * statements a task, and better-sqlite3 frees a statement only after the
   * event loop turns: compiling each one held about 3 GB over 3,400 tasks in
   * one transaction, and took most of this file's time on a hosted Linux
   * runner. So a batch compiles each statement text once
   * (`seedOutsideCensus`), and a turn between batches lets them go.
   */
  const addClosedHistory = async (count: number) => {
    for (let batch = 0; batch < count; batch += SEED_BATCH) {
      await new Promise((resolve) => setImmediate(resolve));
      seedClosed(Math.min(SEED_BATCH, count - batch));
    }
  };
  const seedClosed = (count: number) => {
    seedOutsideCensus(
      db,
      db.transaction(() => {
        for (let n = 0; n < count; n += 1) {
          const index = closedSeeded++;
          const id = `closed-${index}`;
          vi.setSystemTime(NOW - 10 * DAY - index * 60_000);
          seedTask(tasks, {
            id,
            title: `Closed work ${index}`,
            status: "idle",
            outcome: `Finished closed work ${index}.`,
          });
          const askId = `closed-ask-${index}`;
          tasks.capture.openAsk({ id: askId, text: `Please do closed work ${index}.` });
          tasks.capture.attachAsk(askId, id, "tool:spawn_task");
          tasks.capture.closeAsk(askId, "closed");
          if (index % RUN_FILED_EVERY === 0)
            tasks.capture.saveOrigin(id, { kind: "automation", ruleId: rule.id, run: 2 + index });
          // Seeding wrote about five events; the rest are the crewmate's notes.
          for (let event = 5; event < EVENTS_PER_TASK - 1; event += 1)
            taskEvents.insert({
              taskId: id,
              at: Date.now(),
              actor: "crewmate",
              kind: "note",
              text: `Step ${event} of closed work ${index}.`,
              data: { news: false },
              feed: false,
            });
          const cardId = `card-${id}`;
          cardStore.upsert(card(cardId, id, `Closed work ${index} is done`));
          cardStore.appendMessage({ cardId, who: "captain", text: "Looks good." });
          cardStore.resolve(cardId, "merge");
          tasks.capture.markAnswered(askId, cardId);
          seedClosedReadings(usage, id, Date.now());
          tasks.close(id, { status: "done", reason: "merged", actor: "host" });
        }
      }),
    );
  };

  await addClosedHistory(closed);
  vi.setSystemTime(NOW - 3 * DAY);
  for (let index = 0; index < RECENTLY_CLOSED; index += 1) {
    const id = `recent-${index}`;
    seedTask(tasks, { id, title: `Recent work ${index}`, status: "idle", outcome: "Done." });
    tasks.close(id, { status: "done", reason: "merged", actor: "host" });
  }
  for (let index = 0; index < PLACED_CLOSED; index += 1) {
    const id = `placed-${index}`;
    seedTask(tasks, { id, title: `Placed work ${index}`, status: "idle", deviceId: WORK_COMPUTER });
    tasks.close(id, { status: "done", reason: "merged", actor: "host" });
  }
  seedProject(db, { id: READER.repoId, name: "meter", path: join(paths.userData, "meter") });
  vi.setSystemTime(NOW - DAY);
  seedTask(tasks, {
    id: READER.id,
    title: "Triage the waiting issues",
    status: "queued",
    startPolicy: "on-request",
    repoId: READER.repoId,
    shape: { kind: "research", deliverable: "answer", unsafe_data_reader: true },
  });
  // The running round: run 1 filed the reader and its queued neighbours,
  // and the reader started a program whose part came from the same run.
  tasks.capture.saveOrigin(READER.id, { kind: "automation", ruleId: rule.id, run: 1 });
  for (let index = 0; index < ROUND_QUEUED; index += 1) {
    const id = `round-${index}`;
    seedTask(tasks, {
      id,
      title: `Round work ${index}`,
      status: "queued",
      startPolicy: "on-request",
    });
    tasks.capture.saveOrigin(id, { kind: "automation", ruleId: rule.id, run: 1 });
  }
  seedTask(tasks, {
    id: "round-part",
    title: "Check one waiting issue",
    status: "queued",
    startPolicy: "on-request",
    parentId: "round-0",
    shape: { kind: "research", program_part: { call: 0, hash: "round-part", label: "issue" } },
  });
  const quiet = ["export", "upload", "secrets"];
  for (const id of quiet)
    seedTask(tasks, {
      id,
      title: `Fix the ${id} retry`,
      status: "completed",
      sessionFile: join(paths.userData, `${id}.jsonl`),
    });
  const waiting = Array.from(
    { length: large ? WAITING_CREW.large : WAITING_CREW.small },
    (_, i) => `waiting-${i}`,
  );
  const pairs = large ? REVIEW_PAIRS.large : REVIEW_PAIRS.small;
  const looking = waiting.length + 2 * pairs;
  const active = large ? LONG.active : RUNNING + quiet.length + looking;
  const running = active - quiet.length - looking;
  const queued = large ? LONG.live - active - ROUND_QUEUED - 2 : QUEUED;
  const live = active + queued + ROUND_QUEUED + 2;
  const openCards = large ? LONG.openCards : OPEN_CHAINS;
  const heldClosed = large ? LONG.held - LONG.live : QUEUED;
  for (let start = 0; start < queued; start += SEED_BATCH) {
    await new Promise((resolve) => setImmediate(resolve));
    seedOutsideCensus(
      db,
      db.transaction(() => {
        for (let index = start; index < Math.min(start + SEED_BATCH, queued); index++) {
          const blockedBy = [`closed-${index}`];
          if (index + queued < heldClosed) blockedBy.push(`closed-${index + queued}`);
          if (index % 2) blockedBy.push(`queued-${index - 1}`);
          seedTask(tasks, {
            id: `queued-${index}`,
            title: `Queued work ${index}`,
            status: "queued",
            blockedBy,
            ...(index % 2 ? {} : { startPolicy: "on-request" as const }),
          });
        }
      }),
    );
  }
  // The open messages: each chain's work is a running task, and the
  // messages after a chain's first join it.
  let message = 0;
  for (let chain = 0; chain < running; chain += 1) {
    const id = `running-${chain}`;
    seedTask(tasks, { id, title: `Running work ${chain}`, status: "idle" });
    const members =
      chain >= OPEN_CHAINS
        ? 0
        : Math.floor(OPEN_MESSAGES / OPEN_CHAINS) + (chain < OPEN_MESSAGES % OPEN_CHAINS ? 1 : 0);
    for (let member = 0; member < members; member += 1) {
      vi.setSystemTime(Date.now() + 60_000);
      const askId = `open-ask-${message++}`;
      tasks.capture.openAsk({ id: askId, text: `About running work ${chain}, part ${member}.` });
      tasks.capture.attachAsk(askId, id, "tool:spawn_task");
      tasks.capture.closeAsk(askId, "closed");
      tasks.capture.setAskDelivery(askId, "covered");
    }
    if (chain < openCards)
      cardStore.upsert(card(`card-${id}`, id, `Running work ${chain} has a question`));
  }
  vi.setSystemTime(NOW);
  seedWaitingCrew(tasks, usage, waiting, NOW);
  const reviews = seedWaitingReviews(tasks, usage, inbox, pairs, NOW);

  if (large) {
    const notes = Math.round(LONG.taskEvents / LONG.tasks) - 2;
    // Do not fill the live-list cache in the fixture.
    const ids = [
      READER.id,
      "round-part",
      ...quiet,
      ...Array.from({ length: ROUND_QUEUED }, (_, i) => `round-${i}`),
      ...Array.from({ length: queued }, (_, i) => `queued-${i}`),
      ...Array.from({ length: running }, (_, i) => `running-${i}`),
      ...waiting,
      ...reviews.ids,
    ];
    for (let i = 0; i < ids.length; i += SEED_BATCH) {
      await new Promise((resolve) => setImmediate(resolve));
      seedOutsideCensus(
        db,
        db.transaction(() => {
          for (const taskId of ids.slice(i, i + SEED_BATCH))
            for (let n = 0; n < notes; n++)
              taskEvents.insert({
                taskId,
                at: NOW,
                actor: "crewmate",
                kind: "note",
                text: `Check ${n} of the upload retry.`,
                data: { news: false },
                feed: false,
              });
        }),
      );
    }
  }
  const meter = scaleMeter(db);
  const { measure, readings, payload } = meter;

  const supervisor = new CrewSupervisor({
    sessions: { pi: fakeSessionFactory() },
    bind: async (accountId) => fakeBinding(accountId),
    workspace: {
      removeTaskWorktree: async () => {},
      retireTaskWorktree: async () => ({ outcome: "removed" as const, kept: null }),
    } as unknown as WorkspaceService,
    repos,
    tasks,
    cardStore,
    inbox,
    paths,
    now,
    broadcastEvent: payload,
    broadcastCards: payload,
    cacheReadings: (taskId, limit) => usage.cacheReadings(taskId, limit),
  });
  const selfSourceDir = join(paths.userData, "self-source");
  mkdirSync(selfSourceDir, { recursive: true });
  const agent = new FirstmateAgent({
    paths,
    inbox,
    settings,
    modelRuntime: {} as ModelRuntime,
    availableModels: () => [{ provider: "fm-mock", id: "mock-1" }],
    quotaModels: () => undefined,
    quotaLine: () => "codex 62% weekly on_pace",
    repos,
    supervisor,
    tasks,
    broadcastEvent: payload,
    selfSourceDir,
    now,
  });
  // The answer-delivery check as the first mate builds it.
  const delivery = new AnswerDeliveryCheck({
    tasks,
    inbox,
    now,
    raiseNotice: (notice) => supervisor.cards.hostCards.raiseHostCard(notice),
    cardTitle: (cardId) => supervisor.cards.snapshot().find((shown) => shown.id === cardId)?.title,
    ending: supervisor.askEnding,
  });
  // The board as services.ts builds it, over the supervisor's facts.
  let pushed = 0;
  const protocol = new TaskProtocol({
    tasks,
    repos,
    cards: {
      listOpen: () => cardStore.listOpen(),
      snapshot: () => supervisor.cards.snapshot(),
      forTask: (taskId, extraIds, evidence) => cardStore.forTaskParts(taskId, extraIds, evidence),
      observationsForTask: (taskId) => cardStore.observationsForTaskParts(taskId),
    },
    workPosture: (record) => supervisor.postures.workPosture(record),
    place: (record) => supervisor.placement.taskPlace(record),
    computerMove: (record) => supervisor.moves.computerMoveFacts(record),
    runsOn: (record) => supervisor.placement.runsOnFact(record),
    broadcastEvent: payload,
    beforePush: () => supervisor.cards.flushBroadcast(),
    emit: (channel, data) => {
      payload(data);
      pushed =
        channel === "inf:tasks"
          ? taskBoardSchema.parse(data).tasks.length
          : taskBoardDeltaSchema.parse(data).upserts.length;
    },
    now,
  });
  let releasePush = protocol.holdPushes();
  // The minute pass as services.ts registers it: the crew's watchdog
  // checks and the work presentation refresh. A pass that starts async
  // work returns its promise, and the ticker runs each pass through its
  // steps, as services.ts's freeze recorder follows them (`PassSteps.run`):
  // these keep each promise for the count to await.
  const passWork: unknown[] = [];
  const ticker = new Ticker({
    now,
    timers: { repeat: () => 0, cancel: () => {} },
    steps: {
      passStarted: () => {},
      run: <T>(_name: string, step: () => T): T => {
        const result = step();
        passWork.push(result);
        return result;
      },
    },
  });
  let refreshes = 0;
  const presentation = new WorkPresentation({
    tasks,
    protocol,
    broadcastEvent: payload,
    step: (_name, run) => {
      refreshes += 1;
      return run();
    },
  });
  supervisor.watch.startWatchdog(ticker);
  ticker.register("work-presentation", TICK_PERIOD_MS, () => presentation.schedule());
  // The closed-task file passes as services.ts wires them: a pass at boot,
  // then one at each close. Each close's two passes read every task record
  // on the main thread, about 450 ms on the captain's record (INF-3032).
  const fileSweeps = [
    new ClosedTaskFiles({ paths, tasks, deleteInBackground: () => {}, now }),
    new TaskTempFiles({ paths, tasks, deleteInBackground: () => {}, now }),
  ];
  for (const sweeps of fileSweeps) {
    sweeps.watch();
    await sweeps.sweep();
  }
  // The first launch's crew facts as firstLaunch.ts wires them (INF-2338). A
  // record that lacks them, as every launch of the freeze journey's freshly
  // seeded record does, decides them at boot in the startup stretch, and a
  // fact still false is read again at each task close.
  const firstRun = new FirstRunService({
    settings,
    gateOpen: () => false,
    usable: () => true,
    hasActivity: () => true,
    ...crewFacts(tasks),
    createFirstCrewmateNote: () => {},
    now,
  });

  // A computer that runs work, as services.ts composes it, over a
  // connection that answers its roster: every contact reads what it holds
  // against the record (PlacedSessions.reach, INF-3040).
  const devices = new WorkDevices();
  let contact: (heard: { deviceId: string; contact: "in-reach" | "gone" }) => void = () => {};
  devices.attach({
    ask: async (_deviceId, channel) => {
      if (channel !== "inf:session:roster") throw new Error(`${channel} is not asked here`);
      // A connection's answer arrives in a later event-loop turn than its ask.
      await new Promise((resolve) => setImmediate(resolve));
      return {
        tasksDir: join(paths.userData, "there", "tasks"),
        worktreesDir: join(paths.userData, "there", "worktrees"),
        tasks: Array.from({ length: PLACED_CLOSED }, (_, index) => ({
          task: `placed-${index}`,
          open: false,
          closed: true,
          seq: 0,
        })),
      };
    },
    onWorkDevice: (listener) => {
      contact = listener;
      return () => {};
    },
    onViewDevice: () => () => {},
  });
  const accountSelectors = computerSelectors(() => null);
  const placed = new PlacedSessions({
    selectors: () => accountSelectors,
    tasks,
    paths,
    devices,
    profiles: { pi: PI_CONTROL_PROFILE },
    deviceName: () => "Work computer",
    projectName: (repoId) => repos.get(repoId)?.name,
    broadcastEvent: payload,
    now,
    log: () => {},
  });

  /**
   * The asynchronous work a read set off, each part awaited by its own
   * promise, in the order one part sets off the next: the minute pass's
   * own work, a contact's roster read, the closed-task file passes a close
   * starts, the presentation refresh any of them asks for, and the card
   * stack's order and presentation checks a task write sets off. Those
   * checks run once in the next event-loop turn and give no promise, so
   * one turn here lets them run inside the read that set them off; the
   * seeding's own then finish before the first count.
   */
  const settled = async () => {
    await Promise.all(passWork.splice(0));
    await placed.settled();
    for (const sweeps of fileSweeps) await sweeps.settled();
    vi.advanceTimersByTime(PRESENTATION_WAIT_MS);
    await presentation.settled();
    await new Promise((resolve) => setImmediate(resolve));
  };
  /**
   * A read whose task writes or minute pass ask for a presentation refresh:
   * the refresh runs in a later event-loop turn and is part of the read's
   * reads, so the count holds it only if it ran before the count ended.
   */
  const refreshed = async (read: () => void) => {
    const before = refreshes;
    read();
    await settled();
    expect(refreshes, "the presentation refresh it asked for ran within its count").toBeGreaterThan(
      before,
    );
  };

  try {
    vi.setSystemTime(NOW + TICK_PERIOD_MS);
    await settled();
    const touched: string[][] = [];
    const stop = tasks.onChange((change) => {
      const ids = change.taskIds.filter((id) => quiet.includes(id));
      if (ids.length) touched.push(ids.toSorted());
    });
    const restartedAt = now();
    await measure("restart idle clocks", async () => {
      supervisor.watch.reconcileIdle(now());
      await settled();
      return live;
    });
    stop();
    expect(touched).toEqual([quiet.toSorted()]);
    expect(quiet.map((id) => tasks.get(id)?.idleSince)).toEqual(quiet.map(() => restartedAt));
    await measure("idle minute", async () => {
      supervisor.watch.reconcileIdle(now());
      await settled();
      return live;
    });
    await measure("first mate context", () => {
      payload(agent.buildContextBlock());
      return active + openCards;
    });
    await measure("answer-delivery sweep", async () => {
      await delivery.sweep();
      await settled();
      return OPEN_MESSAGES;
    });
    await measure("minute pass", async () => {
      await refreshed(() => ticker.tick());
      return live;
    });
    // The looks' own pass, apart from the rest of the minute: each waiting
    // task reads its ledger rows, and the reviewer whose look is due finds it
    // already went for that request.
    await measure("quiet looks", () => {
      supervisor.watch.sendQuietLooks();
      return looking;
    });
    const looked = readings["quiet looks"]?.statements ?? new Map();
    const runsOf = (from: string) =>
      [...looked].filter(([sql]) => sql.includes(from)).reduce((sum, [, c]) => sum + c.runs, 0);
    // Each waiting crewmate reads its newest rows once. Each reviewer reads
    // them once, and once more for each of itself and its builder to tell a
    // stopped turn (`CrewFacts.stopped`). The reviewer whose look is due finds
    // it already went.
    expect({
      ledgerReads: runsOf("FROM usage_events"),
      onceReads: runsOf("FROM inbox_once WHERE ref = ? AND once_key = ?"),
      looksSent: [...waiting, ...reviews.ids].flatMap((id) => inbox.allFor(id)),
    }).toEqual({ ledgerReads: waiting.length + 3 * pairs, onceReads: reviews.due, looksSent: [] });
    await measure("task board update", () => {
      const board = protocol.board();
      payload(board);
      return board.tasks.length;
    });
    // The first push sends a snapshot. A write on another task then pushes a
    // delta and re-reads the unchanged open detail, including card evidence.
    const push = async () => {
      pushed = 0;
      releasePush();
      vi.advanceTimersByTime(BOARD_PUSH_COALESCE_MS);
      releasePush = protocol.holdPushes();
      await settled();
      const detail = protocol.detail("running-0");
      payload(detail);
      expect(pushed).toBeGreaterThan(0);
      return pushed + detail.events.length;
    };
    await measure("board snapshot and open detail", push);
    tasks.turns.recordReport("running-1", { text: "Checked the retry." });
    await measure("board delta and open detail", push);
    await measure("run's round", () => {
      expect(ruleNotes.roundOf(READER.id)).toHaveLength(ROUND_QUEUED + 2);
      return ROUND_QUEUED + 2;
    });
    const closing = "closing";
    seedTask(tasks, { id: closing, title: `Closing work ${closing}`, status: "idle" });
    await measure("task close", async () => {
      await refreshed(() =>
        tasks.close(closing, { status: "done", reason: "merged", actor: "host" }),
      );
      return 1;
    });
    // A merged close whose change declared a required action: the step
    // that files the captain's action task (INF-4224, where it read every
    // task inside the close). The captain then does the action, so the
    // next trigger does not inherit a different live set.
    const declaring = "declaring";
    seedTask(tasks, { id: declaring, title: `Declaring work ${declaring}`, status: "idle" });
    tasks.delivery.declareRequiredActions(declaring, {
      cardId: `card-${declaring}`,
      offerId: `offer-${declaring}`,
      actions: [REQUIRED_ACTION],
    });
    await measure("merged close with a required action", async () => {
      await refreshed(() =>
        tasks.close(declaring, { status: "done", reason: "merged", actor: "host" }),
      );
      return 1;
    });
    for (const filed of tasks.listWithRequirementFrom(declaring, [])) {
      const shown = tasks.delivery.presentCaptainAction(filed.id);
      if (!shown || !tasks.delivery.completeCaptainAction(filed.id, shown.generation, "confirmed"))
        throw new Error("The filed required action could not be confirmed");
    }
    await settled();
    // A work computer coming back in reach: its roster read against the record.
    await measure("work computer contact", async () => {
      contact({ deviceId: WORK_COMPUTER, contact: "gone" });
      contact({ deviceId: WORK_COMPUTER, contact: "in-reach" });
      await settled();
      return PLACED_CLOSED;
    });
    // A record without the crew facts, read as each such launch reads it.
    settings.setFirstRun({ welcomedAt: null, firstTurnAt: NOW, welcomeState: "skipped" });
    await measure("first-run crew facts", () => {
      firstRun.reconcile();
      return 1;
    });
    expect(tasks.listLive()).toHaveLength(live);
    expect(tasks.heldByLiveWork().size).toBe(live + heldClosed);
    expect(cardStore.listOpen()).toHaveLength(openCards);
    await measureProjects(meter, db, paths, repos, tasks, large ? LONG.projects : 2);
    await measureTracker(meter, paths, large);
    await measureLogins(meter, paths, tasks, large);
    console.info(
      "scale",
      JSON.stringify(
        { large, closed, live, held: live + heldClosed, openCards, readings },
        (key, value) => (key === "statements" ? undefined : value),
      ),
    );
    return readings;
  } finally {
    protocol.dispose();
    releasePush();
    presentation.dispose();
    await supervisor.disposeAll();
    db.close();
  }
}

const REQUIRED_ACTION = {
  id: "install-on-the-work-computer",
  target: "the work computer",
  title: "Install the new version on the work computer",
  consequence: "Until then the work computer runs the old version.",
  instructions: ["Open Infinitary on the work computer.", "Choose Update now."],
  criterion: "The work computer reports the new version.",
  prerequisites: [],
  completion: { kind: "manual" as const, label: "I installed it" },
};

function card(id: string, taskId: string, title: string): Card {
  return {
    id,
    taskId,
    author: "crewmate",
    priority: 30,
    title,
    meta: "crewmate",
    body: `<p>${title}.</p>`,
    actions: [],
    status: "ready",
    createdAt: Date.now(),
  };
}
