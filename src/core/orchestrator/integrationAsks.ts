import type { Card } from "@shared/cards";
import { englishOf, type Said, said } from "@shared/i18n/said";
import type { IntegrationApprovalChoice, IntegrationRule } from "@shared/integrations";
import { SHARE_COMMAND } from "@shared/listingShare";
import { spansLeftOut } from "@shared/outsideData";
import {
  APPROVAL_ROW_LIMIT,
  type BuildRowAsk,
  type ForgeWriteAsk,
  type IntegrationAsk,
  replacesCallRefusal,
  revisionOf,
  sameAsker,
  type WebReadAsk,
  type WriteAsk,
  withWriteAsk,
} from "@shared/writeAsk";
import { type IntegrationAskTaken, withRan } from "../integrations";
import type { TaskRecord } from "../storage/taskRecords";
import { liveGates } from "../tasks/taskHolds";
import { TaskService } from "../tasks/taskService";
import { rowOffer } from "./buildRows";
import type { CardService } from "./cardService";
import type { CrewSupervisorOptions, FirstmateHooks } from "./crewSupervisorOptions";
import type { WriteAnswered } from "./deliveryWakes";
import { offeredAsks, readerApprovalCard, readerAskCall } from "./forgeApprovalCard";
import type { WriteAskSent } from "./githubGateway";
import { integrationAheadCard } from "./integrationAheadCard";
import { askKey, integrationApprovalCard } from "./integrationApprovalCard";
import { type AnswerAsker, sharedAnswers } from "./sharedAnswers";
import type { TypedWake } from "./wakes";

/** What the integration asks reach of the supervisor beyond its options. */
export type IntegrationAsksHost = {
  /** The card stack, where each held call's approval card goes up. */
  readonly cards: CardService;
  /** Queue an operational message for the first mate (`FirstmateHooks.notifyOp`). */
  notifyOp: FirstmateHooks["notifyOp"];
  /** Steer a task's crewmate with the host's own notice (`SUPERVISOR_STEER`). */
  steer: (taskId: string, wake: TypedWake) => Promise<unknown>;
  /**
   * The name of the turned-on rule whose run started a reader, whose Build
   * rows then offer to keep their pick as that rule's standing answer.
   */
  standingRule?: (taskId: string) => string | undefined;
};

/**
 * Integration calls held for the captain (docs/integrations.md): the
 * approval card of a task's call, the first mate's and a panel's, and what
 * came of the first mate's or a panel's call once the captain chose. The
 * crew supervisor composes it and its callers reach it as
 * `CrewSupervisor.integrationAsks`.
 */
export class IntegrationAsks {
  constructor(
    private readonly options: CrewSupervisorOptions,
    private readonly host: IntegrationAsksHost,
  ) {}

  /**
   * The held integration call is presented immediately by its owner, not
   * the agent. A crewmate's ask joins the cards of its task already waiting
   * for the same connection (INF-2993 piece 2) and answers whether it
   * joined them (`joinPage`). A place's question (`IntegrationAsk.confirm`)
   * always raises its own card, which no later ask joins, a reader's too.
   */
  askIntegration(taskId: string, ask: IntegrationAsk): boolean {
    const task = this.options.tasks.get(taskId);
    if (!task || TaskService.isClosed(task)) return false;
    if (task.shape?.unsafe_data_reader === true && !ask.confirm) return this.askReader(taskId, ask);
    if (ask.confirm) {
      const card = `integration-ask-${ask.id}`;
      this.options.tasks.delivery.listWriteAsk(taskId, ask.id, card);
      this.showAsks(taskId, card);
      return false;
    }
    const waiting = this.live(connectionChain(task.delivery?.writeAsks, ask));
    // A changed call keeps the id and card of the row it replaced, so the
    // card up is redrawn with it in that row, not as one that joined.
    if (waiting.some((kept) => kept.id === ask.id && revisionOf(kept) !== undefined)) {
      const shown = shownPage(pagesOf(waiting), this.up);
      if (shown !== undefined) this.showAsks(taskId, shown);
      return true;
    }
    const chain = waiting.filter((kept) => kept.id !== ask.id);
    return this.joinPage(taskId, ask, chain, `integration-ask-${ask.id}`);
  }

  /**
   * An unsafe data reader's kept write where its project lives, a web page it
   * waits to open, or an offer row (docs/agents-reach.md, "A reader's offer
   * rows"): each joins the reader's approval cards (`askReader`).
   */
  askForge(taskId: string, ask: ForgeWriteAsk | WebReadAsk | BuildRowAsk): boolean {
    return this.askReader(taskId, ask);
  }

