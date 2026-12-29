import { HERE } from "@shared/deviceNames";
import type { InvokeRequest, InvokeResponse, WorkInvokeChannel } from "@shared/ipc";
import { browserRuleValues, NO_POLICY } from "@shared/managedPolicy";
import type { PlacedEventRecord } from "@shared/work";
import { StaleStay } from "@shared/workStay";
import { errorText } from "../personal/errorText";
import type { SecretUsesElsewhere } from "../session/tools";
import { TaskService } from "../tasks/taskService";
import type { PlacedHost } from "./crewMachines";
import { answerCall, type CallbackReach, NotHeldHere, replayReport } from "./placedCallbacks";
import { reportOf } from "./placedLedger";
import { metCutOff, type PlacedSession } from "./placedSession";
import type { PlacedSessionsOptions } from "./placedSessions";
import { type Device, heldSession, type Placed } from "./placedState";
import { NO_PLACED_TASK } from "./placedWork";
import { heardStay } from "./stays";

/**
 * The work requests a computer that runs work asks about a task it holds
 * for this home, answered for `PlacedSessions` (docs/helper.md, "The home's
 * side", "Work requests"): a browser's fact and pictures, a Secrets use
 * decided here, the numbered events taken once each and in order, and each
 * tool callback done once by the task's open session and kept in its
 * `PlacedLedger` before it is returned.
 */

/** What answering work requests reads of the home's side (`PlacedSessions`). */
export type RequestsReach = {
  /** What answering a callback reads of the home's side (`placedCallbacks.ts`). */
  readonly callbackReach: CallbackReach;
  /** The supervisor, once it exists. */
  host(): PlacedHost | undefined;
  log(line: string): void;
  /** The task's state, kept from the first ask on (`loadPlaced`). */
  load(task: string, deviceId: string): Placed;
  device(deviceId: string): Device;
  nameOf(deviceId: string): string;
  /** Lets each of the computer's caught-up tasks go on (`PlacedSessions.release`). */
  release(deviceId: string): void;
  /** Compares the computer's answer once every event it counted is in (`PlacedSessions.settleSaid`). */
  settleSaid(placed: Placed): Promise<boolean>;
  /** Asks an owed open again at a turn's end (`PlacedSessions.reopenIfOwed`). */
  reopenIfOwed(placed: Placed): void;
  /**
   * A batch from `first` that does not follow on from a place no event was
   * taken at since it was read or taken up: the place moves to just before
   * the batch when it is an earlier conversation's (`PlacedSessions.recount`).
   */
  recount(placed: Placed, first: number, wholly: boolean): Promise<void>;
  /** That computer keeps and names each task's stay (`stay-numbers.md`). */
  numbersStays(deviceId: string): boolean;
};

export class PlacedRequests {
  /**
   * Each task's Secrets uses on the computer that runs it, as its session
   * last named them: a program that ends while its task closes is still
   * heard, and once its conversation there is gone its uses end, so a
   * program that outlives its task records `unknown`.
   */
  private readonly secretUses = new Map<string, SecretUsesElsewhere>();

  constructor(
    private readonly options: Pick<
      PlacedSessionsOptions,
      "tasks" | "devices" | "browsers" | "refreshSignIns" | "beforeKept" | "onDisk" | "now"
    >,
    private readonly reach: RequestsReach,
  ) {}

