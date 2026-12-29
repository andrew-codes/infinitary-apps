import type { DropTaskReview } from "@shared/cards";
import { englishOf, type Said, said, saidLine } from "@shared/i18n/said";
import type { TASK_CARD_VIA } from "@shared/provenance";
import type { Reasoning } from "@shared/reasoning";
import {
  DROP_BEFORE_START,
  DROP_WORDS,
  dropIneligibleRefusal,
  dropMissingRefusal,
  dropReviewKeys,
  sameDropReview,
} from "@shared/recordDrop";
import type { WorkShape } from "@shared/routingPolicy";
import {
  type BacklogStart,
  backlogActivitySaid,
  CAPTAIN_STOP_ACTIVITY_SAID,
  captainStopRefusal,
  crewStopActivity,
  leftBacklogActivitySaid,
  QUEUE_POLICY,
  QUEUED_ACTIVITY_SAID,
  queueClosedRefusal,
  queueMissingRefusal,
  queuePartsRefusal,
  queueStartedBacklogRefusal,
  queueStartedRefusal,
  startedOnActivity,
  UNQUEUED_ACTIVITY_SAID,
} from "@shared/taskQueue";
import {
  CAPTAIN_PART_REF,
  type CaptainPart,
  type CrewStop,
  crewStopSchema,
  isUnstartedWork,
} from "@shared/tasks";
import { START_GO_REF, type TaskEventActor } from "../storage/taskEventStore";
import type { TaskGate, TaskRecord } from "../storage/taskRecords";
import {
  noticeWithoutRoom,
  roomRetryDue,
  type SavedStartNotice,
  type StartRoom,
  triedBefore,
} from "./roomRetry";
import { START_AGAIN_KEY, TaskGraphRefusal } from "./taskGraph";
import { runsInAsSaved } from "./taskRunsIn";
import { TaskService } from "./taskService";
import { keyOrId, type TaskWriter } from "./taskWriter";

/** Who gave a task's first start a go that outlasts a wait (`TaskStarts.recordGo`). */
export type StartGo = "captain" | "firstmate" | "as-is";
/** The folded line of the captain's queue, whose go waits for the task's waits to end. */
export const QUEUED_GO_LINE = saidLine(said("recordGoQueued"));
/** The folded line of a requested first start that ended short of its claim, by who asked. */
export const REQUESTED_GO_LINES = {
  captain: saidLine(said("recordGoCaptain")),
  firstmate: saidLine(said("recordGoFirstmate")),
} as const;

const PROGRAM_STARTED_SAID = said("recordStatusProgramStarted");
const STARTING_SAID = said("recordStatusStarting");

/** The record's status line when a start whose outcome is unknown goes back to the queue. */
export const UNCONFIRMED_START_RETURNED = "returned to the queue - the start was not confirmed";
/** The same line for a start a quit cut short, found at the next launch. */
const UNFINISHED_START_RETURNED = "returned to the queue - the start did not finish";

/**
 * How a start that began no crewmate ends (INF-3307's audit, row 4), which
 * `TaskStarts.returnStart` writes in one place. Every outcome leaves the
 * task open and never started, so its record offers Drop task:
 * - `retry`: the outcome is unknown, not a failure, and whatever started it
 *   tries again; its line reaches Activity only with `feed`, as one a quit
 *   cut short does. With `backlog`, nothing starts it again by itself: it
 *   waits in the backlog for your Start, as after the person at the computer
 *   it runs on said Not now (docs/managed-policy.md, "A yes on this computer").
 * - `held`: it waits behind a gate, such as a sign-in, that clears it.
 * - `failed`: Could not start, back in the backlog for your word. With
 *   `feed`, Activity says so with its reason: the queue's own start, which
 *   nobody asked for (the captain kept that line); whoever asked hears it
 *   from the reply instead.
 * - `lost`: the start lost a computer it needed, and this Mac ended it with
 *   no crewmate turn begun, so it goes back in line to start by itself once
 *   that computer is back (INF-5142 part 4), whoever asked for it. A working
 *   copy on the computer it runs on stays for that start (`keepWorkspace`);
 *   one here is given up, as a failed start gives it up.
 * - `behind`: the computer it runs on refused the start until it is updated
 *   (`ComputerBehindError`), and this Mac ended it with no crewmate turn
 *   begun, so it goes back in line, as a lost start does, and starts by
 *   itself once that computer lists what it lacked; the working copy there
 *   stays.
 */
export type StartReturn =
  | { kind: "retry"; text: string; feed?: true; said?: Said; backlog?: true }
  | { kind: "lost"; text: string; step: string; keepWorkspace: boolean }
  | { kind: "behind"; text: string; said: Said }
  | { kind: "held"; gate: TaskGate }
  | { kind: "failed"; reason: string; feed?: true; room?: Omit<StartRoom, "tried"> };

export type DispatchInput = {
  workspace: {
    repoDir: string;
    worktreeDir: string;
    branch: string;
    /**
     * Its working copy is on the computer that runs work its record names,
     * with none on this Mac (docs/helper.md, "Its working copies"): present
     * all the same, until that computer retires it.
     */
    elsewhere?: boolean;
  };
  accountId: string | null;
  assignee: string;
  model?: { provider: string; id: string } | undefined;
  /** The reasoning the session opened at on that model, when it says (FI3-439). */
  reasoning?: Reasoning | undefined;
  actor?: TaskEventActor;
};

