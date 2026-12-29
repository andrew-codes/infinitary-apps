import type { BatchRecord } from "@shared/batches";
import type {
  DeliveryFact,
  DeliveryFactBasis,
  DeliveryFactKind,
  DoneWhy,
} from "@shared/deliveryFacts";
import { overridePasses, softHoldWords } from "@shared/holds";
import { type Said, said, saidLine, saidPartSchema } from "@shared/i18n/said";
import { TASK_CARD_VIA } from "@shared/provenance";
import { closeDoneUnderwayRefusal } from "@shared/recordCloseDone";
import { assignedToFirstmate } from "@shared/routingPolicy";
import { appTool, inSeatCommands, seatTool } from "../axi/appToolWords";
import { repairUnanswered } from "../batches/line";
import type { ForgePull } from "../forge/forge";
import { mergeResult } from "../storage/mergeReceipt";
import type { TaskRecord } from "../storage/taskRecords";
import { FIRSTMATE_TASK_CLOSE_WORDS } from "../tasks/firstmateTasks";
import { type SettleRefusal, TaskGraphRefusal } from "../tasks/taskGraph";
import { taskHolds } from "../tasks/taskHolds";
import { carriedOnClose, TaskService } from "../tasks/taskService";
import { holdsUnmergedWork, type UnmergedWork } from "../workspace/unmergedWork";
import { cardEmitter } from "./cardEmit";
import type { DeclaredCloses } from "./declaredCloses";
import { gateOwnerWords } from "./gateOwner";
import { asksOnlyPages, waitingPages } from "./integrationAsks";
import { cardAskingCaptain } from "./keepsOpen";
import { ownPullNumbers, ownWork } from "./reviewCopy";
import type { SettleServiceHost } from "./settleHost";
import type { SettleLocks } from "./settleLocks";
import { describeStatus, type SettleService } from "./settleService";
import { changeName, mergedInLine } from "./settleWords";
import { type TaskClose, type TaskClosing, workspaceOf } from "./taskClose";
import { dropWaiting, waitingGuidance } from "./waitingGuidance";
import { waitingWords } from "./waitingWords";
import { keptFor } from "./waitOwner";
import { taskContributesUpstream } from "./workShape";

/** What a done close is asked to record (`settle_task` mode done). */
export type DoneCloseInput = {
  why?: DoneWhy;
  /** For carried_on: the task, by key or id, carrying this task's work. */
  carriedBy?: string;
  /** For merged: a pull request number in the task's project, or a commit on the main branch. */
  deliveredIn?: string;
  /** The release or result the first mate names, recorded as stated. */
  evidence?: string;
  /**
   * The captain's own words asking this close, which the caller checked
   * are his: they pass every soft hold, and the close keeps them.
   */
  captainWords?: string;
  /**
   * The captain pressed Close as done on the task's record (INF-3169's
   * plan, piece 3): the close is the captain's, from the task card, and the press is
   * its words.
   */
  fromRecord?: true;
  /**
   * Messages still waiting for its crewmate that the first mate judged it no
   * longer needs, by the ids a refused close named (INF-4072, finding 4):
   * read as gone by the holds, and dropped from its lane, while it is idle,
   * only once the close goes through.
   */
  dropWaiting?: readonly number[];
};

/** Why a page an unsafe data reader waited to open retired when its task closed as done. */
// i18n-exempt: kept on the ask's outcome, which only agents read
const CLOSED_PAGE_WHY = "Your task closed as done, so the app never opened this page.";

/** The words a press of Close as done on the record carries as the captain's. */
export const CLOSE_AS_DONE_PRESS = "Close as done, pressed on the task's record.";

/** A required action is not crew work even when the captain asks to take it down. */
export function refuseStepDone(record: TaskRecord): DoneCloseResult | undefined {
  if (!record.delivery?.captainAction) return undefined;
  const handle = `${record.key || record.id} "${record.title}"`;
  return {
    ok: false,
    // i18n-exempt: the record’s close control never offers done on a required action
    text: `Cannot close ${handle} as done: it is a required action. To take it down, use ${seatTool("update_task")} drop with a reason and replaced_by if another task carries its work.`,
  };
}

export type DoneCloseResult = {
  ok: boolean;
  text: string;
  /** The fact `text` was worded from, on a refusal the record's own press can meet. */
  said?: Said;
  refusal?: SettleRefusal;
};

/** Whether two tasks deliver through the same pull request or pushed branch. */
function sameChange(left: TaskRecord, right: TaskRecord): boolean {
  const a = left.delivery;
  const b = right.delivery;
  if (a?.prUrl && b?.prUrl) return a.prUrl === b.prUrl;
  return (
    left.repoId !== null &&
    left.repoId === right.repoId &&
    a?.prNumber !== undefined &&
    a.prNumber === b?.prNumber
  );
}