  async answer<C extends WorkInvokeChannel>(
    deviceId: string,
    channel: C,
    request: InvokeRequest<C>[0],
  ): Promise<InvokeResponse<C>> {
    const asked = request as { task: string; callId?: string; stay?: number };
    // A browser that stops as its task closes copies a saved sign-in back
    // after the close (docs/task-browser.md, "On another computer").
    const copyBack =
      channel === "inf:work:browser-event" &&
      (request as InvokeRequest<"inf:work:browser-event">[0]).event.kind === "sign-in";
    // A Secrets program started there tells how it ended after the close too.
    const secretEnded =
      channel === "inf:work:secret-use" &&
      (request as InvokeRequest<"inf:work:secret-use">[0]).input.op === "ended";
    const afterClose = copyBack || secretEnded;
    const refusal = this.refusalOf(deviceId, asked.task, asked.stay, afterClose);
    if (refusal) {
      if (channel !== "inf:work:events") throw refusal;
      return dropped((request as InvokeRequest<"inf:work:events">[0]).events) as InvokeResponse<C>;
    }
    // A browser's fact and pictures are said once, and the next says it whole.
    if (channel === "inf:work:browser") {
      const { fact, unstarted } = request as InvokeRequest<"inf:work:browser">[0];
      this.options.browsers?.()?.heardFact(deviceId, asked.task, fact, unstarted);
      return { ok: true } as InvokeResponse<C>;
    }
    if (channel === "inf:work:browser-frame") {
      const { frame, paced } = request as InvokeRequest<"inf:work:browser-frame">[0];
      this.options.browsers?.()?.heardFrame(asked.task, frame, paced);
      return { ok: true } as InvokeResponse<C>;
    }
    // An audit event is never kept in the call ledger: each one would cost
    // two synced appends and a lasting line. A repeat reaches the collector
    // again under the same `infinitary.audit.id`, by which a collector can
    // drop it (docs/audit-stream.md).
    if (channel === "inf:work:browser-event") {
      const { event } = request as InvokeRequest<"inf:work:browser-event">[0];
      const browsers = this.options.browsers?.();
      if (event.kind === "audit" && browsers) {
        browsers.heardEvent(deviceId, asked.task, event);
        return { ok: true } as InvokeResponse<C>;
      }
    }
    if (channel === "inf:work:browser-sign-in") {
      const { site } = request as InvokeRequest<"inf:work:browser-sign-in">[0];
      return {
        signIn: this.options.browsers?.()?.automaticSignIn?.(asked.task, site),
      } as InvokeResponse<C>;
    }
    // A Secrets use there is decided here; its values go once and are never kept
    // in the call ledger (docs/secrets.md, "On a computer that runs work").
    if (channel === "inf:work:secret-use" || channel === "inf:work:secret-take") {
      const record = this.options.tasks.get(asked.task);
      const uses =
        record && TaskService.isClosed(record)
          ? this.secretUses.get(asked.task)
          : (await this.live(this.reach.load(asked.task, deviceId))).callbacks?.secretUses;
      if (!uses) throw new Error("That tool is not this task's.");
      this.secretUses.set(asked.task, uses);
      const computer = { id: deviceId, label: this.reach.nameOf(deviceId) };
      if (channel === "inf:work:secret-take") {
        const { request: use } = request as InvokeRequest<"inf:work:secret-take">[0];
        return (await uses.take(computer, use, asked.callId ?? "")) as InvokeResponse<C>;
      }
      const { input } = request as InvokeRequest<"inf:work:secret-use">[0];
      return (await uses.use(computer, input)) as InvokeResponse<C>;
    }
    // An ask to keep a secret there is raised on this Mac's own card; it carries no value.
    if (channel === "inf:work:secret-ask") {
      const uses = (await this.live(this.reach.load(asked.task, deviceId))).callbacks?.secretUses;
      if (!uses?.ask) throw new Error("That tool is not this task's.");
      this.secretUses.set(asked.task, uses);
      const { input } = request as InvokeRequest<"inf:work:secret-ask">[0];
      return (await uses.ask(
        { id: deviceId, label: this.reach.nameOf(deviceId) },
        input,
      )) as InvokeResponse<C>;
    }
    // A bring there is raised on this Mac's own card; its delivery carries
    // values, so it is never kept in the call ledger.
    if (channel === "inf:work:secret-bring") {
      const uses = (await this.live(this.reach.load(asked.task, deviceId))).callbacks?.secretUses;
      if (!uses?.bring) throw new Error("That tool is not this task's.");
      // Kept so a restart or close there withdraws a waiting bring (`secretUsesGone`).
      this.secretUses.set(asked.task, uses);
      const { input } = request as InvokeRequest<"inf:work:secret-bring">[0];
      return (await uses.bring(
        { id: deviceId, label: this.reach.nameOf(deviceId) },
        input,
        asked.callId ?? "",
      )) as InvokeResponse<C>;
    }
    if (channel === "inf:work:browser-policy") {
      const browsers = this.options.browsers?.();
      return {
        installedOnly: browsers?.installedOnly?.() === true,
        rules: browsers?.browserRules?.() ?? browserRuleValues(NO_POLICY),
      } as InvokeResponse<C>;
    }
    if (channel === "inf:work:private-sites") {
      return {
        sites: this.options.browsers?.()?.privateSiteList?.(asked.task) ?? [],
      } as InvokeResponse<C>;
    }
    const placed = this.reach.load(asked.task, deviceId);
    if (channel === "inf:work:events") {
      const { events } = request as InvokeRequest<"inf:work:events">[0];
      placed.batches += 1;
      const run = placed.chain
        .then(() => this.events(placed, events))
        .finally(() => {
          placed.batches -= 1;
        });
      placed.chain = run.catch(() => undefined);
      return run as Promise<InvokeResponse<C>>;
    }
    const callId = asked.callId as string;
    // Whether it was answered is decided below in one step, with nothing
    // awaited between it and the call's start, so one asked twice is done once.
    await placed.ledger.indexed();
    const since = this.refusalOf(deviceId, placed.task, placed.stay || undefined, afterClose);
    if (since) throw since;
    const kept = placed.ledger.answered(callId);
    if (kept) {
      const line = await kept;
      if (line.error !== undefined) throw new Error(line.error);
      return line.answer as InvokeResponse<C>;
    }
    // Asked again while the first is still being done: one effect, one answer.
    const running = placed.calling.get(callId);
    if (running) return running as Promise<InvokeResponse<C>>;
    const work = answerCall(
      this.reach.callbackReach,
      {
        task: placed.task,
        deviceId: placed.deviceId,
        ledger: placed.ledger,
        live: () => this.live(placed),
      },
      channel,
      request as Record<string, unknown>,
    );
    // One asked again meanwhile waits for the answer's keep too, which waits
    // on the disk off the main thread, so it is never answered before it is kept.
    const answering = (async () => {
      try {
        const answer = await work;
        // Before its line, which outlives a power cut: a change lost there
        // after its answer was kept would be answered as done ever after.
        await this.options.onDisk?.();
        await placed.ledger.keep({
          callId,
          channel,
          after: placed.through,
          answer,
          ...reportOf(channel, request, () => this.reach.host()?.reportHeard?.(placed.task)),
        });
        return answer as InvokeResponse<C>;
      } catch (caught) {
        // Not held here yet is asked again; every other refusal is the callback's answer.
        if (!(caught instanceof NotHeldHere))
          await placed.ledger.keep({
            callId,
            channel,
            after: placed.through,
            error: caught instanceof Error ? caught.message : String(caught),
          });
        throw caught;
      } finally {
        placed.calling.delete(callId);
      }
    })();
    placed.calling.set(callId, answering);
    return answering;
  }

