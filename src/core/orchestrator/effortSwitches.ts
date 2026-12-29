import { type Said, said, saidLine } from "@shared/i18n/said";
import { offeringKey, type ReasoningChoice } from "@shared/modelSlots";
import type { EffortSwitch, EffortSwitchView } from "@shared/modelSwitch";
import { type Reasoning, reasoningWordInEnglish, reasoningWordPart } from "@shared/reasoning";
import type { TaskRecord } from "../storage/taskRecords";
import type { TaskRuntime } from "./crewRuntime";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import { reopenedOn } from "./reopenedOn";
import type { TaskMovesHost } from "./taskMoves";

type By = "captain" | "firstmate";
type Level = Reasoning["level"];
type Answer = { ok: true; text: string } | { ok: false; text: string };

export type EffortSwitchesDeps = {
  options: CrewSupervisorOptions;
  host: Pick<
    TaskMovesHost,
    | "now"
    | "runtime"
    | "releaseSession"
    | "forgetRuntime"
    | "resumeTask"
    | "deliverPendingToTask"
    | "carryOn"
    | "stopForSwitch"
    | "disposed"
    | "broadcastCrewCounts"
  >;
  /** Tasks moving now, shared with every other move (`TaskMoves.moving`). */
  moving: Set<string>;
  /** Switches whose work carries on once reopened, shared with the model switch's Switch now. */
  carrying: Set<string>;
  /** Another move or switch runs for the task now: its reopen reads the task's effort itself. */
  otherMove(taskId: string): boolean;
  providerName(provider: string): string;
};

/**
 * A started task's change of reasoning effort (docs/task-record.md,
 * "Changing a started task's effort"; INF-15298, the captain's pick
 * next-turn). The task's own effort (`override_reasoning`) takes the new
 * ask at once, so every reopen - a model switch, an account switch, a move
 * to another computer, a quit - opens at it. A conversation open at another
 * effort keeps working: the change waits on the record (`effort_switch`)
 * and, at the end of the running turn, the same conversation reopens on the
 * same model at the new effort. A reopen that already opened it there ends
 * the wait without another (`opened`). Keep puts back the effort before.
 */
export class EffortSwitches {
  /** Each reopen for a change of effort running now, by task. */
  private readonly runs = new Map<string, Promise<void>>();

  constructor(private readonly deps: EffortSwitchesDeps) {}

  /**
   * The effort a reopen of `record`'s conversation would open at now, as
   * the session's own opening caps it; undefined when the record cannot say,
   * such as for a model whose offered levels this Mac does not know under
   * Quick care.
   */
  private wanted(record: TaskRecord): Level | undefined {
    const asked = reopenedOn(this.deps, record);
    if (!asked.model || !asked.thinkingLevel) return undefined;
    const requested = asked.thinkingLevel as ReasoningChoice;
    const served = this.deps.options.router?.servedReasoning?.(
      asked.model,
      requested,
      asked.quick === true,
    );
    if (served) return served.level;
    return asked.quick ? undefined : requested;
  }

  /**
   * The effort a change goes to, for its words: what a reopen would open
   * at, else the level it asks for.
   */
  private target(record: TaskRecord): Level | undefined {
    return (
      this.wanted(record) ??
      reopenedOn(this.deps, record).thinkingLevel ??
      record.shape?.override_reasoning
    );
  }

  /** The effort the task's open conversation runs at, as its backend served it. */
  private running(runtime: TaskRuntime | undefined): Level | undefined {
    return runtime?.session?.reasoning()?.level;
  }

  private handle(record: TaskRecord): string {
    return `${record.key || record.id} "${record.title}"`;
  }