/**
 * Starting work: leaving the backlog, the start attempts the board reads,
 * claiming a row for dispatch and what its crewmate runs on, and returning a
 * start that did not finish to the queue. Reached as `tasks.starts`.
 */
export class TaskStarts {
  constructor(
    private readonly writer: TaskWriter,
    private readonly tasks: TaskService,
  ) {
    this.releaseUnstartedDispatches();
  }

  /** The project's other task that saved this branch, a closed one too, by id: at most one does (`nameTaskBranch`). */
  branchSavedByAnother(repoId: string | null, branch: string, taskId: string): string | undefined {
    return this.writer.store.savedBranch(repoId, branch, taskId);
  }

  startAgainRefusal(id: string): string | undefined {
    const record = this.tasks.get(id);
    if (!record) return "This task could not be found.";
    const key = keyOrId(record);
    if (record.kind !== "work" || record.status !== "dropped")
      return `${key} is not dropped work. Only dropped work starts again.`;
    const replacement = this.tasks.graph.replacementOf(id);
    if (replacement) return `${replacement} already replaces ${key}. Open that task instead.`;
    if (this.tasks.graph.children(id).length)
      return `${key} has parts. Start a part again instead.`;
    return undefined;
  }

  /** Copy the specification and move outstanding waits in one transaction. */
  startAgain(
    id: string,
    input: {
      id: string;
      shape: WorkShape;
      actor: "captain" | "firstmate";
      via?: typeof TASK_CARD_VIA;
      panel?: string;
    },
  ): TaskRecord {
    return this.writer.write(() => {
      const refusal = this.startAgainRefusal(id);
      if (refusal) throw new TaskGraphRefusal(refusal);
      const old = this.writer.mustGet(id);
      const parent = old.parentId ? this.tasks.get(old.parentId) : undefined;
      const fresh = this.tasks.create({
        id: input.id,
        kind: "work",
        title: old.title,
        shortTitle: old.shortTitle,
        goal: old.goal,
        intent: old.intent,
        prompt: old.prompt,
        repoId: old.repoId,
        projectId: old.projectId,
        priority: old.priority,
        ...(parent && !TaskService.isClosed(parent) ? { parentId: parent.id } : {}),
        shape: input.shape,
        startPolicy: "on-request",
        actor: input.actor,
      });
      // The link moves the outstanding waits with it (`moveWaits`).
      this.tasks.graph.link(id, fresh.id, "replaced-by", input.actor);
      this.tasks.capture.carryStartAgain(id, fresh.id);
      this.tasks.note(id, said("recordNoteTaskStartedAgainAs", { key: fresh.key }), {
        actor: input.actor,
        news: true,
        data: {
          [START_AGAIN_KEY]: fresh.key,
          ...(input.via ? { via: input.via } : {}),
          ...(input.panel ? { panel: input.panel } : {}),
        },
      });
      return fresh;
    })();
  }

  /**
   * The captain's drop of never-started work, as the one drop writes it
   * (`TaskDrop`, INF-3169's piece 4). Refuses a row that has started and a
   * review that no longer matches. Its open parts stay planned: it does not
   * touch descendants, links, or dependents. One transaction.
   */
  dropUnstarted(
    id: string,
    input: {
      actor: TaskEventActor;
      review: DropTaskReview;
      reason?: string;
      via?: typeof TASK_CARD_VIA;
      /** The panel the captain dropped it from, by its title. */
      panel?: string;
    },
  ): { ok: true } | { ok: false; text: string } {
    const run = this.writer.write((): { ok: true } | { ok: false; text: string } => {
      const record = this.writer.store.get(id);
      if (!record) return { ok: false, text: dropMissingRefusal(id) };
      const key = keyOrId(record);
      if (!isUnstartedWork(record) || record.worktreeDir || record.assignee != null) {
        return { ok: false, text: dropIneligibleRefusal(key) };
      }
      const effects = this.tasks.dropEffects(id);
      if (!sameDropReview(dropReviewKeys(effects), input.review)) {
        return { ok: false, text: DROP_WORDS.stale };
      }
      this.tasks.close(id, {
        status: "dropped",
        reason: "cancelled",
        actor: input.actor,
        said:
          input.reason !== undefined
            ? said("recordClosedDroppedWhy", { why: input.reason })
            : said("recordClosedNoLongerWanted"),
        data: {
          [DROP_BEFORE_START]: true,
          ...(input.via ? { via: input.via } : {}),
          ...(input.panel ? { panel: input.panel } : {}),
        },
        feed: false,
      });
      return { ok: true };
    });
    return run();
  }

