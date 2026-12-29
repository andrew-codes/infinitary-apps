import { randomUUID } from "node:crypto";
import { withAppDecline } from "@shared/cardDecline";
import type {
  Card,
  CardAwaiting,
  CardObservationActor,
  CardObservationSource,
  CardThread,
} from "@shared/cards";
import { cardWord, mergeEffectOf, onStage } from "@shared/cards";
import { said } from "@shared/i18n/said";
import type { CardEvidence } from "./cardEvidence";
import type { CardAuthorRef, CardServiceHost, CloseOut } from "./cardStackTypes";
import type { CardStage } from "./cardStage";
import { authorKey } from "./cardThreads";
import type { ReworkVerdict } from "./reworkHold";

/**
 * What asks a held card to reach the stage: its writer's close-out, a
 * recheck after a record change or the tick, or the captain showing it.
 */
type ReleaseAsk = "close-out" | "recheck" | "shown";

/** What the release owner asks of the stack that composes it. */
export type CardReleaseOps = {
  thread(cardId: string): CardThread;
  scheduleBroadcast(): void;
  flushBroadcast(): void;
  saveCard(card: Card): void;
  /** Take a card whose ending is saved off the stack. */
  drop(cardId: string): void;
  /** Whether the card holds an answer from the Firstmate or the crewmate (`CardThreads`). */
  firstmateAnswers(card: Card): boolean;
  crewmateAnswers(card: Card, taskId: string): boolean;
};

/**
 * When a card reaches the stage (docs/card-threads.md "When a card reaches
 * the stage"): an author's close-out releases what it held, a captain's
 * reply holds a card until its answer, and a reworked merge card waits for
 * its new version's checks. `CardService` composes it over the same open
 * cards, stage and evidence.
 */
export class CardRelease {
  /** The newest `sentBackAt` handed out: stamps stay distinct inside one millisecond. */
  private lastSentBack = 0;

  constructor(
    private readonly host: CardServiceHost,
    private readonly cards: Map<string, Card>,
    private readonly stage: CardStage,
    private readonly evidence: CardEvidence,
    private readonly ops: CardReleaseOps,
  ) {}

  /**
   * An author closed out (docs/card-threads.md "When a card reaches the
   * stage"): a crewmate's `report` or its idle, the Firstmate's turn end.
   * Each of its cards that waited on it reaches the stage - one off it comes
   * up, one on it redraws with the newer write, one put aside that its author
   * wrote on comes back - unless the captain's reply or a rework holds it.
   * A report releases only a crewmate's new cards: one the captain already
   * had on the stage waits for its turn's end, to come back once (INF-926).
   */
  closeOut(author: CardAuthorRef, reason: CloseOut): void {
    let moved = false;
    const released: string[] = [];
    const key = authorKey(author);
    for (const card of [...this.cards.values()]) {
      const mine =
        author.kind === "firstmate"
          ? this.ops.firstmateAnswers(card)
          : this.ops.crewmateAnswers(card, author.taskId);
      // Someone else's held write - a revision, or an answer it named -
      // moves the stage with its own writer's turn end, never with an
      // unrelated turn of the card's author (docs/card-threads.md, "Shared
      // cards"). The author's turn end still ends what it held for that
      // turn, and the writer's then releases everything the card holds.
      const { writer } = this.stage.of(card);
      if (!mine && writer !== key) continue;
      if (reason === "report" && this.reachedStage(card)) continue;
      const aside = mine && this.stage.release(card, "aside");
      if (mine) this.stage.release(card, "answering");
      moved ||= aside;
      if (writer !== undefined && writer !== key) continue;
      if (this.releaseWrites(card, reason, released, aside)) moved = true;
    }
    if (moved) this.broadcastReleased(released);
  }

  /**
   * A crewmate's task left (`retireTaskCards`): what it wrote on other
   * cards reaches the stage now, as its turn's end would have released it.
   * A cancelled, failed or settled turn ends with no close-out of its own,
   * and the card's author can never release it (INF-3307's audit, row 2).
   */
  writerLeft(taskId: string): void {
    const writer = authorKey({ kind: "crewmate", taskId });
    const released: string[] = [];
    for (const id of this.stage.heldBy(writer)) {
      const card = this.cards.get(id);
      if (card && this.stage.of(card).writer === writer) this.releaseWrites(card, "idle", released);
    }
    this.broadcastReleased(released);
  }