  /**
   * After the task's own effort changed by `by`'s ask (`update_task
   * reasoning`), from `before`: a conversation open at another effort waits
   * for its turn to end, or reopens now when no turn runs. Nothing waits for
   * a task with no conversation open here, whose next open reads the record,
   * nor for one already running at it, which ends a change still waiting.
   */
  asked(
    taskId: string,
    by: By,
    before: ReasoningChoice | undefined,
    beforePersistent?: EffortSwitch["beforePersistent"],
  ): Answer | undefined {
    const record = this.deps.options.tasks.get(taskId);
    if (record?.kind !== "work" || record.status !== "active") return undefined;
    const runtime = this.deps.host.runtime(taskId);
    // A reopen opening the conversation now holds no session yet; the ask
    // still waits, since the open began at the effort named before it.
    const opening = !runtime?.session && this.deps.otherMove(taskId);
    if (!runtime && !opening) return undefined;
    const handle = this.handle(record);
    const saved = record.shape?.effort_switch;
    // A change saved before the open began is the one that open serves.
    const waiting = opening && !saved?.opening ? undefined : saved;
    // An ask earlier in the same open already saved the level the open began at.
    const running = opening
      ? (waiting?.running ??
        this.target({
          ...record,
          shape: { ...record.shape, override_reasoning: before },
        } as TaskRecord))
      : (this.running(runtime) ?? waiting?.running);
    const wanted = this.wanted(record);
    if ((runtime?.session || opening) && wanted !== undefined && running === wanted) {
      if (waiting) {
        // The change it ends went to the effort named before this ask.
        const ended = this.target({
          ...record,
          shape: { ...record.shape, override_reasoning: before },
        } as TaskRecord);
        this.deps.options.tasks.placement.setEffortSwitch(taskId, null, {
          actor: by,
          ...keptLine(by, running, ended),
        });
      }
      // i18n-exempt: an answer to the first mate's tool, which no view shows (docs/i18n.md)
      return { ok: true, text: `${handle} already runs at ${word(running)} effort.` };
    }
    const next: EffortSwitch = {
      at: this.deps.host.now(),
      by,
      ...(running ? { running } : {}),
      // A new ask keeps the effort before the first one still waiting, which Keep puts back.
      ...(waiting ? (waiting.before ? { before: waiting.before } : {}) : before ? { before } : {}),
      ...((waiting ? waiting.beforePersistent : beforePersistent)
        ? { beforePersistent: waiting ? waiting.beforePersistent : beforePersistent }
        : {}),
      ...(opening ? { opening: true as const } : {}),
    };
    const to = this.target(record);
    this.deps.options.tasks.placement.setEffortSwitch(
      taskId,
      next,
      to ? { actor: by, ...askedLine(by, to) } : undefined,
    );
    if (!runtime || runtime.turn.busy || !runtime.session || this.deps.otherMove(taskId))
      return {
        ok: true,
        // i18n-exempt: an answer to the first mate's tool, which no view shows (docs/i18n.md)
        text: `${handle} reopens at ${to ? word(to) : "its new"} effort once its crewmate's turn ends.`,
      };
    void this.run(taskId);
    // i18n-exempt: an answer to the first mate's tool, which no view shows (docs/i18n.md)
    return { ok: true, text: `${handle} reopens at ${to ? word(to) : "its new"} effort now.` };
  }

  /**
   * The task's conversation opened, by whatever path: a change still
   * waiting that this open already serves is spent, with the line that says
   * so, so no second reopen follows at the turn's end.
   */
  opened(taskId: string, runtime: TaskRuntime): void {
    if (this.runs.has(taskId)) return;
    const record = this.deps.options.tasks.get(taskId);
    const waiting = record?.shape?.effort_switch;
    if (!record || !waiting) return;
    const served = runtime.session?.reasoning();
    if (!served || served.level !== this.wanted(record)) {
      // The open has ended: the next open serves this change, so it is no
      // longer one asked during an open.
      if (waiting.opening)
        this.deps.options.tasks.placement.setEffortSwitch(taskId, unmarked(waiting));
      return;
    }
    this.deps.options.tasks.placement.setEffortSwitch(taskId, null, {
      actor: waiting.by,
      ...changedLine(waiting.by, waiting.running, served.level),
      feed: true,
      ...(record.model ? { reasoning: { model: record.model, reasoning: served } } : {}),
    });
  }

  /** Whether a change of effort waits for this task's turn to end. */
  waits(taskId: string): boolean {
    return this.deps.options.tasks.get(taskId)?.shape?.effort_switch !== undefined;
  }

  isRunning(taskId: string): boolean {
    return this.runs.has(taskId);
  }

  /** A waiting change as the record shows it (`TaskView.effortSwitch`). */
  view(record: TaskRecord): EffortSwitchView | undefined {
    const waiting = record.shape?.effort_switch;
    if (!waiting || record.status !== "active") return undefined;
    const to = this.target(record);
    if (!to) return undefined;
    const running = this.running(this.deps.host.runtime(record.id)) ?? waiting.running;
    return {
      to,
      ...(running ? { running } : {}),
      state: this.runs.has(record.id) ? "switching" : "waiting",
    };
  }

  /**
   * The record's Change now, the captain's choice: the running turn ends as
   * the Crewmate tab's Stop ends it, keeping a kept merge approval, the
   * conversation reopens at that turn's end, and the work carries on. With no
   * turn running it reopens at once.
   */
  async now(taskId: string): Promise<Answer> {
    const record = this.deps.options.tasks.get(taskId);
    // i18n-exempt: an answer to the first mate's tool, which no view shows (docs/i18n.md)
    if (!record) return { ok: false, text: `Unknown task "${taskId}".` };
    const handle = this.handle(record);
    const ok = {
      ok: true as const,
      // i18n-exempt: an answer to the first mate's tool, which no view shows (docs/i18n.md)
      text: `${handle} reopens at its new effort once its turn ends.`,
    };
    if (this.runs.has(taskId)) return ok;
    if (!record.shape?.effort_switch) return { ok: false, text: noEffortWaiting(handle) };
    this.deps.carrying.add(taskId);
    if (this.deps.host.runtime(taskId)?.turn.busy) {
      const stopped = await this.deps.host.stopForSwitch(taskId);
      if (stopped.ok) return ok;
      this.deps.carrying.delete(taskId);
      return { ok: false, text: stopped.text || noEffortWaiting(handle) };
    }
    void this.run(taskId);
    return ok;
  }