  /**
   * An unsafe data reader's kept call - a write where its project lives, an
   * integration call or a web page it waits to open - joins the approval
   * cards of its task still waiting, whatever it reaches (docs/agents-reach.md,
   * "An unsafe data reader"; `joinPage`). A reword keeps the id and card of
   * the row it replaced (`withWriteAsk`), so the card up is redrawn with it
   * in that row, not as one that joined.
   */
  private askReader(taskId: string, ask: WriteAsk): boolean {
    const task = this.options.tasks.get(taskId);
    if (!task || TaskService.isClosed(task)) return false;
    const chain = this.live(readerChain(task.delivery?.writeAsks));
    if (chain.some((kept) => kept.id === ask.id)) {
      const shown = shownPage(pagesOf(chain), this.up);
      if (shown !== undefined) this.showAsks(taskId, shown);
      return true;
    }
    return this.joinPage(
      taskId,
      ask,
      chain.filter((kept) => kept.id !== ask.id),
      `write-ask-${ask.id}`,
    );
  }

  /**
   * Whether a reader's waiting ask can still be reworded: it waits on a card
   * that is up or has yet to come up, never one its crewmate withdrew.
   */
  waitsOnCard(taskId: string, askId: string): boolean {
    const asks = this.options.tasks.get(taskId)?.delivery?.writeAsks;
    return this.live(readerChain(asks)).some((ask) => ask.id === askId);
  }

  /**
   * Put a new ask on one of the cards its waiting `chain` names, of which
   * only one is up and the rest wait their turn: on the newest card while it
   * has fewer than `APPROVAL_ROW_LIMIT` rows, else on a card of its own (`fresh`).
   * No row moves when an ask arrives, so a card the captain sees keeps its
   * rows and their picks. Answers whether the ask joined cards already
   * waiting.
   */
  private joinPage(taskId: string, ask: WriteAsk, chain: WriteAsk[], fresh: string): boolean {
    const pages = pagesOf(chain);
    const newest = [...pages].at(-1);
    const card = newest && newest[1].length < APPROVAL_ROW_LIMIT ? newest[0] : fresh;
    const shown = shownPage(pages, this.up);
    this.options.tasks.delivery.listWriteAsk(taskId, ask.id, card);
    if (shown !== undefined) {
      this.showAsks(
        taskId,
        shown,
        card !== shown
          ? undefined
          : ask.kind === "integration"
            ? this.joinedWith(taskId, shown, ask)
            : new Set([ask.id]),
      );
      return true;
    }
    this.showAsks(taskId, [...pagesOf([...chain, { ...ask, card }]).keys()][0] ?? card);
    return chain.length > 0;
  }

  /**
   * The rows to tag as joined when `ask` joins an open card. A row asked
   * ahead arrives with every row of its own request, so each redraw tags all
   * of that request's rows while an earlier request's rows are on the card,
   * and none while the card holds that request alone.
   */
  private joinedWith(
    taskId: string,
    cardId: string,
    ask: IntegrationAsk,
  ): ReadonlySet<string> | undefined {
    const request = ask.ahead?.request;
    if (request === undefined) return new Set([ask.id]);
    const listed = listedOn(this.options.tasks.get(taskId)?.delivery?.writeAsks, cardId);
    const same = (kept: WriteAsk) => kept.kind === "integration" && kept.ahead?.request === request;
    if (listed.every(same)) return undefined;
    return new Set(listed.filter(same).map((kept) => kept.id));
  }