  /**
   * The task board's queue and unqueue (src/shared/taskQueue.ts): never-
   * started work starts by itself when ready, or waits for the captain's
   * word again. Work that has started, a parent whose parts do the work, and
   * closed or missing rows are refused as text and nothing is written. The
   * start policy is the one field it writes - blockers, holds, priority,
   * order, project and parent stay - with one timeline entry in the
   * captain's words. `changed` is false when the row already had it.
   *
   * Started work goes back to the backlog as well (INF-2062): its running
   * work records when (`backlogSince`) and its idle ladder starts over, so
   * nothing the host sends wakes it until Start (`leaveBacklog`). Its
   * working copy, conversation, change and jobs stay. Stopping its turn is
   * the caller's (`HostOps.moveToBacklog`). Queue it on started work
   * is refused: only Start picks it up again.
   */
  setQueued(
    id: string,
    op: keyof typeof QUEUE_POLICY,
    input: {
      actor: TaskEventActor;
      via?: typeof TASK_CARD_VIA;
      panel?: string;
      /** One sentence on why started work went back to the backlog. */
      reason?: string;
      /** The crew's own stop on started work, which its line names (`crewStopOf`). */
      stop?: CrewStop;
      /** The host's own line when it moves started work, such as after Not now at its computer. */
      line?: { text: string; said: Said };
    },
  ): { ok: true; changed: boolean } | { ok: false; text: string } {
    const run = this.writer.write(
      (): { ok: true; changed: boolean } | { ok: false; text: string } => {
        const record = this.writer.store.get(id);
        if (!record) return { ok: false, text: queueMissingRefusal(id) };
        const key = keyOrId(record);
        if (record.kind === "work" && record.status === "active") {
          if (op === "queue-task") return { ok: false, text: queueStartedBacklogRefusal(key) };
          if (record.backlogSince != null) return { ok: true, changed: false };
          const at = this.writer.now();
          this.writer.patch(id, {
            backlogSince: at,
            recoveryRung: 0,
            recoveryCount: 0,
            recoveryAt: null,
            updatedAt: at,
          });
          const line = input.stop
            ? crewStopActivity(input.stop)
            : (input.line ??
              saidLine(
                backlogActivitySaid(
                  input.actor === "captain" ? "captain" : "firstmate",
                  input.reason,
                ),
              ));
          this.writer.addEvent({
            taskId: id,
            at,
            actor: input.actor,
            kind: "note",
            text: line.text,
            data: {
              backlog: "entered",
              ...(input.reason ? { reason: input.reason } : {}),
              ...(input.stop ? { crewStop: input.stop } : {}),
              said: line.said,
              ...(input.via ? { via: input.via } : {}),
              ...(input.panel ? { panel: input.panel } : {}),
              news: true,
            },
            feed: false,
          });
          return { ok: true, changed: true };
        }
        if (record.kind !== "work" || record.status !== "open") {
          return { ok: false, text: queueClosedRefusal(key) };
        }
        if (!isUnstartedWork(record) || record.worktreeDir || record.assignee != null) {
          return { ok: false, text: queueStartedRefusal(key) };
        }
        if (this.tasks.graph.children(id).length > 0)
          return { ok: false, text: queuePartsRefusal(key) };
        const startPolicy = QUEUE_POLICY[op];
        if (record.startPolicy === startPolicy) return { ok: true, changed: false };
        const at = this.writer.now();
        this.writer.patch(id, {
          startPolicy,
          ...(record.startNotice ? { startNotice: null } : {}),
          updatedAt: at,
        });
        const line = saidLine(op === "queue-task" ? QUEUED_ACTIVITY_SAID : UNQUEUED_ACTIVITY_SAID);
        this.writer.addEvent({
          taskId: id,
          at,
          actor: input.actor,
          kind: "note",
          text: line.text,
          data: {
            said: line.said,
            startPolicy,
            ...(input.via ? { via: input.via } : {}),
            ...(input.panel ? { panel: input.panel } : {}),
            news: true,
          },
          feed: false,
        });
        return { ok: true, changed: true };
      },
    );
    return run();
  }

  /**
   * Start on a started task in the backlog (INF-2062): it leaves the
   * backlog, its idle clock starts now, and the caller delivers what waited
   * on its lane. False when it was not in the backlog.
   */
  leaveBacklog(
    id: string,
    input: {
      actor: TaskEventActor;
      via?: typeof TASK_CARD_VIA;
      panel?: string;
      crashHeld?: boolean;
      /** What the first mate's start rested on, which its line names. */
      basis?: BacklogStart;
    },
  ): boolean {
    const run = this.writer.write((): boolean => {
      const record = this.writer.store.get(id);
      if (record?.status !== "active" || record.backlogSince == null) return false;
      const at = this.writer.now();
      this.writer.patch(id, { backlogSince: null, idleSince: at, updatedAt: at });
      const actor = input.actor === "captain" ? "captain" : "firstmate";
      const basis = input.actor !== "captain" ? input.basis : undefined;
      // A crash-held turn stays held (docs/inbox.md), so its line says so,
      // beside the basis a first mate's start rested on.
      const line = basis
        ? startedOnActivity(basis, input.crashHeld)
        : saidLine(
            input.crashHeld
              ? said(
                  actor === "captain"
                    ? "taskRecordLeftBacklogHeldYou"
                    : "taskRecordLeftBacklogHeldFirstmate",
                )
              : leftBacklogActivitySaid(actor),
          );
      this.writer.addEvent({
        taskId: id,
        at,
        actor: input.actor,
        kind: "note",
        text: line.text,
        data: {
          said: line.said,
          backlog: "left",
          waited: at - record.backlogSince,
          ...(basis ? { basis } : {}),
          ...(input.via ? { via: input.via } : {}),
          ...(input.panel ? { panel: input.panel } : {}),
          news: true,
        },
        feed: false,
      });
      return true;
    });
    return run();
  }

