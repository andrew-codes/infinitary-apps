import type {
  Card,
  CardAnswer,
  CardMessage,
  CardMessageWho,
  CardObservationActor,
  CardObservationSource,
  CardRevisionLinks,
  CardThread,
} from "@shared/cards";
import type { CardEvidence } from "./cardEvidence";
import type { CardRelease } from "./cardRelease";
import type { CardServiceHost } from "./cardStackTypes";
import type { CardStage } from "./cardStage";
import { authorKey, type MessageFacts } from "./cardThreads";

/** What the thread's writer asks of the stack that composes it. */
export type CardThreadLinesOps = {
  /** The version of an open card the captain is looking at (`CardStageView`). */
  shown(cardId: string): Card | undefined;
  thread(cardId: string): CardThread;
  /** Put a card aside, or bring it back. */
  saveAside(cardId: string, minimized: boolean): void;
  saveCard(card: Card): void;
};

/**
 * The write of one line on a card's thread: what it answers, the hold it
 * sets or ends, and its row on the card's task (docs/card-threads.md).
 * `CardService` composes it over the same open cards, stage and evidence.
 */
export class CardThreadLines {
  constructor(
    private readonly host: CardServiceHost,
    private readonly cards: ReadonlyMap<string, Card>,
    private readonly stage: CardStage,
    private readonly evidence: CardEvidence,
    private readonly releases: Pick<CardRelease, "writeHold" | "applyHold">,
    private readonly ops: CardThreadLinesOps,
  ) {}

  /**
   * One message onto a card's thread, pushed to the window. The single
   * writer: the captain's reply, an author's prose answer, and the host's
   * own "revised" line all land here, so nothing writes a thread row
   * without the push that paints it.
   */
  addMessage(
    cardId: string,
    who: CardMessageWho,
    text: string,
    submission?: unknown,
    answers?: CardAnswer[],
    revision?: CardRevisionLinks,
    interim = false,
    facts: MessageFacts = {},
  ): CardMessage {
    // The captain's line holds the card, still shown, until a line answers
    // it and that line's writer closes out. An author's interim line,
    // declared as one, keeps the hold too: it says what the author is
    // doing, and the answer is still owed (INF-990 friction 3).
    // A line ends the captain's question only when it says so: it names the
    // one the card waits on in `facts.answersMessage`, whoever wrote it
    // (docs/card-threads.md, "Shared cards"; the captain's "Only a line that
    // says it answers it; a handoff stays open"). Any other line - a
    // handoff, a comment, the host's "revised:" - leaves it waiting.
    // An author's line brings back a card the captain put aside: the
    // Firstmate's at once, a crewmate's when its turn ends (INF-926). A line
    // that leaves their question waiting - an interim line or a handoff - does
    // not: the card comes back with the final answer (INF-1623).
    const contributed = facts.contributor !== undefined;
    const asking = this.cards.get(cardId)?.awaiting === "answer";
    const waiting = !interim && asking;
    const answersMessage = facts.answersMessage;
    const question =
      waiting && answersMessage !== undefined && (who === "crewmate" || who === "firstmate")
        ? this.host.cardStore.newestCaptainMessage(cardId)
        : undefined;
    const answered = question !== undefined && answersMessage === question.id;
    const settles = answered || (!interim && !asking);
    if (who === "firstmate" && settles && !contributed) this.ops.saveAside(cardId, false);
    if (who === "crewmate" && settles && !contributed) this.backAtTurnEnd(cardId);
    if (answered && contributed) this.ops.saveAside(cardId, false);
    const card = this.cards.get(cardId);
    // The captain writes about the version the stage shows him; an author,
    // or the host's line for its revision, about the newest one it wrote.
    const about =
      (who === "captain" ? this.ops.shown(cardId) : card) ?? this.host.cardStore.get(cardId);
    const by: { actor: CardObservationActor; source: CardObservationSource } = {
      actor: who,
      source: who === "host" ? "host" : "thread",
    };
    let held: Card | undefined;
    // An interim line answers nothing, even when it names the captain's
    // message: saved as an answer, it would make the author's real answer
    // read as a comment and keep the question waiting for good (INF-2730).
    const records = answersMessage !== undefined && who !== "host" && !interim;
    const message = this.host.cardStore.transaction(() => {
      const message = this.host.cardStore.appendMessage({
        cardId,
        who,
        text,
        notes: facts.notes,
        ...(who === "captain" && facts.captainText !== undefined
          ? { captainText: facts.captainText }
          : {}),
        ...(who === "captain" && facts.attachments?.length
          ? { attachments: facts.attachments }
          : {}),
        ...(who === "captain" && facts.files?.length ? { files: facts.files } : {}),
        ...(revision ? { revision } : {}),
        ...(facts.contributor ? { contributor: facts.contributor } : {}),
        ...(records ? { answersMessage } : {}),
        ...(facts.clarification ? { clarification: true as const } : {}),
        ...(facts.responseId ? { responseId: facts.responseId } : {}),
        ...(facts.said ? { said: facts.said } : {}),
      });
      if (about) this.evidence.noteMessage(about, message, by, { interim, answers, submission });
      if (who === "captain" && !facts.owesNoAnswer)
        held = this.releases.writeHold(cardId, "answer", by);
      else if (answered) held = this.releases.writeHold(cardId, "close-out", by);
      return message;
    });
    if ((who === "captain" && !facts.owesNoAnswer) || answered)
      this.releases.applyHold(cardId, held);
    if (answered && !contributed && card && (who === "crewmate" || who === "firstmate"))
      this.stage.hold(card, { answering: true });
    // Another writer's answer reaches the stage when that writer's turn ends.
    if (answered && facts.contributor && card)
      this.stage.hold(card, { writer: authorKey(facts.contributor) });
    this.host.broadcastThread?.(this.ops.thread(cardId));
    // An author's answer is a row on the card's task too (FI3-1189's rule
    // 1); the captain's reply already is one, through its steer or its ask.
    if ((who === "crewmate" || who === "firstmate") && about) {
      const task = about.taskId
        ? this.host.tasks.get(about.taskId)
        : (this.host.tasks.capture.openCardTaskFor(cardId) ??
          this.host.tasks.capture.taskForCard(cardId));
      if (task) {
        this.host.tasks.turns.recordReply(task.id, {
          cardId,
          title: about.title,
          text,
          actor: who,
          ...(facts.contributor
            ? {
                contributor: {
                  ...(facts.contributor.taskId ? { taskId: facts.contributor.taskId } : {}),
                  label: facts.contributor.label,
                },
              }
            : {}),
        });
      }
    }
    return message;
  }

  /**
   * A crewmate wrote on a card the captain put aside: the saved card is no
   * longer aside, so a restart - a close-out - brings it back, while the
   * stage keeps it aside until that crewmate's turn ends (INF-926).
   */
  private backAtTurnEnd(cardId: string): void {
    const card = this.cards.get(cardId);
    if (!card?.minimized) return;
    const { minimized: _aside, ...rest } = card;
    this.ops.saveCard(rest);
    this.stage.hold(rest, { aside: true });
  }
}