  /**
   * Draw an approval card from the asks still waiting on it: a crewmate's
   * kept on its task, or the first mate's or a panel's on the row the host
   * filed for the card, which is then `taskId`. A crewmate's has a fold counting the asks on the cards waiting their turn
   * after it: revised in place while one is left, taken down once none is,
   * when the next card comes up (`showWaiting`). `joined` names the asks
   * that joined in this revision. At start (`restart`) a card up whose body
   * comes out the same but for its Joined marks is left as it is, its offer
   * and Aside with it, and one that changed keeps Aside, as a restart left
   * it before.
   */
  showAsks(
    taskId: string,
    cardId: string,
    joined?: ReadonlySet<string>,
    restart = this.starting,
  ): void {
    const task = this.options.tasks.get(taskId);
    const listed = task ? waitingOn(task.delivery?.writeAsks, cardId) : [];
    if (!task || TaskService.isClosed(task) || listed.length === 0) {
      this.host.cards.takeDown(cardId, "no-asks-left");
      this.showWaiting(taskId);
      return;
    }
    const revise = this.up(cardId);
    // Every ask on a host card's own row is that card's, and only they have an asker of their own.
    const host = listed.some((ask) => ask.kind === "integration" && ask.by !== undefined);
    const owner = { id: taskId, title: task.title };
    const reader = task.shape?.unsafe_data_reader === true;
    const first = listed[0];
    const chain = this.live(chainOf(task, first));
    const more = chain.filter((ask) => cardOf(ask) !== cardId && !this.up(cardOf(ask))).length;
    const rule = this.host.standingRule?.(taskId);
    const offers = new Map(
      listed.flatMap((ask) => {
        const offer = ask.kind === "build" ? rowOffer(ask, this.options.runbooks) : undefined;
        return offer ? [[ask.id, offer] as const] : [];
      }),
    );
    const asked = first?.kind === "integration" && first.confirm ? first : undefined;
    const actionRule = asked && this.actionRule(asked);
    const options = {
      id: cardId,
      ...(offers.size > 0 ? { offers } : {}),
      ...(actionRule ? { actionRule } : {}),
      ...(joined ? { joined } : {}),
      ...(more > 0 ? { more } : {}),
      ...(rule !== undefined ? { rule } : {}),
    };
    // A reader's one card lists every kind of call it makes; any other
    // crewmate's card lists asks of one kind, each joining only its own.
    const integration = listed.filter((ask): ask is IntegrationAsk => ask.kind === "integration");
    const confirm = integration.length === 1 && integration[0]?.confirm !== undefined;
    const ahead = integration.length > 0 && integration.every((ask) => ask.ahead !== undefined);
    const next =
      !confirm && (reader || integration.length === 0)
        ? readerApprovalCard(listed, owner, options)
        : ahead
          ? integrationAheadCard(integration, owner, options)
          : integrationApprovalCard(integration, host ? undefined : owner, options);
    const open = restart ? this.host.cards.get(cardId) : undefined;
    if (open && withoutJoined(open.body) === withoutJoined(next.body)) return;
    this.host.cards.put(
      open?.minimized ? { ...next, minimized: true } : next,
      revise ? { revise: true } : {},
    );
  }

  /**
   * Bring up the next card of each of a task's chains with none up: the
   * oldest card whose asks still wait and that never went up. Run once a
   * card's asks are taken, a card is taken down or withdrawn, and at start,
   * so a stop between a click and the next card leaves none stranded. At
   * start (`redraw`) the card up is drawn again too, since a stop between an
   * ask naming a later card and the redraw leaves its fold short of what a
   * click would now do.
   */
  showWaiting(taskId: string, redraw = false): void {
    if (redraw && !this.starting) {
      // Every card drawn while start reconciles, an ask a stop left without
      // its card joining its chain included, keeps Aside as it was saved.
      this.starting = true;
      try {
        this.showWaiting(taskId, true);
      } finally {
        this.starting = false;
      }
      return;
    }
    const task = this.options.tasks.get(taskId);
    if (!task || TaskService.isClosed(task)) return;
    if (redraw) this.redrawHostCard(task);
    const reader = task.shape?.unsafe_data_reader === true;
    // An ask kept before a stop let it name its card, whose card never went
    // up: it joins its chain now, as it would have, and a place's question
    // raises its own card. Joining can bring a chain's card up, so this runs first.
    for (const ask of inArrival(task.delivery?.writeAsks)) {
      if (ask.sentAt !== undefined || (ask.kind === "integration" && ask.by !== undefined))
        continue;
      if (this.up(cardOf(ask)) || this.host.cards.stored(cardOf(ask)) !== undefined) continue;
      if (isConfirm(ask)) this.askIntegration(taskId, ask as IntegrationAsk);
      else if (ask.card !== undefined) continue;
      else if (reader) this.askReader(taskId, ask);
      else if (ask.kind === "integration") this.askIntegration(taskId, ask);
    }
    const asks = this.options.tasks.get(taskId)?.delivery?.writeAsks;
    const chains = reader
      ? [readerChain(asks)]
      : [
          ...new Map(
            inArrival(asks)
              .filter((ask): ask is IntegrationAsk => ask.kind === "integration" && !ask.confirm)
              .map((ask) => [`${ask.ahead !== undefined}\n${ask.connection ?? ""}`, ask]),
          ).values(),
        ].map((ask) => connectionChain(asks, ask));
    for (const chain of chains.map((one) => this.live(one))) {
      const pages = pagesOf(chain);
      const shown = shownPage(pages, this.up);
      if (shown !== undefined) {
        if (redraw) this.showAsks(taskId, shown);
        continue;
      }
      const next = [...pages.keys()][0];
      if (next !== undefined) this.showAsks(taskId, next);
    }
  }

  /**
   * At start, the first mate's or a panel's card on the row the host filed
   * for it: drawn again from the asks it holds, since a stop between keeping
   * an ask or its change and drawing it leaves the card short of them, and
   * taken down when a stop came between raising it and keeping its first ask.
   */
  private redrawHostCard(row: TaskRecord): void {
    const cardId = liveGates(row).decision?.ref;
    const card = cardId === undefined ? undefined : this.host.cards.get(cardId);
    if (!card || card.taskId !== undefined || card.author !== "host") return;
    const approves = card.actions.some(
      ({ effect }) => effect?.kind === "request_write" && effect.integration !== undefined,
    );
    if (approves) this.showAsks(row.id, card.id);
  }