function namedDelivery(
  words: string | undefined,
): { pull: number } | { commit: string } | { invalid: string } | undefined {
  const named = words?.trim();
  if (!named) return undefined;
  const pull = /^#?(\d+)$/.exec(named);
  if (pull) return { pull: Number(pull[1]) };
  if (/^[0-9a-f]{7,64}$/i.test(named)) return { commit: named };
  return {
    invalid: `delivered_in "${named}" names neither a pull request number nor a commit; name one, such as 812 or a commit id.`,
  };
}

/**
 * The way an unread answer's hold passes with no override, said before the
 * override sentence (INF-10365, the captain's pick "Stay soft; its refusal
 * names the carried-on close"), so the captain's reply under an answer
 * card is not spent as an override when the work it asked for, started
 * from that card, already passes the hold. A carrier the close named that
 * was not started from that card is said to be, since `from_card` is read
 * only at a spawn and a started task cannot take it later.
 */
function carriedOnWay(cardId: string | undefined, carrier: TaskRecord | undefined): string {
  // i18n-exempt: served to the first mate in a refusal; the captain's own close passes this hold
  return [
    `Work the captain's reply under ${cardId ? `its card ${cardId}` : "its crewmate's card"} asks for, started with ${seatTool("spawn_crewmate")} from_card ${cardId ?? "naming that card"}, carries it on: closing this task with why carried_on and carried_by naming that task passes this hold with no override.`,
    ...(carrier ? [`${carrier.key || carrier.id} was not started that way.`] : []),
  ].join(" ");
}

/**
 * The refusal for the task's own pull request still open, with the ways out
 * the first mate can take. A merge card with buttons already holds the close
 * as an open decision, so none is up when this hold reads it unless an
 * override passed that one, and a contribution's pull request has none: its
 * original project's maintainers merge it.
 */
function ownOpenWords(record: TaskRecord, number: number, upstream: boolean): string {
  const name = changeName(record, number);
  // i18n-exempt: served to the first mate as the close's refusal, never shown to a person
  const carried = "When another task carries its work, close this one with why carried_on.";
  // i18n-exempt: served to the first mate as the close's refusal, never shown to a person
  return upstream
    ? `its own pull request ${name} to the original project is still open, and that project's maintainers merge it: leave this task open while its crewmate follows their answer. ${carried}`
    : `its own pull request ${name} is still open. Its merge card merges it: steer its crewmate with ${seatTool("steer_crewmate")} to show it. ${carried}`;
}

/** What the task's working copy holds, which the close saves. */
function copySaid(work: { dirty: boolean; unlandedCommits: number }): Said {
  const count = work.unlandedCommits;
  if (count > 0)
    return work.dirty
      ? said("recordDeliveredCopyCommitsEdits", { count })
      : said("recordDeliveredCopyCommits", { count });
  return work.dirty ? said("recordDeliveredCopyEdits") : said("recordDeliveredCopyClean");
}

/**
 * One close as done (INF-3169's plan, piece 2; docs/task-record.md, "One
 * close as done"). The first mate names why the work is done - answered,
 * finished, released, carried on, or merged in a pull request or commit -
 * and the close records each delivery fact beside it, checked by the app,
 * as stated, or unread.
 *
 * It refuses outright only the real limits: a task already closed,
 * another settle of the same task still running, and a missing carrier or
 * evidence. A close on the captain's words stops a working crewmate, and
 * the commits and edits are saved as every close saves them; a copy that
 * cannot be saved stays on disk.
 *
 * Every other hold is soft, and the captain's words asking the close pass
 * them all: the open decisions (a card waiting on him, an answer he asked
 * for and has not read), the open parts, which stay planned, the waits,
 * and the delivery proof. The first mate closing on its own meets each,
 * unless his recorded override passes it. The delivery proof holds while
 * the crewmate has not reported, while the task's own pull request is
 * still open, while it is a held batch's recorded repair and the batch
 * record holds no answer of its to the hold, or while its work is not
 * merged and the close names nowhere else it went.
 *
 * The task's own pull request is left open where the project lives and
 * the record says so; a close carried on by another task still closes its
 * own pull request, unless the carrier delivers through the same one.
 */
export class DoneClose {
  constructor(
    private readonly host: SettleServiceHost,
    private readonly locks: SettleLocks,
    private readonly closing: TaskClosing,
    private readonly settle: SettleService,
    private readonly declared: DeclaredCloses,
  ) {}

