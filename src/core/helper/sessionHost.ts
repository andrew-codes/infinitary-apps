import {
  isWorkOrderChannel,
  type PlacedEvent,
  type PlacedState,
  type WorkOrderChannel,
  type WorkOrderRequest,
  type WorkOrderResponse,
  workOrders,
} from "@shared/work";
import { WORK_RELEASE_ORDER, WORK_SAVE_ORDER } from "@shared/workUpdate";
import { ANTIGRAVITY_ON_COMPUTERS, checkAntigravitySave } from "../antigravity/placedContract";
import { contractChange, listsChange } from "../connection/contractChanges";
import { revisionFor } from "../connection/projectFileCompatibility";
import { HomeLinkStoppedError, HomeRefusalError } from "../devices/homeLink";
import { type JobExit, jobRun } from "../jobs/jobManager";
import { crewmateResumeToken } from "../orchestrator/crewSession";
import {
  type ConversationFacts,
  conversationBusy,
  conversationWorking,
  JobEnds,
  keepsClient,
  type Told,
} from "../session/conversationRules";
import { type ModelSession, type SessionEvent, StoppedBeforeStartError } from "../session/session";
import { jobEndForHome } from "./jobEndForHome";
import { heldAccountLeavesOut, LEFT_OUT_HERE } from "./ownAccounts";
import { keepOrdered } from "./personalCopy";
import { SessionHostAsks } from "./sessionHostAsks";
import { type Held, heldFrom } from "./sessionHostHeld";
import { SessionHostOpen } from "./sessionHostOpen";
import type { SessionHostOptions } from "./sessionHostOptions";
import { messageOf, SessionHostOutbox } from "./sessionHostOutbox";
import { SessionHostOutside } from "./sessionHostOutside";
import { SessionHostSecrets } from "./sessionHostSecrets";
import { heldStay, type StayHost, stayOf } from "./sessionHostStay";
import { recordName } from "./sessionRecordFiles";
import { refuseSessionPrompt } from "./sessionRefusals";
import { UpdateSaves } from "./updateSaves";
import { type WorkingCopyHost, workingCopyOrder } from "./workingCopyOrders";

export type { SessionHostOptions } from "./sessionHostOptions";

/**
 * A crewmate's conversation held on a computer that runs work, for its home
 * (docs/helper.md, "Holding a conversation"): the computer's side of the
 * orders and work requests in src/shared/work.ts.
 *
 * The real Pi or Claude conversation runs here, with the crewmate's file
 * tools and shell in this computer's own folder for the task and this
 * computer's own sign-ins. The crewmate's own tools run here too, so a card
 * body file or a picture is read where it was written; each tool's callback
 * - a card, a report, a follow-up, a progress note, a reply, a look at the
 * tasks, a read or write of the home's knowledge - asks the home, which does
 * it exactly as for a crewmate of its own. So does each list, show and call
 * of its integrations' command, whose sign-ins stay the home's. Those
 * callbacks and commands are `toolCallbacks.ts`'s, asking through this
 * host's requests of its home (`SessionHostAsks`).
 *
 * `SessionHostOpen` opens a conversation, `SessionHostSecrets` keeps each
 * task's Secrets uses here, `SessionHostOutbox` numbers and sends what a
 * conversation did, and `Held` is what this host holds of one task.
 *
 * Each task's conversation runs in its own working copy here, which the
 * home has made first (`WorkingCopies`, docs/helper.md "Its working
 * copies"); the orders about the working copy ride the same answers
 * (`workingCopyOrder`). Its home's update saves the crew's work here
 * first (`UpdateSaves`).
 *
 * Nothing is done twice. An order carries an id from what the home saved,
 * and one this conversation already applied is answered as it was, without
 * acting. A callback asks under one id and asks again under it after a drop.
 * What the conversation does is numbered per task and written to the task's
 * outbox before it is sent, one request at a time, and forgotten only once
 * the home keeps it. A turn this computer quit in the middle of ends as
 * `interrupted` at its next start, as a turn on the home ends when the home
 * quits, and each background job's end it had not told yet - an exit the
 * home had not answered, or a job its end cut off, a Claude client's
 * background tasks among them - is told to its home once. So is each
 * background task a Claude client still ran when it ended while this
 * computer ran on.
 */

const JOINED_CREW_PROMPT = contractChange("joined-crew-prompt");

