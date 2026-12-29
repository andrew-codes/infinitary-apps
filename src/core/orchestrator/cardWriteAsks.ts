import { said } from "@shared/i18n/said";
import { type IntegrationApprovalChoice, NOT_ALLOWED_WHY } from "@shared/integrations";
import { shareCall } from "@shared/listingShare";
import { allowanceCovers, type IntegrationAllowance, type WriteAsk } from "@shared/writeAsk";
import { type IntegrationAskTaken, NOT_NOW_WHY, withRan } from "../integrations";
import type { TaskRecord } from "../storage/taskRecords";
import { TaskService } from "../tasks/taskService";
import type { CrewCore } from "./crewCore";
import type { WriteAskSent } from "./githubGateway";
import {
  askCall,
  cardOf,
  listedOn,
  type TakenCard,
  waitingIntegrationAsks,
  writeAnsweredOf,
  writeAnsweredOnce,
  writeSentSaid,
} from "./integrationAsks";
import { askerOf, lostAnswer } from "./sharedAnswers";

/**
 * The captain's click on a card that answers a crewmate's held write
 * (docs/integrations.md): a kept write where a project lives, sent once, or
 * every ask an integration approval card lists. `CardActions` composes it.
 */
export class CardWriteAsks {
  constructor(private readonly core: CrewCore) {}

  /**
   * The captain's click on a kept write where a project lives: sent once, its
   * crewmate told once; `settled` hears the send's outcome, whatever it was.
   */
  answerWriteAsk(
    cardId: string,
    taskId: string,
    askId: string,
    settled?: (sent: WriteAskSent) => void,
  ): void {
    void this.core.options.sendWriteAsk?.(taskId, askId).then((sent) => {
      settled?.(sent);
      const still = this.core.options.tasks.get(taskId);
      if (!still || TaskService.isClosed(still)) return;
      if (sent.ask)
        this.core.options.tasks.note(taskId, writeSentSaid(sent), {
          news: false,
          feed: true,
          actor: "host",
        });
      this.tellWriteAnswered(taskId, cardId, [{ id: askId, sent }]);
    });
  }

  /**
   * A share the app quit in the middle of has no outcome and no one left to
   * hear of it: at the start its crewmate is told once that it stopped, and
   * finishes it under the same click (docs/listing-share.md, "Stopped partway").
   */
  tellCutShares(taskId: string): void {
    const { delivery } = this.core.options.tasks;
    for (const ask of this.core.options.tasks.get(taskId)?.delivery?.writeAsks ?? []) {
      if (!("share" in ask) || !ask.share || ask.sentAt === undefined || ask.outcome) continue;
      // i18n-exempt: served to the crewmate as a write-answered outcome
      const outcome = { kind: "unknown" as const, why: "the app closed while it was publishing" };
      delivery.recordWriteAskOutcome(taskId, ask.id, outcome);
      this.tellWriteAnswered(taskId, undefined, [
        {
          id: ask.id,
          sent: { ok: false, ask, call: shareCall(ask.share), place: ask.place, outcome },
        },
      ]);
    }
  }

  /**
   * What the captain's click on an integration approval card takes - a
   * crewmate's, or the first mate's or a panel's, whose asks wait on the row
   * the host filed for the card (`taskId`) - in the same write that resolves
   * the card (`CardActions.act`), so a stop
   * after the click never leaves its rows sendable again: every ask the card
   * listed, oldest first, one the captain unticked refused in the app's
   * words. A reader's offer row on the card is taken like any other row: its
   * pick never holds back or sends a write, so each ticked write goes as
   * ticked (docs/agents-reach.md, "A reader's offer rows").
   * `CardActions` has already refused a click on a card whose rows differ
   * from the asks now naming it (`IntegrationAsks.drewAsks`).
   */
  takeIntegrationCard(
    cardId: string,
    taskId: string,
    choice: IntegrationApprovalChoice,
    notAllowed: readonly string[],
  ): TakenCard | undefined {
    const delivery = this.core.options.tasks.delivery;
    if (!this.core.options.sendTakenIntegrationAsk) return undefined;
    const listed = listedOn(this.core.options.tasks.get(taskId)?.delivery?.writeAsks, cardId);
    const ids = listed.map((ask) => ask.id);
    const outcomes: { id: string; sent: WriteAskSent }[] = [];
    const taken: { id: string; taken: IntegrationAskTaken }[] = [];
    for (const id of ids) {
      const took = delivery.takeWriteAsk(taskId, id, ids[0]);
      // Not now's turn-down is kept in this same write, not only once an
      // answer runs: a stop before then, or the capped list dropping the
      // taken row first, would lose it, and a decision model could then
      // screen what the captain declined (docs/integrations.md).
      // The first mate's and a panel's own Not now is answered as it is sent
      // (`IntegrationsService.sendTaken`).
      const why = notAllowed.includes(id)
        ? NOT_ALLOWED_WHY
        : choice === "deny" &&
            "ask" in took &&
            took.ask.kind === "integration" &&
            took.ask.by === undefined
          ? NOT_NOW_WHY
          : undefined;
      if (why && "ask" in took) {
        const ask = took.ask;
        const outcome = withRan(ask, { kind: "refused", why, declined: true });
        delivery.recordWriteAskOutcome(taskId, id, outcome);
        outcomes.push({
          id,
          sent: { ok: false, ask, call: askCall(ask), place: ask.place, outcome },
        });
        continue;
      }
      taken.push({ id, taken: took });
    }
    return { ids, outcomes, taken };
  }