  async close(taskRef: string, input: DoneCloseInput): Promise<DoneCloseResult> {
    const record = this.host.resolveTaskRef(taskRef, "task_id");
    const handle = `${record.key || record.id} "${record.title}"`;
    const refuse = (why: string): DoneCloseResult => ({
      ok: false,
      text: `Cannot close ${handle} as done: ${why}`,
    });
    // The real limits.
    const stepRefusal = refuseStepDone(record);
    if (stepRefusal) return stepRefusal;
    if (assignedToFirstmate(record)) return this.closeFirstmateTask(record, input, refuse);
    if (record.kind !== "work") return refuse("it is not crew work.");
    const pending = this.locks.holder(record.id);
    if (pending || record.pendingSettle)
      return { ok: false, ...closeDoneUnderwayRefusal(record.key || record.id, record.title) };
    if (TaskService.isClosed(record)) return refuse(`it is already ${describeStatus(record)}.`);

    const words =
      input.captainWords?.trim() || (input.fromRecord ? CLOSE_AS_DONE_PRESS : undefined);
    const why = input.why;
    if (!why && !words)
      return refuse(
        "name why it is done with why, or pass the captain's words that ask this close.",
      );
    const carriedBy = input.carriedBy?.trim();
    if (why === "carried_on" && !carriedBy)
      return refuse("carried_on needs carried_by, the task carrying this task's work.");
    const carrier = carriedBy ? this.host.resolveTaskRef(carriedBy, "carried_by") : undefined;
    if (carrier) {
      const refusal = this.host.tasks.graph.carrierRefusal(record.id, carrier.id, {
        partsStayOpen: true,
      });
      if (refusal) return { ok: false, text: refusal };
    }
    const evidence = input.evidence?.trim() || undefined;
    if (why === "released" && !evidence)
      return refuse("released needs evidence: the release and what shows it delivered the work.");
    if (why === "finished" && !evidence)
      return refuse("finished needs evidence: the completed result and what verifies it.");
    const named = namedDelivery(input.deliveredIn);
    if (named && "invalid" in named) return refuse(named.invalid);
    const ownNumber = record.delivery?.prNumber;
    if (why === "merged" && !named && ownNumber === undefined)
      return refuse(
        "merged needs delivered_in, the pull request or the commit on the main branch that holds its work.",
      );

    // The waiting messages the first mate names to drop: the holds read as
    // if they were gone, and they are withdrawn only just before the close
    // goes through, so a close refused for anything else drops nothing.
    const drop = new Set(input.dropWaiting ?? []);
    const busy = (current: TaskRecord): DoneCloseResult | undefined =>
      drop.size > 0 && this.crewmateWorking(current)
        ? refuse(
            "its crewmate is working, and a waiting message is dropped only while it is idle; wait for its report.",
          )
        : undefined;
    const working = busy(record);
    if (working) return working;

    // The soft holds: the captain's words pass every one; the first mate
    // alone meets each its recorded override does not pass.
    const held = words ? undefined : this.heldOnRecord(record, input.why, carrier, drop);
    if (held) return held.refusal ? held : refuse(held.text);

    const lease = this.locks.claim(record.id, "a close as done");
    try {
      const [read] = await Promise.all([
        this.readFacts(record, named, carrier, why, evidence),
        this.closing.readAhead(record.id),
      ]);
      if (!words) {
        // The reads yield: a turn may have started, a card gone up or a
        // wait begun meanwhile, so the holds are read again.
        const current = this.host.tasks.get(record.id);
        if (
          !current ||
          this.locks.working(record.id) ||
          current.status !== record.status ||
          current.activity !== record.activity
        )
          return refuse("its state changed while its delivery was read; try again.");
        const again = this.heldOnRecord(current, input.why, carrier, drop);
        if (again) return again.refusal ? again : refuse(again.text);
        const proof = overridePasses(current.delivery, "proof", current.delivery?.headSha)
          ? undefined
          : this.proofHeld(current, why, carrier, read);
        if (proof) return refuse(`${proof} ${inSeatCommands(softHoldWords("proof", "firstmate"))}`);
      }
      const stillBusy = busy(this.host.tasks.get(record.id) ?? record);
      if (stillBusy) return stillBusy;
      const lead = this.dropNamed(record, drop);
      this.retirePages(record.id);
      const closed = await this.closeWith(
        record,
        handle,
        { why, carrier, words, evidence, fromRecord: input.fromRecord === true },
        read,
      );
      return lead ? { ...closed, text: `${lead}${closed.text}` } : closed;
    } catch (caught) {
      if (caught instanceof TaskGraphRefusal) return refuse(caught.message);
      throw caught;
    } finally {
      lease.release();
    }
  }