  /**
   * The first mate's word that the captain asked for this task to wait
   * (INF-3846 piece 2, `update_task` `captain_stop`): one line on its
   * timeline, so the next-move check reads it as stopped by the captain
   * until it starts again. Only a task that waits for a start takes it -
   * open on request, or started and in the backlog; anything else is
   * refused as text and nothing is written. A task already stopped that
   * way is left as it is.
   */
  declareCaptainStop(
    id: string,
    actor: TaskEventActor,
  ): { ok: true; changed: boolean } | { ok: false; text: string } {
    const run = this.writer.write(
      (): { ok: true; changed: boolean } | { ok: false; text: string } => {
        const record = this.writer.store.get(id);
        if (!record) return { ok: false, text: queueMissingRefusal(id) };
        const waits =
          record.kind === "work" &&
          ((record.status === "open" && record.startPolicy === "on-request") ||
            (record.status === "active" && record.backlogSince != null));
        if (!waits) return { ok: false, text: captainStopRefusal(keyOrId(record)) };
        if (this.stoppedByCaptain(record)) return { ok: true, changed: false };
        const at = this.writer.now();
        this.writer.patch(id, {
          startNotice: noticeWithoutRoom(record.startNotice),
          updatedAt: at,
        });
        const line = saidLine(CAPTAIN_STOP_ACTIVITY_SAID);
        this.writer.addEvent({
          taskId: id,
          at,
          actor,
          kind: "note",
          text: line.text,
          data: { captainStop: true, said: line.said },
          feed: false,
        });
        return { ok: true, changed: true };
      },
    );
    return run();
  }

  /**
   * A failed start whose computer now has room for it starts again by itself
   * (docs/task-graph.md, "A start that found no room"): it is queued, so the
   * ready sweep starts it on the go it already had, and one line says why.
   * `model` is the model a start there would take now. The rule
   * (`roomRetryDue`) is weighed inside this write against the record as it
   * stands, so a stop or a start that came first wins. True when it queued.
   */
  retryForRoom(id: string, device: string, model: string | undefined): boolean {
    const run = this.writer.write(() => {
      const record = this.writer.store.get(id);
      if (!record) return false;
      const key = roomRetryDue({
        record,
        device,
        stopLine: this.writer.events.latestStopLine(id),
        hadGo: this.hadGo(id),
        starting: this.startAttempts.has(id),
        model,
      });
      if (key === undefined) return false;
      const at = this.writer.now();
      const line = saidLine(said("taskRecordStartAgainRoom"));
      this.writer.patch(id, { startPolicy: "when-ready", startNotice: null, updatedAt: at });
      this.writer.addEvent({
        taskId: id,
        at,
        actor: "host",
        kind: "status",
        text: line.text,
        data: {
          said: line.said,
          startPolicy: "when-ready",
          roomRetry: { device, key },
          news: true,
        },
        feed: false,
      });
      return true;
    });
    return run();
  }

  /**
   * The captain's stop on a task held behind other work ends once that work
   * has closed (docs/task-graph.md, "A hold behind another task"): the task
   * waited on the captain's word (`stoppedByCaptain`), every task it waits on
   * is closed, and the last of them closed after the stop, so the stop was
   * made while it still waited on them. One line ends the stop; the caller
   * tells the first mate, who asks the captain. Undefined when no hold ended.
   */
  endCaptainHold(id: string): { stopAt: number; behind: TaskRecord[] } | undefined {
    const run = this.writer.write(() => {
      const record = this.writer.store.get(id);
      if (!record || !this.stoppedByCaptain(record)) return undefined;
      const behind = this.tasks.graph.blockers(id);
      if (behind.length === 0 || behind.some((task) => !TaskService.isClosed(task)))
        return undefined;
      const stop = this.writer.events.latestStopLine(id);
      const lastClose = Math.max(...behind.map((task) => task.closedAt ?? 0));
      if (!stop || lastClose < stop.at) return undefined;
      const at = this.writer.now();
      const line = saidLine(
        said("taskRecordHoldEnded", { tasks: behind.map((task) => keyOrId(task)).join(", ") }),
      );
      this.writer.patch(id, { startNotice: noticeWithoutRoom(record.startNotice), updatedAt: at });
      this.writer.addEvent({
        taskId: id,
        at,
        actor: "host",
        kind: "note",
        text: line.text,
        // The policy it keeps makes this a stop line, which ends the captain's stop.
        data: {
          said: line.said,
          startPolicy: record.startPolicy,
          holdEnded: behind.map((task) => task.id),
          news: true,
        },
        feed: false,
      });
      return { stopAt: stop.at, behind };
    });
    return run();
  }

