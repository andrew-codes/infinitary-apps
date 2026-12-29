import { type Card, cardWord } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import { formatDurationShort } from "@shared/quotaSignals";
import { assignedToFirstmate } from "@shared/routingPolicy";
import type { CrewStop } from "@shared/tasks";
import { FIRSTMATE_RECIPIENT } from "../storage/inboxStore";
import type { TaskRecord } from "../storage/taskRecords";
import { firstmateReadsFiling } from "../tasks/filingPriority";
import { blockerCleared } from "../tasks/taskHolds";
import { TaskService } from "../tasks/taskService";
import { keyOrId } from "../tasks/taskWriter";
import { escapeCardText } from "./cardText";
import { HOST_CARD_PRIORITY } from "./hostCards";
import type { IdleLadderHost } from "./idleLadder";
import type { NextMoveBegun } from "./idleWakes";
import { type ClosedParts, lastPartCard, lastPartCardId } from "./lastPartCard";
import { questionsNaming } from "./reviewCard";
import { NET_WAKES, nextMoveCardId, type OwnerPass, ownerPass, type WaitOwners } from "./waitOwner";
import type { TypedWake } from "./wakes";

export { nextMoveCardId };

/**
 * The next-move check (INF-3846 piece 2; docs/report-sort.md, "The
 * next-move check"): the idle ladder's pass widened to the parts of begun
 * work it never read - open work waiting on request, and started work back
 * in the backlog. Each such part is moving, waiting on the captain with a
 * card up or put off until a moment, or stopped by the captain; otherwise
 * nothing will ever move it.
 *
 * Who owns each part's wait is `WaitOwners`' reading (INF-15889's plan,
 * part owner-first): a part another owner moves is not read, and a question
 * reaches the captain only when nothing but their word will move it. A part
 * standing with no owner, after the ladder's first settle time, wakes the
 * first mate, and again each time a wake goes unanswered; after two, the
 * captain gets one host card saying so, which comes down as soon as the part
 * moves. A wait the first mate owns wakes it the same way and never becomes
 * a card. A state answers a wake - a start, a link, a settle or the captain's
 * part on a card - never a turn ending. It adds no queue,
 * timer or scheduler: the ladder's pass runs it, the inbox's once-names and
 * their times count the wakes, and the card's own raised line keeps the card
 * to one.
 *
 * A part the captain stopped is theirs, so the check asks nothing about it,
 * except once when it is left as its parent's last open part (INF-6663):
 * the host then asks the captain to start it or keep it waiting.
 *
 * A crewmate's filing the first mate reads (`firstmateReadsFiling`) and
 * nobody judged (#690's plan, part 2) is read too: open on request with no
 * verdict, start, drop or captain stop, once the report
 * naming it was handled or its origin closed. Its first mate hears once per
 * stay and no card follows: leaving it for the captain is one of the four
 * outcomes the wake names, so the host decides nothing about it.
 */

export function nextMoveCardTitle(title: string): string {
  return `${title} is standing still`;
}

/** The wake's once-name: one per stay in the standing state. */
export function nextMoveOnce(since: number): string {
  return `next-move:${since}`;
}

type Standing = {
  record: TaskRecord;
  stands: "on-request" | "backlog" | "filing";
  begun: NextMoveBegun;
  since: number;
  /** The newest of `since` and the end of another card about it, which the settle time counts from. */
  settledFrom: number;
  /** The stop its crew declared, when that moved it to the backlog (#357). */
  stop?: CrewStop;
  /** Why the first mate owns its wait, when it does: it is only ever woken, never asked of the captain. */
  firstmate?: "assigned" | "stop" | "go";
  /**
   * Its crew stop said someone outside the captain and crew ends the wait:
   * the first mate hears once a stay, to start it once that has happened,
   * and the captain is never asked.
   */
  outside?: true;
};

/**
 * A part the captain stopped, left as the only open part of its parent,
 * since the close of the last other part.
 */