  /**
   * The soft hold the record places on the first mate's own close, before
   * the delivery is read: an open decision, an open part, a wait on another
   * task or on a gate the captain does not own, or a crewmate that has not
   * reported. Each passes on the captain's recorded
   * override that names it. A refusal with ways out carries them.
   */
  private heldOnRecord(
    record: TaskRecord,
    why: DoneWhy | undefined,
    carrier?: TaskRecord,
    dropping: ReadonlySet<number> = new Set(),
  ): DoneCloseResult | undefined {
    const reading = taskHolds(record, "close");
    const gate = gateOwnerWords(
      record,
      keptFor(record.id, (id) => this.host.cards.place?.(id)),
      reading,
    );
    const decision = reading.decisionsPassed
      ? undefined
      : this.openDecision(
          record,
          gate?.owner === "captain" ? gate.text : undefined,
          reading.captainWait ? undefined : reading.decision?.ref,
          why === "carried_on" ? carrier : undefined,
        );
    if (decision)
      return {
        ok: false,
        text: `${decision} ${inSeatCommands(softHoldWords("decisions", "firstmate"))}`,
      };
    // A part of its own that carries the work on, at any depth, holds
    // nothing; its open siblings still hold the first mate's own close.
    const parts = overridePasses(record.delivery, "parts", record.delivery?.headSha)
      ? undefined
      : this.host.tasks.graph.closeRefusal(record.id, {
          carrierId: why === "carried_on" ? carrier?.id : undefined,
        });
    if (parts) {
      const text = `${parts.text} ${inSeatCommands(softHoldWords("parts", "firstmate"))}`;
      return { ok: false, text, refusal: { ...parts, text } };
    }
    const waits = reading.waitsPassed
      ? undefined
      : this.host.tasks.graph.blockerRefusal(record.id, {
          carrierId: why === "carried_on" ? carrier?.id : undefined,
        });
    if (waits) {
      const text = `${waits.text} ${inSeatCommands(softHoldWords("waits", "firstmate"))}`;
      return { ok: false, text, refusal: { ...waits, text } };
    }
    // A gate the captain does not own is a wait with an owner of its own
    // (`gateOwnerWords`), never a decision of theirs.
    if (gate?.owner === "other")
      return {
        ok: false,
        text: `${gate.text} ${inSeatCommands(softHoldWords("waits", "firstmate"))}`,
      };
    const unreported = overridePasses(record.delivery, "proof", record.delivery?.headSha)
      ? undefined
      : this.unreported(record, why, dropping);
    if (unreported)
      return {
        ok: false,
        text: `${unreported} ${inSeatCommands(softHoldWords("proof", "firstmate"))}`,
      };
    return undefined;
  }

  /**
   * The open decision that holds the first mate's own close: a card on the
   * task that still asks the captain something, a wait he owns, or an answer
   * he asked for and has not read - its crewmate's card is still up, or he
   * has neither chosen on it nor seen it finished nor had it handed on.
   * An answer carried on by the task the captain's own reply under its
   * crewmate's card started is read and answered: his reply chose what
   * follows (INF-4526). An unsafe data reader's card asking only to open
   * pages is none, nor the captain gate that names it, since the close
   * retires those pages (`retirePages`).
   */
  private openDecision(
    record: TaskRecord,
    captainGate: string | undefined,
    decisionRef: string | undefined,
    carrier?: TaskRecord,
  ): string | undefined {
    const pagesOnly = (cardId: string | undefined) =>
      cardId !== undefined && asksOnlyPages(record.delivery?.writeAsks, cardId);
    const cards = this.host.cards.snapshot().filter((card) => card.taskId === record.id);
    const asking = cardAskingCaptain(cards, record);
    if (asking) return `its card "${asking.title}" still asks the captain.`;
    if (captainGate && !pagesOnly(decisionRef)) return captainGate;
    if (this.host.deliverableOf(record) !== "answer") return undefined;
    const startedFromItsCard =
      carrier !== undefined &&
      this.host.tasks.capture
        .startedFromCardsOf(carrier.id)
        .some((cardId) => cardEmitter(cardId, record.id) === "crewmate");
    if (startedFromItsCard) return undefined;
    const note = cards.find((card) => cardEmitter(card.id, record.id) === "crewmate");
    if (note)
      return `its answer "${note.title}" is still up for the captain to read. ${carriedOnWay(note.id, carrier)}`;
    const read =
      record.shape?.internal_step ||
      record.delivery?.finishedAt !== undefined ||
      this.host.tasks.capture.resultHandoffOf(record.id);
    return read
      ? undefined
      : `the captain asked for its answer, and it closes on their choice on its card. ${carriedOnWay(undefined, carrier)} Its crewmate's report with finished true passes it too.`;
  }

  /**
   * Withdraw the waiting messages the close named, just before it goes
   * through, and write their words on the timeline as the first mate's.
   * Answers the lead the close's answer opens with, or "" when none went.
   */
  private dropNamed(record: TaskRecord, drop: ReadonlySet<number>): string {
    if (drop.size === 0) return "";
    const dropped = dropWaiting(this.host.inbox, record.id, [...drop], this.host.now());
    if (dropped.length === 0) return "";
    this.host.tasks.note(
      record.id,
      said("recordNoteCrewGuidanceDropped", {
        messages: dropped.map((message) => `"${message.excerpt}"`).join("; "),
      }),
      { news: false, actor: "firstmate" },
    );
    return `Dropped ${dropped.map((message) => `message ${message.id}`).join(", ")} from its crewmate's lane. `;
  }