export class SessionHost {
  private readonly held = new Map<string, Held>();
  private readonly workingListeners = new Set<(working: boolean) => void>();
  private workingNow = false;
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  private stopped = false;
  private closed = false;
  /** Nothing is sent until the home is first in reach, or asks something. */
  private live = false;
  /** Its home's update while it saves the crew's work here. */
  private readonly updates: UpdateSaves<Held>;
  /** What a working copy's order asks of this host (`workingCopyOrder`). */
  private readonly copyHost: WorkingCopyHost<Held>;
  private readonly outbox: SessionHostOutbox;
  /** Its requests of the home, for the tasks it holds. */
  private readonly home: SessionHostAsks;
  private readonly secrets: SessionHostSecrets;
  private readonly opens: SessionHostOpen;
  private readonly outside: SessionHostOutside;
  private readonly stayHost: StayHost<Held>;
  private readonly stopHearingOutboxes: () => void;
  /** Every job's end this computer's tasks wait on, and each open Claude client's background tasks. */
  private readonly jobEnds: JobEnds;

  constructor(private readonly options: SessionHostOptions) {
    this.now = options.now ?? Date.now;
    this.log = options.log ?? ((line) => console.warn(`[session-host] ${line}`));
    this.outbox = new SessionHostOutbox(options, {
      held: () => this.held.values(),
      now: () => this.now(),
      log: (line) => this.log(line),
      stopped: () => this.stopped,
      live: () => this.live,
      updateHolding: () => this.updates.holding,
      homeTakesAntigravity: () => this.homeTakesAntigravity(),
    });
    this.home = new SessionHostAsks(options, {
      outbox: this.outbox,
      log: (line) => this.log(line),
    });
    this.secrets = new SessionHostSecrets(options, {
      home: this.home,
      log: (line) => this.log(line),
    });
    this.stayHost = { options, outbox: this.outbox, closeTask: (held) => this.closeTask(held) };
    this.stopHearingOutboxes = options.tasks.listenToOutboxes({
      synced: (task, through) => {
        const held = this.held.get(task);
        if (!held || through <= held.synced) return;
        held.synced = through;
        this.outbox.pump(held);
      },
      failed: (task, message) =>
        // i18n-exempt: a line in this computer's own log, read in English like its others
        this.log(`could not keep ${task ?? "the tasks"}'s events yet: ${message}`),
    });
    this.jobEnds = new JobEnds({
      store: options.tasks.jobRowStore,
      tell: (end) => this.tellJobEnd(end),
      now: () => this.now(),
      log: (line) => this.log(line),
    });
    this.updates = new UpdateSaves({
      held: this.held,
      stopped: () => this.stopped,
      busy: (held) => conversationBusy(this.facts(held)),
      writeOut: (held) => this.outbox.writeOut(held),
      flushed: (held) => {
        held.endPending?.();
        return this.outbox.flushed(held);
      },
      log: (line) => this.log(line),
      updateReturnMs: options.updateReturnMs,
    });
    this.copyHost = {
      copies: options.copies,
      tasks: options.tasks,
      hold: (task) => this.hold(task),
      remember: (held, orderId, answer) => this.remember(held, orderId, answer),
      busy: (held) => conversationBusy(this.facts(held)),
      releaseConversation: (held) => this.releaseConversation(held),
    };
    this.opens = new SessionHostOpen(options, {
      now: this.now,
      outbox: this.outbox,
      jobEnds: this.jobEnds,
      updates: this.updates,
      home: this.home,
      secrets: this.secrets,
      log: (line) => this.log(line),
      stopped: () => this.stopped,
      homeTakesAntigravity: () => this.homeTakesAntigravity(),
      facts: (held) => this.facts(held),
      stateOf: (held) => this.stateOf(held),
      record: (held, event) => this.record(held, event),
      recordJobs: (held, snapshot) => this.recordJobs(held, snapshot),
      releaseConversation: (held) => this.releaseConversation(held),
      tellWorking: () => this.tellWorking(),
    });
    this.outside = new SessionHostOutside(options, {
      now: this.now,
      outbox: this.outbox,
      opens: this.opens,
      log: (line) => this.log(line),
      facts: (held) => this.facts(held),
      releaseConversation: (held) => this.releaseConversation(held),
    });
    // A turn left running by a quit, or a crash, ended then: say so first.
    for (const task of options.tasks.list()) {
      const held = this.load(task);
      // The quit cut the turn its home's update was stopping: the save's.
      if (held.state.updateStop === "stopping") {
        held.state = { ...held.state, updateStop: "stopped" };
        this.outbox.writeOut(held);
      }
      if (held.state.running) {
        this.interruptNumberedTurn(held, options.lastRunEndedUnexpectedly);
        this.outbox.writeOut(held);
      }
      this.interruptContinuation(held, options.lastRunEndedUnexpectedly);
    }
    // No conversation is open yet, so no job of this run is: each row is a
    // job the last run's end cut off, or an end the home had not answered.
    this.jobEnds.recover();
  }

  /** Answers one order the home asked (src/shared/work.ts), or throws why not. */
  async answer(channel: string, args: unknown): Promise<unknown> {
    if (this.stopped) throw new Error("This computer is stopping.");
    if (!isWorkOrderChannel(channel))
      throw new Error(`${channel} is not a request this computer answers.`);
    const parsed = workOrders[channel].request.safeParse(args);
    if (!parsed.success) throw new Error(`Rejected ${channel}: malformed request`);
    this.live = true;
    return this.order(channel, parsed.data);
  }