type LastPart = { record: TaskRecord; parent: TaskRecord; since: number; closed: ClosedParts };

/** A part the check asks about: the card that asks the captain, and the pass's step for it. */
type Asked = { card: string; act: () => void };

/** How many parts the start's sweep reads on one turn of the main thread. */
const WAITING_PAGE = 100;

/** Live work only a start moves: open on request, or started and back in the backlog. */
function waitsForStart(record: TaskRecord): boolean {
  return record.status === "open"
    ? record.startPolicy === "on-request"
    : record.status === "active" && record.backlogSince != null;
}

export class NextMove {
  /**
   * `settleMs` is how long a part stands before the first mate hears: the
   * ladder's first rung (`STALL_WAKE_MS`). `repeatMs` is how long a wake
   * goes unanswered before the next: the ladder's `IDLE_IGNORED_MS`. Both
   * are passed in by the ladder.
   */
  constructor(
    private readonly host: IdleLadderHost,
    private readonly owners: WaitOwners,
    private readonly settleMs: number,
    private readonly repeatMs: number,
  ) {}

  /** One pass over every live part that waits for a start; runs inside the ladder's projection. */
  reconcile(now: number): void {
    const pass = ownerPass();
    const asked = new Set<string>();
    for (const record of this.waiting()) {
      const found = this.read(record, pass, now);
      if (!found) continue;
      asked.add(found.card);
      found.act();
    }
    this.withdrawMoved(asked);
  }

  /**
   * The same pass for the start's sweep, a page of parts on each turn of the
   * main thread (`IdleLadder.reconcileIdleInTurns`). Work moves between two
   * turns, so each page reads its parts as they stand then, and the last turn
   * reads again the parts whose card is up before it takes a card down.
   */
  async reconcileInTurns(now: () => number, nextTurn: () => Promise<void>): Promise<void> {
    const tasks = this.host.tasks;
    const parts = this.waiting().map((record) => record.id);
    for (let from = 0; from < parts.length; from += WAITING_PAGE) {
      await nextTurn();
      const page = parts.slice(from, from + WAITING_PAGE);
      const at = now();
      tasks.readProjection(() => {
        tasks.readAhead(page);
        const pass = ownerPass();
        for (const id of page) this.readNow(id, pass, at)?.act();
      });
    }
    await nextTurn();
    const at = now();
    tasks.readProjection(() => {
      const pass = ownerPass();
      const asked = this.ownCards().flatMap(({ taskId }) => this.readNow(taskId, pass, at) ?? []);
      this.withdrawMoved(new Set(asked.map((found) => found.card)));
    });
  }

  /** The live parts that wait for a start: open on request, or started and back in the backlog. */
  private waiting(): TaskRecord[] {
    const { tasks } = this.host;
    return [...tasks.listOpen(), ...tasks.listActive()].filter(waitsForStart);
  }

  private readNow(id: string, pass: OwnerPass, now: number): Asked | undefined {
    const record = this.host.tasks.get(id);
    return record && waitsForStart(record) ? this.read(record, pass, now) : undefined;
  }

  /** Whether the part stands still, or is the last one the captain stopped, and what then follows. */
  private read(record: TaskRecord, pass: OwnerPass, now: number): Asked | undefined {
    const standing = this.standing(record, pass, now);
    if (standing) return { card: nextMoveCardId(record.id), act: () => this.act(standing, now) };
    const last = this.lastPart(record, pass, now);
    if (last) return { card: lastPartCardId(record.id), act: () => this.tellLastPart(last, now) };
    return undefined;
  }

  /** This check's own cards on the captain's stack, each with its part. */
  private ownCards(): { id: string; taskId: string }[] {
    return [...this.host.openCards()].flatMap(({ id, taskId }) =>
      taskId && (id === nextMoveCardId(taskId) || id === lastPartCardId(taskId))
        ? [{ id, taskId }]
        : [],
    );
  }