  /**
   * Retire the pages an unsafe data reader still waits to open, never
   * opened, just before its close goes through (docs/agents-reach.md, "Web
   * pages"): a card asking only about them holds no close (`openDecision`),
   * and a close refused for anything else leaves them waiting. Its cards are
   * not drawn again, since the close takes every one down.
   */
  private retirePages(taskId: string): void {
    const pages = waitingPages(this.host.tasks.get(taskId)?.delivery?.writeAsks);
    if (pages.length === 0) return;
    this.host.tasks.delivery.refuseWriteAsks(
      taskId,
      pages.map((ask) => ({ askId: ask.id, why: CLOSED_PAGE_WHY })),
    );
  }

  /** Its crewmate's turn is running, or about to. */
  private crewmateWorking(record: TaskRecord): boolean {
    return this.locks.working(record.id) || Boolean(record.activity && record.activity !== "idle");
  }

  private unreported(
    record: TaskRecord,
    why: DoneWhy | undefined,
    dropping: ReadonlySet<number>,
  ): string | undefined {
    // Unstarted work has no crewmate to report: the proof is where the
    // close says its work went (`proofHeld`).
    if (record.status === "open") return undefined;
    if (
      this.crewmateWorking(record) ||
      this.host.hasRunningJobs?.(record.id) ||
      record.delivery?.checkBack
    )
      return "its crewmate is still working; wait for its report.";
    // Guidance still queued for the crewmate is work it has not done; work
    // another task carries on leaves that guidance to the carrier. Guidance
    // set aside after its refusals went to the first mate instead and is
    // never delivered, so it holds nothing (INF-3307 audit). The refusal
    // names each message, so the first mate can drop one the crewmate no
    // longer needs (INF-4072, finding 4).
    if (why !== "carried_on") {
      const waiting = waitingGuidance(this.host.inbox, record.id, this.host.now()).filter(
        (message) => !dropping.has(message.id),
      );
      if (waiting.length > 0)
        return `guidance is still queued for its crewmate; let it finish that first. ${waitingWords(waiting)}`;
    }
    if (!record.outcome?.trim()) return "its crewmate has not reported yet.";
    return undefined;
  }

  /** Every delivery fact the close can read, before it closes. */
  private async readFacts(
    record: TaskRecord,
    named: { pull: number } | { commit: string } | undefined,
    carrier: TaskRecord | undefined,
    why: DoneWhy | undefined,
    evidence: string | undefined,
  ): Promise<ReadFacts> {
    const facts: DeliveryFact[] = [];
    const add = (kind: DeliveryFactKind, basis: DeliveryFactBasis, fact: Said) =>
      facts.push({ kind, basis, ...saidLine(fact) });
    const read: ReadFacts = {
      facts,
      ownOpen: [],
      merged: undefined,
      work: undefined,
      held: undefined,
    };
    const namedPull =
      named && "pull" in named
        ? named.pull
        : why === "merged" && !named
          ? record.delivery?.prNumber
          : undefined;
    if (namedPull !== undefined) {
      const pull = await this.readPull(record, namedPull);
      const change = changeName(record, namedPull);
      if (!pull) add("pull-request", "unread", said("recordDeliveredPullUnread", { change }));
      else if (pull.merged) {
        read.merged = { pull };
        add("pull-request", "checked", said("recordDeliveredPullMerged", { change }));
      } else
        add(
          "pull-request",
          "checked",
          pull.state === "open"
            ? said("recordDeliveredPullOpen", { change })
            : said("recordDeliveredPullClosed", { change }),
        );
    }
    if (named && "commit" in named) {
      const repoDir =
        record.repoDir || (record.repoId ? this.host.repos.get(record.repoId)?.path : "");
      const on = await this.host.workspace
        .commitOnMain(repoDir ?? "", named.commit, record.id)
        .catch(() => null);
      const commit = named.commit.slice(0, 12);
      if (on === null) add("commit", "unread", said("recordDeliveredCommitNotFound", { commit }));
      else {
        // Saved as git's full id: tag listings and build histories name only full ids.
        if (on)
          read.merged = {
            commit:
              (await this.host.workspace
                .fullCommit(repoDir ?? "", named.commit)
                .catch(() => null)) ?? named.commit,
          };
        add(
          "commit",
          "checked",
          on
            ? said("recordDeliveredCommitOnMain", { commit })
            : said("recordDeliveredCommitNotOnMain", { commit }),
        );
      }
    }
    // The task's own pull requests: left open, and the record says so.
    for (const number of ownPullNumbers(record, {
      tasks: this.host.tasks,
      batch: this.batchOf(record)?.open?.number,
    })) {
      if (number === namedPull) continue;
      const pull = await this.readPull(record, number);
      const change = changeName(record, number);
      if (!pull) {
        add("pull-request", "unread", said("recordDeliveredOwnPullUnread", { change }));
      } else if (pull.merged) {
        read.merged ??= { pull };
        add("pull-request", "checked", said("recordDeliveredOwnPullMerged", { change }));
      } else if (pull.state === "open") {
        read.ownOpen.push(number);
        add(
          "pull-request",
          "checked",
          why === "carried_on"
            ? said("recordDeliveredOwnPullWasOpen", { change })
            : said("recordDeliveredOwnPullOpen", { change }),
        );
      }
    }
    // The working copy: what it holds is saved by the close.
    if (record.worktreeDir || record.branch || record.deviceId) {
      const copies = this.host.copiesOf?.(record.deviceId ?? null);
      const work = await (async () =>
        copies
          ? ((await copies.shape(record.id)).unmerged ?? undefined)
          : record.deviceId
            ? ((await this.host.placed?.workStatus(record.id)) ?? null)
            : await this.host.workspace.taskWorkStatus(workspaceOf(record), {
                strict: true,
              }))().catch(() => null);
      read.work = work;
      read.held = work ? await ownWork(record, work, this.host.placed) : work;
      // No copy there now (undefined) says nothing: no save, and no reading to call clean.
      if (work === null) add("work", "unread", said("recordDeliveredCopyUnread"));
      else if (work) add("work", "checked", copySaid(work));
    }
    if (carrier)
      add("carrier", "checked", said("feedCarriedOnBy", { key: carrier.key || carrier.id }));
    if (why === "answered") {
      const on = this.answerCarrier(record);
      add(
        "answer",
        "checked",
        on
          ? said("recordDeliveredAnswerCarriesOn", {
              key: on.task.key || on.task.id,
              title: on.task.title,
            })
          : record.outcome?.trim()
            ? said("recordDeliveredAnswerReported")
            : said("recordDeliveredAnswerNone"),
      );
    }
    if (evidence)
      add(
        "evidence",
        "stated",
        why === "released"
          ? said("recordDeliveredRelease", { evidence })
          : said("recordDeliveredResult", { evidence }),
      );
    const parts = this.host.tasks.graph
      .openChildren(record.id)
      .filter((child) => !TaskService.isDeliveryChild(child));
    if (parts.length > 0)
      add(
        "parts",
        "checked",
        said("recordDeliveredPartsPlanned", {
          count: parts.length,
          keys: parts.map((part) => part.key || part.id).join(", "),
        }),
      );
    return read;
  }