  /**
   * Run what a click took (`takeIntegrationCard`) once the card resolved
   * (INF-2993 piece 2): the next card of its task comes up first, then the
   * taken asks run once each with the choice, and the crewmate hears every
   * outcome in one steer. An Allow for the rest of this task also runs the
   * task's other waiting asks inside it. A reader's offer row is never sent:
   * the click runs the choice the captain picked on its row (`BuildRows.answer`).
   * `pick` is the place's own choice the clicked button carries, for the
   * question `askId` names (Google's confirmation).
   */
  async answerIntegrationCard(
    cardId: string,
    taskId: string,
    askId: string,
    choice: IntegrationApprovalChoice,
    takenCard: TakenCard,
    answers?: readonly { name: string; values: readonly string[] }[],
    pick?: string,
    settled?: (sent: WriteAskSent) => void,
  ): Promise<void> {
    const delivery = this.core.options.tasks.delivery;
    const send = this.core.options.sendTakenIntegrationAsk;
    if (!send) return;
    const { ids, outcomes, taken } = takenCard;
    this.core.integrationAsks.showWaiting(taskId);
    const allowances: IntegrationAllowance[] = [];
    const run = async (id: string, took: IntegrationAskTaken, as: IntegrationApprovalChoice) => {
      const build = "ask" in took && took.ask.kind === "build" ? took.ask : undefined;
      const sending = build
        ? this.core.buildRows.answer(taskId, build, as, answers)
        : send(taskId, took, as, id === askId ? pick : undefined);
      const sent: WriteAskSent = await sending.catch((caught: unknown) => {
        const why = caught instanceof Error ? caught.message : String(caught);
        const ask = "ask" in took ? took.ask : undefined;
        const unknown = ask ? withRan(ask, { kind: "unknown", why }) : undefined;
        if (ask && unknown) delivery.recordWriteAskOutcome(taskId, id, unknown);
        return {
          ok: false,
          ...(ask ? { ask } : {}),
          call: ask ? askCall(ask) : "",
          place: ask?.place ?? "",
          outcome: unknown ?? { kind: "refused" as const, why },
        };
      });
      if (sent.allowance) allowances.push(sent.allowance);
      outcomes.push({ id, sent });
    };
    for (const one of taken) await run(one.id, one.taken, choice);
    const clicked = outcomes.find((one) => one.id === askId);
    if (clicked && settled) settled(clicked.sent);
    // The waiting asks of the same task inside a new allowance run on the
    // same click (INF-2993), their cards revised or taken down. An ask
    // whose card its crewmate withdrew no longer waits, so it never runs
    // (INF-3307 audit). An ask kept under Ask first runs only on a click on
    // its own card, so no allowance sweeps it.
    const covered = waitingIntegrationAsks(
      this.core.options.tasks.get(taskId)?.delivery?.writeAsks,
    ).filter(
      (ask) =>
        !ask.once &&
        this.core.cards.get(ask.card ?? `integration-ask-${ask.id}`) !== undefined &&
        allowances.some((allowance) => allowanceCovers(allowance, ask)),
    );
    const more = covered.map((ask) => ({
      id: ask.id,
      taken: delivery.takeWriteAsk(taskId, ask.id, ids[0]),
    }));
    for (const card of new Set(covered.map((ask) => ask.card ?? `integration-ask-${ask.id}`)))
      this.core.integrationAsks.showAsks(taskId, card);
    for (const one of more) await run(one.id, one.taken, "once");
    const still = this.core.options.tasks.get(taskId);
    if (!still || TaskService.isClosed(still)) {
      if (ids[0]) delivery.pressTold(taskId, ids[0]);
      return;
    }
    // One line per allowance, however many of the card's asks it covered.
    const named = new Set<string>();
    for (const { sent } of outcomes) {
      if (!sent.ask) continue;
      this.core.options.tasks.note(taskId, writeSentSaid(sent), {
        news: false,
        feed: true,
        actor: "host",
      });
      const allowed = sent.allowance && `${sent.allowance.action}\n${sent.allowance.scope}`;
      // A row asked ahead already said its yes on its own line.
      if (allowed && sent.outcome.kind === "allowed") named.add(allowed);
      else if (
        allowed &&
        !named.has(allowed) &&
        sent.allowance &&
        sent.ask.kind === "integration"
      ) {
        named.add(allowed);
        this.core.options.tasks.note(
          taskId,
          said("recordNoteMergeWriteAllowedRest", {
            action: sent.ask.action,
            place: sent.place,
            words: sent.allowance.words,
          }),
          { news: false, feed: true, actor: "host" },
        );
      }
    }
    const order = new Map(
      [...ids, ...covered.map((ask) => ask.id)].map((id, index) => [id, index]),
    );
    outcomes.sort((a, b) => (order.get(a.id) ?? order.size) - (order.get(b.id) ?? order.size));
    this.tellWriteAnswered(taskId, cardId, outcomes);
  }