  /**
   * The first mate's captain outcome on standing work (INF-15889's plan,
   * part owner-first, `update_task` `captain_part`): what only the captain
   * gives - a choice, consent, a sign-in, money or a device - and the card
   * that asks it, the first mate's own or the task's crewmate card. One line
   * on its timeline; the card itself holds the part for the captain while
   * it is up, and its close restarts the next-move check's count. The caller
   * has read that the card is a decision, up, and about this task.
   */
  declareCaptainPart(
    id: string,
    part: CaptainPart,
    actor: TaskEventActor,
  ): { ok: true } | { ok: false; text: string } {
    const run = this.writer.write((): { ok: true } | { ok: false; text: string } => {
      const record = this.writer.store.get(id);
      if (!record) return { ok: false, text: queueMissingRefusal(id) };
      const line = saidLine(said("taskCaptainPartActivity"));
      this.writer.addEvent({
        taskId: id,
        at: this.writer.now(),
        actor,
        kind: "note",
        text: line.text,
        ref: CAPTAIN_PART_REF,
        data: { captainPart: part, said: line.said },
        feed: false,
      });
      return { ok: true };
    });
    return run();
  }

  /**
   * The crew's stop holding this started task in the backlog (INF-10347's
   * plan, part crew-stop): its current stay began with its crewmate's or its
   * review's stop and no line has moved it since. Undefined for a task the
   * captain or the first mate parked, and for one not in the backlog.
   */
  crewStopOf(record: TaskRecord): CrewStop | undefined {
    if (record.kind !== "work" || record.status !== "active" || record.backlogSince == null)
      return undefined;
    const line = this.writer.latestStopLine(record.id);
    if (!line || line.at < record.backlogSince || line.data?.backlog !== "entered")
      return undefined;
    const stop = crewStopSchema.safeParse(line.data?.crewStop);
    return stop.success ? stop.data : undefined;
  }

  /** When the newest line that stopped or started this task was written, if any. */
  latestStopAt(id: string): number | undefined {
    return this.writer.latestStopLine(id)?.at;
  }

  /**
   * Whether moving this unstarted task is the captain's alone: they stopped
   * it, or it is a step only they can do, whose own card asks them and which
   * no start of the first mate's moves (docs/required-actions.md). The idle
   * ladder reads a wait on it as theirs.
   */
  startIsCaptains(record: TaskRecord): boolean {
    return this.stoppedByCaptain(record) || record.delivery?.captainAction !== undefined;
  }

  /**
   * Whether the captain stopped this task (INF-3846 piece 2): it waits for a
   * start - open on request, or started and in the backlog - and the newest
   * line that stopped or started it is the captain's own move to the
   * backlog, or the first mate's declaration that the captain asked for it
   * (`declareCaptainStop`). A started task's line counts only from its
   * current stay in the backlog.
   */
  stoppedByCaptain(record: TaskRecord): boolean {
    if (record.kind !== "work") return false;
    const open = record.status === "open" && record.startPolicy === "on-request";
    const parked = record.status === "active" && record.backlogSince != null;
    if (!open && !parked) return false;
    const line = this.writer.latestStopLine(record.id);
    if (!line) return false;
    if (parked && line.at < (record.backlogSince ?? 0)) return false;
    if (line.data?.captainStop === true) return true;
    // A later line that sets the start policy, whoever wrote it, ends an
    // earlier stop: only the captain's own move to on-request is one.
    const changes = line.data?.changes as { startPolicy?: unknown } | undefined;
    const policy = line.data?.startPolicy ?? changes?.startPolicy;
    return (
      line.actor === "captain" && (line.data?.backlog === "entered" || policy === "on-request")
    );
  }

  /**
   * A crewmate takes the task: workspace, account, assignee, model. Shared
   * by an immediate commission and the ready sweep's dispatch.
   */
  /**
   * Take an open work row out of the ready query before any await on the
   * start path. Returns false when another caller already claimed it or
   * the row is not open work. `dispatch` later fills workspace facts;
   * `returnStart` ends a start that began no crewmate.
   */
  /**
   * Accepted starts that have not been claimed yet. The board reads this so
   * both surfaces leave Backlog before classification and routing finish.
   * Lost on restart: the row is still open, which is not a confirmed failure.
   */
  private readonly startAttempts = new Map<
    string,
    { phase: "preparing" | "checking"; since: number }
  >();

  startAttemptOf(id: string): { phase: "preparing" | "checking"; since: number } | undefined {
    return this.startAttempts.get(id);
  }

  startAttemptIds(): readonly string[] {
    return [...this.startAttempts.keys()];
  }

  /** Publish a start before the first slow step. Clears a previous failure notice. */
  beginStartAttempt(id: string): boolean {
    const run = this.writer.write(() => {
      const record = this.writer.store.get(id);
      if (record?.status !== "open" || record.kind !== "work") return false;
      const at = this.writer.now();
      this.startAttempts.set(id, { phase: "preparing", since: at });
      if (record.startNotice) this.writer.patch(id, { startNotice: null, updatedAt: at });
      else this.writer.touch(id);
      return true;
    });
    return run();
  }

  /**
   * A start begun behind the first mate's answer on a backlog task queues it
   * (INF-3060): a quit before the start finishes leaves it for the next
   * launch's sweep, as it leaves a spawn. A failure puts it back in the
   * backlog (`returnStart`), and a start puts it back
   * on request (`keepOnRequest`).
   */
  queueForStart(id: string): void {
    const run = this.writer.write(() => {
      const record = this.writer.store.get(id);
      if (record?.status !== "open" || record.startPolicy !== "on-request") return;
      const at = this.writer.now();
      this.writer.patch(id, { startPolicy: "when-ready", updatedAt: at });
      // The clock's wait for Start ends here (`requestHolds`). It says so under
      // a key of its own, since `triedBefore` reads the newest start policy line.
      this.writer.addEvent({
        taskId: id,
        at,
        actor: "host",
        kind: "status",
        text: englishOf(STARTING_SAID),
        data: { said: STARTING_SAID, startAsked: true, journal: true },
        feed: false,
      });
    });
    run();
  }