  /** Takes down each of its cards that this pass no longer asks (`asked`), as its part moved. */
  private withdrawMoved(asked: ReadonlySet<string>): void {
    for (const { id } of this.ownCards())
      if (!asked.has(id) && !this.host.answerOwed(id)) this.host.withdrawCard(id, "moved");
  }

  /** The part's standing state, or nothing when it moves, the captain holds it or it is not begun. */
  private standing(record: TaskRecord, pass: OwnerPass, now: number): Standing | undefined {
    const tasks = this.host.tasks;
    if (record.kind !== "work" || TaskService.isDeliveryChild(record)) return undefined;
    if (this.host.bypassesSupervision(record.id)) return undefined;
    const open = record.status === "open";
    // Every owner but the first mate and someone outside moves the part
    // itself or is asked by its own card (`WaitOwners`). A wait the first
    // mate owns is read on, since nothing else will move it, and only ever
    // wakes the first mate; one someone outside ends is read on for the
    // first mate's one wake a stay, since only it sees that end.
    const owner = this.owners.ownerOf(record, pass, now);
    if (owner && owner.kind !== "firstmate" && owner.kind !== "outside") return undefined;
    // A parent whose parts do the work is read through its parts. A task that
    // delivers an answer is read itself: the walk ends there, so its parts,
    // ideas for later, are never read in its place.
    if (
      record.shape?.deliverable !== "answer" &&
      tasks.graph.openChildren(record.id).some((child) => !TaskService.isDeliveryChild(child))
    ) {
      return undefined;
    }
    const begun = open
      ? this.begunOf(record, pass, new Set([record.id]))
      : { begun: { why: "started" as const }, at: record.backlogSince ?? record.createdAt };
    const found = begun ?? (open ? this.unjudgedFiling(record) : undefined);
    if (!found) return undefined;
    // The stay begins at the newest typed fact that left it standing: its
    // filing, a line that stopped or started it, its move to the backlog,
    // the close of the last work it waited on, or the start of the work that
    // made it begun. The end of another card about it, a first mate question
    // that named it included, only settles it again: an answer that kept it
    // waiting changed nothing about the part, so it begins no new stay and
    // brings back no wake or card (#1001), while the settle time still keeps
    // the first mate's turn on that answer from being raced.
    const since = Math.max(
      record.createdAt,
      tasks.starts.latestStopAt(record.id) ?? 0,
      record.backlogSince ?? 0,
      found.at,
      tasks.graph.latestBlockerClose(record.id) ?? 0,
    );
    // The close of the card a captain outcome named (`update_task`
    // captain_part) is one of these ends: the captain's answer is news the first mate acts
    // on before any card of the host's, so the count of unanswered wakes
    // starts again there.
    const settledFrom = Math.max(
      since,
      tasks.capture.cardResolvedAt(record.id, nextMoveCardId(record.id)) ?? 0,
      ...questionsNaming(record.id, tasks).map((asking) => asking.closedAt ?? 0),
    );
    const stands = !open ? "backlog" : begun ? "on-request" : "filing";
    const stop = open ? undefined : tasks.starts.crewStopOf(record);
    return {
      record,
      stands,
      begun: found.begun,
      since,
      settledFrom,
      ...(owner?.kind === "firstmate" ? { firstmate: owner.why } : {}),
      ...(owner?.kind === "outside" ? { outside: true as const } : {}),
      ...(stop ? { stop } : {}),
    };
  }

