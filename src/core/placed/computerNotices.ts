import type { DiskObservation } from "@shared/diskResources";
import type { FmEvent } from "@shared/events";
import { said, saidLine } from "@shared/i18n/said";
import type { LoadStopCause } from "@shared/load";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { type ComputerResourcesView, FSEVENTSD_NOTICE_BYTES } from "@shared/resources";
import type { WorkPosture } from "@shared/workPosture";
import type { PairingHours } from "../devices/pairingHours";
import type { CardService } from "../orchestrator/cardService";
import type { ComputerMoveEligibility } from "../orchestrator/computerMoveEligibility";
import { keptOn } from "../orchestrator/lineKeep";
import type { TaskMoves } from "../orchestrator/taskMoves";
import type { TypedWake } from "../orchestrator/wakes";
import type { InboxStore } from "../storage/inboxStore";
import type { TaskRecord } from "../storage/taskRecords";
import type { LeftBehindHere } from "../tasks/leftBehind";
import type { TaskService } from "../tasks/taskService";
import { CaptureStopNotices } from "./captureStopNotices";
import type { ComputerResources } from "./computerResources";
import { type CrewMemoryFacts, CrewMemoryNotices } from "./crewMemoryNotices";
import { type DiskComputerSample, DiskWarning } from "./diskWarning";
import { GraphicsRunNotice, type LiveRunFacts } from "./graphicsRunNotice";
import { finishedTask, LineBlocked, leftBehindReader } from "./leftBehindNotices";
import { LineStoppedNotice } from "./lineStoppedNotice";
import { type LineReach, LineWait } from "./lineWait";
import { OverAskNotice } from "./overAskNotice";
import { recordedPressureLeftovers, resolveClearedLeftovers } from "./pressureLeftovers";
import { PrivacyWaitNotices } from "./privacyWaitNotices";
import { QuietRun } from "./quietRun";
import { ResourcePressure } from "./resourcePressure";
import type { WaitingMovesFeed } from "./waitingMoves";
import type { WorkDevices } from "./workDevices";
import { hoursOpen } from "./workHours";

/**
 * Resource notices share the home's feed, independently of work admission.
 */