  /**
   * The one judgment of whether `deviceId` may still ask about the task:
   * refused, thrown, when the task is not on it or closed, and returned for
   * a stay that is not the task's (`heardStay`), whose events the caller
   * drops so that computer lets them go. Asked at the door and again after
   * each wait for the ledger, during which a move or a close can commit: an
   * ask let in before a close still goes on where `afterClose` says so.
   */
  private refusalOf(
    deviceId: string,
    task: string,
    stay: number | undefined,
    afterClose: boolean,
  ): StaleStay | undefined {
    const record = this.options.tasks.get(task);
    if (record?.deviceId !== deviceId) throw new Error(NO_PLACED_TASK);
    const verdict = heardStay(this.options.tasks.placement.stayOf(task).stay, stay);
    if (verdict.kind === "earlier" || verdict.kind === "later") {
      const refusal = new StaleStay(task, verdict);
      this.reach.log(`${this.reach.nameOf(deviceId)}: ${refusal.message}`);
      return refusal;
    }
    if (TaskService.isClosed(record) && !afterClose)
      throw new Error(`That task is closed on ${HERE.this}.`);
    return undefined;
  }

  /** The task's conversation, open on this Mac: opened by the supervisor when nothing holds it. */
  async live(placed: Placed): Promise<PlacedSession> {
    const held = heldSession(placed);
    if (held) return held;
    const host = this.reach.host();
    if (!host) throw new NotHeldHere(`${HERE.This} is still starting.`);
    // Asked before its roster was read: where its folders are comes first.
    const device = this.reach.device(placed.deviceId);
    while (!device.roster) {
      if (!this.options.devices.inReach(device.id))
        throw new NotHeldHere("That computer is out of reach.");
      await device.rostered;
    }
    if (!placed.adopting) {
      placed.adoptingSince = this.options.now();
      placed.adopting = host.adopt(placed.task).finally(() => {
        placed.adopting = undefined;
        placed.adoptingSince = undefined;
      });
    }
    try {
      await placed.adopting.then(() => host.settled(placed.task));
    } catch (caught) {
      this.reach.log(`could not open ${placed.task}'s conversation here: ${errorText(caught)}`);
      throw new NotHeldHere(
        `Could not open the conversation on ${HERE.this}: ${errorText(caught)}`,
      );
    }
    const session = heldSession(placed);
    if (!session) throw new NotHeldHere(`That task's conversation is not open on ${HERE.this}.`);
    return session;
  }