  /**
   * A crewmate's filing nobody judged (#690's plan, part 2): open on request,
   * never started, with no verdict, filed by a crewmate from an origin, and
   * neither the first mate's own task nor a side-effect task, which waits on
   * merges. The caller already read that no gate, wait, card, put-off or stop
   * holds it. It counts only once its first mate could have judged it: the
   * origin closed, or the origin's turn that filed it ended, recording the
   * report naming it or the failure of a provider-failed turn, and no row
   * from the origin still waits on the first mate's lane, so that news was
   * handled. A running turn, or one a restart cut, has recorded neither, so
   * its filings wait for its next end.
   *
   * Its stay begins at that first end at or after its filing, or at the
   * origin's close when none came first, never at its own filing: every
   * filing one turn made then comes due in the same pass, so their wakes
   * fold into one first mate turn however far apart in the turn they were
   * filed, and a later turn's end, being later, never moves the stay or
   * its once-name.
   */
  private unjudgedFiling(record: TaskRecord): { begun: NextMoveBegun; at: number } | undefined {
    if (record.startedAt != null || record.verdict?.trim()) return undefined;
    if (assignedToFirstmate(record) || record.shape?.side_effect) return undefined;
    const tasks = this.host.tasks;
    const origin = tasks.crewFilingOrigin(record.id);
    if (!origin || !firstmateReadsFiling(record.priority, origin)) return undefined;
    const closed = TaskService.isClosed(origin);
    if (!closed && this.host.inbox.holdsUnhandled(FIRSTMATE_RECIPIENT, origin.id)) return undefined;
    const ended = tasks.turns.firstTurnEndAtSince(origin.id, record.createdAt);
    const at = Math.min(ended ?? Infinity, closed ? (origin.closedAt ?? Infinity) : Infinity);
    if (!Number.isFinite(at)) return undefined;
    return { begun: { why: "filed", task: named(origin) }, at };
  }

  /**
   * A part the captain stopped (INF-6663) whose every other part closed
   * after that stop: the stop no longer holds back just this part but the
   * whole parent, which nothing else reads. A parent the captain stopped,
   * or one that delivers an answer, whose parts are ideas for later, is not
   * read; a part another owner moves (`WaitOwners.othersOwn`), or the first
   * mate's own work, is not the captain's
   * question; and a part the captain holds by a card or a put-off is
   * already theirs. A stop recorded after the last close was
   * made with the parent already waiting, so it says nothing new.
   */
  private lastPart(record: TaskRecord, pass: OwnerPass, now: number): LastPart | undefined {
    const tasks = this.host.tasks;
    if (record.kind !== "work" || !record.parentId || TaskService.isDeliveryChild(record)) {
      return undefined;
    }
    if (this.host.bypassesSupervision(record.id)) return undefined;
    const parent = tasks.get(record.parentId);
    if (!parent || TaskService.isClosed(parent) || parent.shape?.deliverable === "answer") {
      return undefined;
    }
    if (!this.owners.stopped(record, pass) || this.owners.stopped(parent, pass)) return undefined;
    if (assignedToFirstmate(record) || this.owners.othersOwn(record, now)) return undefined;
    const others = tasks.graph
      .children(parent.id)
      .filter(
        (part) =>
          part.id !== record.id && part.kind === "work" && !TaskService.isDeliveryChild(part),
      );
    if (others.length === 0 || others.some((part) => !TaskService.isClosed(part))) {
      return undefined;
    }
    const since = Math.max(...others.map((part) => part.closedAt ?? 0));
    if (since <= (tasks.starts.latestStopAt(record.id) ?? 0)) return undefined;
    if (this.owners.captainHolds(record, pass)) return undefined;
    const dropped = others.filter((part) => part.status === "dropped").length;
    return { record, parent, since, closed: { done: others.length - dropped, dropped } };
  }