  /**
   * Whether a card drew exactly the asks now naming it, each at its words'
   * revision (`askKey`): a stop between keeping an ask and drawing it, or a
   * reword, can leave an offer showing other asks than a click would take.
   */
  drewAsks(taskId: string, cardId: string, body: string, askId: string): boolean {
    const listed = waitingOn(this.options.tasks.get(taskId)?.delivery?.writeAsks, cardId).map(
      askKey,
    );
    const drawn = offeredAsks(body) ?? [askId];
    return listed.length === drawn.length && listed.every((key) => drawn.includes(key));
  }

  /**
   * A card closed with none of its choices made, by its crewmate's
   * withdrawal or as a duplicate: `close` runs what it is handed in the
   * close's own write, where the card's own asks are retired, never to run,
   * so they leave the waiting asks a task keeps (`withWriteAsk`); then the
   * next card of its chain comes up. Writes on other cards stay as they
   * are: a close is no pick for a row, and a pick never holds back a write.
   */
  closeUnchosen<T>(
    taskId: string | undefined,
    cardId: string,
    by: "crewmate" | "duplicate",
    close: (within: () => void) => T,
  ): T {
    const result = close(() => {
      if (!taskId) return;
      const own = waitingOn(this.options.tasks.get(taskId)?.delivery?.writeAsks, cardId);
      this.options.tasks.delivery.refuseWriteAsks(
        taskId,
        own.map((ask) => ({ askId: ask.id, why: closedCardWhy(by) })),
      );
    });
    if (taskId) this.showWaiting(taskId);
    return result;
  }

  /**
   * An unsafe data reader's report declared its work finished, so no page it
   * waited to open is still wanted (docs/agents-reach.md, "Web pages"): each
   * retires, never opened, and leaves its card. Its writes, integration calls
   * and offer rows stay where they are, since each still asks the captain; a
   * card left with none comes down, and the next card of its chain comes up.
   * Answers the pages retired.
   */
  retirePages(taskId: string, why: string): WebReadAsk[] {
    const pages = waitingPages(this.options.tasks.get(taskId)?.delivery?.writeAsks);
    if (pages.length === 0) return [];
    const refused = this.options.tasks.delivery.refuseWriteAsks(
      taskId,
      pages.map((ask) => ({ askId: ask.id, why })),
    );
    for (const card of new Set(refused.map(({ ask }) => cardOf(ask))))
      if (this.up(card)) this.showAsks(taskId, card);
    this.showWaiting(taskId);
    return refused.flatMap(({ ask }) => (ask.kind === "web" ? [ask] : []));
  }

  /** The captain's rule now for the action a place's question is about, when its connection is still the one asked. */
  private actionRule(ask: IntegrationAsk): IntegrationRule | undefined {
    return this.options.integrations?.actionRule?.(ask.integration, ask.connection, ask.action);
  }

  /**
   * Draw each place's question that is up again after the captain changed an
   * action's rule, since a send's question reads that rule (INF-9048,
   * `integrationConfirmCard`); a card whose words and buttons come out the
   * same is left as it is.
   */
  redrawQuestions(): void {
    for (const task of this.options.tasks.listLive()) {
      for (const ask of task.delivery?.writeAsks ?? []) {
        if (ask.kind !== "integration" || !ask.confirm || ask.sentAt !== undefined) continue;
        const cardId = cardOf(ask);
        const open = this.host.cards.get(cardId);
        if (!open) continue;
        const actionRule = this.actionRule(ask);
        const next =
          ask.by === undefined
            ? undefined
            : integrationApprovalCard(ask, undefined, {
                id: cardId,
                ...(actionRule ? { actionRule } : {}),
              });
        if (!next) {
          this.showAsks(task.id, cardId, undefined, true);
          continue;
        }
        if (sameDrawing(open, next)) continue;
        this.host.cards.put(open.minimized ? { ...next, minimized: true } : next, { revise: true });
      }
    }
  }

  /** Set while start reconciles a task's cards (`showWaiting` with `redraw`). */
  private starting = false;

  private readonly up = (card: string): boolean => this.host.cards.get(card) !== undefined;

  /**
   * The asks of a chain on a card that is up or never went up: a card its
   * crewmate withdrew keeps its asks untaken but out of every chain.
   */
  private live<T extends WriteAsk>(chain: readonly T[]): T[] {
    return chain.filter(
      (ask) => this.up(cardOf(ask)) || this.host.cards.stored(cardOf(ask)) === undefined,
    );
  }