  /**
   * Release what a card holds for a close-out: its revisions reach the
   * record's offers, and the stage moves from the version it held to the
   * newest write. Whether the stage moved; a released thread is named in
   * `released`; `aside`, whether the stage kept the card aside till now.
   */
  private releaseWrites(
    held: Card,
    reason: CloseOut,
    released: string[],
    aside = false,
    ask: ReleaseAsk = "close-out",
  ): boolean {
    let card = held;
    const { shown } = this.stage.of(card);
    this.stage.release(card, "writer");
    let moved = false;
    let wrote = false;
    if (card.awaiting !== "answer" && card.lifecycleId) {
      if (this.host.cardStore.releaseRevisions(card.id, card.lifecycleId)) {
        moved = true;
        wrote = true;
        released.push(card.id);
      }
    }
    const answer =
      card.lifecycleId !== undefined &&
      this.host.cardStore.unreleasedAnswer(card.id, card.lifecycleId);
    // The captain put the card aside while its author's newer write - a
    // revision or an answer - waited here, so he never saw it: it comes
    // back with it, the same as a write on a card already aside (INF-1472).
    const written = wrote || shown !== undefined || answer;
    // A write that asks what the stage last showed, with no line since,
    // leaves it where the captain put it (INF-11335).
    const quiet =
      !answer &&
      card.lifecycleId !== undefined &&
      this.host.cardStore.quiet.next(card.id, card.lifecycleId, withAppDecline(card));
    if (card.minimized && !card.awaiting && written && !quiet) {
      const { minimized: _aside, ...back } = card;
      this.ops.saveCard(back);
      card = back;
    }
    if (card.awaiting === "close-out") {
      // A reworked merge card held for its checks stays as the captain left it (INF-6241).
      const showed = this.release(card, reason, ask);
      if (!this.cards.has(card.id)) return true;
      if (!showed && aside) this.ops.saveCard({ ...card, minimized: true });
      const { forChecks, forCritique } = this.stage.of(card);
      if (!showed && (forChecks || forCritique)) return moved;
    } else if (card.awaiting === "answer") return moved;
    else if (shown || answer) {
      // The stage moves from the version it held to the author's newest.
      this.host.cardStore.transaction(() =>
        this.evidence.noteStage({ head: card, shown: card }, "close-out", {
          source: "host",
          closeOut: reason,
          answer,
        }),
      );
    } else {
      if (wrote) this.recommendAgain(card);
      return moved;
    }
    this.stage.release(card, "shown");
    // Only now does `shown` read this version, so its picks follow it here,
    // a returned card's included.
    this.recommendAgain(card);
    return true;
  }

  /** A crewmate's card revised on the stage: Recommend defaults' untouched picks follow it. */
  private recommendAgain(card: Card): void {
    if (card.author === "crewmate") this.host.recommendAgain?.(card);
  }

  private broadcastReleased(released: readonly string[]): void {
    this.ops.scheduleBroadcast();
    for (const id of released) this.host.broadcastThread?.(this.ops.thread(id));
  }

  /** Whether the stage has shown the captain this lifecycle of a card. */
  private reachedStage(card: Card): boolean {
    return (
      card.lifecycleId !== undefined &&
      this.host.cardStore.lastAvailableOffer(card.id, card.lifecycleId) !== undefined
    );
  }