  /**
   * Why an open part counts as begun work, and since when: at each level
   * from it up through its live parents, a parent or another part under it
   * started building, or started work waits on that level, through a blocks
   * link or a put-off until it closes - directly, or through open work that
   * is begun itself. Work the captain stopped is no reason, and a task that
   * delivers an answer is not building work and ends the walk, so ideas
   * filed for later stay exempt. A part whose first start already had a go
   * (`TaskStarts.hadGo`) is begun before any walk, whatever its parents'
   * state: a start that failed and went back on request is not an idea for
   * later because the plan it came from closed (INF-16076, part
   * failed-start-nets). The part and its parents are already known
   * not stopped and cached for the pass, so a part beside them costs one
   * stop read a pass, and a done part, which no stop can hold, is read as
   * one earliest start.
   */
  private begunOf(
    record: TaskRecord,
    pass: OwnerPass,
    seen: Set<string>,
  ): { begun: NextMoveBegun; at: number } | undefined {
    const tasks = this.host.tasks;
    const go = tasks.starts.goAt(record.id);
    if (go !== undefined) return { begun: { why: "started" }, at: go };
    const waited = (node: TaskRecord): { begun: NextMoveBegun; at: number } | undefined => {
      // A blocks link from this level, or a put-off of the captain's until
      // it closes, which begins its wait only when it was kept.
      const waiters = [
        ...tasks.graph.liveWaiters(node.id).map((waiter) => ({ waiter, kept: 0 })),
        ...this.owners.putOffWaiters(node.id, pass),
      ];
      for (const { waiter, kept } of waiters) {
        if (seen.has(waiter.id)) continue;
        seen.add(waiter.id);
        if (this.owners.stopped(waiter, pass)) continue;
        const begun: NextMoveBegun = {
          why: "waited-on",
          task: named(waiter),
          ...(node.id === record.id ? {} : { via: named(node) }),
        };
        if (waiter.status === "active" && startedBuilding(waiter)) {
          return { begun, at: Math.max(waiter.startedAt ?? 0, kept) };
        }
        if (waiter.status === "open") {
          const inner = this.begunOf(waiter, pass, seen);
          if (inner) return { begun, at: Math.max(inner.at, kept) };
        }
      }
      return undefined;
    };
    const own = waited(record);
    if (own) return own;
    let node = record;
    for (const parent of tasks.graph.ancestors(record.id)) {
      // Work filed under a task that delivers an answer is an idea for later,
      // whatever started above that task: the walk ends there, as at a
      // closed parent.
      if (TaskService.isClosed(parent) || parent.shape?.deliverable === "answer") break;
      const live = tasks.graph
        .openChildren(parent.id)
        .filter(
          (part) =>
            part.id !== node.id && startedBuilding(part) && !this.owners.stopped(part, pass),
        );
      const starts = [
        ...(startedBuilding(parent) ? [parent.startedAt ?? 0] : []),
        ...live.map((part) => part.startedAt ?? 0),
        ...[tasks.graph.earliestDonePartStart(parent.id)].filter(
          (at): at is number => at !== undefined,
        ),
      ];
      if (starts.length > 0)
        return { begun: { why: "part", task: named(parent) }, at: Math.min(...starts) };
      const above = waited(parent);
      if (above) return above;
      node = parent;
    }
    return undefined;
  }