  /**
   * The first mate's held integration call (INF-1108): it has no task, so
   * its card is a host card with no task, whose own row the host files
   * (`TaskService.capture.fileHostCardTask`, through the card's placement) and keeps
   * the exact call on, the way a crewmate's task keeps its own. It joins the
   * first mate's card already waiting for the same connection, as every
   * asker's does (`joinHostCard`). With `replaces`, it takes the place of
   * the waiting call it names. Answers the card that lists it.
   */
  askIntegrationForFirstmate(ask: IntegrationAsk, replaces?: string): string {
    return replaces === undefined ? this.joinHostCard(ask) : this.changeHostAsk(ask, replaces);
  }

  /**
   * A panel's held integration call (docs/integrations.md, "Panels"): like
   * the first mate's, on a host card with no task whose own row keeps the
   * call. Its card names the panel, and its answer goes back to the panel.
   * One ask stands per panel and action, so a call a stop left waiting
   * before the panel's own list named it is answered as that ask.
   */
  askIntegrationForPanel(ask: IntegrationAsk): { ask: IntegrationAsk; card: string } {
    const waiting = this.hostAsks(ask).find((one) => one.ask.action === ask.action);
    if (waiting && !ask.confirm) return { ask: waiting.ask, card: cardOf(waiting.ask) };
    return { ask, card: this.joinHostCard(ask) };
  }

  /**
   * Keep an ask that has no task on the newest open card of its asker and
   * connection, or raise one. The ask and the card it names are kept in one
   * write before the card is drawn with it, so a click between them is
   * refused (`drewAsks`) and a start draws it. A full card is not waited
   * for: the next one comes up beside it, since its asks live on a row of
   * its own. A place's own question always raises its own card.
   */
  private joinHostCard(ask: IntegrationAsk): string {
    const { delivery, capture } = this.options.tasks;
    if (!ask.confirm) {
      const waiting = this.hostAsks(ask);
      const newest = waiting.at(-1);
      const card = newest && cardOf(newest.ask);
      const rows = waiting.filter((one) => cardOf(one.ask) === card).length;
      if (newest && card !== undefined && rows < APPROVAL_ROW_LIMIT) {
        delivery.keepWriteAsk(newest.row, { ...ask, card });
        this.showAsks(newest.row, card, new Set([ask.id]));
        return card;
      }
    }
    const actionRule = ask.confirm && this.actionRule(ask);
    const card = integrationApprovalCard(ask, undefined, actionRule ? { actionRule } : {});
    this.host.cards.put(card);
    const row = capture.openCardTaskFor(card.id);
    if (!row) {
      this.host.cards.takeDown(card.id, "no-row");
      throw new Error("its approval card has no task row to keep the call on.");
    }
    delivery.keepWriteAsk(row.id, { ...ask, card: card.id });
    return card.id;
  }

  /** The new call takes the row of the first mate's waiting call `replaces` names. */
  private changeHostAsk(ask: IntegrationAsk, replaces: string): string {
    const old = this.hostAsks(ask).find((one) => one.ask.id === replaces);
    if (!old || !withWriteAsk([old.ask], ask, replaces))
      throw new Error(replacesCallRefusal(replaces));
    this.options.tasks.delivery.keepWriteAsk(old.row, ask, replaces);
    this.showAsks(old.row, cardOf(old.ask));
    return cardOf(old.ask);
  }

  /**
   * The waiting asks of one asker with no task to one connection, on cards
   * that are up, each with the row that keeps it, oldest card first and in
   * arrival order on each.
   */
  private hostAsks(like: IntegrationAsk): { row: string; ask: IntegrationAsk }[] {
    if (like.by === undefined) return [];
    return this.options.tasks
      .listLive()
      .map((row) => ({
        row: row.id,
        asks: inArrival(row.delivery?.writeAsks).filter(
          (kept): kept is IntegrationAsk =>
            kept.kind === "integration" &&
            sameAsker(kept, like) &&
            kept.connection === like.connection &&
            kept.sentAt === undefined &&
            !kept.confirm &&
            this.up(cardOf(kept)),
        ),
      }))
      .filter(({ asks }) => asks.length > 0)
      .sort((a, b) => (a.asks[0]?.at ?? 0) - (b.asks[0]?.at ?? 0))
      .flatMap(({ row, asks }) => asks.map((ask) => ({ row, ask })));
  }

