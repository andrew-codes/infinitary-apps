import { inLanguage } from "@shared/i18n/current";
import { formatNumber } from "@shared/i18n/format";
import { SOURCE_LANGUAGE } from "@shared/i18n/languages";
import * as m from "@shared/i18n/messages.generated";
import type { LeftoversReport } from "@shared/leftoverPrograms";
import { leftoversKept } from "@shared/leftoverPrograms";
import type {
  ComputerResourcesView,
  FseventsdReading,
  MachineShare,
  ProcessResources,
} from "@shared/resources";
import { FSEVENTSD_NOTICE_BYTES, memoryHeld, taskResourceWords } from "@shared/resources";
import type { TaskActivity, TaskStatus } from "@shared/tasks";
import type { WorkPosture } from "@shared/workPosture";
import type { TypedWake } from "../orchestrator/wakes";
import type { LeftBehindFacts } from "./leftBehindNotices";

/** A recorded close outcome, not a reading of what is running now. */
export type PressureLeftover = {
  id: string;
  taskId: string;
  key: string;
  report: LeftoversReport;
};

/** The once-names a memory warning's wakes go out under, read back after a restart. */
export const MEMORY_WARNING_PREFIX = "memory-warning:";
export const MEMORY_CLEAR_PREFIX = "memory-clear:";
const CRITICAL_SUFFIX = ":critical";

/**
 * How long a computer reads clear before its memory warning ends: the
 * captain's number (INF-4182's plan, "30 minutes"), never a setting.
 */
export const MEMORY_WARNING_CLEAR_MS = 30 * 60_000;

/**
 * How long warning or critical readings hold, with no normal reading
 * between, before a memory warning opens: the captain's numbers (INF-8213's
 * plan, "2 minutes" and "After 1 minute of critical"), never settings.
 */
export const MEMORY_WARNING_HOLD_MS = 2 * 60_000;
export const MEMORY_CRITICAL_HOLD_MS = 60_000;

/**
 * Warning or critical readings since the last fresh normal one, kept in
 * memory only, so a restart starts every stretch over.
 */
type Stretch = { since: number; criticalSince?: number };

/** One stretch of one computer short on memory, told once (docs/heavy-runs.md, "Capacity and pressure"). */
type Warning = {
  id: string;
  since: number;
  critical: boolean;
  /** When it last read warning or critical on the home's clock. */
  lastPressureAt: number;
};

/** A warning's ID: memory, the computer, and when it began on the home's clock. */
export function memoryWarningId(computerId: string | null, since: number): string {
  return `${MEMORY_WARNING_PREFIX}${computerId ?? "home"}:${since}`;
}

/**
 * INF-8213: a warning opens only once its stretch has held for the hold
 * time, or its critical readings for the critical hold; its ID and since
 * are the stretch's first high reading.
 * INF-4182: each memory warning has one ID and is told once, when it
 * opens. While it is open, only a first turn to critical is told again;
 * it ends, told once, when the computer reads normal after the clear time
 * without warning or critical. Open warnings are read back from the
 * names their wakes went out under, so a restart tells nothing again.
 */
export class ResourcePressure {
  private readonly warnings = new Map<string | null, Warning>();
  private readonly stretches = new Map<string | null, Stretch>();
  private readonly now: () => number;

  constructor(
    private readonly options: {
      taskKey: (id: string) => string;
      /** A task's status, its crewmate's activity and its work posture, read when the warning opens. */
      task?: (id: string) => PressureTaskFacts | undefined;
      leftovers?: (computerId: string | null) => PressureLeftover[];
      /** What finished tasks left on the computer now, which the notice carries when it names anything. */
      leftBehind?: (computerId: string | null) => Promise<LeftBehindFacts | undefined>;
      /** Queues a first mate wake; answers null when nothing new was queued. */
      notify: (wake: TypedWake) => unknown;
      activity: (fact: {
        computerId: string | null;
        label: string;
        pressure: "warning" | "critical" | "normal";
        text: string;
      }) => void;
      /** The home's clock. */
      now?: () => number;
      /** The once-names already queued that start with `prefix`. */
      heard?: (prefix: string) => string[];
    },
  ) {
    this.now = options.now ?? Date.now;
    this.readBack();
  }