  /**
   * The wakes once the part has settled, then the card (INF-15889's plan,
   * part owner-first). The first mate is woken, and woken again each
   * `repeatMs` its wake goes unanswered while the part stands: answering is
   * one outcome - a start, a link, a settle, or the captain's part on its own
   * card - and each but the last ends the stay. A wait the first mate owns
   * only ever wakes it. Ownerless work raises the host's card after
   * `NET_WAKES` unanswered wakes, saying the first mate did not answer; the
   * captain's answer on that card ends it for the stay (#1001). A filing
   * gets one wake alone: leaving it for the captain's Start is one of its
   * outcomes, so a card asking them would decide for the first mate. A wait
   * someone outside ends gets one wake alone too: nothing the captain gives
   * ends it.
   */
  private act(found: Standing, now: number): void {
    const { record, since } = found;
    const inbox = this.host.inbox;
    if (now - found.settledFrom < this.settleMs) return;
    if (inbox.holdsUnhandled(FIRSTMATE_RECIPIENT, record.id)) return;
    const id = nextMoveCardId(record.id);
    const raised = this.host.tasks.capture.cardRaisedAt(record.id, id);
    if (raised !== undefined && raised >= since) return;
    const once = nextMoveOnce(since);
    const told = inbox.wokenTimes(record.id, once);
    const last = told.at(-1);
    // Wakes before the newest settle - a captain outcome's card or a first
    // mate question naming it that closed - were answered.
    const unanswered = told.filter((wake) => wake.at >= found.settledFrom).length;
    if ((found.stands === "filing" || found.outside) && told.length > 0) return;
    if (unanswered > 0 && last && now - last.at < this.repeatMs) return;
    if (
      !found.firstmate &&
      !found.outside &&
      found.stands !== "filing" &&
      unanswered >= NET_WAKES
    ) {
      this.raiseCard(found, now);
      return;
    }
    const cleared = found.stands === "backlog" ? this.clearedWait(record.id, since) : undefined;
    const dropped = found.stands === "backlog" ? this.droppedWaits(record.id) : [];
    const wake: TypedWake = {
      facts: {
        kind: "next-move",
        task: { id: record.id, title: record.title },
        key: keyOrId(record),
        stands: found.stands,
        begun: found.begun,
        standingMs: now - since,
        wake: unanswered + 1,
        repeatMs: this.repeatMs,
        ...(found.firstmate ? { firstmate: found.firstmate } : {}),
        ...(found.outside ? { outside: true as const } : {}),
        ...(found.stop ? { stop: found.stop } : {}),
        ...(cleared ? { cleared } : {}),
        ...(dropped.length ? { dropped } : {}),
      },
      once: told.length === 0 ? once : `${once}:again:${told.length}`,
    };
    this.host.recordSort(
      record.id,
      record.title,
      wake,
      "captain",
      // i18n-exempt: the decision ledger's reason, read by no person
      found.stands === "filing"
        ? "a crewmate's filing has no verdict, start, drop or stop from the captain after its report was handled; told the first mate once."
        : found.firstmate
          ? "a wait the first mate owns still stands; woke the first mate, which owns it, and asked the captain nothing."
          : unanswered > 0
            ? "a part of begun work still stands after the first mate's wake with no outcome recorded; woke the first mate again."
            : "a part of begun work waits for a start nobody gave, with no card up and no stop from the captain; woke the first mate.",
      "next-move-wake",
      () => this.host.notifyOp(wake, "agent", record.id),
    );
  }

  /**
   * The work whose close began this stay, when the stay began at the close
   * of the last work the task waited on and that work closed done: the
   * backlog's news of it reaches the first mate once per stay
   * (`CrewSteer.tellBacklogNews`), so this wake names it again.
   */
  private clearedWait(
    taskId: string,
    since: number,
  ): { id: string; key: string; title: string } | undefined {
    const graph = this.host.tasks.graph;
    if (graph.latestBlockerClose(taskId) !== since) return undefined;
    const closed = graph
      .blockers(taskId)
      .find((blocker) => blockerCleared(blocker) && blocker.closedAt === since);
    return closed && named(closed);
  }

  /**
   * Work started work in the backlog waited on that closed without its wait
   * clearing (`blockerCleared`): no close will end that wait,
   * so the wake names it for moving the wait onto the work's carrier, the
   * dead edge's removal or a close.
   */
  private droppedWaits(taskId: string): { id: string; key: string; title: string }[] {
    return this.host.tasks.graph
      .blockers(taskId)
      .filter((blocker) => TaskService.isClosed(blocker) && !blockerCleared(blocker))
      .map(named);
  }