  private async events(
    placed: Placed,
    records: readonly PlacedEventRecord[],
  ): Promise<{ through: number; kept: number }> {
    await placed.ledgerRead;
    // A callback asked before these events may wait for its answers' file to be
    // read again (`PlacedLedger.indexed`), so these wait for that read too: it
    // starts first. They need no answer themselves, so they start no read.
    await placed.ledger.indexUnderWay();
    // A batch the door let in before its task closed is still taken.
    if (this.refusalOf(placed.deviceId, placed.task, placed.stay || undefined, true))
      return dropped(records);
    const first = records[0]?.seq;
    // A stay's place that has taken nothing yet starts at that stay's first
    // event, which a computer that held the task unnumbered may count past 1.
    if (
      first !== undefined &&
      placed.through === 0 &&
      placed.stay > 0 &&
      placed.placeFrom === "disk" &&
      this.reach.numbersStays(placed.deviceId)
    )
      placed.through = first - 1;
    if (first !== undefined && first !== placed.through + 1 && placed.placeFrom !== "events")
      await this.reach.recount(
        placed,
        first,
        !records.some((record) => record.seq > placed.through),
      );
    if (!records.some((record) => record.seq > placed.through)) return this.taken(placed);
    const session = await this.live(placed);
    await placed.replaying;
    await placed.taking;
    // A callback asked before these events starts before they are taken, though it waits for its mark.
    await placed.ledger.allBegun();
    // The first event taken clears the mark that stands in for this place
    // while it is being saved (`keepCounted`).
    if (placed.placeFrom === "count") await placed.ledger.written();
    const keptBefore = placed.kept;
    // Each is started at its turn's end and none is waited for before the next
    // event is taken: a long catch-up would wait for the disk at every turn in it.
    const saves: Promise<void>[] = [];
    try {
      await this.take(placed, session, records, saves);
    } finally {
      await Promise.all(saves);
    }
    if (!placed.released) this.reach.release(placed.deviceId);
    // What the computer forgets once told it was kept is in every copy in reach first.
    if (placed.kept > keptBefore) await this.options.beforeKept?.();
    return this.taken(placed);
  }