  /**
   * What came of a click on the first mate's or a panel's card (INF-1108):
   * the calls it took run once each, oldest first, one that fails stopping
   * no other, and each outcome is kept with a line on the row. The first
   * mate then hears them all in one wake, in the card's order; a panel
   * hears of each of its own calls as the click lands, an unticked one as
   * declined, and the first mate nothing. A run that threw after the click
   * took its ask is unknown, never retried. `pick` is the place's own
   * choice for the question `askId` names.
   */
  async answerHostCard(
    rowId: string,
    askId: string,
    { ids, outcomes, taken }: TakenCard,
    choice: IntegrationApprovalChoice,
    pick: string | undefined,
    declined: boolean,
  ): Promise<void> {
    const send = this.options.sendTakenIntegrationAsk;
    if (!send) return;
    const { delivery } = this.options.tasks;
    for (const { id, sent } of outcomes)
      if (isPanelAsk(sent.ask)) this.options.panelAskAnswered?.(id, true);
    for (const { id, taken: took } of taken)
      if ("ask" in took && isPanelAsk(took.ask)) this.options.panelAskAnswered?.(id, declined);
    const answered = [...outcomes];
    for (const { id, taken: took } of taken) {
      const ask = "ask" in took ? took.ask : undefined;
      const sent = await send(rowId, took, choice, id === askId ? pick : undefined).catch(
        (caught: unknown): WriteAskSent => {
          const why = caught instanceof Error ? caught.message : String(caught);
          const unknown = ask && withRan(ask, { kind: "unknown", why });
          if (unknown) delivery.recordWriteAskOutcome(rowId, id, unknown);
          return {
            ok: false,
            ...(ask ? { ask } : {}),
            call: ask ? askCall(ask) : "",
            place: ask?.place ?? "",
            outcome: unknown ?? { kind: "refused", why },
          };
        },
      );
      answered.push({ id, sent });
    }
    answered.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    this.tellHostAnswered(rowId, answered);
  }

  /**
   * One press on the first mate's or a panel's card as its row's timeline
   * lines, and the first mate's one wake; a panel heard as the click landed.
   */
  tellHostAnswered(rowId: string, answered: readonly { id: string; sent: WriteAskSent }[]): void {
    const [first, ...rest] = answered;
    if (!first) return;
    for (const { sent } of answered)
      if (sent.ask)
        this.options.tasks.note(rowId, writeSentSaid(sent), {
          news: false,
          feed: true,
          actor: "host",
        });
    if (!isPanelAsk(first.sent.ask))
      this.host.notifyOp(
        {
          facts: { ...writeAnsweredOf(first, rest, "firstmate"), to: "firstmate" },
          once: writeAnsweredOnce(first.id),
        },
        "agent",
        rowId,
      );
    this.options.tasks.delivery.pressTold(rowId, first.id);
  }
}

function isPanelAsk(ask: WriteAsk | undefined): boolean {
  return ask?.kind === "integration" && ask.by === "panel";
}

/** The name one press's `write-answered` is sent under, by the first ask it took. */
export function writeAnsweredOnce(press: string): string {
  return `write-answered:${press}`;
}

/** The task's timeline line for a kept write the captain's click took, in English (`writeSentSaid`). */
export function writeSentLine(sent: WriteAskSent): string {
  return englishOf(writeSentSaid(sent));
}

/** `writeSentLine` as the fact the task's record saves, worded in the reader's language. */
export function writeSentSaid(sent: WriteAskSent): Said {
  // A Build row's line names its title, as its card did, never the call.
  const title = sent.ask?.kind === "build" ? sent.ask.title : sent.call;
  if (sent.outcome.kind === "filed")
    return sent.outcome.started
      ? said("feedBuildRowStarted", { title, task: sent.outcome.task })
      : said("feedBuildRowKept", { title, task: sent.outcome.task });
  if (sent.ask?.kind === "build" && sent.outcome.kind !== "unknown")
    return said("feedBuildRowNotFiled", { title });
  const { place } = sent;
  const call = title;
  switch (sent.outcome.kind) {
    case "answered":
      return said("recordNoteMergeWriteAnswered", {
        call,
        place,
        status: String(sent.outcome.status),
      });
    case "ran":
      return said("recordNoteMergeWriteRan", { call, place });
    case "allowed":
      return sent.allowance
        ? said("recordNoteMergeWriteAllowedFor", { call, place, words: sent.allowance.words })
        : said("recordNoteMergeWriteAllowed", { call, place });
    // A place's own words in the reason stay with whoever asked: the timeline keeps none.
    case "unknown":
      return said("recordNoteMergeWriteUnknown", {
        call,
        place,
        why: spansLeftOut(sent.outcome.why),
      });
    default:
      return said("recordNoteMergeWriteRefused", { call, why: spansLeftOut(sent.outcome.why) });
  }
}

/** A crewmate's integration asks of a task the captain has not answered, oldest first. */
export function waitingIntegrationAsks(asks: readonly WriteAsk[] | undefined): IntegrationAsk[] {
  return (asks ?? [])
    .filter(
      (ask): ask is IntegrationAsk =>
        ask.kind === "integration" && ask.by === undefined && ask.sentAt === undefined,
    )
    .sort((a, b) => a.at - b.at);
}

/** A card's body without the marks on rows that joined its last revision. */
function withoutJoined(body: string): string {
  return body.replace(/<span class="inf-ask-joined">[^<]*<\/span>/g, "");
}