  /** Its project's batch record, as the project's row keeps it. */
  private batchOf(record: TaskRecord): BatchRecord | undefined {
    return record.repoId ? this.host.repos.get(record.repoId)?.batch : undefined;
  }

  /**
   * The held batch this task is the recorded repair of while the record
   * holds no answer of its to the hold (`repairUnanswered`), by the words
   * that name it; undefined otherwise.
   */
  private unansweredBatch(record: TaskRecord): string | undefined {
    const batch = this.batchOf(record);
    if (!batch?.open || !repairUnanswered(batch, record.id)) return undefined;
    const number = batch.open.number;
    // i18n-exempt: served to the first mate inside the close's refusal, never shown to a person
    return number === undefined ? "the held batch" : `the batch held at pull request #${number}`;
  }

  private async readPull(record: TaskRecord, number: number): Promise<ForgePull | undefined> {
    const pull = this.host.readPull
      ? await this.host.readPull(record.id, number).catch(() => undefined)
      : undefined;
    return pull?.number === number ? pull : undefined;
  }

  /** The live task an answer carries on in: one built on it, or one waiting on it. */
  private answerCarrier(
    record: TaskRecord,
  ): { task: TaskRecord; data: Record<string, string> } | undefined {
    const builtOn = this.host.tasks
      .listLive()
      .filter((task) => task.id !== record.id && task.shape?.basis)
      .find((task) => this.host.tasks.resolve(task.shape?.basis ?? "")?.id === record.id);
    if (builtOn) return { task: builtOn, data: { basisOf: builtOn.id } };
    const waiting = this.host.tasks.graph
      .blocking(record.id)
      .find((task) => !TaskService.isClosed(task));
    return waiting ? { task: waiting, data: { waitedOnBy: waiting.id } } : undefined;
  }