  /**
   * The home is in reach again: whatever it has not taken goes now. A home
   * that restarted holds only what it kept, so the events after its `kept`
   * go again; one that only lost the connection skips the ones it has.
   */
  reached(): void {
    this.live = true;
    for (const held of this.held.values()) {
      held.refused = false;
      held.through = Math.min(held.through, held.state.kept);
      this.outbox.pump(held);
    }
  }

  /** A task's key as its home last opened its conversation here; null before that. */
  taskKeyOf(task: string): string | null {
    return this.held.get(task)?.spec?.taskKey ?? null;
  }

  jobsChanged(): void {
    if (this.stopped) return;
    this.tellWorking();
    for (const held of this.held.values()) this.recordJobs(held);
  }

  private recordJobs(held: Held, snapshot = false): void {
    if (!held.session || held.state.closed || held.backend !== "pi") return;
    const count = this.options.runningJobCount?.(held.task);
    if (count === undefined) return;
    // The home cannot see these jobs, so the count names the oldest one
    // for its words about it.
    const oldest = count > 0 ? this.options.oldestRunningJob?.(held.task) : undefined;
    if (!snapshot && count === held.jobs && oldest?.jobId === held.jobId) return;
    held.jobs = count;
    held.jobId = oldest?.jobId;
    this.record(held, {
      type: "background_work_changed",
      count,
      ...(oldest ? { job: { id: oldest.jobId, command: oldest.command } } : {}),
    });
  }

  /**
   * A background job a crewmate's shell started here ended: its home hears
   * it as a wake (`JobEnds`).
   */
  jobExit(exit: JobExit): void {
    this.jobEnds.exited(exit);
  }

  /**
   * Tells the home a job's end, the one its crewmate waits for, under the
   * job's own call id, one per run of it, which the home keeps once (`JobEnds`). A closed or
   * removed conversation has nobody waiting. The end is worded for what
   * the home's contract reads (`jobEndForHome`).
   */
  private tellJobEnd(end: JobExit): Told | Promise<Told> {
    const held = this.held.get(end.ownerId);
    if (!held || held.removed || held.state.closed) return "refused";
    // A job's end is its own request: it carries no tool's cancellation,
    // so a tool that started the job cannot withdraw the end.
    const told = jobEndForHome(
      end,
      this.options.homeVersion?.() ?? null,
      this.options.homeChanges?.(),
    );
    return this.outside
      .whileTelling(held.task, told, (exit) =>
        this.home.call(held, "inf:work:job-exit", { callId: `job:${jobRun(end)}`, exit }),
      )
      .then(
        (): Told => "kept",
        (error: unknown): Told => {
          // Only the home's own refusal lets the row go. Anything else is
          // unanswered - this computer stops, or the request's deadline
          // withdrew it (`withDeadline` rewraps both) - and its row stays for
          // the next start.
          if (this.stopped || !(error instanceof HomeRefusalError)) return "later";
          this.log(`a job's end was refused: ${messageOf(error)}`);
          return "refused";
        },
      );
  }

  /**
   * This computer is stopping, before its link to the home closes: an
   * answer or refusal the link's close brings reads as the stop's, never
   * as the home's, and nothing waits any longer for events the pump will
   * not send.
   */
  stopping(): void {
    this.stopped = true;
    for (const held of this.held.values())
      for (const flush of held.flushes.splice(0)) flush.reject(new HomeLinkStoppedError(false));
  }

  /** The first mate arriving here takes this computer's work over (`UpdateSaves.saveForHandOver`). */
  saveForHandOver(limitMs: number): Promise<void> {
    return this.updates.saveForHandOver(limitMs);
  }