  /**
   * Open warnings from the names their wakes went out under. Not knowing
   * what happened while the app was closed is not recovery, so an open
   * warning's last pressure is now.
   */
  private readBack(): void {
    const heard = this.options.heard;
    if (!heard) return;
    const ended = new Set(heard(MEMORY_CLEAR_PREFIX));
    const now = this.now();
    for (const name of heard(MEMORY_WARNING_PREFIX)) {
      const critical = name.endsWith(CRITICAL_SUFFIX);
      const id = critical ? name.slice(0, -CRITICAL_SUFFIX.length) : name;
      const split = id.lastIndexOf(":");
      const computer = id.slice(MEMORY_WARNING_PREFIX.length, split);
      const since = Number(id.slice(split + 1));
      if (!computer || !Number.isFinite(since)) continue;
      if (ended.has(clearOnce(id))) continue;
      const computerId = computer === "home" ? null : computer;
      const open = this.warnings.get(computerId);
      if (open && open.since > since) continue;
      if (open && open.since === since) {
        open.critical ||= critical;
        continue;
      }
      this.warnings.set(computerId, { id, since, critical, lastPressureAt: now });
    }
  }

  observe(view: ComputerResourcesView): void {
    const now = this.now();
    for (const { computerId, label, reading, load } of view.computers) {
      // A missing or stale reading is never a normal one.
      if (reading.status !== "fresh") continue;
      const pressure = reading.observation.memory.memoryPressure;
      if (!pressure) continue;
      const open = this.warnings.get(computerId);
      if (pressure === "normal") {
        this.stretches.delete(computerId);
        if (open && now - open.lastPressureAt >= MEMORY_WARNING_CLEAR_MS) {
          this.warnings.delete(computerId);
          this.end(computerId, label, open, now);
        }
        continue;
      }
      const stretch = this.stretches.get(computerId) ?? { since: now };
      if (pressure === "critical") stretch.criticalSince ??= now;
      this.stretches.set(computerId, stretch);
      // Critical counts only on a critical reading: a warning reading inside
      // a held critical stretch tells nothing about critical.
      const criticalHeld =
        pressure === "critical" &&
        stretch.criticalSince !== undefined &&
        now - stretch.criticalSince >= MEMORY_CRITICAL_HOLD_MS;
      if (open) {
        open.lastPressureAt = now;
        if (!criticalHeld || open.critical) continue;
        open.critical = true;
        this.tell(
          computerId,
          label,
          reading.observation,
          lineRuns(load),
          open,
          `${open.id}${CRITICAL_SUFFIX}`,
        );
        continue;
      }
      if (!criticalHeld && now - stretch.since < MEMORY_WARNING_HOLD_MS) continue;
      const warning: Warning = {
        id: memoryWarningId(computerId, stretch.since),
        since: stretch.since,
        critical: criticalHeld,
        lastPressureAt: now,
      };
      this.warnings.set(computerId, warning);
      this.tell(computerId, label, reading.observation, lineRuns(load), warning, warning.id);
    }
  }

  /** The warning's end: one wake that asks for no card, and one Activity line. */
  private end(computerId: string | null, label: string, warning: Warning, now: number): void {
    const queued = this.options.notify({
      facts: {
        kind: "memory-warning-ended",
        computerId,
        label,
        warning: { id: warning.id, since: new Date(warning.since).toISOString() },
        clearMinutes: MEMORY_WARNING_CLEAR_MS / 60_000,
        endedAt: new Date(now).toISOString(),
      },
      once: clearOnce(warning.id),
    });
    if (queued === null) return;
    this.options.activity({
      computerId,
      label,
      pressure: "normal",
      text: `${label} · Memory warning ended · Normal for ${MEMORY_WARNING_CLEAR_MS / 60_000} minutes`,
    });
  }