  /**
   * A task assigned to the first mate (`WorkShape.doer`): the first mate did
   * it with its own tools and says so with why finished, whose evidence and
   * closing sentence name what it changed, or the captain closes it from its
   * record. No crewmate, delivery or card holds it, so no merge proof
   * applies; another why is refused, since work another task covers is a
   * drop with a reason.
   */
  private async closeFirstmateTask(
    record: TaskRecord,
    input: DoneCloseInput,
    refuse: (why: string) => DoneCloseResult,
  ): Promise<DoneCloseResult> {
    // i18n-exempt: served to the first mate's settle_task, never shown to a person
    if (TaskService.isClosed(record)) return refuse(`it is already ${describeStatus(record)}.`);
    const words =
      input.captainWords?.trim() || (input.fromRecord ? CLOSE_AS_DONE_PRESS : undefined);
    const evidence = input.evidence?.trim();
    if (!words) {
      if (input.why !== "finished")
        // i18n-exempt: served to the first mate's settle_task, never shown to a person
        return refuse(
          `it is assigned to you, so it closes as finished. ${inSeatCommands(FIRSTMATE_TASK_CLOSE_WORDS)}`,
        );
      if (!evidence)
        // i18n-exempt: served to the first mate's settle_task, never shown to a person
        return refuse("finished needs evidence: what you changed and what shows it.");
    }
    await this.closing.closeTask(record.id, {
      status: "done",
      reason: "finished",
      actor: input.fromRecord ? "captain" : "firstmate",
      said: said("recordClosedFinishedWith", { words: evidence ? evidence : `${words}` }),
      data: {
        firstmateTask: true,
        ...(evidence ? { completionEvidence: evidence } : {}),
        ...(words ? { captainWords: words } : {}),
        ...(input.fromRecord ? { via: TASK_CARD_VIA } : {}),
      },
    });
    // i18n-exempt: served to the first mate's settle_task, never shown to a person
    return { ok: true, text: `Closed ${record.key || record.id} "${record.title}" as finished.` };
  }

  /**
   * The delivery proof the first mate's own close needs, after the reads:
   * its own pull request closed or merged, and its work merged or named
   * elsewhere - a merged pull request or commit, a release, a carrier, or
   * for an answer the task that builds on it or waits on it.
   */
  private proofHeld(
    record: TaskRecord,
    why: DoneWhy | undefined,
    carrier: TaskRecord | undefined,
    read: ReadFacts,
  ): string | undefined {
    if (why === "merged" && !read.merged)
      return "the pull request or commit it names does not read merged on the main branch.";
    const open = read.ownOpen[0];
    if (open !== undefined && why !== "carried_on")
      return ownOpenWords(
        record,
        open,
        taskContributesUpstream(
          record,
          record.repoId ? this.host.repos.get(record.repoId) : undefined,
        ),
      );
    const batch = why === "carried_on" ? undefined : this.unansweredBatch(record);
    if (batch)
      // i18n-exempt: served to the first mate as the close's refusal, never shown to a person
      return `it is the recorded repair of ${batch}, and the batch record holds no answer of its to that hold. Steer its crewmate to answer it with ${appTool("check_change")}'s batch (a fix, a send-back, or a rerun that passed), or try the batch again with ${seatTool("app_change")}'s project-batch-answer; the hold also ends once its failed checks pass when run again. Closed now, it leaves the batch held with no repair.`;
    const unmerged = read.held && holdsUnmergedWork(read.held);
    const elsewhere = read.merged !== undefined || why === "released" || carrier !== undefined;
    if (record.status === "open" && !elsewhere)
      return "it has not started, and the close names nowhere else its work went; name the task carrying it on, or the pull request, commit or release that delivered it.";
    // A started answer task's copy, such as a reproduction's failing check,
    // went to the live task that builds on its answer or waits on it.
    const builtOn =
      why === "answered" &&
      this.host.deliverableOf(record) === "answer" &&
      this.answerCarrier(record) !== undefined;
    if (unmerged && !elsewhere && !builtOn)
      return "its working copy holds work that is not merged, and the close names nowhere else it went; name the pull request or commit that holds it, the release, or the task carrying it on.";
    return undefined;
  }