/** The waiting asks an approval card lists as rows, and its click answers, in arrival order. */
export function listedOn(asks: readonly WriteAsk[] | undefined, cardId: string): WriteAsk[] {
  return waitingOn(asks, cardId);
}

/** The pages an unsafe data reader still waits to open (`WebReadAsk`), on any of its cards. */
export function waitingPages(asks: readonly WriteAsk[] | undefined): WebReadAsk[] {
  return (asks ?? []).filter(
    (ask): ask is WebReadAsk => ask.kind === "web" && ask.sentAt === undefined,
  );
}

/**
 * Whether a reader's approval card asks the captain only to open pages: a
 * close of its task retires them, never opened, so the card holds no close
 * (`DoneClose`), while a write, a call or an offer row on it still does.
 */
export function asksOnlyPages(asks: readonly WriteAsk[] | undefined, cardId: string): boolean {
  const listed = waitingOn(asks, cardId);
  return listed.length > 0 && listed.every((ask) => ask.kind === "web");
}

/**
 * Whether an ask would change, send or start something on the captain's yes.
 * A page to open and a call that only reads never do; a kept ask that names
 * no effect is taken as one that does.
 */
export function acts(ask: WriteAsk): boolean {
  if (ask.kind === "web") return false;
  return ask.kind !== "integration" || ask.effect !== "reads";
}

/**
 * Whether an approval card that is up holds an action still to be sent: on
 * one of its rows, or on an ask of its chain past its cap. A chain has one
 * card up at a time, so that ask's own card would go unseen.
 */
export function asksForAction(
  task: Pick<TaskRecord, "delivery" | "shape">,
  cardId: string,
): boolean {
  const listed = waitingOn(task.delivery?.writeAsks, cardId);
  return [...listed, ...chainOf(task, listed[0])].some(acts);
}

function closedCardWhy(by: "crewmate" | "duplicate"): string {
  // i18n-exempt: the why the crewmate's model hears
  return by === "crewmate"
    ? "You withdrew the approval card this write waited on, so the app never sent it."
    : "The first mate closed the approval card this write waited on as a duplicate, so the app never sent it.";
}

/**
 * Every ask still waiting on an approval card: those naming it,
 * or, on a card raised before cards listed several, its one ask.
 */
function waitingOn(asks: readonly WriteAsk[] | undefined, cardId: string): WriteAsk[] {
  return waitingOnCards(asks).filter((ask) => cardOf(ask) === cardId);
}

/** Every ask of a row's still waiting on any approval card, one waiting its turn included. */
export function waitingOnCards(asks: readonly WriteAsk[] | undefined): WriteAsk[] {
  return inArrival(asks).filter(
    (ask) => ask.sentAt === undefined && (ask.kind === "integration" || ask.card !== undefined),
  );
}

/**
 * A task's kept asks in the order they arrived: the store keeps them newest
 * first, and a reword holds the place of the ask it replaced. Their times
 * can tie, so the order is the store's, never a sort by time.
 */
function inArrival(asks: readonly WriteAsk[] | undefined): WriteAsk[] {
  return [...(asks ?? [])].reverse();
}

export function cardOf(ask: WriteAsk): string {
  return ask.card ?? `integration-ask-${ask.id}`;
}

/** An unsafe data reader's waiting asks on its approval cards, in arrival order. */
function readerChain(asks: readonly WriteAsk[] | undefined): WriteAsk[] {
  return inArrival(asks).filter(
    (ask) =>
      ask.sentAt === undefined &&
      ask.card !== undefined &&
      (ask.kind !== "integration" || (ask.by === undefined && !ask.confirm)),
  );
}

/**
 * A crewmate's waiting asks for the connection of `like` that cards join, in
 * arrival order. Rows asked ahead keep a yes and run nothing, so they and
 * calls make two chains and never share a card.
 */
function connectionChain(
  asks: readonly WriteAsk[] | undefined,
  like: Pick<IntegrationAsk, "connection" | "ahead">,
): IntegrationAsk[] {
  return inArrival(asks).filter(
    (ask): ask is IntegrationAsk =>
      ask.kind === "integration" &&
      ask.by === undefined &&
      ask.sentAt === undefined &&
      !ask.confirm &&
      ask.connection === like.connection &&
      (ask.ahead === undefined) === (like.ahead === undefined),
  );
}

/** The waiting asks whose cards come up one at a time with the card of `ask`; none for a card no ask joins. */
function chainOf(
  task: Pick<TaskRecord, "delivery" | "shape">,
  ask: WriteAsk | undefined,
): WriteAsk[] {
  if (!ask) return [];
  if (task.shape?.unsafe_data_reader === true) return readerChain(task.delivery?.writeAsks);
  return ask.kind === "integration" && !ask.confirm
    ? connectionChain(task.delivery?.writeAsks, ask)
    : [];
}