  private tell(
    computerId: string | null,
    label: string,
    observation: Extract<
      ComputerResourcesView["computers"][number]["reading"],
      { status: "fresh" }
    >["observation"],
    line: ReadonlyMap<string, LineRunState>,
    warning: Warning,
    once: string,
  ): void {
    // A critical reading before its hold opens a warning, never a critical one.
    const pressure = warning.critical ? "critical" : "warning";
    const processes = memoryUse(observation.processes);
    const tasks =
      processes?.status === "sampled"
        ? processes.tasks.map((task) => {
            const state = pressureTaskState(
              line.get(task.taskId),
              this.options.task?.(task.taskId),
            );
            return {
              ...task,
              key: this.options.taskKey(task.taskId),
              ...(state ? { state } : {}),
            };
          })
        : [];
    const machines: PressureMachine[] =
      processes?.status === "sampled"
        ? (processes.machines ?? []).map(({ taskIds, ...machine }) => ({
            ...machine,
            taskKeys: taskIds.map((taskId) => this.options.taskKey(taskId)),
          }))
        : [];
    const recordedLeftovers = this.options.leftovers?.(computerId) ?? [];
    const other = processes?.status === "sampled" ? processes.other : undefined;
    // Reading the computer's list first lets a close report it shows cleared
    // be marked resolved, so this notice no longer names it.
    const emit = (recorded: PressureLeftover[], leftBehind?: LeftBehindFacts) => {
      const queued = this.options.notify({
        facts: {
          kind: "resource-pressure" as const,
          computerId,
          label,
          pressure,
          warning: { id: warning.id, since: new Date(warning.since).toISOString() },
          tasks,
          ...(machines.length ? { machines } : {}),
          ...(observation.fseventsd ? { fseventsd: observation.fseventsd } : {}),
          ...(recorded.length
            ? { recordedLeftovers: recorded, leftoverUse: "unknown" as const }
            : {}),
          ...(processes?.status === "sampled"
            ? { other: processes.other, processCount: processes.processCount }
            : {}),
          ...(observation.memory.swapUsedBytes === undefined
            ? {}
            : { swapUsedBytes: observation.memory.swapUsedBytes }),
          ...(leftBehind &&
          leftBehind.stops.length + leftBehind.programs.length + leftBehind.runs.length
            ? { leftBehind }
            : {}),
        },
        once,
      });
      // Only a queued wake writes its line, so a restart cannot repeat one.
      if (queued === null) return;
      this.options.activity({
        computerId,
        label,
        pressure,
        text: pressureLine(label, pressure, tasks, other, recorded, observation.fseventsd),
      });
    };
    const listing = this.options.leftBehind?.(computerId);
    if (!listing) {
      emit(recordedLeftovers);
      return;
    }
    void listing
      .catch(() => undefined)
      .then((leftBehind) =>
        emit(
          leftBehind ? (this.options.leftovers?.(computerId) ?? []) : recordedLeftovers,
          leftBehind,
        ),
      );
  }
}

/**
 * What a task holding memory is doing, so the first mate can offer to ask an
 * idle one to shut down what it holds until needed (INF-13309 finding 2).
 * A heavy run waiting in the computer's line reads as waiting in line even
 * while its crewmate's turn runs, since that turn is blocked on the line.
 * Work that outlives its crewmate's turn - a background job, or a heavy run
 * running in the line - reads as working, so a simulator a running test uses
 * is never offered for shutting down.
 */
export type PressureTaskState = "working" | "idle" | "waiting-in-line";

export type PressureTaskFacts = {
  status: TaskStatus;
  activity: TaskActivity | null;
  posture?: WorkPosture;
};

type LineRunState = "waiting" | "running";

/** What a memory warning tells of each share: its graphics use says nothing about memory. */
function memoryUse(processes: ProcessResources | undefined): ProcessResources | undefined {
  if (processes?.status !== "sampled") return processes;
  const { graphicsFraction: _graphics, ...other } = processes.other;
  return {
    ...processes,
    tasks: processes.tasks.map(({ graphicsFraction: _share, ...task }) => task),
    other,
  };
}