  /**
   * At start, what a stop left untold (`WriteAsk.untold`): the first mate or
   * crewmate whose rows a press took hears once of every one, a kept outcome
   * as it is and any other unknown, since its call may have gone out. A
   * panel's rows get only their timeline lines: it hears as the click lands.
   * Nothing runs. A message already sent before the stop, or a task closed
   * since, is told nothing. `cut` is the tasks an earlier run left marked.
   */
  tellCutPresses(cut: readonly TaskRecord[]): void {
    const { tasks, inbox } = this.core.options;
    for (const record of cut) {
      const asks = [...(record.delivery?.writeAsks ?? [])].reverse();
      for (const press of new Set(asks.flatMap((ask) => ask.untold ?? []))) {
        const took = asks.filter((ask) => ask.untold === press);
        const pressed = took.find((ask) => ask.id === press);
        const card = pressed && cardOf(pressed);
        // The card's own rows come first, then those its new allowance ran, as an uncut press tells them.
        const answered = [
          ...took.filter((ask) => cardOf(ask) === card),
          ...took.filter((ask) => cardOf(ask) !== card),
        ].map((ask) => ({ id: ask.id, sent: this.keptSent(record.id, ask) }));
        const host = took.some((ask) => ask.kind === "integration" && ask.by !== undefined);
        if (
          inbox.woken(record.id, writeAnsweredOnce(press)) ||
          (!host && TaskService.isClosed(record))
        ) {
          tasks.delivery.pressTold(record.id, press);
          continue;
        }
        if (host) {
          this.core.integrationAsks.tellHostAnswered(record.id, answered);
          continue;
        }
        for (const { sent } of answered)
          tasks.note(record.id, writeSentSaid(sent), { news: false, feed: true, actor: "host" });
        this.tellWriteAnswered(record.id, card ?? "", answered);
      }
    }
  }

  /** What the record says came of a taken ask; one with no outcome kept is unknown from here on. */
  private keptSent(taskId: string, ask: WriteAsk): WriteAskSent {
    const outcome =
      ask.outcome ??
      withRan(ask, {
        kind: "unknown",
        // i18n-exempt: the why the asker's model hears
        why: "The app stopped part way through that click, so this may or may not have run",
      });
    if (!ask.outcome)
      this.core.options.tasks.delivery.recordWriteAskOutcome(taskId, ask.id, outcome);
    const sent: WriteAskSent = {
      ok:
        outcome.kind === "answered"
          ? outcome.status < 300
          : outcome.kind !== "refused" && outcome.kind !== "unknown",
      ask,
      call: askCall(ask),
      place: ask.place,
      outcome,
    };
    return outcome.kind === "ran" || outcome.kind === "answered"
      ? { ...sent, answer: lostAnswer(sent) }
      : sent;
  }

  /** One `write-answered` steer naming every outcome of one click, in its card's order. */
  private tellWriteAnswered(
    taskId: string,
    cardId: string | undefined,
    outcomes: readonly { id: string; sent: WriteAskSent }[],
  ): void {
    const [first, ...rest] = outcomes;
    if (!first) return;
    void this.core.steer
      .steerCrewmate(
        taskId,
        {
          facts: writeAnsweredOf(first, rest, askerOf(this.core.options.tasks.get(taskId))),
          once: writeAnsweredOnce(first.id),
        },
        "captain",
        cardId === undefined ? undefined : { via: "card", cardId },
      )
      .then(() => this.core.options.tasks.delivery.pressTold(taskId, first.id))
      .catch((caught: unknown) => {
        console.warn("[crew] write outcome not delivered:", caught);
      });
  }
}