  /**
   * The card once the last close has settled, so a first mate that starts
   * the part on that news is not raced; once for that close, so Keep it
   * waiting keeps it down until another part closes after a new one opens.
   */
  private tellLastPart(found: LastPart, now: number): void {
    const { record, parent, since, closed } = found;
    if (now - since < this.settleMs) return;
    const id = lastPartCardId(record.id);
    const raised = this.host.tasks.capture.cardRaisedAt(record.id, id);
    if (raised !== undefined && raised >= since) return;
    const card = lastPartCard(record, parent, closed, now);
    this.host.recordSort(
      record.id,
      record.title,
      // i18n-exempt: the decision ledger's record of what went up, read by no person
      `host card ${id}: "${card.title}"`,
      "captain",
      // i18n-exempt: the decision ledger's reason, read by no person
      "every other part of its parent closed after the captain stopped this one; the host asked the captain once.",
      "last-part-card",
      () => {
        this.host.raiseCard(card);
        this.host.tasks.capture.recordCardRaised(record.id, {
          cardId: id,
          kind: cardWord(card),
          title: card.title,
          actor: "host",
        });
      },
    );
  }

  private raiseCard(found: Standing, now: number): void {
    const { record } = found;
    const id = nextMoveCardId(record.id);
    const begun =
      found.begun.why === "started"
        ? "It started earlier, so its work is begun."
        : found.begun.why === "part"
          ? `It is a part of ${escapeCardText(found.begun.task.title)}, where work has started.`
          : found.begun.why === "waited-on" && found.begun.via
            ? `Started work waits on ${escapeCardText(found.begun.via.title)}, which it is a part of: ${escapeCardText(found.begun.task.title)}.`
            : `Started work waits on it: ${escapeCardText(found.begun.task.title)}.`;
    const stop = found.stop;
    const ago = formatDurationShort(now - found.since);
    const stopped = stop && {
      ago,
      why: escapeCardText(stop.why),
      until: escapeCardText(stop.until),
    };
    const stands = stopped
      ? stop?.by === "review"
        ? m.taskNextMoveReviewStopped({ review: stop.review ?? "", ...stopped })
        : m.taskNextMoveCrewStopped(stopped)
      : found.stands === "backlog"
        ? `It went back to the backlog ${formatDurationShort(now - found.since)} ago, and nothing will start it again.`
        : `It has waited ${formatDurationShort(now - found.since)} for a start nobody has given, and nothing will start it.`;
    const card: Card = {
      id,
      taskId: record.id,
      author: "host",
      priority: HOST_CARD_PRIORITY,
      title: nextMoveCardTitle(record.title),
      meta: "",
      body: [
        `<p>${begun} ${stands}</p>`,
        `<p>${m.taskNextMoveFirstmateSilent()}</p>`,
        "<p>Start it starts it now. Leave it keeps it waiting, and this card comes back only if something about it changes and it stands still again. For anything else, such as dropping it, reply here.</p>",
      ].join(""),
      // A reply goes to the first mate, which can always answer (INF-1670).
      answeredBy: "firstmate",
      actions: [
        {
          id: "start",
          label: "Start it",
          variant: "primary",
          default: true,
          effect: { kind: "host", op: "start-task", arg: record.id },
        },
        { id: "leave", label: "Leave it", variant: "secondary" },
      ],
      status: "ready",
      createdAt: now,
    };
    this.host.recordSort(
      record.id,
      record.title,
      `host card ${id}: "${card.title}"`,
      "captain",
      // i18n-exempt: the decision ledger's reason, read by no person
      "a part of begun work still stands after two wakes the first mate left with no outcome; the host raised its own card.",
      "next-move-card",
      () => {
        this.host.raiseCard(card);
        this.host.tasks.capture.recordCardRaised(record.id, {
          cardId: id,
          kind: cardWord(card),
          title: card.title,
          actor: "host",
        });
      },
    );
  }
}

/** Work that started building: a started part that delivers no answer and is no delivery step. */
export function startedBuilding(record: TaskRecord): boolean {
  return (
    record.kind === "work" &&
    record.startedAt != null &&
    record.status !== "dropped" &&
    record.shape?.deliverable !== "answer" &&
    !TaskService.isDeliveryChild(record)
  );
}

function named(record: TaskRecord): { id: string; key: string; title: string } {
  return { id: record.id, key: keyOrId(record), title: record.title };
}