  /**
   * This computer stops: every conversation lets go, a running turn ends
   * as `interrupted`, and what is not on disk is written.
   */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.stopping();
    this.outbox.clearWriteTimer();
    this.updates.close();
    const sessions: ModelSession[] = [];
    for (const held of this.held.values()) {
      await this.interruptAfterCompletions(held);
      this.interruptContinuation(held);
      // The client's background tasks end with it: their rows say this stop
      // killed them, for the next start to tell.
      this.jobEnds.clientStopping(held.task);
      if (held.session) sessions.push(held.session);
      // Its follower is gone: how each task really ended is still heard until the client is.
      if (this.jobEnds.clientEnding(held.task))
        held.session?.subscribe((event) => {
          if (event.type === "background_work_changed")
            this.jobEnds.clientNamed(held.task, event.tasks);
        });
      held.session = null;
      this.outbox.writeOut(held);
    }
    for (const session of sessions) session.dispose();
    await Promise.all(sessions.map((session) => session.closed().catch(() => undefined)));
    this.jobEnds.close();
    // Every event recorded is on disk before the stop ends.
    await this.options.tasks.closeOutboxes();
    this.stopHearingOutboxes();
  }

  private async order<C extends WorkOrderChannel>(
    channel: C,
    request: WorkOrderRequest<C>,
  ): Promise<WorkOrderResponse<C>> {
    if (channel === "inf:session:roster") return this.roster() as WorkOrderResponse<C>;
    if (channel === WORK_SAVE_ORDER) {
      if (!this.homeTakesAntigravity()) checkAntigravitySave(this.held.values());
      for (const held of this.held.values()) held.endPending?.();
      return this.updates.saveForUpdate() as Promise<WorkOrderResponse<C>>;
    }
    if (channel === WORK_RELEASE_ORDER)
      return this.updates.releaseUpdate() as Promise<WorkOrderResponse<C>>;
    if (channel === "inf:session:personal")
      return keepOrdered(
        this.options.personal,
        request as never,
        this.options.policy?.()?.disablePersonalResources === true,
      ) as Promise<WorkOrderResponse<C>>;
    // Outside the task's order of orders: an order waiting on the stuck turn never holds it.
    if (channel === "inf:session:answer-reads") {
      const [ask] = request as WorkOrderRequest<"inf:session:answer-reads">;
      const answered = (this.held.get(ask.task)?.openReads.answer(ask.through) ?? []).map(
        (read) => ({ tool: read.tool, waitedMs: Math.max(0, this.now() - read.since) }),
      );
      return { answered: answered.slice(0, 100) } as WorkOrderResponse<C>;
    }
    const [fields] = request as [{ task: string; orderId?: string; stay?: number }];
    // A move's rehearsal names the stay it would land as and changes nothing
    // here (docs/helper.md, "A move's rehearsal"): its own read of the saved
    // stay judges it, and `move-in` begins the stay.
    if (
      typeof fields.task === "string" &&
      fields.stay !== undefined &&
      channel !== "inf:working-copy:move-check"
    )
      await heldStay(this.stayHost, this.hold(fields.task), fields.stay);
    if (channel === "inf:session:copy") {
      const [copy] = request as WorkOrderRequest<"inf:session:copy">;
      if (copy.refresh) await this.held.get(copy.task)?.session?.recordPath({ refresh: true });
      return (await this.options.tasks.copy(copy.task, copy.from, {
        withoutStaged: copy.withoutStaged === true,
      })) as WorkOrderResponse<C>;
    }
    if (channel === "inf:session:source-file") {
      const [piece] = request as WorkOrderRequest<"inf:session:source-file">;
      return this.options.tasks.sourceFile(piece) as Promise<WorkOrderResponse<C>>;
    }
    if (channel === "inf:working-copy:revision")
      return workingCopyOrder(this.copyHost, channel, request).then((answer) =>
        revisionFor(answer, this.options.homeChanges?.()),
      ) as Promise<WorkOrderResponse<C>>;
    if (channel.startsWith("inf:working-copy:"))
      return workingCopyOrder(this.copyHost, channel, request) as Promise<WorkOrderResponse<C>>;
    const held = this.hold(fields.task);
    // A new order is news from the home: what it refused before goes again.
    held.refused = false;
    held.endPending?.();
    const run = held.chain.then(async () => {
      try {
        return await this.act(held, channel, request);
      } finally {
        await this.eventsBeforeAnswer(held);
      }
    });
    held.chain = run.catch(() => undefined);
    return run as Promise<WorkOrderResponse<C>>;
  }

  /**
   * An order's answer goes after the events it recorded, on disk and asked
   * of the home: the home reads an answer with what came before it, such as
   * the conversation an outside-data deletion opened again. A write that
   * fails does not hold the answer (`OutboxWriter.idle`).
   */
  private async eventsBeforeAnswer(held: Held): Promise<void> {
    if (held.removed) return;
    this.outbox.writeEvents(held);
    await this.options.tasks.outboxWritten(held.task);
  }

  private async act(held: Held, channel: WorkOrderChannel, request: unknown): Promise<unknown> {
    const [fields] = request as [{ orderId: string }];
    // Applied before: answered as it was, and nothing is done again.
    // A pending temporary-folder removal is not final, so it is tried again.
    if (channel !== "inf:session:open" && held.orders.has(fields.orderId)) {
      const remembered = held.orders.get(fields.orderId) as { status?: string } | undefined;
      if (!(channel === "inf:session:clean-temp" && remembered?.status === "pending")) {
        return remembered;
      }
      held.orders.delete(fields.orderId);
    }
    let answer: unknown;
    switch (channel) {
      case "inf:session:open": {
        const [open] = request as WorkOrderRequest<"inf:session:open">;
        return this.opens.answer(held, open.spec);
      }
      case "inf:session:prompt": {
        const [prompt] = request as WorkOrderRequest<"inf:session:prompt">;
        if (prompt.compaction) held.compaction = prompt.compaction;
        // Every prompt carries the approval as it is now; none means Full
        // access with no review rules, as from a home before the change.
        held.approval = prompt.approval;
        refuseSessionPrompt(held.backend, this.options.policy?.(), this.options.homeChanges?.());
        // Likewise its hooks: none is Hooks off, or a home before the change.
        held.hooks = prompt.hooks;
        const leftOut = await heldAccountLeavesOut(this.options.accounts, held);
        answer = this.prompt(held, prompt.orderId, prompt.text, prompt.images, leftOut);
        break;
      }
      case "inf:session:steer": {
        const [steer] = request as WorkOrderRequest<"inf:session:steer">;
        const session = this.conversation(held);
        // A turn that ended took nothing: the home puts the words back on its
        // lane. Whether one runs is the live session's answer, so a turn the
        // crewmate carries on by itself takes them too (INF-2603).
        if (!held.state.running && !session.isStreaming()) answer = { delivered: false };
        else {
          // The app's own input goes ahead of the steers still queued
          // (`steer-first.md`), where this session can put it there.
          if (steer.first && session.steerFirst) await session.steerFirst(steer.text, steer.images);
          else await session.steer(steer.text, steer.images, steer.orderId);
          answer = { delivered: true };
        }
        break;
      }
      case "inf:session:background":
        answer = { moved: (await held.session?.backgroundCommands?.()) ?? false };
        break;
      case "inf:session:abort": {
        const [abort] = request as WorkOrderRequest<"inf:session:abort">;
        // Nothing open: nothing to do, now or when asked again.
        if (!held.session) return { ok: true };
        // The turn is told to stop before its waiting tools answer, so the
        // model does not take their answers as a reason to go on.
        const session = held.session;
        const stopping = session.abort(abort.failure);
        held.waits.abort();
        held.waits = new AbortController();
        await stopping;
        const promptUnread = !abort.promptOrderId
          ? undefined
          : held.state.running?.orderId === abort.promptOrderId
            ? (session.hasUnreadPrompt?.() ?? false)
            : held.settledPrompt?.orderId === abort.promptOrderId
              ? held.settledPrompt.unread
              : undefined;
        answer = { ok: true, ...(promptUnread !== undefined ? { promptUnread } : {}) };
        break;
      }
      case "inf:session:detach": {
        const [detach] = request as WorkOrderRequest<"inf:session:detach">;
        if (!held.session) return { ok: true, letGo: true };
        // A conversation in a turn, or carrying on by itself, keeps its client;
        // the idle form also keeps one whose client runs background work.
        if (keepsClient(this.facts(held), detach.idle === true)) {
          answer = { ok: true, letGo: false };
          break;
        }
        await held.session.detach();
        answer = { ok: true, letGo: true };
        break;
      }
      case "inf:session:close": {
        const [close] = request as WorkOrderRequest<"inf:session:close">;
        const wasClosed = held.state.closed;
        const closeAndSweep = async () => {
          await this.closeTask(held);
          // Its stops run, and the programs holding its folders end, once its
          // conversation and commands are gone and before its folders go
          // (docs/leftover-programs.md, "On a computer that runs work").
          return !wasClosed && this.options.leftovers
            ? await this.options.leftovers(held.task, close).catch((error: unknown) => {
                this.options.log?.(
                  `could not stop what ${held.task} left running: ${error instanceof Error ? error.message : String(error)}`,
                );
                return undefined;
              })
            : undefined;
        };
        const leftovers =
          !wasClosed && this.options.closing
            ? await this.options.closing(held.task, closeAndSweep)
            : await closeAndSweep();
        answer = { ok: true, ...(leftovers ? { leftovers } : {}) };
        break;
      }
      case "inf:session:clean-files":
      case "inf:session:clean-temp": {
        if (held.session || held.opening || held.state.running || !held.state.closed)
          throw new Error("This task's conversation is not closed here yet.");
        this.options.shellGroups?.forget(held.task);
        // With a keep, the files move into this computer's kept-files folder instead (`kept-files-there.md`).
        const [{ keep }] = request as WorkOrderRequest<"inf:session:clean-files">;
        answer = await (channel === "inf:session:clean-files"
          ? this.options.tasks.removeLeftovers(held.task, keep)
          : this.options.tasks.removeOwnedTemp(held.task, keep));
        break;
      }
      case "inf:session:remove":
        // Nothing is remembered: its orders go with its folder, and asked
        // again it finds nothing left to remove.
        await this.removeTask(held);
        return { ok: true };
      case "inf:session:delete-outside": {
        // Nothing is remembered: asked again, it finds nothing left to replace.
        const [asked] = request as WorkOrderRequest<"inf:session:delete-outside">;
        return this.outside.answer(held, asked);
      }
      default:
        throw new Error(`${channel} is not a request this computer answers.`);
    }
    this.remember(held, fields.orderId, answer);
    return answer;
  }

  /** An applied order and its answer, kept for this conversation's life. */
  private remember(held: Held, orderId: string, answer: unknown): void {
    if (held.orders.has(orderId)) return;
    held.orders.set(orderId, answer);
    this.options.tasks.applied(held.task, orderId, answer);
  }

  private homeTakesAntigravity(): boolean {
    return listsChange(this.options.homeChanges?.(), ANTIGRAVITY_ON_COMPUTERS);
  }

  private roster(): WorkOrderResponse<"inf:session:roster"> {
    const open = [...this.held.values()].filter((held) => held.session).map((held) => held.task);
    const copies = this.options.copies;
    const tasks = new Set([
      ...this.options.tasks.list(),
      ...open,
      ...(copies?.list() ?? []),
      ...(copies?.leftovers() ?? []),
    ]);
    const personal = this.options.personal?.held();
    return {
      tasksDir: this.options.tasks.tasksDir,
      ...(copies ? { worktreesDir: copies.worktreesDir } : {}),
      ...(this.options.commands
        ? { taskCommands: true, browsers: this.options.commands.keepsBrowserEngine !== false }
        : {}),
      ...(personal ? { personal } : {}),
      tasks: [...tasks].sort().map((task) => {
        const held = this.hold(task);
        const state =
          held.session && (held.backend !== "antigravity" || this.homeTakesAntigravity())
            ? this.stateOf(held)
            : undefined;
        const account = held.account ?? held.state.account;
        return {
          task,
          open: state !== undefined,
          closed: held.state.closed,
          ...(held.state.running
            ? { running: { turn: held.state.running.turn, orderId: held.state.running.orderId } }
            : {}),
          seq: held.state.seq,
          ...(held.state.kept > 0 ? { kept: held.state.kept } : {}),
          ...stayOf(held),
          ...(state ? { state } : {}),
          ...(account ? { accountId: account } : {}),
          ...(copies ? { workingCopy: copies.has(task) || copies.leftover(task) } : {}),
        };
      }),
    };
  }

  /**
   * What this computer knows of the conversation now, for the rules both
   * sides share (`conversationBusy`). Its live session follows Claude's or
   * Pi's own start and stop signals (INF-2332), so it answers for a
   * prompt's turn and for a turn the crewmate carries on by itself alike. A
   * prompt's turn this computer started counts from its start until its end
   * is written (`running`), which covers the moment between the session
   * settling and that end.
   */
  private facts(held: Held): ConversationFacts {
    return {
      opening: held.opening !== null,
      turn: held.state.running !== undefined,
      streaming: held.session?.isStreaming() === true,
      clientTasks: this.jobEnds.clientTasks(held.task).size,
    };
  }

  private async releaseConversation(held: Held): Promise<void> {
    await held.following?.();
    held.following = null;
    // A carried-on turn the home was told of ends with the session, after
    // this stopped listening: the home hears that end from here.
    this.interruptContinuation(held);
    const session = held.session;
    held.session = null;
    held.opened = undefined;
    held.renewal = undefined;
    held.backend = null;
    if (!session) return;
    this.jobEnds.clientEnded(held.task);
    this.tellWorking();
    session.dispose();
    await session.closed().catch(() => undefined);
    held.releasePersonal?.();
    held.releasePersonal = undefined;
  }

  private prompt(
    held: Held,
    orderId: string,
    text: string,
    images: WorkOrderRequest<"inf:session:prompt">[0]["images"],
    leftOut = false,
  ): { turn: number } {
    const session = this.conversation(held);
    if (held.state.running) throw new Error("A turn is already running here.");
    const turn = held.state.turn + 1;
    held.state = {
      ...held.state,
      turn,
      running: { turn, orderId },
    };
    this.record(held, { type: "turn_started", turn, orderId });
    this.outbox.writeOut(held);
    // Kept before the turn starts: asked again after a quit here, it is
    // answered and never started twice; that turn ended `interrupted`.
    this.remember(held, orderId, { turn });
    // No model takes the turn while its account's Use on here leaves the project out (the home
    // lets it go), or while the home updates this computer (it sends the words again after).
    if (leftOut || this.updates.holding) {
      const why = leftOut ? LEFT_OUT_HERE : new StoppedBeforeStartError().message;
      this.ended(held, turn, "failed", why, leftOut ? "leftOut" : true);
      return { turn };
    }
    const join = listsChange(this.options.homeChanges?.(), JOINED_CREW_PROMPT);
    const prompting =
      join && session.promptOrJoin
        ? session.promptOrJoin(text, images, orderId)
        : session.prompt(text, images, orderId);
    held.turnOver = prompting.then(
      (read) =>
        this.endAfterCompletions(held, () =>
          this.ended(held, turn, "done", undefined, undefined, read === "unread" || undefined),
        ),
      (error: unknown) =>
        this.endAfterCompletions(held, () =>
          this.ended(
            held,
            turn,
            "failed",
            messageOf(error),
            error instanceof StoppedBeforeStartError || undefined,
          ),
        ),
    );
    return { turn };
  }

  /**
   * A turn's end goes after the completions its turn wrote, which the
   * follower hands on only once its database thread keeps them
   * (`Following.caughtUp`), so the home hears them first and an update's
   * save reads the end as the turn's last event. It also goes before
   * anything else of the task: an order, an event or a flush for the home
   * writes it at once, and a stop here after the follower's last pass, so
   * nothing overtakes it.
   *
   * Once this computer is stopping, a turn that settles was cut by its save
   * (`saveForHandOver`): Pi reads that cut as a failure and Claude as a plain
   * end, so it is left to `close`, which ends it as interrupted and its home
   * runs it again.
   */
  private endAfterCompletions(held: Held, end: () => void): Promise<void> {
    if (held.interrupting || this.stopped) return Promise.resolve();
    const following = held.following;
    if (!following) {
      end();
      return Promise.resolve();
    }
    let ended = false;
    const pending = () => {
      if (ended) return;
      ended = true;
      if (held.endPending === pending) held.endPending = undefined;
      end();
    };
    held.endPending = pending;
    return following.caughtUp().then(pending);
  }

  private ended(
    held: Held,
    turn: number,
    outcome: "done" | "failed",
    error?: string,
    unstarted?: true | "leftOut",
    promptUnread?: true,
  ): void {
    // Closed, or this computer stopped, first: that turn already ended.
    const running = held.state.running;
    if (running?.turn !== turn || !held.session) return;
    const undelivered = held.session.takeUndeliveredSteers();
    const unread = promptUnread === true || unstarted === "leftOut";
    held.settledPrompt = { orderId: running.orderId, unread };
    held.state = { ...held.state, running: undefined };
    // The home told the crewmate why with this turn's prompt, so a home
    // that opens it again later hears of no move.
    if (outcome === "done") held.renewal = undefined;
    this.record(held, {
      type: "turn_ended",
      turn,
      outcome,
      ...(error !== undefined ? { error } : {}),
      ...(unstarted ? { unstarted: true as const } : {}),
      ...(unstarted === "leftOut" ? { leftOut: true as const } : {}),
      ...(promptUnread ? { promptUnread } : {}),
      orderId: running.orderId,
      ...(running.failure ? { failure: running.failure } : {}),
      undelivered,
      state: this.stateOf(held),
    });
    this.outbox.writeOut(held);
  }

  /** Its home asked something (`UpdateSaves.homeAsked`). */
  homeAsked(): void {
    this.updates.homeAsked();
  }

  /**
   * A stop ends the running turn as interrupted after the completions it
   * wrote: the follower's last pass hands them on first, settling an end
   * already waiting for them, and a prompt that settles meanwhile leaves its
   * turn to this end (`endAfterCompletions`).
   */
  private async interruptAfterCompletions(held: Held): Promise<void> {
    const following = held.following;
    held.following = null;
    held.interrupting = true;
    try {
      await following?.();
    } finally {
      held.interrupting = undefined;
    }
    this.interruptNumberedTurn(held);
  }

  private interruptNumberedTurn(held: Held, unexpected?: true): void {
    held.endPending?.();
    const running = held.state.running;
    if (!running) return;
    held.state = { ...held.state, running: undefined };
    this.record(held, {
      type: "turn_ended",
      turn: running.turn,
      outcome: "interrupted",
      ...(unexpected ? { unexpected } : {}),
      orderId: running.orderId,
      ...(running.failure ? { failure: running.failure } : {}),
      undelivered: [],
    });
  }

  private async closeTask(held: Held): Promise<void> {
    if (held.state.closed) return;
    if (held.opening) await held.opening.catch(() => undefined);
    await this.interruptAfterCompletions(held);
    held.state = { ...held.state, closed: true };
    this.outbox.writeOut(held);
    const session = held.session;
    held.session = null;
    this.options.killJobs?.(held.task);
    // Its client's background tasks end with it, and nobody waits on them.
    this.jobEnds.clientClosed(held.task);
    this.tellWorking();
    // Its browser goes with it, copying a saved sign-in back as any stop
    // does, and its commands answer nothing more.
    this.options.commands?.close(held.task);
    this.secrets.forget(held.task);
    if (session) {
      session.dispose();
      await session.closed();
    }
    held.releasePersonal?.();
    held.releasePersonal = undefined;
  }

  /**
   * The task's folder goes, for a task its home no longer records here:
   * only once its conversation is closed for good and its working copy is
   * gone, so nothing it holds is still in use or holds work.
   */
  private async removeTask(held: Held): Promise<void> {
    const copies = this.options.copies;
    // Without working copies, the crewmate's working folder is inside it.
    if (!copies) throw new Error("This computer keeps a task's work in its folder.");
    if (held.session || held.opening || held.state.running)
      throw new Error("This task's conversation is still open here.");
    if (copies.has(held.task)) throw new Error("This task's working copy is still here.");
    const tasks = this.options.tasks;
    // No folder is one removed already, or never made.
    if (tasks.has(held.task) && !held.state.closed)
      throw new Error("This task's conversation is not closed here yet.");
    held.removed = true;
    held.outbox = [];
    held.unwritten = [];
    // Nobody waits on events that are no longer anywhere.
    for (const flush of held.flushes.splice(0)) flush.resolve();
    // A write the outbox's thread still runs ends before the folder goes, so
    // none makes it again; the held stays until then, so an order meanwhile
    // finds it removed instead of loading the folder again.
    await tasks.forgetOutbox(held.task);
    await tasks.remove(held.task);
    this.held.delete(held.task);
    this.tellWorking();
  }

  private conversation(held: Held): ModelSession {
    if (!held.session) throw new Error("No conversation is open for this task here.");
    return held.session;
  }

  private stateOf(held: Held): PlacedState {
    const session = this.conversation(held);
    const resume = crewmateResumeToken(session.resume());
    const record = recordName(this.options.tasks.folders(held.task).sessions, session.recordPath());
    const model = session.modelRef();
    const modelLabel = session.modelLabel();
    const reasoning = session.reasoning();
    return {
      sessionId: session.sessionId,
      backend: held.backend ?? "pi",
      controlProfile: session.controlProfile,
      streaming: session.isStreaming(),
      ...(resume ? { resume } : {}),
      ...(record ? { record } : {}),
      ...(model ? { model } : {}),
      ...(modelLabel ? { modelLabel } : {}),
      ...(reasoning ? { reasoning } : {}),
      ...(held.renewal ? { renewal: { ...held.renewal, changed: [...held.renewal.changed] } } : {}),
      ...(held.account ? { accountId: held.account } : {}),
      ...(held.personal ? { personal: held.personal } : {}),
      ...(held.skippedProjectFiles ? { skippedProjectFiles: [...held.skippedProjectFiles] } : {}),
    };
  }

  private hold(task: string): Held {
    return this.held.get(task) ?? this.load(task);
  }

  private load(task: string): Held {
    const held = heldFrom(this.options.tasks, task, this.now);
    this.held.set(task, held);
    return held;
  }

  private record(held: Held, event: SessionEvent | PlacedEvent): void {
    if (event.type !== "tool_observation") held.endPending?.();
    this.outbox.record(held, event);
    // Every turn's start and end is recorded, a crewmate's own continuation
    // included, so this is where staying awake hears them.
    if (
      event.type === "turn_started" ||
      event.type === "turn_ended" ||
      event.type === "continuation_started" ||
      event.type === "continuation_ended"
    )
      this.tellWorking();
  }

  /** Whether a turn, or background work of its client, runs for the task here now. */
  working(task: string): boolean {
    const held = this.held.get(task);
    return held !== undefined && conversationWorking(this.facts(held));
  }

  /**
   * Hears whether any work runs here, at once and as it changes: a turn, a
   * crewmate's own continuation, or a background run it left going after
   * either. This computer's hold follows it (docs/helper.md, "Staying awake
   * while it works").
   */
  onWorking(listener: (working: boolean) => void): () => void {
    this.workingListeners.add(listener);
    listener(this.workingNow);
    return () => {
      this.workingListeners.delete(listener);
    };
  }

  private tellWorking(): void {
    const working = [...this.held.values()].some(
      (each) =>
        each.state.running !== undefined ||
        each.state.continuing === true ||
        (this.options.runningJobCount?.(each.task) ?? 0) > 0 ||
        this.jobEnds.clientTasks(each.task).size > 0,
    );
    if (working === this.workingNow) return;
    this.workingNow = working;
    for (const listener of this.workingListeners) listener(working);
  }

  /**
   * This computer owns the terminal boundary when its client cannot send
   * one: at a start after a quit or crash, at its own stop, and when it lets
   * the session go. A home on this contract also reads the roster's live
   * answer and ends such a turn itself; an older home reads only this end.
   */
  private interruptContinuation(held: Held, unexpected?: true): void {
    if (held.state.closed || !held.state.continuing) return;
    this.record(held, {
      type: "continuation_ended",
      interrupted: true,
      ...(unexpected ? { unexpected } : {}),
      // Older homes can still read a plain error when they ignore the new marker.
      error: "Work stopped before the turn finished.",
    });
  }
}
