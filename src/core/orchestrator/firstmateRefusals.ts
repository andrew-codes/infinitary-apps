import type { ReplyRefused } from "@shared/customReplyRules";
import type { ModelSession } from "../session/session";
import { FIRSTMATE_RECIPIENT, type InboxStore } from "../storage/inboxStore";
import type { FirstmateAgentOptions } from "./firstmateAgentOptions";
import { otherModelFor } from "./firstmateModelPick";
import type { FirstmateTurn, TurnEnd } from "./firstmateTurn";
import { FIRSTMATE_FAILURE_CARD_ID } from "./hostCards";
import { refusalsToStop } from "./refusalsToStop";
import type { RefusedModels } from "./refusedModels";

/** What the seat answers the refusals about (`FirstmateSeat`). */
export type RefusalsHost = {
  /** The account a turn runs on, or its provider for a seat on none (`RefusedModels`). */
  refusalAccount(model: { provider: string }): string;
  /** The captain chose another model or account while the turn ran, and the next idle boundary takes it. */
  choiceWaits(): boolean;
  /** What the failure card says and offers from; undefined with no model known. */
  refusedSeat(): RefusedSeat | undefined;
};

export type RefusedSeat = {
  model: { provider: string; id: string };
  /** The provider's name as the card shows it. */
  provider: string;
  account: string | undefined;
  /** The seat on this computer's own model, which is changed in Settings only. */
  local: boolean;
};

/**
 * The first mate's lane stuck at its provider (docs/inbox.md, "The first
 * mate stuck on a refused model"): the third refusal in a row in the same
 * words, or the first that no later try can pass (`refusalsToStop`), stops the
 * retry, keeps the lane's rows and asks on the failure card.
 * The count is the lane's, not a row's, since every wake that arrives
 * between two tries starts a turn too.
 */
export class FirstmateRefusals {
  constructor(
    private readonly options: FirstmateAgentOptions,
    private readonly host: RefusalsHost,
  ) {}

  private get inbox(): InboxStore {
    return this.options.inbox;
  }

  private get models(): RefusedModels {
    return this.options.supervisor.refusedModels;
  }

  /** How many in a row this refusal makes, read before the turn's rows are released and their counts written over. */
  met(
    words: string,
    typed: {
      refused?: { category?: string | undefined } | undefined;
      replyRefused?: ReplyRefused | undefined;
    },
  ): NonNullable<FirstmateTurn["refusal"]> {
    const inARow = this.inbox.laneRefusals.inARow(FIRSTMATE_RECIPIENT, words) + 1;
    return {
      words,
      inARow,
      stopsAt: refusalsToStop({ replyRefused: typed.replyRefused }),
      ofConversation: typed.refused !== undefined || typed.replyRefused?.conversation === true,
    };
  }

  /** After the ended turn's rows went back to the lane: `holdStuck` keeps the rows that wait there. */
  turnEnded(session: ModelSession, end: TurnEnd): void {
    const model = session.modelRef();
    if (end.kind === "clean") {
      if (model) this.models.answered(this.host.refusalAccount(model), model.id);
      return;
    }
    const { refusal, error, replyRefused } = end.failure;
    if (!refusal) {
      this.inbox.laneRefusals.set(FIRSTMATE_RECIPIENT);
      return;
    }
    if (model && !refusal.ofConversation)
      this.models.note(this.host.refusalAccount(model), model.id);
    // The next turn asks the model or account just chosen, which refused nothing yet.
    if (this.host.choiceWaits()) {
      this.inbox.endOutage(FIRSTMATE_RECIPIENT);
      return;
    }
    this.inbox.laneRefusals.set(FIRSTMATE_RECIPIENT, refusal);
    if (refusal.inARow < refusal.stopsAt) return;
    this.inbox.holdStuck(FIRSTMATE_RECIPIENT);
    this.raiseCard(error ?? "", replyRefused);
  }

  /** Retry makes the lane due now and keeps a count of refusals, so one stuck at its provider gets one try. */
  retry(): void {
    if (this.inbox.unstick(FIRSTMATE_RECIPIENT)) return;
    if (!this.inbox.laneRefusals.retry(FIRSTMATE_RECIPIENT))
      this.inbox.endOutage(FIRSTMATE_RECIPIENT);
  }

  /**
   * The captain chose another model or account, so a lane stuck at its
   * provider goes on there with a count of its own, and its card's question
   * is gone.
   */
  leave(): void {
    if (!this.inbox.stuck(FIRSTMATE_RECIPIENT)) return;
    this.inbox.endOutage(FIRSTMATE_RECIPIENT);
    this.options.supervisor.cards.hostCards.withdrawHostCard(FIRSTMATE_FAILURE_CARD_ID, "moved");
  }

  /**
   * The failure card once the lane is stuck: it offers another model of the
   * seat's account that the account has neither refused nor holds, which only
   * the captain's press moves to.
   */
  private raiseCard(error: string, replyRefused: ReplyRefused | undefined): void {
    const { options } = this;
    const seat = this.host.refusedSeat();
    if (!seat) return;
    const { account } = seat;
    const refused = this.host.refusalAccount(seat.model);
    const other = seat.local
      ? undefined
      : otherModelFor(
          options,
          seat.model,
          (model) =>
            this.models.has(refused, model.id) ||
            (account !== undefined && options.flagship?.modelHeld(account, model.id) === true),
        );
    const name = (ref: { provider: string; id: string }) => options.modelName?.(ref) ?? ref.id;
    options.supervisor.cards.hostCards.addFirstmateRefusedCard({
      model: name(seat.model),
      provider: seat.provider,
      error,
      ...(replyRefused ? { replyRefused } : {}),
      ...(other ? { other: { ...other, name: name(other) } } : {}),
    });
  }
}