export function attachComputerNotices(
  feed: {
    attachPressure: (
      observe: (view: ComputerResourcesView) => void,
      disk: (sample: DiskComputerSample) => void,
    ) => void;
    computerResourceFeed: {
      snapshot: () => ComputerResourcesView;
      readNext?: (computerIds: readonly (string | null)[]) => Promise<unknown>;
    };
    computerResources: Pick<ComputerResources, "acknowledgeDisk">;
    /** Each computer's own work hours; a feed without them reads as any time. */
    pairing?: { hours: Pick<PairingHours, "of"> };
  },
  options: {
    tasks: Pick<
      TaskService,
      | "get"
      | "resolve"
      | "leftoverNotes"
      | "resolveLeftoverNote"
      | "note"
      | "noteProgress"
      | "together"
    >;
    /** The move card's id in its series, past the ones the captain already answered. */
    cards?: Pick<CardService, "offerCardId">;
    here: Pick<LeftBehindHere, "list">;
    moves: Pick<TaskMoves, "readMoveOptions"> & {
      eligibility: Pick<ComputerMoveEligibility, "moveWouldWaitFor">;
    };
    work: Pick<WorkDevices, "ask" | "inReach" | "takesCurrentWork">;
    /** Queues a first mate wake; answers null when nothing new was queued. */
    notify: (wake: TypedWake) => unknown;
    /** Sends a task's crewmate a wake through the task's own lane. */
    steer: (taskId: string, wake: TypedWake) => unknown;
    /** Tells a task's crewmate its program was held, stopped or ended (`CrewMemoryNotices`, `CaptureStopNotices`, `PrivacyWaitNotices`). */
    steerProgram?: (taskId: string, wake: TypedWake) => unknown;
    /**
     * Tells a task's crewmate its run is past its ask or fills the graphics chip,
     * reaching one that waits on the run (`OverAskNotice`, `GraphicsRunNotice`).
     */
    steerOverAsk: (taskId: string, wake: TypedWake & { facts: LiveRunFacts }) => unknown;
    inbox: Pick<InboxStore, "wokenNames" | "wokenTimes" | "recordOnce" | "woken">;
    broadcast: (event: FmEvent) => void;
    observeDaemon?: (view: ComputerResourcesView) => void;
    /** A task's work posture, so a memory warning reads a background job as working. */
    workPosture?: (record: TaskRecord) => WorkPosture;
    onHomeMac?: (computerId: string) => boolean;
    /** The app's own moves of Automatic work waiting in a line (`WaitingMoves`), by the reach the line's card reads. */
    waitingMoves?: (reach: LineReach) => WaitingMovesFeed;
  },
): void {
  const { tasks, inbox } = options;
  const now = feed.computerResourceFeed.snapshot();
  const heard = (prefix: string) => inbox.wokenNames("", prefix);
  const finished = finishedTask((id) => tasks.get(id));
  const leftBehind = leftBehindReader({
    here: options.here,
    work: options.work,
    finished,
    resolve: (computerId, kept) => resolveClearedLeftovers(tasks, computerId, kept),
  });
  const resourcePressure = new ResourcePressure({
    taskKey: (id) => tasks.resolve(id)?.key ?? id,
    task: (id) => {
      const record = tasks.get(id);
      if (!record) return undefined;
      const posture = options.workPosture?.(record);
      return { status: record.status, activity: record.activity, ...(posture ? { posture } : {}) };
    },
    leftovers: (computerId) => recordedPressureLeftovers(tasks, computerId),
    leftBehind,
    notify: options.notify,
    heard,
    activity: (fact) =>
      options.broadcast({
        type: "firstmate_note",
        text: fact.text,
        ...(fact.pressure === "normal" ? {} : { tone: "warn" as const }),
      }),
  });
  const diskWarning = new DiskWarning({
    acknowledge: (id, receipt) => feed.computerResources.acknowledgeDisk(id, receipt),
    notify: options.notify,
    heard,
    remember: (name) => inbox.recordOnce("", name),
    openTask: (id) => {
      const task = tasks.get(id);
      return task?.status === "open" || task?.status === "active";
    },
    activity: ({ label, filling }) =>
      options.broadcast({
        type: "firstmate_note",
        ...saidLine(said(filling ? "feedDiskFilling" : "feedDiskLow", { computer: label })),
        tone: "warn",
      }),
  });
  const lineStopped = new LineStoppedNotice({
    remember: (name) => inbox.recordOnce("", name),
    activity: ({ label, cause }) =>
      options.broadcast({
        type: "firstmate_note",
        ...saidLine(said(LINE_STOPPED_WORDS[cause], { computer: label })),
        tone: "warn",
      }),
  });
  const fseventsdPrefix = "fseventsd-high-footprint:";
  const heardDaemon = new Set(heard(fseventsdPrefix));
  const observePauses = (computerId: string | null, label: string, sample?: DiskObservation) => {
    const pauses = sample?.disk.paused;
    if (!sample || !pauses?.length) return;
    const recorded: string[] = [];
    for (const pause of pauses) {
      if (!tasks.get(pause.taskId)) continue;
      const once = `disk-pause:${pause.id}:floor`;
      tasks.together(() => {
        if (!inbox.recordOnce(pause.taskId, once)) return;
        const line = saidLine(said("feedDiskWriterPaused", { program: pause.program }));
        tasks.note(pause.taskId, line.text, {
          news: true,
          feed: true,
          data: { ...line, feedLine: true, diskPause: pause },
        });
      });
      recorded.push(pause.id);
      options.notify({ once, facts: { kind: "disk-floor-paused", computerId, label, pause } });
    }
    if (!recorded.length) return;
    feed.computerResources.acknowledgeDisk(computerId, {
      epoch: sample.epoch,
      through: sample.sequence,
      volumes: [],
      pauses: recorded,
    });
  };
  const kept = keptOn(tasks);
  const reach: LineReach = {
    snapshot: () => feed.computerResourceFeed.snapshot(),
    readNext: async (id) => feed.computerResourceFeed.readNext?.([id]),
    takesWork: (id) => options.work.inReach(id) && options.work.takesCurrentWork(id),
    inHours: (id) => hoursOpen(feed.pairing?.hours.of(id), Date.now()),
    moveDestinations: async (taskId, computers) => {
      const idOf = (computerId: string | null) => computerId ?? RUNS_ON_THIS_MAC;
      const move = await options.moves.readMoveOptions(
        taskId,
        new Set(computers.map(({ computerId }) => idOf(computerId))),
      );
      if (!move.ok) return [];
      const eligible = new Set(
        move.destinations.filter(({ unavailable }) => !unavailable).map(({ id }) => id),
      );
      return computers.flatMap(({ computerId, label }) =>
        eligible.has(idOf(computerId)) ? [{ computerId, label }] : [],
      );
    },
  };
  const waitingMoves = options.waitingMoves?.(reach);
  const lineBlocked = new LineBlocked({ finished, leftBehind, notify: options.notify });
  const lineWait = new LineWait({
    task: (id) => {
      const task = tasks.get(id);
      return (
        task && {
          key: task.key || task.id,
          taskState: task.status === "done" || task.status === "dropped" ? "finished" : "open",
        }
      );
    },
    ...(options.cards
      ? { cardId: (stable: string) => options.cards?.offerCardId(stable) ?? stable }
      : {}),
    ...reach,
    // The app moves Automatic work itself, so the line's card offers only the rest.
    kept: (taskId, computerId) =>
      kept(taskId, computerId) || waitingMoves?.movesItself(taskId) === true,
    waitsFor: (taskId) => options.moves.eligibility.moveWouldWaitFor(taskId),
    notify: options.notify,
    heard,
  });
  const open = (id: string) => {
    const status = tasks.get(id)?.status;
    return status === "open" || status === "active";
  };
  const woken = (taskId: string, once: string) => inbox.woken(taskId, once);
  const quietRun = new QuietRun({ open, woken, steer: options.steer });
  const overAsk = new OverAskNotice({ open, woken, steer: options.steerOverAsk });
  const graphicsRun = new GraphicsRunNotice({ open, woken, steer: options.steerOverAsk });
  const steerProgram = options.steerProgram;
  const crewMemory = steerProgram
    ? new CrewMemoryNotices({
        open,
        recordOnce: (taskId, once) => inbox.recordOnce(taskId, once),
        activity: (taskId, facts) => crewMemoryActivity(tasks, taskId, facts),
        steer: steerProgram,
      })
    : undefined;
  const captureStops = new CaptureStopNotices({
    open,
    recordOnce: (taskId, once) => inbox.recordOnce(taskId, once),
    activity: (taskId, line) =>
      tasks.note(taskId, line.text, { news: true, feed: true, data: { ...line, feedLine: true } }),
    general: (line) => options.broadcast({ type: "firstmate_note", ...line, tone: "warn" }),
    steer: steerProgram,
  });
  const privacyWaits = new PrivacyWaitNotices({
    open,
    heard,
    recordOnce: (once) => inbox.recordOnce("", once),
    together: (write) => tasks.together(write),
    progress: (taskId, line, { state, question }) =>
      tasks.noteProgress(taskId, line.text, "host", undefined, {
        macosPrivacy: state,
        question,
        said: line.said,
      }),
    note: (taskId, line) => tasks.note(taskId, line.text, { news: true, data: line }),
    activity: (line) => options.broadcast({ type: "firstmate_note", ...line, tone: "warn" }),
    wokenAt: (taskId, once) => inbox.wokenTimes(taskId, once).at(-1)?.at,
    recordWake: (taskId, once) => {
      const told = inbox.wokenTimes(taskId, once).length;
      inbox.recordOnce(taskId, told === 0 ? once : `${once}:again:${told}`);
    },
    steer: steerProgram,
  });
  const observe = (view: ComputerResourcesView): void => {
    const home = view.computers.find(({ computerId }) => computerId === null);
    const homeHasDaemon = home?.reading.status === "fresh" && home.reading.observation.fseventsd;
    const fallback = homeHasDaemon
      ? undefined
      : view.computers.find(
          ({ computerId, reading }) =>
            computerId !== null &&
            options.onHomeMac?.(computerId) &&
            reading.status === "fresh" &&
            reading.observation.fseventsd,
        );
    const computers = view.computers.filter(({ computerId }) =>
      computerId === null ? !fallback : !options.onHomeMac?.(computerId),
    );
    if (fallback)
      computers.push({ ...fallback, computerId: null, label: home?.label ?? fallback.label });
    options.observeDaemon?.({ computers });
    for (const { computerId, label, reading } of computers) {
      if (reading.status !== "fresh") continue;
      const {
        fseventsd: daemon,
        memory: { swapUsedBytes },
      } = reading.observation;
      if (!daemon || daemon.footprintBytes <= FSEVENTSD_NOTICE_BYTES) continue;
      const once = `${fseventsdPrefix}${computerId ?? "home"}:${daemon.pid}:${daemon.started}`;
      if (heardDaemon.has(once)) continue;
      options.notify({
        once,
        facts: { kind: "fseventsd-high-footprint", computerId, label, daemon, swapUsedBytes },
      });
      heardDaemon.add(once);
    }
    resourcePressure.observe(view);
    lineBlocked.observe(view);
    lineWait.observe(view);
    void waitingMoves?.observe(view).catch((caught: unknown) => {
      console.warn("[load] waiting work could not be moved yet:", caught);
    });
    quietRun.observe(view);
    overAsk.observe(view);
    graphicsRun.observe(view);
    crewMemory?.observe(view);
    captureStops.observe(view);
    privacyWaits.observe(view);
    diskWarning.observe(view);
    lineStopped.observe(view);
    for (const { computerId, label, reading } of view.computers)
      if (reading.status === "fresh" && reading.observation.disk)
        observePauses(computerId, label, {
          ...reading.observation,
          disk: reading.observation.disk,
        });
  };
  feed.attachPressure(observe, (sample) => {
    diskWarning.observeDisks([sample], false);
    observePauses(sample.computerId, sample.label, sample.sample);
  });
  observe(now);
}