  /**
   * Keep: ends the change still waiting and puts back the task's own effort
   * from before it, so the conversation goes on at the effort it runs at. A
   * reopen already under way is past keeping.
   */
  keep(taskId: string, by: By): Answer {
    const record = this.deps.options.tasks.get(taskId);
    // i18n-exempt: an answer to the first mate's tool, which no view shows (docs/i18n.md)
    if (!record) return { ok: false, text: `Unknown task "${taskId}".` };
    const handle = this.handle(record);
    const waiting = record.shape?.effort_switch;
    if (!waiting || this.runs.has(taskId)) return { ok: false, text: noEffortWaiting(handle) };
    const to = this.target(record);
    const running = this.running(this.deps.host.runtime(taskId)) ?? waiting.running;
    this.deps.carrying.delete(taskId);
    this.deps.options.tasks.placement.setEffortSwitch(
      taskId,
      null,
      { actor: by, ...keptLine(by, running, to) },
      {
        override_reasoning: waiting.before,
        override_persistent: waiting.beforePersistent ? true : undefined,
        persistent_since: waiting.beforePersistent?.since,
      },
    );
    return {
      ok: true,
      // i18n-exempt: an answer to the first mate's tool, which no view shows (docs/i18n.md)
      text: `${handle} keeps ${running ? word(running) : "its"} effort; its change of effort ended.`,
    };
  }

  /**
   * The waiting change runs now, at its turn's end (`deliver` is the
   * boundary's own delivery, for when it cannot run): a conversation open at
   * the new effort already ends it; otherwise the session is let go and the
   * same conversation reopens on the same model and account at the effort a
   * reopen reads (`reopenedOn`), then takes what waits on its lane, or
   * carries the work on after Change now. A turn begun again first keeps it
   * waiting; a quit keeps it for the next open, which reads the new effort.
   */
  run(taskId: string, deliver?: () => void): Promise<void> {
    const joined = this.runs.get(taskId);
    if (joined) return joined;
    const record = this.deps.options.tasks.get(taskId);
    const waiting = record?.shape?.effort_switch;
    const runtime = this.deps.host.runtime(taskId);
    // Another move's reopen carries the change, and a turn begun again keeps
    // it waiting: the boundary delivers as it would have.
    if (!record || !waiting || this.deps.otherMove(taskId) || runtime?.turn.busy) {
      deliver?.();
      return Promise.resolve();
    }
    const run = this.reopen(taskId, record, waiting, runtime);
    this.runs.set(taskId, run);
    const ended = () => {
      if (this.runs.get(taskId) === run) this.runs.delete(taskId);
      this.deps.host.broadcastCrewCounts();
    };
    run.then(ended, ended);
    this.deps.host.broadcastCrewCounts();
    return run;
  }