  /**
   * A backlog task that `queueForStart` queued has started: it goes back on
   * request, as a started backlog task always stayed, so nothing starts it
   * again on its own if it later waits.
   */
  keepOnRequest(id: string): void {
    const run = this.writer.write(() => {
      const record = this.writer.store.get(id);
      if (record?.status !== "active" || record.startPolicy !== "when-ready") return;
      this.writer.patch(id, { startPolicy: "on-request", updatedAt: this.writer.now() });
    });
    run();
  }

  /**
   * The go a task's first start rests on (docs/task-graph.md, "A queued
   * task's go"): the captain's Start or queue, the first mate's start, or
   * the start as is that stood in for the first mate. It is one line on the
   * timeline, kept across a quit, so a start that went on to wait for room,
   * a computer, a sign-in or a quota reset never asks for another. Only the
   * first go is written; `news` lines reach Activity, the rest fold.
   */
  recordGo(id: string, go: StartGo, line: { text: string; said?: Said }, news: boolean): void {
    const run = this.writer.write(() => {
      const record = this.writer.store.get(id);
      if (record?.kind !== "work" || this.hadGo(id)) return;
      const at = this.writer.now();
      this.writer.patch(id, { updatedAt: at });
      this.writer.addEvent({
        taskId: id,
        at,
        actor: "host",
        kind: "note",
        text: line.text,
        ref: START_GO_REF,
        data: { startGo: go, news, ...(line.said ? { said: line.said } : {}) },
        feed: false,
      });
    });
    run();
  }

  /** Whether a go for the task's first start is on its timeline (`recordGo`). */
  hadGo(id: string): boolean {
    return this.goAt(id) !== undefined;
  }

  /** When the go for the task's first start was written (`recordGo`), if one was. */
  goAt(id: string): number | undefined {
    return this.writer.startGoAt(id);
  }

  /**
   * When the task's start was first tried since its last start began work (`dispatch`), or ever
   * when none did. Each claim writes a go line (`claimForDispatch`), so a start tried again every
   * minute without beginning anything leaves one a minute; only the first of them began the try.
   */
  firstTryAt(id: string, sinceBegan: number | undefined): number | undefined {
    return this.writer.events.firstStartGoAfter(id, sinceBegan ?? Number.MIN_SAFE_INTEGER);
  }

  /** The attempt is claimed, refused, or no longer the thing the board should preview. */
  clearStartAttempt(id: string): void {
    if (!this.startAttempts.has(id)) return;
    const run = this.writer.write(() => {
      this.startAttempts.delete(id);
      this.writer.touch(id);
    });
    run();
  }

  /** Contact was lost after the attempt was accepted. Not a confirmed failure. */
  markStartChecking(id: string): void {
    const run = this.writer.write(() => {
      const since = this.startAttempts.get(id)?.since ?? this.writer.now();
      this.startAttempts.set(id, { phase: "checking", since });
      this.writer.touch(id);
    });
    run();
  }

  /**
   * A program began running in the host's runner (INF-799). It stays open,
   * since no crewmate holds it, and its first run is one event on its
   * timeline - never startedAt, which says a crewmate started and draws the
   * Crewmate tab - so a Start on request reads as started and the sweep
   * runs it again after a quit.
   */
  markProgramStarted(id: string): void {
    const run = this.writer.write(() => {
      this.writer.mustGet(id);
      if (this.programStarted(id)) return;
      const at = this.writer.now();
      this.writer.addEvent({
        taskId: id,
        at,
        actor: "host",
        kind: "status",
        text: englishOf(PROGRAM_STARTED_SAID),
        data: { programStarted: true, journal: true, said: PROGRAM_STARTED_SAID },
      });
    });
    run();
  }

  /** Whether the host's runner has run this program task (markProgramStarted). */
  programStarted(id: string): boolean {
    return this.tasks.timeline(id).some((event) => event.data?.programStarted === true);
  }