const LINE_STOPPED_WORDS = {
  "disk-full": "feedLoadLineStoppedDiskFull",
  "not-writable": "feedLoadLineStoppedNotWritable",
  unreadable: "feedLoadLineStoppedUnreadable",
  other: "feedLoadLineStoppedOther",
} as const satisfies Record<LoadStopCause, string>;

/** Writes a crew memory event's one Activity line on its task. */
export function crewMemoryActivity(
  tasks: Pick<TaskService, "note">,
  taskId: string,
  facts: CrewMemoryFacts,
): void {
  const line = saidLine(crewMemoryLine(facts));
  tasks.note(taskId, line.text, { news: true, feed: true, data: { ...line, feedLine: true } });
}

/** A crew memory event's Activity line, naming the program where the computer could. */
function crewMemoryLine(facts: CrewMemoryFacts) {
  const { program } = facts;
  if (facts.refused)
    return program === undefined
      ? said("feedCrewMemoryRefusedAny")
      : said("feedCrewMemoryRefused", { program });
  if (facts.event === "held")
    return program === undefined
      ? said("feedCrewMemoryHeldAny")
      : said("feedCrewMemoryHeld", { program });
  return program === undefined
    ? said("feedCrewMemoryStoppedAny")
    : said("feedCrewMemoryStopped", { program });
}