  private async reopen(
    taskId: string,
    record: TaskRecord,
    waiting: EffortSwitch,
    runtime: TaskRuntime | undefined,
  ): Promise<void> {
    const { options, host, moving, carrying } = this.deps;
    moving.add(taskId);
    /** The quit came first: the change keeps waiting for the next open. */
    let waits = false;
    try {
      const wanted = this.wanted(record);
      const served = runtime?.session?.reasoning();
      if (runtime?.session && served && served.level === wanted) {
        options.tasks.placement.setEffortSwitch(taskId, null, {
          actor: waiting.by,
          ...changedLine(waiting.by, waiting.running, served.level),
          feed: true,
          ...(record.model ? { reasoning: { model: record.model, reasoning: served } } : {}),
        });
        if (carrying.has(taskId)) host.carryOn(runtime);
        else host.deliverPendingToTask(runtime);
        return;
      }
      if (host.disposed()) {
        waits = true;
        return;
      }
      const asked = reopenedOn(this.deps, record);
      if (runtime) {
        host.releaseSession(runtime);
        host.forgetRuntime(taskId);
      }
      // The same model, account and conversation, at the effort the record
      // names now: a move target, so a computer that runs work opens it anew
      // at that effort rather than reattaching to the one it holds.
      const accountId = runtime?.accountId ?? record.accountId ?? undefined;
      const resumed = await host.resumeTask(
        taskId,
        "switch-reopen",
        asked.model && asked.thinkingLevel
          ? {
              model: asked.model,
              thinkingLevel: asked.thinkingLevel,
              ...(asked.quick ? { quick: true as const } : {}),
              ...(accountId ? { accountId } : {}),
              providerName: this.deps.providerName(asked.model.provider),
            }
          : undefined,
      );
      const opened = resumed.session?.reasoning();
      const model = asked.model ? offeringKey(asked.model) : record.model;
      // An ask that landed while the conversation opened keeps waiting unless
      // this open already serves it: the first mate was told it applies.
      const now = options.tasks.get(taskId);
      const newer = now?.shape?.effort_switch;
      const kept =
        now && newer && newer.at !== waiting.at && opened?.level !== this.wanted(now)
          ? unmarked(newer)
          : null;
      options.tasks.placement.setEffortSwitch(taskId, kept, {
        actor: waiting.by,
        ...changedLine(waiting.by, waiting.running, opened?.level ?? this.target(record)),
        feed: true,
        ...(opened && model ? { reasoning: { model, reasoning: opened } } : {}),
      });
      if (carrying.has(taskId)) host.carryOn(resumed);
      else host.deliverPendingToTask(resumed);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      const failed = saidLine(said("crewmateEffortReopenFailed", { message }));
      options.tasks.note(taskId, failed.text, { news: true, data: { said: failed.said } });
      options.broadcastEvent({
        type: "firstmate_note",
        // i18n-exempt: served to the first mate, whose words stay English (docs/i18n.md)
        text: `Task ${record.title} could not change its effort: ${message}`,
        taskId,
      });
    } finally {
      // The change this run carried out is spent whatever happened, unless a
      // quit keeps it; one asked since stays.
      if (!waits) {
        carrying.delete(taskId);
        const now = options.tasks.get(taskId)?.shape?.effort_switch;
        if (now?.at === waiting.at) options.tasks.placement.setEffortSwitch(taskId, null);
      }
      moving.delete(taskId);
      host.broadcastCrewCounts();
    }
  }
}

/** A change asked during an open, once that open has ended. */
function unmarked(change: EffortSwitch): EffortSwitch {
  const { opening: _ended, ...rest } = change;
  return rest;
}

/** An effort's word inside an English sentence. */
function word(level: Level): string {
  return reasoningWordInEnglish({ level }).toLowerCase();
}

type Line = { text: string; said: Said };

/** The Activity line of a change of effort asked while the crewmate's conversation runs. */
export function effortAskedLine(by: By, to: Level): Line {
  const part = reasoningWordPart(to);
  return saidLine(
    by === "captain"
      ? said("crewmateEffortAskedCaptain", { to: part })
      : said("crewmateEffortAskedFirstmate", { to: part }),
  );
}
const askedLine = effortAskedLine;

/** The Activity line of Keep, or of an ask for the effort it runs at, which ended a waiting change. */
export function effortKeptLine(by: By, running: Level | undefined, to: Level | undefined): Line {
  const was = reasoningWordPart(to ?? "default");
  if (!running)
    return saidLine(
      by === "captain"
        ? said("crewmateEffortKeptCurrentCaptain", { to: was })
        : said("crewmateEffortKeptCurrentFirstmate", { to: was }),
    );
  const kept = reasoningWordPart(running);
  return saidLine(
    by === "captain"
      ? said("crewmateEffortKeptCaptain", { running: kept, to: was })
      : said("crewmateEffortKeptFirstmate", { running: kept, to: was }),
  );
}
const keptLine = effortKeptLine;

/** The Activity and feed line of the reopen that carried a change of effort out. */
export function effortChangedLine(by: By, from: Level | undefined, to: Level | undefined): Line {
  const now = reasoningWordPart(to ?? "default");
  if (!from)
    return saidLine(
      by === "captain"
        ? said("crewmateEffortChangedToCaptain", { to: now })
        : said("crewmateEffortChangedToFirstmate", { to: now }),
    );
  const was = reasoningWordPart(from);
  return saidLine(
    by === "captain"
      ? said("crewmateEffortChangedCaptain", { from: was, to: now })
      : said("crewmateEffortChangedFirstmate", { from: was, to: now }),
  );
}
const changedLine = effortChangedLine;

export function noEffortWaiting(handle: string): string {
  // i18n-exempt: an answer to the first mate's tool, which no view shows (docs/i18n.md)
  return `${handle} has no change of effort still waiting.`;
}

/** The task's Persistent before an effort change, which Keep puts back with its budget. */
export function persistentBefore(
  shape:
    | {
        override_reasoning?: string | null | undefined;
        override_persistent?: boolean | null | undefined;
        persistent_since?: number | null | undefined;
      }
    | null
    | undefined,
): EffortSwitch["beforePersistent"] {
  if (shape?.override_reasoning !== "max" || shape.override_persistent !== true) return undefined;
  return typeof shape.persistent_since === "number" ? { since: shape.persistent_since } : {};
}