/**
 * The cards a chain of waiting asks names, with their asks, in the order the
 * cards began: a card named for an ask (`write-ask-<id>`) began when that ask
 * arrived, and a card behind it (`~2`, `~3`, as older builds kept a write
 * held for an issue's row) comes right
 * after it. Held writes join a card that began after them, so the order
 * never follows a card's oldest row.
 */
function pagesOf(chain: readonly WriteAsk[]): Map<string, WriteAsk[]> {
  const pages = new Map<string, { rows: WriteAsk[]; first: number }>();
  const position = new Map<string, number>();
  chain.forEach((ask, n) => {
    position.set(ask.id, n);
    const page = pages.get(cardOf(ask));
    if (page) page.rows.push(ask);
    else pages.set(cardOf(ask), { rows: [ask], first: n });
  });
  const began = [...pages].map(([card, { rows, first }]) => {
    const [base = card, behind] = card.split("~");
    const at = position.get(base.replace(/^(?:write|integration)-ask-/, "")) ?? first;
    return { card, rows, at, n: Number(behind ?? 1) };
  });
  began.sort((a, b) => a.at - b.at || a.n - b.n);
  return new Map(began.map(({ card, rows }) => [card, rows]));
}

/** Whether a redrawn card reads and acts as the one up: its words and its buttons. */
function sameDrawing(open: Card, next: Card): boolean {
  const buttons = (card: Card) =>
    JSON.stringify(card.actions.map((action) => [action.label, action.variant, action.default]));
  return open.body === next.body && buttons(open) === buttons(next);
}

function isConfirm(ask: WriteAsk): boolean {
  return ask.kind === "integration" && ask.confirm !== undefined;
}

/** The card of a chain that is up, if any: the one its newer cards wait behind. */
function shownPage(
  pages: ReadonlyMap<string, readonly WriteAsk[]>,
  up: (card: string) => boolean,
): string | undefined {
  return [...pages.keys()].find(up);
}

/** How a kept ask's call is named on the task's timeline and to its crewmate. */
export function askCall(ask: WriteAsk): string {
  if (ask.kind === "integration") return ask.action;
  // i18n-exempt: the call the crewmate's model hears; the feed names an offer row by its catalog line
  if (ask.kind === "build") return `Offer row "${ask.title}" for issue #${ask.issue}`;
  return readerAskCall(ask);
}

/** The facts of one `write-answered` steer for a click's outcome on one ask. */
export function writeAnsweredFacts(askId: string, sent: WriteAskSent): WriteAnswered {
  return {
    kind: "write-answered",
    ask: askId,
    call: sent.call,
    place: sent.place,
    outcome: sent.outcome.kind,
    ...(sent.ask?.kind === "build" ? { build: true as const } : {}),
    ...(sent.pick
      ? { offer: sent.pick.offer, ...(sent.pick.choice ? { choice: sent.pick.choice } : {}) }
      : {}),
    ...(sent.outcome.kind === "answered" ? { status: sent.outcome.status } : {}),
    ...(sent.outcome.kind === "unknown" || sent.outcome.kind === "refused"
      ? { why: sent.outcome.why }
      : {}),
    ...(sent.outcome.kind === "refused" && sent.outcome.confirming
      ? { confirming: sent.outcome.confirming }
      : {}),
    ...(sent.outcome.kind === "filed"
      ? {
          filed: {
            task: sent.outcome.task,
            started: sent.outcome.started,
            ...(sent.outcome.start ? { start: sent.outcome.start } : {}),
          },
        }
      : {}),
    ...(sent.answer !== undefined ? { answer: sent.answer } : {}),
    ...(sent.ask && "share" in sent.ask && sent.ask.share
      ? // i18n-exempt: a command line for the crewmate
        { finish: `${SHARE_COMMAND} finish` }
      : {}),
    ...(sent.allowance ? { allowed: sent.allowance.words } : {}),
    ...(sent.ask?.kind === "web" ? { web: true as const } : {}),
  };
}

/** One click's outcomes as the facts of the one wake that names them all: the first, then the rest in `also`. */
export function writeAnsweredOf(
  first: { id: string; sent: WriteAskSent },
  rest: readonly { id: string; sent: WriteAskSent }[],
  asker: AnswerAsker,
): WriteAnswered {
  const [head = first, ...others] = sharedAnswers([first, ...rest], asker);
  return {
    ...writeAnsweredFacts(head.id, head.sent),
    ...(others.length > 0
      ? {
          also: others.map((one) => {
            const { kind: _kind, ...facts } = writeAnsweredFacts(one.id, one.sent);
            return facts;
          }),
        }
      : {}),
  };
}

/** What a click on an integration approval card took, before any of it runs. */
export type TakenCard = {
  ids: string[];
  outcomes: { id: string; sent: WriteAskSent }[];
  taken: { id: string; taken: IntegrationAskTaken }[];
};