  /**
   * A card off the stage reaches it. A crewmate's card records the moment
   * and the close-out that released it on its task's timeline: its first
   * arrival is the `card_raised` it always was, and a return after the
   * captain's reply says so, so the replay can count a late return.
   */
  release(card: Card, reason: CloseOut, ask: ReleaseAsk = "close-out"): boolean {
    // Every way a held note reaches the stage passes here - a settle's end,
    // a close, a restart, its author's close-out - so this one check closes
    // it unshown on them all.
    if (ask !== "shown" && this.closesUnshown(card)) {
      this.closeUnshown(card);
      return false;
    }
    // A story note waits for its task's merge, not its author (INF-2533):
    // `releaseMerged` shows it once a settle merged it.
    if (card.awaiting === "close-out" && this.host.holdsUntilMerge?.(card)) {
      this.stage.hold(card, { forMerge: true });
      return false;
    }
    // A reworked merge card waits for its new version's checks, not its
    // author (INF-6241): `recheckHeld` returns it once nothing holds it.
    const verdict = card.awaiting === "close-out" ? this.host.reworkHold?.(card) : undefined;
    if (verdict) {
      this.holdRework(card, verdict);
      return false;
    }
    // A card sent away for its critique or advice waits for it, not its
    // author; the captain showing it brings it now (docs/delivery-rigor.md,
    // "Critiquing a plan" and "Advising on review findings").
    if (
      card.awaiting === "close-out" &&
      ask !== "shown" &&
      this.host.critiqueHold?.(card, ask === "close-out")
    ) {
      this.stage.hold(card, { forCritique: true });
      return false;
    }
    const { forChecks: before, forCritique: critiqued } = this.stage.of(card);
    this.stage.release(card, "forMerge", "forChecks", "forCritique");
    const { awaiting: _awaiting, sentBackAt: _sentBackAt, minimized: _aside, ...shown } = card;
    this.host.cardStore.transaction(() => {
      this.host.cardStore.upsert(shown);
      this.evidence.noteStage({ head: shown, shown }, "close-out", {
        source: "host",
        closeOut: reason,
      });
    });
    this.cards.set(card.id, shown);
    this.host.cardPlaced?.(shown);
    // Any return to the stage ends the send-away for good, so a later
    // close-out never takes the card off again and every reader of the
    // record sees it back. After the stage lets go: the record write
    // rechecks held cards.
    this.host.critiqueBack?.(shown);
    if (card.author !== "crewmate" || !card.taskId) return true;
    // A card back from its critique or advice is the captain's to answer, as
    // one back after a reply is: never a first arrival Decide automatically takes.
    const returned =
      critiqued === true ||
      this.host.cardStore.messages(card.id).some((message) => message.who === "captain");
    this.host.tasks.capture.recordCardRaised(card.taskId, {
      cardId: card.id,
      kind: cardWord(card),
      title: card.title,
      actor: "crewmate",
      closeOut: reason,
      ...(returned ? { returned } : {}),
      ...(before ? { heldFor: before } : {}),
    });
    // Only a first arrival in a running app is chosen: a card back after the
    // captain's reply is theirs to answer, whatever the setting, and a card
    // released at boot reaches the stage before the supervisor
    // that would resolve it exists and its crewmate's process is gone
    // (docs/fleet.md, "Decision cards").
    if (!returned && reason !== "restart") this.host.chooseAutomatically?.(shown);
    return true;
  }

  /** Never a note the captain wrote under: they are owed its ending. One they saw without writing is no longer held. */
  private closesUnshown(card: Card): boolean {
    return (
      card.awaiting === "close-out" &&
      this.host.closesUnshown?.(card) === true &&
      !this.host.cardStore.messages(card.id).some((message) => message.who === "captain")
    );
  }

  /**
   * Close a story note onto its task's record, never shown (docs/card-authoring.md,
   * "Merge notes turned off"). Its merged line was drawn on the row alone, so
   * the version it closes at is offered first: that offer is what its past card reads.
   */
  private closeUnshown(card: Card): void {
    const { cardStore } = this.host;
    const closed: Card = { ...card, offerId: randomUUID() };
    cardStore.transaction(() => {
      cardStore.upsert(closed);
      this.evidence.noteOffer(closed, "put", "host");
      cardStore.resolve(card.id, "quiet-merge", undefined, { how: "host-withdrawal", by: "host" });
      this.evidence.noteExit(closed, "host", "host", {
        reason: "host-withdrawal",
        quietMerge: true,
      });
    });
    this.ops.drop(card.id);
  }

  /**
   * A card was shown (`show-card`): a crewmate's write that waits for its
   * close-out reaches the stage now, run as the per-card idle close-out so
   * its revision lines reach the thread too. That is a new card held off the
   * stage (INF-8284: a crewmate that raises a card mid-turn may not close out
   * for a long time), or a crewmate's edit of a card already on the stage
   * that the stage still draws at its earlier version (the captain's choice
   * on INF-8285's review, so a mid-turn step revised in place shows). A
   * story note still waits for its merge. A card on the stage in a wait of
   * its own - one the captain replied under, a reworked merge card among
   * them - keeps waiting for its crewmate's turn end (INF-926, INF-797).
   */
  shown(cardId: string): void {
    const card = this.cards.get(cardId);
    if (card?.author !== "crewmate") return;
    const held = onStage(card)
      ? card.awaiting === undefined && this.stage.of(card).shown !== undefined
      : card.awaiting === "close-out";
    if (!held) return;
    const released: string[] = [];
    this.releaseWrites(card, "idle", released, false, "shown");
    this.broadcastReleased(released);
  }