/** Undefined for a task the record does not know or that has closed: its use is a leftover, not a holding. */
export function pressureTaskState(
  line: LineRunState | undefined,
  task: PressureTaskFacts | undefined,
): PressureTaskState | undefined {
  if (!task || task.status === "done" || task.status === "dropped") return undefined;
  if (line === "waiting") return "waiting-in-line";
  if (line === "running") return "working";
  if (task.activity === "running" || task.activity === "starting") return "working";
  const posture = task.posture;
  if (posture?.state === "active" && (posture.reason === "turn" || posture.reason === "job"))
    return "working";
  return "idle";
}

/** Each task's heavy run in a fresh reading of the computer's line; a waiting run outranks a running one. */
function lineRuns(
  load: ComputerResourcesView["computers"][number]["load"],
): Map<string, LineRunState> {
  const runs = new Map<string, LineRunState>();
  if (load?.status !== "fresh") return runs;
  for (const run of load.runs) {
    if (run.state === "waiting") runs.set(run.taskId, "waiting");
    else if (run.state === "running" && !runs.has(run.taskId)) runs.set(run.taskId, "running");
  }
  return runs;
}

/**
 * A machine open tasks tie, as the warning names it: its runtime, name and
 * size, and the keys of the tasks that tie it; two or more keys mean shared.
 */
export type PressureMachine = Omit<MachineShare, "taskIds"> & { taskKeys: string[] };

/** The name a warning's end goes out once under. */
function clearOnce(id: string): string {
  return `${MEMORY_CLEAR_PREFIX}${id.slice(MEMORY_WARNING_PREFIX.length)}`;
}

/** Current shares and recorded close outcomes are separate facts, never an invented attribution. */
export function pressureLine(
  label: string,
  pressure: "warning" | "critical",
  tasks: PressureTaskShare[],
  other: ProcessShare | undefined,
  recordedLeftovers: PressureLeftover[] = [],
  daemon?: FseventsdReading,
): string {
  const pressureHeading = `${label} · Memory pressure ${pressure}`;
  const runaway = daemon && daemon.footprintBytes > FSEVENTSD_NOTICE_BYTES;
  const heading = runaway
    ? m.fseventsdPressureLine({
        heading: pressureHeading,
        size: formatNumber(daemon.footprintBytes / 1024 ** 3, { maximumFractionDigits: 2 }),
      })
    : pressureHeading;
  if (recordedLeftovers.length) {
    const names = recordedLeftovers.map((leftover) => {
      const kept = leftoversKept(leftover.report);
      const names = [
        ...kept.stops.map(
          (stop) =>
            `stop "${stop.label}" ${stop.outcome === "failed" ? "failed" : "did not finish"}`,
        ),
        ...kept.programs.map((program) => `${program.name || "a program"} survived`),
      ];
      return `${leftover.key}: ${names.join(", ")}`;
    });
    return `${heading} · Leftovers recorded at close: ${names.join("; ")} · Current use unknown`;
  }
  const top = tasks.reduce<PressureTaskShare | undefined>(
    (most, task) => (most && memoryHeld(most) >= memoryHeld(task) ? most : task),
    undefined,
  );
  if (!other) return `${heading} · Task use unavailable`;
  if (!runaway && memoryHeld(other) > (top ? memoryHeld(top) : 0))
    return `${heading} · Programs not linked to open tasks use the most: ${englishUse(other)}`;
  if (!top) return heading;
  const who = tasks.length === 1 ? top.key : `${top.key} uses the most of ${tasks.length} tasks`;
  return `${heading} · ${who}: ${englishUse(top)}`;
}

type ProcessShare = Extract<ProcessResources, { status: "sampled" }>["other"];

/** The line around it is saved in English alone, so the use inside it stays English too. */
function englishUse(share: ProcessShare): string {
  return inLanguage(SOURCE_LANGUAGE, () => taskResourceWords(share));
}

export type PressureTaskShare = Extract<
  ProcessResources,
  { status: "sampled" }
>["tasks"][number] & { key: string; state?: PressureTaskState };