  /**
   * A start that began no crewmate goes back to open, never started, as its
   * outcome says (`StartReturn`); a closed task stays closed. An unknown
   * outcome returns only a claimed row that holds no conversation and, on
   * this Mac, no working copy: anything else began. One that failed or waits
   * behind a gate also gives up the working copy its start named.
   */
  returnStart(id: string, outcome: StartReturn): void {
    const at = this.writer.now();
    const run = this.writer.write(() => {
      const record = this.writer.store.get(id);
      this.startAttempts.delete(id);
      if (!record || record.status === "done" || record.status === "dropped") return;
      if (outcome.kind === "retry" && !beganNothing(record)) return;
      // Only a claimed start this Mac ended goes back in line as lost or behind.
      if ((outcome.kind === "lost" || outcome.kind === "behind") && record.status !== "active")
        return;
      // A failure for want of room keeps the room it already tried, so the
      // app starts it again only once something new has room (`roomRetryDue`).
      const tried =
        outcome.kind === "failed" && outcome.room
          ? triedBefore(this.writer.events.latestStopLine(id), outcome.room.device)
          : undefined;
      const notice: SavedStartNotice | undefined =
        outcome.kind === "failed"
          ? {
              reason: outcome.reason,
              at,
              ...(outcome.room
                ? { room: { ...outcome.room, ...(tried === undefined ? {} : { tried }) } }
                : {}),
            }
          : undefined;
      const unclaimed =
        outcome.kind === "failed"
          ? { gate: null, startNotice: JSON.stringify(notice) }
          : outcome.kind === "held"
            ? { gate: outcome.gate }
            : outcome.kind === "lost" || outcome.kind === "behind"
              ? { gate: null, startNotice: null, startPolicy: "when-ready" as const }
              : {};
      const backlog = outcome.kind === "failed" || (outcome.kind === "retry" && outcome.backlog);
      // A start that prepared nothing lets Automatic's choice go with it, so
      // the task reads as never started: its Runs on can change and the next
      // start chooses afresh. Once preparation began, that computer may hold
      // work for this order, so the order stays for the start that tries again.
      const freesPlacement =
        backlog &&
        !!record.placement &&
        !record.placement.preparationStarted &&
        !record.sessionFile;
      const keepsWorkspace =
        outcome.kind === "retry" ||
        outcome.kind === "behind" ||
        (outcome.kind === "lost" && outcome.keepWorkspace);
      this.writer.patch(id, {
        status: "open",
        activity: null,
        assignee: null,
        model: null,
        startedAt: null,
        ...(keepsWorkspace
          ? {}
          : { repoDir: "", worktreeDir: "", branch: "", workspaceState: "none" as const }),
        ...unclaimed,
        ...(backlog ? { startPolicy: "on-request" as const } : {}),
        ...(freesPlacement ? { placement: null, deviceId: null } : {}),
        updatedAt: at,
      });
      this.writer.addEvent({
        taskId: id,
        at,
        actor: "host",
        kind: "status",
        ...(outcome.kind === "retry"
          ? {
              text: outcome.text,
              feed: outcome.feed ?? false,
              ...(outcome.said || outcome.backlog
                ? {
                    data: {
                      ...(outcome.said ? { said: outcome.said } : {}),
                      // Back on request: the next-move check reads it as a new stay.
                      ...(outcome.backlog ? { startPolicy: "on-request" } : {}),
                    },
                  }
                : {}),
            }
          : outcome.kind === "lost"
            ? { text: outcome.text, data: { startLost: outcome.step }, feed: false }
            : outcome.kind === "behind"
              ? { text: outcome.text, data: { said: outcome.said }, feed: false }
              : outcome.kind === "held"
                ? {
                    text: `returned to the queue${outcome.gate.reason ? ` - ${outcome.gate.reason}` : ""}`,
                    data: { gate: outcome.gate },
                  }
                : {
                    text: `could not start - ${outcome.reason}`,
                    // Back on request: the next-move check reads it as a new stay.
                    data: { startNotice: notice, startPolicy: "on-request" },
                    feed: outcome.feed ?? false,
                  }),
      });
    });
    run();
  }

  /**
   * A start on a task assigned to the first mate (`WorkShape.doer`;
   * docs/task-graph.md, "A task assigned to the first mate"): it is handed
   * to the first mate. As a program's run, the task stays open, since no
   * crewmate holds it, and its hand-off is one event on its timeline -
   * never startedAt, which draws the Crewmate tab, nor active, which every
   * surface draws as a crewmate at work. It goes back on request, so the
   * ready sweep does not hand it again. False when it is no longer open
   * work or was handed already, so a second start hands nothing.
   */
  handToFirstmate(
    id: string,
    actor: "captain" | "firstmate" | "host",
    from?: typeof TASK_CARD_VIA,
    panel?: string,
  ): boolean {
    const run = this.writer.write(() => {
      const record = this.writer.mustGet(id);
      this.startAttempts.delete(id);
      if (record.status !== "open" || record.kind !== "work") return false;
      if (this.handedToFirstmate(id)) {
        // A start that set it to start on its own first, such as a drag to
        // Queued, goes back on request, or every ready sweep would read it
        // as ready and hand nothing.
        if (record.startPolicy === "when-ready")
          this.writer.patch(id, { startPolicy: "on-request", updatedAt: this.writer.now() });
        return false;
      }
      const at = this.writer.now();
      const line = saidLine(said("feedHandedToFirstmate"));
      this.writer.patch(id, {
        startPolicy: "on-request",
        gate: null,
        startNotice: null,
        updatedAt: at,
      });
      this.writer.addEvent({
        taskId: id,
        at,
        actor,
        kind: "status",
        text: line.text,
        data: {
          said: line.said,
          handedToFirstmate: true,
          journal: true,
          ...(from ? { via: from, ...(panel ? { panel } : {}) } : {}),
        },
      });
      return true;
    });
    return run();
  }

  /** Whether this task was handed to the first mate (`handToFirstmate`), by a start or its filing. */
  handedToFirstmate(id: string): boolean {
    // Every wait chain and standing-list pass asks this (`TaskGraph.awaitsStart`),
    // so it seeks the one event in SQLite rather than decoding the timeline.
    return this.writer.events.hasEventWith(id, "status", "handedToFirstmate", 1);
  }