  /** Keep a reworked merge card off the stage for what holds it. */
  private holdRework(card: Card, { hold, checking }: ReworkVerdict): void {
    this.stage.hold(card, { forChecks: hold });
    // The note says the card waits for its new version's checks: a reply
    // answered with no push, or a push with no checks to run, returns once
    // the crewmate's work ends, unnoted.
    if (checking && card.taskId && !this.reworkNoted(card.taskId, card))
      this.host.tasks.note(card.taskId, said("taskNoteReworkHeld", { title: card.title }), {
        news: false,
        data: {
          cardId: card.id,
          sentBackAt: card.sentBackAt,
          held: hold,
          reworkHeld: reworkKey(card),
        },
      });
    if (hold === "read" && card.taskId) this.host.readAfterTurn?.(card.taskId);
  }

  /**
   * Return each reworked merge card nothing holds any longer (INF-6241):
   * after a record change, a read, or the tick, with no author turn needed.
   * A card whose captain replied again waits for that answer first.
   */
  recheckHeld(reason: CloseOut = "idle"): void {
    const released: string[] = [];
    let moved = false;
    for (const id of this.stage.forChecks()) {
      const card = this.cards.get(id);
      if (card?.awaiting !== "close-out") continue;
      const verdict = this.host.reworkHold?.(card);
      if (verdict) this.holdRework(card, verdict);
      else if (this.releaseWrites(card, reason, released, false, "recheck")) moved = true;
    }
    for (const id of this.stage.forCritique()) {
      const card = this.cards.get(id);
      if (card?.awaiting !== "close-out") continue;
      if (this.releaseWrites(card, reason, released, false, "recheck")) moved = true;
    }
    if (moved) this.broadcastReleased(released);
  }

  /** The hold under this reply is on the timeline already: a restart writes it once. */
  private reworkNoted(taskId: string, card: Card): boolean {
    return this.host.tasks.hasNoteWith(taskId, "reworkHeld", reworkKey(card));
  }

  /**
   * Whether a merge card of the task waits on its change's version: under
   * a captain's reply, or held for its new version's checks (INF-6241).
   */
  awaitsVersion(taskId: string): boolean {
    for (const card of this.cards.values()) {
      if (card.taskId !== taskId || card.author !== "crewmate") continue;
      if (this.stage.of(card).forChecks) return true;
      if (card.awaiting === "answer" && card.actions.some((action) => mergeEffectOf(action)))
        return true;
    }
    return false;
  }

  /**
   * Hold a card, waiting on `awaiting`. A captain's reply (`answer`) never
   * moves the card: it stays shown, stamped `sentBackAt`, until close-out
   * (docs/card-threads.md). The write runs in the caller's transaction; the
   * stack moves once it committed (`applyHold`).
   */
  writeHold(
    id: string,
    awaiting: CardAwaiting,
    by: { actor: CardObservationActor; source: CardObservationSource },
    { away = false }: { away?: boolean } = {},
  ): Card | undefined {
    const card = this.cards.get(id);
    // A second reply settles its send-time visibility again; any other
    // repeat of a hold changes nothing, unless it sends a card on the stage away.
    if (!card || (card.awaiting === awaiting && awaiting !== "answer" && !(away && onStage(card))))
      return undefined;
    // A card sent away leaves the stage: it carries no reply's stamp, which
    // would keep it shown (`onStage`), and no aside mark, which its return clears.
    const { sentBackAt, minimized: _aside, ...rest } = card;
    const held: Card = {
      ...rest,
      ...(away || !card.minimized ? {} : { minimized: true as const }),
      awaiting,
      ...(awaiting === "answer"
        ? { sentBackAt: this.sentBackStamp() }
        : sentBackAt !== undefined && !away
          ? { sentBackAt }
          : {}),
    };
    this.host.cardStore.upsert(held);
    this.evidence.noteStage(
      { head: held, shown: held },
      awaiting === "answer" ? "reply" : "answered",
      by,
    );
    return held;
  }

  /** A reply's place at the back: after every stamp so far, even in one millisecond. */
  private sentBackStamp(): number {
    const stamp = Math.max(this.host.now(), this.lastSentBack + 1);
    this.lastSentBack = stamp;
    return stamp;
  }

  applyHold(id: string, held: Card | undefined): void {
    if (!held) return;
    this.cards.set(id, held);
    this.ops.scheduleBroadcast();
    // The window marks a replied-under card news when it sees the wait end,
    // so the reply's wait goes out at once: an author answering inside the
    // coalescing window must not fold it into one push that never waited.
    if (held.awaiting === "answer") this.ops.flushBroadcast();
  }
}

/** The hold note's key: one note per reply a reworked merge card waits under. */
function reworkKey(card: Card): string {
  return `${card.id}@${card.sentBackAt ?? ""}`;
}
