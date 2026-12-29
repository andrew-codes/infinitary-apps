import type { CardResolved } from "@shared/cardLeave";
import type { Card, ChoiceCarriedRecord } from "@shared/cards";
import { FIRSTMATE_RECIPIENT } from "../storage/inboxStore";
import type { TaskRecord } from "../storage/taskRecords";
import { closeLineOf } from "../tasks/taskCloses";
import { TaskService } from "../tasks/taskService";
import { taskResultResponse } from "./answerTaskResponse";
import type { AnswerTaskChosenPayload, AnswerTaskClosedPayload } from "./captainWakes";
import { type AnswerClose, type CardStillAsking, cardHoldingAnswer } from "./keepsOpen";
import { readerWroteCard } from "./readerData";
import type { SettleServiceHost } from "./settleHost";
import type { TaskClosing } from "./taskClose";

/**
 * The closes the host declares on a typed fact rather than a settle: an
 * answer the captain chose on its card, and the outcome a carrier held back
 * for the work it carries on. The first mate's own closes as done are one
 * close (`./doneClose.ts`).
 */
export class DeclaredCloses {
  constructor(
    private readonly host: SettleServiceHost,
    private readonly closing: TaskClosing,
  ) {}

  /**
   * The answer task's own close (Task B, captain F2 A). The captain's choice
   * on the card its own crewmate emitted closes it `done/answered`: the
   * deliverable was produced and he answered it, which is not the same as
   * declining a decision the Firstmate raised. The close control never
   * chooses or ends work. Only an ordinary note read or duplicate closure
   * notifies its live author; only the ordinary read acknowledges a note.
   * After that acknowledgement, the crewmate can report `finished` and the
   * Firstmate can settle the answer task `answered`. A marked saved answer
   * instead waits for explicit Done (`answer-done`), which receipts it and
   * closes the answer task `done/answered` without a `card-closed` steer.
   * Its crewmate's sign-off (INF-2845) ends it as Done does, and the close is
   * the crewmate's: `CardThreads.signOff` resolves as `signed-off`, an
   * ending the captain never chose, so no receipt, handoff or wake names a
   * choice of theirs (INF-5563).
   * While another card on the task still asks (`cardHoldingAnswer`), none of
   * these closes it (outside #1940): the choice reaches the first mate at
   * once (`answer-chosen`), and the close comes from the last of its answers.
   * When the last card is no answer of its crewmate's - an app approval, the
   * first mate's own question, a `continues` card or a withdrawn one - the
   * first mate closes the task once its crewmate has finished.
   * Interrupt, cancel and `update_task drop` keep their own closes.
   */
  closeAnsweredTask(
    card: Card,
    resolved: CardResolved,
    by: "captain" | "firstmate" | "crewmate" | "host",
    carried?: ChoiceCarriedRecord,
  ): AnswerClose {
    const record = card.taskId ? this.host.tasks.get(card.taskId) : undefined;
    if (!taskResultResponse(card, record, resolved, by) || !record || !card.taskId) return false;
    const { how, action } = resolved;
    const signedOff = how === "signed-off";
    // A settle resolves under the one action it put in the card's place, which
    // its handoff names as the choice.
    const choice =
      how === "chose" || how === "settled"
        ? card.actions.find((entry) => entry.id === action)
        : undefined;
    // A plain result choice is a receipt, never consent or a merge effect.
    // Change tasks still wait for an explicit answered settle and a clean-work check.
    if (choice && !choice.effect)
      this.host.tasks.capture.recordResultHandoff(record.id, { cardId: card.id, action });
    if (this.host.deliverableOf(record) !== "answer") return false;
    const settled = how === "settled" ? this.settledWords(card) : undefined;
    // The captain's own Discard ends the task whatever else asks on it.
    const stillAsks =
      choice?.effect?.kind === "settle"
        ? undefined
        : cardHoldingAnswer(this.host.cards.values(), record.id, this.host.tasks, card.id);
    if (stillAsks) {
      // The answer was read, so the first mate's own close passes once nothing asks.
      if (!choice || choice.effect)
        this.host.tasks.capture.recordResultHandoff(record.id, { cardId: card.id, action });
      if (choice) this.tellChosen(record, card, choice, by, stillAsks, settled, carried);
      else if (!signedOff) this.host.answerDoneHeld?.(card, stillAsks);
      return { stillAsks };
    }
    const text = signedOff
      ? "signed off under the answer"
      : choice
        ? `chose "${choice.label}"`
        : "marked answer Done";
    const handoff = choice
      ? {
          ...this.answerTaskClosedPayload(record, card, choice, by),
          ...(settled ? { settled } : {}),
        }
      : undefined;
    void this.closing
      .closeTask(card.taskId, {
        status: "done",
        reason: "answered",
        actor: signedOff ? "crewmate" : by === "host" ? "host" : "captain",
        text,
        ...(signedOff ? { data: { signedOff: true } } : {}),
        ...(handoff ? { answerHandoff: handoff } : {}),
        ...(handoff && carried ? { answerCarried: carried } : {}),
        ...(handoff && readerWroteCard(this.host.tasks, card) ? { answerReader: true } : {}),
      })
      .catch(() => {});
    return true;
  }