  claimForDispatch(
    id: string,
    from?: typeof TASK_CARD_VIA,
    panel?: string,
    options: { spawned?: true } = {},
  ): boolean {
    const run = this.writer.write(() => {
      const record = this.writer.mustGet(id);
      if (record.status !== "open" || record.kind !== "work") return false;
      const at = this.writer.now();
      this.writer.patch(id, {
        status: "active",
        activity: "starting",
        gate: null,
        // Settled in the write that begins the start: a started task's own answer is read, never its project's.
        runsIn: runsInAsSaved(record, this.writer.repoOf(record)),
        startedAt: record.startedAt ?? at,
        updatedAt: at,
      });
      // A task spawned just now (INF-3060) shows Starting on its tile and
      // records no starting line, as a spawn never has.
      if (options.spawned) return true;
      // The captain's Start on the task card is his, and says where it came from.
      this.writer.addEvent({
        taskId: id,
        at,
        actor: from ? "captain" : "host",
        kind: "status",
        text: englishOf(STARTING_SAID),
        ref: START_GO_REF,
        data: { said: STARTING_SAID, ...(from ? { via: from, ...(panel ? { panel } : {}) } : {}) },
      });
      return true;
    });
    return run();
  }

  /**
   * Begins the task's stay on `deviceId` (null for this computer) when it
   * is not already there: a task's first start on a computer begins its
   * stay there, and a start again on the same one, such as a reopen, is the
   * same stay. A start calls it once its computer is fixed, before any
   * order of the start reaches that computer, so every order and the
   * home's place in its events carry the stay from the first
   * (docs/helper.md, "A task's stay"); `dispatch` calls it again, which
   * changes nothing then.
   */
  beginStay(id: string, deviceId: string | null): void {
    this.writer.write(() => this.stayOn(id, deviceId))();
  }

  private stayOn(id: string, on: string | null): void {
    const execution = this.writer.store.execution;
    if (!execution.exists()) return;
    const { stay, stayOn, stayState } = execution.get(id);
    if (stay === 0 || stayOn !== on) execution.advanceStay(id, on);
    // A start of a task whose stay ended with its close opens that stay
    // again where its conversation and copy still are.
    else if (stayState === "ended") execution.setStayState(id, "open", null);
  }

  dispatch(id: string, input: DispatchInput): void {
    const at = this.writer.now();
    const run = this.writer.write(() => {
      const record = this.writer.mustGet(id);
      const model = input.model ? `${input.model.provider}/${input.model.id}` : null;
      this.writer.patch(id, {
        status: "active",
        activity: "starting",
        closedReason: null,
        closedAt: null,
        gate: null,
        repoDir: input.workspace.repoDir,
        worktreeDir: input.workspace.worktreeDir,
        branch: input.workspace.branch,
        workspaceState:
          input.workspace.worktreeDir || input.workspace.elsewhere ? "present" : "none",
        accountId: input.accountId,
        assignee: input.assignee,
        model,
        startedAt: record.startedAt ?? at,
        updatedAt: at,
      });
      this.stayOn(id, record.deviceId ?? null);
      this.writer.addEvent({
        taskId: id,
        at,
        actor: input.actor ?? "host",
        kind: "dispatched",
        text: `${input.assignee} started${model ? ` on ${model}` : ""}`,
        data: {
          assignee: input.assignee,
          model,
          branch: input.workspace.branch,
          ...(model && input.reasoning ? { reasoning: input.reasoning } : {}),
        },
      });
    });
    run();
  }

  /**
   * The model now answering for the task's crewmate, when it is not the one
   * the record names (`CrewSupervisor`, a session's `model_served`): the
   * record names it from here on, and `line`, when given, is the timeline
   * row and feed line that says what moved it.
   */
  recordServedModel(
    id: string,
    model: { provider: string; id: string },
    line?: { text: string; data: Record<string, unknown> },
  ): void {
    const at = this.writer.now();
    const run = this.writer.write(() => {
      this.writer.mustGet(id);
      this.writer.patch(id, { model: `${model.provider}/${model.id}`, updatedAt: at });
      if (line) {
        this.writer.addEvent({
          taskId: id,
          at,
          actor: "host",
          kind: "note",
          text: line.text,
          data: { ...line.data, news: true },
          feed: true,
        });
      }
    });
    run();
  }

  /**
   * A previous process claimed a row and died before `dispatch` wrote a
   * worktree. Put those rows back on the ready query (no captain gate) so
   * the next sweep retries instead of leaving them interrupted and stuck.
   */
  private releaseUnstartedDispatches(): void {
    for (const record of this.writer.store.listByStatus("active"))
      if (record.kind === "work" && beganNothing(record))
        this.returnStart(record.id, { kind: "retry", text: UNFINISHED_START_RETURNED, feed: true });
  }
}

/**
 * A claimed start that has not begun: no conversation was recorded and, on
 * this Mac, no working copy written. A task on a computer that runs work has
 * no working copy here, and one that builds in place has none at all: its
 * start finished once its conversation was recorded.
 */
function beganNothing(record: TaskRecord): boolean {
  return (
    record.status === "active" &&
    !record.sessionFile &&
    (!record.worktreeDir || Boolean(record.deviceId))
  );
}