  private async closeWith(
    record: TaskRecord,
    handle: string,
    asked: {
      why: DoneWhy | undefined;
      carrier: TaskRecord | undefined;
      words: string | undefined;
      evidence: string | undefined;
      fromRecord: boolean;
    },
    read: ReadFacts,
  ): Promise<DoneCloseResult> {
    const { why, carrier, words, evidence, fromRecord } = asked;
    const { facts } = read;
    // A press on the record is the captain's own close, from the task card.
    const actor = fromRecord ? ("captain" as const) : ("firstmate" as const);
    const byWord = words ? { captainWords: words, onWord: true } : {};
    const recorded = {
      why: why ?? "word",
      deliveryFacts: facts,
      ...byWord,
      ...(fromRecord ? { via: TASK_CARD_VIA } : {}),
    };
    // The record keeps every fact; the answer leaves out the one its own words already say.
    const lineOf = (shown: DeliveryFact[]) =>
      shown.map((fact) => ` ${fact.text.replace(/\.$/, "")}.`).join("");
    const factLine = lineOf(facts);
    if (carrier) {
      // The replaced-by link first, so the waits on this task move to the
      // carrier (`TaskService.moveWaits`) before the close clears them.
      this.host.tasks.graph.link(record.id, carrier.id, "replaced-by", "firstmate");
      const end = this.host.tasks.graph.carrierOf(record.id);
      const shared = [carrier, end].some((next) => next && sameChange(record, next));
      const pullRequest = shared ? "" : (await this.closing.closeOpenPullRequest(record.id)).text;
      const close = carriedOnClose(carrier, actor);
      await this.closing.closeTask(record.id, { ...close, data: { ...close.data, ...recorded } });
      this.declared.placeHeldOutcome(record.id);
      return {
        ok: true,
        text: `Closed ${handle} as done: ${carrier.key || carrier.id} carries on its work.${pullRequest ? ` ${pullRequest}` : ""}${lineOf(facts.filter((fact) => fact.kind !== "carrier"))}`,
      };
    }
    if (why === "merged" && read.merged) {
      const pull = "pull" in read.merged ? read.merged.pull : undefined;
      const sha = "pull" in read.merged ? read.merged.pull.mergedSha : read.merged.commit;
      const name = pull
        ? `pull request ${changeName(record, pull.number)}`
        : `commit ${sha?.slice(0, 12)}`;
      const mergedIn = mergedInLine(
        pull ? { pull: changeName(record, pull.number) } : { commit: `${sha?.slice(0, 12)}` },
      );
      // The close's line as a fact: the merge's own line, ended.
      const linePart = saidPartSchema.safeParse(mergedIn.lineSaid);
      const merged = await this.settle.closeMerged(
        record,
        actor,
        {
          ok: true,
          text: `Merged in ${name}.`,
          ...(linePart.success
            ? { textSaid: said("recordClosedCrewMergedIn", { line: linePart.data }) }
            : {}),
          ...mergedIn,
          ...(sha
            ? {
                receipt: mergeResult(
                  { head: pull?.headSha ?? sha, sha, from: pull?.mergedFrom },
                  { delivery: record.delivery, number: pull?.number },
                ),
              }
            : {}),
        },
        recorded,
      );
      return { ok: merged.ok, text: `Closed ${handle} as done. ${merged.text}${factLine}` };
    }
    const close = { ...this.reasonOf(record, why, evidence, read), actor };
    await this.closing.closeTask(
      record.id,
      { ...close, data: { ...close.data, ...recorded } },
      { recordBeforeStop: true },
    );
    return {
      ok: true,
      text: `Closed ${handle} as ${close.reason}${words ? " on the captain's word" : ""}.${factLine}`,
    };
  }

  /** The close reason and its text for a why that is not carried on or merged. */
  private reasonOf(
    record: TaskRecord,
    why: DoneWhy | undefined,
    evidence: string | undefined,
    read: ReadFacts,
  ): TaskClose & { data: Record<string, unknown> } {
    if (why === "answered") {
      const on = this.answerCarrier(record);
      const handedOn = this.host.tasks.capture.resultHandoffOf(record.id);
      const line = on
        ? said("recordClosedCrewAnswerCarriesOn", {
            key: on.task.key || on.task.id,
            title: on.task.title,
          })
        : handedOn
          ? said("recordClosedCrewResultHandedOn")
          : record.outcome?.trim()
            ? said("recordClosedCrewAnswerReported")
            : said("recordClosedCrewNoAnswerReported");
      return {
        status: "done",
        reason: "answered",
        actor: "firstmate",
        said: line,
        data: on ? on.data : handedOn ? { handedOn: true } : { reported: !!record.outcome?.trim() },
      };
    }
    if (why === "released")
      return {
        status: "done",
        reason: "released",
        actor: "firstmate",
        said: said("recordClosedCrewReleasedOutside", { evidence: evidence ?? "" }),
        data: { releaseEvidence: evidence },
        delivery: {},
      };
    // Finished, or the captain's word alone: the personal workspace builds
    // in place, and a copy that held no change closed with nothing to deliver.
    const noChange =
      read.work !== undefined &&
      read.work !== null &&
      !read.work.dirty &&
      read.work.unlandedCommits === 0;
    const personal = this.host.isPersonalTask(record.id);
    const onWord = why === undefined || why === "merged";
    return {
      status: "done",
      reason: "finished",
      actor: "firstmate",
      said: onWord
        ? said("recordClosedCrewFinishedOnWord")
        : evidence
          ? said("recordClosedFinishedWith", { words: evidence })
          : said("recordClosedFinished"),
      data: {
        ...(evidence ? { completionEvidence: evidence } : {}),
        ...(noChange ? { noChange: true } : {}),
      },
      ...(personal
        ? { delivery: { mode: "in-place" as const } }
        : noChange
          ? { delivery: {} }
          : {}),
    };
  }
}

type ReadFacts = {
  facts: DeliveryFact[];
  /** The task's own pull requests that read open. */
  ownOpen: number[];
  /** What reads merged: a pull request, or a commit on the main branch. */
  merged: { pull: ForgePull } | { commit: string } | undefined;
  /** Its working copy, which the close saves; null when it could not be read, undefined when it has none. */
  work: UnmergedWork | null | undefined;
  /** What of `work` is its own, which the proof hold reads: it leaves out the version it started on (`ownWork`). */
  held: UnmergedWork | null | undefined;
};