  /**
   * The first mate hears a choice whose task stays open as it hears one that
   * closed it. The row's ref is the card, never the task: the task's close
   * purges the rows that name it (`InboxStore.purgeTask`), and a quick answer
   * to the last card would take this unread choice with them.
   */
  private tellChosen(
    record: TaskRecord,
    card: Card,
    choice: Card["actions"][number],
    by: "captain" | "firstmate" | "crewmate" | "host",
    stillAsks: CardStillAsking,
    settled: AnswerTaskClosedPayload["settled"],
    carried: ChoiceCarriedRecord | undefined,
  ): void {
    const {
      event: _event,
      close: _close,
      ...chosen
    } = this.answerTaskClosedPayload(record, card, choice, by);
    const handoff: AnswerTaskChosenPayload = {
      ...chosen,
      event: "answer_task_chosen",
      still_asks: stillAsks,
      ...(settled ? { settled } : {}),
    };
    const asking = this.host.cards.get(stillAsks.id);
    const queued = this.host.inbox.enqueueWake(
      FIRSTMATE_RECIPIENT,
      {
        facts: {
          kind: "answer-chosen",
          handoff,
          ...(carried ? { carried } : {}),
          ...(readerWroteCard(this.host.tasks, card) ? { readerCard: true as const } : {}),
          ...(asking && readerWroteCard(this.host.tasks, asking)
            ? { readerAsking: true as const }
            : {}),
        },
      },
      "agent",
      card.id,
    );
    if (queued !== null) this.host.pokeInbox();
  }

  /**
   * The captain's message that settled the card and its crewmate's line
   * under it (#454), read from the card's thread: the line was written
   * before the card resolved.
   */
  private settledWords(card: Card): { captain: string; crewmate: string } {
    const { messages } = this.host.cards.thread(card.id);
    const captain = messages.findLast((line) => line.who === "captain");
    const crewmate = messages.findLast(
      (line) => line.who === "crewmate" && line.answersMessage === captain?.id,
    );
    return { captain: captain?.text ?? "", crewmate: crewmate?.text ?? "" };
  }

  private answerTaskClosedPayload(
    task: TaskRecord,
    card: Card,
    choice: Card["actions"][number],
    by: "captain" | "firstmate" | "crewmate" | "host",
  ): AnswerTaskClosedPayload {
    // The app's own choice says so; only Decide automatically chooses.
    const cards = this.host.tasks.decisionCardsOf(task);
    const automatic =
      by === "host" && cards.value === "choose"
        ? { setting: cards.value, source: cards.source }
        : undefined;
    return {
      version: 1,
      event: "answer_task_closed",
      task: { id: task.id, key: task.key, title: task.title },
      card: { id: card.id, title: card.title },
      choice: { id: choice.id, label: choice.label, effect: choice.effect ?? null },
      close: { status: "done", reason: "answered", actor: automatic ? "host" : "captain" },
      ...(automatic ? { automatic } : {}),
    };
  }

  /**
   * The outcome of a carrier that closed before the work it carries on
   * (INF-1825): the old task's message held it back while that task was
   * open, and the old task's close puts up nothing of its own, so the
   * carrier's outcome is placed once, where it would have gone. The carry
   * link says which task carries it (`carrierOf`), and a message whose
   * thread holds the old task is what held it back (INF-6115). A carrier
   * that ends dropped is never one: a dropped task carries no work on
   * (`carrierRefusal`), so it was reached only through a link left from
   * before its drop, and its old line is no news (INF-3418).
   */
  placeHeldOutcome(oldId: string): void {
    const carrier = this.host.tasks.graph.carrierOf(oldId);
    if (!carrier || carrier.id === oldId || !TaskService.isClosed(carrier)) return;
    if (carrier.status === "dropped") return;
    if (!carrier.closedReason) return;
    if (this.host.askEnding.threadsOf(oldId).length === 0) return;
    const close = closeLineOf(this.host.tasks.timeline(carrier.id), carrier);
    if (!close) return;
    const sentence =
      typeof close.data?.closingSentence === "string" ? close.data.closingSentence : undefined;
    const actor = close.actor === "captain" || close.actor === "firstmate" ? close.actor : "host";
    this.closing.placeOutcome(carrier, carrier.closedReason, actor, sentence);
  }
}