  /** Takes each event that follows on from the place, starting a save of the place (`saves`) at each turn's end. */
  private async take(
    placed: Placed,
    session: PlacedSession,
    records: readonly PlacedEventRecord[],
    saves: Promise<void>[],
  ): Promise<void> {
    for (const record of records) {
      if (record.seq <= placed.through) continue;
      // A gap: the computer sends on from the number after `through`.
      if (record.seq !== placed.through + 1) break;
      // A cut-off the turn met there is that computer's own to record, and it
      // says so with its sign-ins: heard first, so the turn ends here held.
      if (metCutOff(record.event))
        await this.options.refreshSignIns?.(placed.deviceId).catch(() => undefined);
      const event = record.event;
      const type = event.type;
      if (type === "tool_start") placed.openCalls.add(event.callId);
      else if (type === "tool_end") {
        placed.openCalls.delete(event.callId);
        placed.endedCalls.add(event.callId);
      } else if (
        type === "turn_end" ||
        type === "turn_ended" ||
        type === "turn_failed" ||
        type === "continuation_ended"
      ) {
        placed.openCalls.clear();
        placed.endedCalls.clear();
        // A continuation still needs its final tail, even when its client exited.
        if (type !== "continuation_ended") placed.record.cancelLive();
      }
      if (type === "tool_observation" && placed.resumeObservations)
        this.options.tasks.resumeObservations(placed.task, event.stream, event.sequence);
      await session.take(event);
      placed.through = record.seq;
      if (placed.placeFrom === "count") placed.ledger.keepCounted(false);
      placed.placeFrom = "events";
      if (type === "tool_observation") placed.resumeObservations = false;
      await this.reach.settleSaid(placed);
      if (type === "turn_ended" || type === "continuation_ended") this.reach.reopenIfOwed(placed);
      if (
        type === "request_started" ||
        type === "tool_start" ||
        type === "tool_end" ||
        type === "turn_end" ||
        type === "continuation_ended"
      )
        placed.record.duringTurn();
      if (type === "turn_end" || type === "turn_ended") {
        if (type === "turn_ended") {
          placed.ended = placed.through;
          placed.replays = [];
        }
        saves.push(this.savePlace(placed));
      }
      for (const line of placed.replays.filter((replay) => replay.after === placed.through))
        await replayReport(session, line, placed.task, this.reach.host());
    }
  }

  /**
   * What a batch is answered with. That computer lets go of every event it is
   * told is kept, so it is told of none whose place is not on the disk; one the
   * disk does not say so of stays there until a later batch's answer.
   */
  private async taken(placed: Placed): Promise<{ through: number; kept: number }> {
    let onDisk = 0;
    try {
      onDisk = await placed.ledger.keptOnDisk();
    } catch (caught) {
      // i18n-exempt: a log line, never shown to a person
      this.reach.log(`could not read ${placed.task}'s place back: ${errorText(caught)}`);
    }
    return { through: placed.through, kept: Math.min(placed.kept, onDisk) };
  }

  /**
   * The task's conversation there closed for good or restarted: its taken
   * Secrets uses end unknown. Its uses stay named, so a report that arrives
   * later still finds them and changes nothing.
   */
  secretUsesGone(taskId: string, deviceId: string): void {
    this.secretUses.get(taskId)?.gone({ id: deviceId, label: this.reach.nameOf(deviceId) });
  }

  /**
   * The place counts as kept only once it is on the disk: that computer is told
   * so and lets go of the events, which a restart here would then never hear.
   * After a save that failed they stay there until a later one works.
   */
  private async savePlace(placed: Placed): Promise<void> {
    const { through } = placed;
    try {
      await placed.ledger.keepPlace(through, placed.ended);
      placed.kept = through;
    } catch (caught) {
      this.reach.log(`could not keep ${placed.task}'s place: ${errorText(caught)}`);
    }
  }
}

/** An ended stay's events answered as kept, so the computer that sent them lets them go. */
function dropped(records: readonly PlacedEventRecord[]): { through: number; kept: number } {
  const through = Math.max(...records.map((record) => record.seq));
  return { through, kept: through };
}
