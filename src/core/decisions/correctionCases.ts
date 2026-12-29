import { createHash, randomUUID } from "node:crypto";
import { type CardResolved, withdrawsAsk } from "@shared/cardLeave";
import { CARD_REPLY_MAX_CHARS, cardAnswerer } from "@shared/cards";
import {
  CORRECTION_OFFER_WORDS,
  type KeepReach,
  keptDirection,
  keptDirectionSaid,
} from "@shared/correctionWords";
import { type Said, said } from "@shared/i18n/said";
import type { KnowledgeDirectionHeard, KnowledgeDirectionRow } from "@shared/knowledge";
import { z } from "zod";
import { seatTool } from "../axi/appToolWords";
import { EVERYWHERE_SCOPE, PRIVATE_SCOPE } from "../knowledge/access";
import { FIRSTMATE_CARD_PREFIX } from "../orchestrator/cardEmit";
import { escapeCardText } from "../orchestrator/cardText";
import type { CrewSupervisor } from "../orchestrator/crewSupervisor";
import { shipsNothing } from "../orchestrator/directionsUntilTask";
import { STABLE_CARD_ID_MAX } from "../pi/cardTool";
import type { EmittedCardInput } from "../session/tools";
import type { CardStore } from "../storage/cardStore";
import { FIRSTMATE_RECIPIENT, type InboxStore } from "../storage/inboxStore";
import type { TaskRecord } from "../storage/taskRecordTypes";
import type { TaskService } from "../tasks/taskService";
import type { CorrectionConsumer } from "./correctionConsumer";
import { CORRECTION_CASES } from "./correctionConsumer";
import {
  type CorrectionInput,
  type CorrectionOffer,
  correctionInputSchema,
} from "./correctionTypes";

export const correctionCaseRequestSchema = z.object({
  op: z.enum(["inspect", "offer", "ignore", "recover", "guide"]),
  inputId: z.number().int(),
  projectId: z.string().optional(),
  reach: z.string().optional(),
  secondReach: z.string().optional(),
  text: z.string().optional(),
  directionId: z.string().optional(),
  untilTask: z.string().optional(),
  fileTask: z.string().optional(),
  expectedRevision: z.number().int().optional(),
  affectedTaskIds: z.array(z.string()).optional(),
  explicitSourceId: z.string().optional(),
  reply: z.string().optional(),
  answersMessage: z.number().int().optional(),
});
export type CorrectionCaseRequest = z.infer<typeof correctionCaseRequestSchema>;

/** Pending case data is draft work on the existing inbox/card/task owners, never a direction store. */
export class CorrectionCases {
  constructor(
    private readonly options: {
      consumer: CorrectionConsumer;
      inbox: InboxStore;
      cards: CardStore;
      tasks: TaskService;
      supervisor: CrewSupervisor;
      now: () => number;
      project: (id: string) => { id: string; name: string } | undefined;
      /** A new direction's id, short as the first mate's own (`StandingDirections.newId`). */
      newDirectionId: () => string;
      direction: (id: string) =>
        | {
            id: string;
            text: string;
            scope: string;
            scopeName: string;
            revision: number;
            retired?: boolean;
            heard?: KnowledgeDirectionHeard;
            until?: { taskId: string; key: string };
          }
        | undefined;
      /**
       * The kept directions that apply to one project's work, or every kept
       * direction when the case names no project: what inspect lists so the
       * first mate can offer new wording for one instead of a second rule.
       */
      keptDirections: (
        projectId: string | undefined,
      ) => KnowledgeDirectionRow[] | { state: "unavailable"; reason: string };
    },
  ) {}
  /** A reach an offer can name: a registered project, everywhere, or First mate only. */
  private reaches(scope: string): boolean {
    return this.reachOf(scope) !== undefined;
  }
  private reachOf(scope: string): KeepReach | undefined {
    if (scope === EVERYWHERE_SCOPE) return { kind: "everywhere" };
    if (scope === PRIVATE_SCOPE) return { kind: "first-mate" };
    const project = this.options.project(scope);
    return project ? { kind: "project", name: project.name } : undefined;
  }
  private projectOf(source: CorrectionInput["source"]): string | undefined {
    const task = source.taskId
      ? this.options.tasks.get(source.taskId)
      : source.cardId
        ? this.options.tasks.capture.taskForCard(source.cardId)
        : undefined;
    return task?.repoId ?? undefined;
  }
  /** The open task an offer's field names, refused when it is closed or unknown. */
  private openTask(
    field: "untilTask" | "fileTask",
    ref: string | undefined,
  ): TaskRecord | undefined {
    if (!ref) return undefined;
    const task = this.options.tasks.resolve(ref);
    if (!task) throw new Error(`No task ${ref}: ${field} names an open task by its key.`);
    if (!isOpen(task))
      throw new Error(
        field === "untilTask"
          ? `${task.key} is closed: untilTask names an open task whose finish retires the direction.`
          : `${task.key} is closed: fileTask names an open task writing the same rule into a project's own documents.`,
      );
    return task;
  }
  /**
   * Whether the captain's reply went to a crewmate: typed in its tab, or under
   * a card it answers. A closed task's replies go to the first mate
   * (`CardReplies.replyToFirstmate`), so only an open task counts.
   */
  private reachedCrewmate(
    source: CorrectionInput["source"],
    task: TaskRecord | undefined,
  ): boolean {
    if (!task || !isOpen(task)) return false;
    if (source.kind === "crewmate-tab") return true;
    const card = source.cardId ? this.options.cards.get(source.cardId) : undefined;
    return card !== undefined && cardAnswerer(card) === "crewmate";
  }
  private pending(): { id: number; input: CorrectionInput }[] {
    return this.options.inbox.allFor(CORRECTION_CASES).flatMap((row) => {
      const parsed = correctionInputSchema.safeParse(row.facts);
      return parsed.success ? [{ id: row.id, input: parsed.data }] : [];
    });
  }
  private save(id: number, input: CorrectionInput): void {
    this.options.inbox.revise(id, { facts: input });
  }
  private finish(id: number): void {
    const notices = this.options.inbox
      .allFor(FIRSTMATE_RECIPIENT)
      .filter((row) => row.facts?.kind === "correction-review" && row.facts.inputId === id);
    this.options.inbox.ack([id, ...notices.map((row) => row.id)]);
  }
  /** The card resolves normally; only its independent operation waits for saving. */
  retains(cardId: string, resolved: CardResolved, actor: string, offerId?: string): boolean {
    const found = this.pending().find(({ input }) => input.offer?.cardId === cardId);
    if (!found?.input.offer) return false;
    const offers = [found.input.offer, ...(found.input.previousOffers ?? [])];
    const { how, action } = resolved;
    const chose = how === "chose";
    if (chose && actor === "captain" && offers.some((offer) => pressed(offer, action))) {
      const shown = offers.find((offer) => offer.cardOfferId === offerId);
      // The pressed Keep's own reach is what the case saves from here on.
      const chosen = shown ? pressed(shown, action) : undefined;
      if (!chosen || !offerId) {
        // A Keep on wording no offer recorded, such as a card revised outside
        // `offer`, can never be read back against it. Unless a written keep
        // request already holds the operation, the card resolves like any
        // first-mate card, whose choice reaches the first mate, and the case ends.
        if (found.input.explicitSourceId) return true;
        this.finish(found.id);
        return false;
      }
      this.save(found.id, { ...found.input, offer: chosen, choiceOfferId: offerId });
      this.queueSelected(found.id, found.input, offerId);
      return true;
    }
    if (withdrawsAsk(how) || (chose && action === found.input.offer.declineActionId))
      this.finish(found.id);
    return false;
  }
  async handle(raw: CorrectionCaseRequest): Promise<unknown> {
    const request = correctionCaseRequestSchema.parse(raw);
    const input = this.options.consumer.input(request.inputId);
    if (!input) return { status: "handled", message: "This source case is no longer pending." };
    if (request.op === "inspect") {
      const latest = input.offer
        ? this.options.cards
            .observations(input.offer.cardId)
            .findLast((entry) => this.options.cards.captainInput(entry.id) !== undefined)
        : undefined;
      const { previousOffers: _history, ...shown } = input;
      const projectId = this.projectOf(input.source);
      const kept = this.options.keptDirections(projectId);
      const project = projectId ? this.options.project(projectId) : undefined;
      return {
        ...shown,
        // The source's project, when it has one: one reach an offer may name.
        ...(project ? { sourceProject: project } : {}),
        keptDirections: Array.isArray(kept)
          ? kept.map((row) => ({
              directionId: `d:${row.id.replace(/^d:/, "")}`,
              revision: row.revision,
              reach: row.scopeName,
              text: row.text,
            }))
          : kept,
        relatedCases: this.pending()
          .filter(
            (entry) =>
              entry.id !== request.inputId &&
              Boolean(
                (input.source.cardId &&
                  (entry.input.source.cardId === input.source.cardId ||
                    entry.input.offer?.cardId === input.source.cardId)) ||
                  (input.source.taskId && entry.input.source.taskId === input.source.taskId),
              ),
          )
          .map((entry) => ({
            inputId: entry.id,
            source: entry.input.source,
            offer: entry.input.offer,
          })),
        latestWrittenSource: latest
          ? {
              ...this.options.cards.captainInput(latest.id),
              ...(latest.kind === "message_ref" ? { messageId: latest.payload.messageId } : {}),
            }
          : undefined,
      };
    }
    if (request.op === "ignore") {
      const chosen =
        input.offer &&
        !input.offer.savedRevision &&
        (pressed(input.offer, this.options.cards.chosenAction(input.offer.cardId)) ||
          input.explicitSourceId);
      const why = request.reply?.trim();
      if (chosen && !why)
        throw new Error(
          "The keep choice is pending saving; recover it, or give reply telling the captain why it cannot be kept.",
        );
      if (why && why.length > CARD_REPLY_MAX_CHARS)
        throw new Error(`A reply is at most ${CARD_REPLY_MAX_CHARS} characters.`);
      // The captain chose Keep, and their Keep took the offer off the stack:
      // the reason goes where the kept confirmation goes, and into the feed.
      if (chosen && why && input.offer) {
        this.tell(input, input.offer.cardId, why);
        const own = this.options.tasks.capture.openCardTaskFor(input.offer.cardId);
        if (own)
          this.options.tasks.note(own.id, why, {
            actor: "firstmate",
            news: true,
            feed: true,
            data: { feedLine: true },
          });
      }
      this.withdrawOffer(
        input,
        chosen ? CORRECTION_OFFER_WORDS.endedNotSaved : CORRECTION_OFFER_WORDS.endedNotNeeded,
        said(chosen ? "correctionEndedNotSaved" : "correctionEndedNotNeeded"),
      );
      this.finish(request.inputId);
      return { status: "ignored" };
    }
    if (request.op === "recover") {
      if (request.explicitSourceId) {
        const written = this.options.cards.captainInput(request.explicitSourceId);
        if (!written?.text || written.cardId !== input.offer?.cardId)
          throw new Error("Name the actual captain-written request on this offer.");
        input.explicitSourceId = request.explicitSourceId;
        this.save(request.inputId, input);
        this.queueSelected(request.inputId, input, request.explicitSourceId);
        const own = input.offer
          ? this.options.tasks.capture.openCardTaskFor(input.offer.cardId)
          : undefined;
        if (own)
          this.options.tasks.placement.setGate(
            own.id,
            null,
            "an explicit keep request awaits verified saving",
          );
      }
      return this.recover(request.inputId, input);
    }
    if (request.op === "guide") return this.guide(request, input);
    const replacementId =
      request.directionId ??
      (input.offer?.expectedRevision !== undefined ? input.offer.directionId : undefined);
    const expectedRevision =
      request.expectedRevision ??
      (replacementId === input.offer?.directionId ? input.offer?.expectedRevision : undefined);
    const existing = replacementId ? this.options.direction(replacementId) : undefined;
    if (replacementId && (!existing || existing.retired || existing.revision !== expectedRevision))
      throw new Error(
        "Read the existing direction and its current revision before proposing a replacement.",
      );
    // A replacement keeps its direction's reach unless the offer names another.
    const scope = request.reach ?? request.projectId ?? existing?.scope;
    const reach = scope !== undefined ? this.reachOf(scope) : undefined;
    if (scope === undefined || !reach || !request.text?.trim())
      throw new Error(
        `Name reach - a registered project's id, "${EVERYWHERE_SCOPE}" or "${PRIVATE_SCOPE}" (First mate only) - and the exact wording before offering.`,
      );
    const secondScope = request.secondReach;
    const secondReach = secondScope !== undefined ? this.reachOf(secondScope) : undefined;
    if (secondScope !== undefined && !secondReach)
      throw new Error(
        `secondReach "${secondScope}" is not a registered project's id, "${EVERYWHERE_SCOPE}" or "${PRIVATE_SCOPE}".`,
      );
    if (secondScope === scope)
      throw new Error("secondReach names the offer's own reach: name another, or leave it out.");
    if (input.offer?.savedRevision) throw new Error("This offer is already saved.");
    // A revision that names none keeps the offer's writing task while it is open; "" drops it.
    const keptFile = input.offer?.file
      ? this.options.tasks.get(input.offer.file.taskId)
      : undefined;
    const fileTask =
      request.fileTask === undefined
        ? keptFile && isOpen(keptFile)
          ? keptFile
          : undefined
        : this.openTask("fileTask", request.fileTask);
    // The captain saw the card promise a retirement at that task's merge, so a revision that
    // changes neither field keeps both; the kept task alone would turn the promise around.
    const keepsUntil =
      request.fileTask === undefined &&
      request.untilTask === undefined &&
      fileTask !== undefined &&
      input.offer?.until?.taskId === fileTask.id;
    const untilTask = keepsUntil ? fileTask : this.openTask("untilTask", request.untilTask);
    const cardId =
      input.offer?.cardId ??
      `${FIRSTMATE_CARD_PREFIX}${createHash("sha256")
        .update(input.source.key)
        .digest("hex")
        .slice(0, STABLE_CARD_ID_MAX - FIRSTMATE_CARD_PREFIX.length)}`;
    const offer = {
      cardId,
      directionId:
        replacementId ?? input.offer?.directionId ?? `d:${this.options.newDirectionId()}`,
      projectId: scope,
      text: request.text.trim(),
      keepActionId: KEEP_ACTION,
      declineActionId: "just-this-time",
      ...(secondScope !== undefined
        ? { second: { projectId: secondScope, keepActionId: SECOND_KEEP_ACTION } }
        : {}),
      ...(expectedRevision !== undefined ? { expectedRevision } : {}),
      ...(untilTask ? { until: { taskId: untilTask.id, key: untilTask.key } } : {}),
      ...(fileTask ? { file: { taskId: fileTask.id, key: fileTask.key } } : {}),
    };
    const quote =
      typeof input.state.facts.latest_captain_reply === "string"
        ? input.state.facts.latest_captain_reply
        : "";
    const sourceTask = input.source.taskId
      ? this.options.tasks.get(input.source.taskId)
      : input.source.cardId
        ? this.options.tasks.capture.taskForCard(input.source.cardId)
        : undefined;
    const card: EmittedCardInput = {
      id: cardId,
      title: CORRECTION_OFFER_WORDS.title,
      continues: true,
      // Three buttons, two naming a reach, wrap onto two lines on a regular card.
      ...(offer.second ? { width: "wide" as const } : {}),
      ...(request.reply ? { reply: request.reply } : {}),
      ...(request.answersMessage !== undefined ? { answersMessage: request.answersMessage } : {}),
      body: offerBody({
        reach,
        second: secondReach,
        taskKey: sourceTask?.key,
        crewmateHas: this.reachedCrewmate(input.source, sourceTask),
        current: existing?.text,
        proposed: offer.text,
        quote,
        until: untilTask
          ? { key: untilTask.key, doneTitle: shipsNothing(untilTask) ? untilTask.title : undefined }
          : undefined,
        fileKey: fileTask?.key,
      }),
      actions: [
        { id: offer.declineActionId, label: CORRECTION_OFFER_WORDS.decline, declines: true },
        ...(offer.second && secondReach
          ? [
              {
                id: offer.second.keepActionId,
                label: CORRECTION_OFFER_WORDS.keep(secondReach),
              },
            ]
          : []),
        {
          id: offer.keepActionId,
          // A lone Keep that keeps a replacement's own reach saves only its new wording.
          label:
            existing && !offer.second && scope === existing.scope
              ? CORRECTION_OFFER_WORDS.keepWording
              : CORRECTION_OFFER_WORDS.keep(reach),
          default: true,
        },
      ],
    };
    this.options.inbox.transaction(() => {
      if (this.options.cards.chosenAction(cardId) !== undefined) this.options.cards.reopen(cardId);
      const actualId = this.options.supervisor.cards.addFirstmateCard(card);
      if (actualId !== cardId)
        throw new Error("The offer's stable card identity was not preserved.");
      const published = this.options.cards.get(cardId);
      this.save(request.inputId, {
        ...input,
        offer: { ...offer, cardOfferId: published?.offerId },
        previousOffers: input.offer ? [...(input.previousOffers ?? []), input.offer] : [],
        choiceOfferId: undefined,
        explicitSourceId: undefined,
      });
      const own = this.options.tasks.capture.openCardTaskFor(cardId);
      if (!own)
        this.options.tasks.capture.fileHostCardTask({
          id: randomUUID(),
          title: card.title,
          cardId,
        });
      else this.options.tasks.placement.setGate(own.id, { kind: "captain", ref: cardId });
    });
    return {
      status: "offered",
      cardId,
      direction: {
        id: offer.directionId,
        text: offer.text,
        scope: offer.projectId,
        ...(offer.second ? { secondScope: offer.second.projectId } : {}),
        expectedRevision: offer.expectedRevision,
        // A replacement that keeps no task must clear the one the direction
        // waits on: a revise naming no until keeps it (StandingDirections.change).
        ...(offer.until
          ? { until: { task: offer.until.key } }
          : existing?.until
            ? { until: null }
            : {}),
      },
    };
  }

  /** Called after the existing writer's successful readback; never discover cases by their wording. */
  saved(directionId: string): void {
    for (const { id, input } of this.pending())
      if (input.offer?.directionId.replace(/^d:/, "") === directionId.replace(/^d:/, ""))
        this.recover(id, input);
  }
  /**
   * Ask the first mate to save the captain's choice, once per chosen offer.
   * The retry is the one more ask after a turn on the first ended without the
   * save landing: a new fact, with its own facts and name, and never a third.
   */
  private queueSelected(id: number, input: CorrectionInput, selected: string, retry = false): void {
    this.options.inbox.enqueueWake(
      FIRSTMATE_RECIPIENT,
      {
        facts: {
          kind: "correction-review",
          inputId: id,
          source: input.source,
          selected: true,
          ...(retry ? { retry: true as const } : {}),
        },
        once: `correction-save${retry ? "-retry" : ""}:${selected}`,
      },
      "agent",
      input.source.key,
    );
  }
  /** An ask to save this case still waits on the first mate, or its turn holds it. */
  private asking(id: number): boolean {
    return [
      ...this.options.inbox.allFor(FIRSTMATE_RECIPIENT),
      ...this.options.inbox.inFlight(FIRSTMATE_RECIPIENT),
    ].some(
      (row) =>
        row.facts?.kind === "correction-review" &&
        row.facts.inputId === id &&
        row.facts.selected === true,
    );
  }
  /** The chosen save has not landed: the direction still reads as it did when offered. */
  private unwritten(offer: CorrectionOffer): boolean {
    if (!this.reaches(offer.projectId)) return false;
    const actual = this.options.direction(offer.directionId);
    return offer.expectedRevision === undefined
      ? actual === undefined
      : actual?.retired !== true && actual?.revision === offer.expectedRevision;
  }
  /**
   * What the captain's click on an open case's offer card lets a direction
   * save cite as heard: the reach of the Keep pressed, or null for a click
   * that is no Keep; undefined when no open case offers on this card.
   */
  keepReach(cardId: string, actionId: string): string | null | undefined {
    const found = this.pending().find(({ input }) => input.offer?.cardId === cardId);
    if (!found?.input.offer) return undefined;
    // A Keep click binds the case's offer to the one shown and pressed (`retains`).
    return pressed(found.input.offer, actionId)?.projectId ?? null;
  }
  /** An open case's offer card, whose own thread answers that offer's wording. */
  offering(cardId: string): boolean {
    return this.pending().some(({ input }) => input.offer?.cardId === cardId);
  }
  /**
   * The Settings purge (D-13): every pending check and case goes with the
   * captain's words it holds. A chosen offer's operation has no gate naming
   * its card, so that card's evidence goes here too.
   */
  purge(): void {
    const pending = this.pending();
    const reviews = [
      ...this.options.inbox.allFor(FIRSTMATE_RECIPIENT),
      ...this.options.inbox.inFlight(FIRSTMATE_RECIPIENT),
    ].filter((row) => row.facts?.kind === "correction-review");
    this.options.inbox.ack(reviews.map((row) => row.id));
    this.options.consumer.purge();
    this.options.supervisor.cards.purgeEvidence(
      pending.flatMap(({ input }) => (input.offer ? [input.offer.cardId] : [])),
    );
  }
  /**
   * What became of an instruction the captain chose to keep, said on its
   * offer card and where their reply was: that card, or its task's record,
   * where `line` says it (the app's own words as a fact).
   */
  private tell(
    input: CorrectionInput,
    offerCardId: string,
    text: string,
    line: string | Said = text,
  ): void {
    this.options.supervisor.cards.addMessage(offerCardId, "firstmate", text);
    if (input.source.cardId && input.source.cardId !== offerCardId)
      this.options.supervisor.cards.addMessage(input.source.cardId, "firstmate", text);
    else if (input.source.taskId)
      this.options.tasks.note(input.source.taskId, line, {
        actor: "firstmate",
        feed: false,
        news: false,
      });
  }
  /** The offer card closes with `reason`, and its task with the same words as a fact. */
  private withdrawOffer(input: CorrectionInput, reason: string, line: Said): void {
    if (!input.offer) return;
    if (this.options.supervisor.cards.has(input.offer.cardId))
      this.options.supervisor.cards.close(input.offer.cardId, { kind: "firstmate" }, reason);
    const own = this.options.tasks.capture.openCardTaskFor(input.offer.cardId);
    if (own)
      this.options.tasks.close(own.id, {
        status: "done",
        reason: "answered",
        actor: "firstmate",
        said: line,
        feed: false,
      });
  }
  private recover(id: number, input: CorrectionInput): unknown {
    const pendingOffer = input.offer;
    if (!pendingOffer) return { status: "review-pending" };
    if (!this.reaches(pendingOffer.projectId))
      return {
        status: "not-kept",
        reason: "The named project is no longer available; the save remains pending.",
      };
    let offer = pendingOffer;
    const offers = [offer, ...(input.previousOffers ?? [])];
    const closing = this.options.cards
      .observations(offer.cardId)
      .findLast(
        (entry) =>
          entry.kind === "action" &&
          entry.actor === "captain" &&
          entry.payload.closes &&
          offers.some((shown) => pressed(shown, entry.payload.actionId)),
      );
    const choice = input.choiceOfferId ?? closing?.offerId;
    const shown = offers.find((entry) => entry.cardOfferId === choice);
    // The Keep the captain pressed names the reach the save must read back at.
    const chosen = shown
      ? (pressed(
          shown,
          (closing?.kind === "action" ? closing.payload.actionId : undefined) ??
            this.options.cards.chosenAction(offer.cardId),
        ) ?? shown)
      : undefined;
    const explicit = input.explicitSourceId
      ? this.options.cards.captainInput(input.explicitSourceId)
      : undefined;
    const explicitlyRequested = Boolean(explicit?.text && explicit.cardId === offer.cardId);
    if ((!choice || !chosen) && !explicitlyRequested)
      return {
        status: "choice-pending",
        reason: "The exact displayed offer is not yet confirmed.",
      };
    offer = explicitlyRequested ? offer : (chosen ?? offer);
    const changedBinding =
      input.choiceOfferId !== choice || input.offer?.cardOfferId !== offer.cardOfferId;
    input = { ...input, offer, ...(choice ? { choiceOfferId: choice } : {}) };
    if (changedBinding) this.save(id, input);
    if (
      !explicitlyRequested &&
      this.options.cards.chosenAction(offer.cardId) !== offer.keepActionId
    )
      return { status: "choice-pending" };
    if (!this.reaches(offer.projectId))
      return { status: "not-kept", reason: "The project was removed." };
    const actual = this.options.direction(offer.directionId);
    const expectedNext = offer.expectedRevision === undefined ? 1 : offer.expectedRevision + 1;
    // A save of the offer's own wording whose task differs from the card's -
    // dropped, kept from an older revision or another - is, like an unheard
    // one, repaired by one more revise, never a stuck Keep.
    const untilDiffers = actual !== undefined && !sameUntil(actual, offer);
    const untilAnswer = offer.until ? { task: offer.until.key } : null;
    if (
      !offer.savedRevision &&
      actual &&
      actual.retired !== true &&
      actual.text === offer.text &&
      actual.scope === offer.projectId &&
      (untilDiffers || !actual.heard) &&
      (actual.revision === expectedNext || actual.revision === offer.expectedRevision)
    ) {
      // Advance expectedRevision once so the repairing revise lands as the next
      // revision and sweep's unwritten() knows the heard save is still pending.
      if (offer.expectedRevision !== actual.revision)
        this.save(id, { ...input, offer: { ...offer, expectedRevision: actual.revision } });
      return {
        status: "not-kept",
        directionId: offer.directionId,
        expectedRevision: actual.revision,
        cardId: offer.cardId,
        ...(offer.until || untilDiffers ? { until: untilAnswer } : {}),
        // i18n-exempt: tool answer served to the first mate, never shown to a person
        message: untilDiffers
          ? offer.until
            ? `Revision ${actual.revision} was saved without the offer's until, so the direction would never retire. Revise it with ${seatTool("app_change")} direction using expectedRevision ${actual.revision}, until {task: "${offer.until.key}"} and from "${offer.cardId}".`
            : `Revision ${actual.revision} was saved with an until the offer does not keep. Revise it with ${seatTool("app_change")} direction using expectedRevision ${actual.revision}, until null and from "${offer.cardId}".`
          : `Revision ${actual.revision} was saved without citing the offer card, so it is not heard from the captain and passes no hold. Revise it with ${seatTool("app_change")} direction using expectedRevision ${actual.revision} and from "${offer.cardId}".`,
      };
    }
    if (
      !actual ||
      actual.retired === true ||
      actual.text !== offer.text ||
      actual.scope !== offer.projectId ||
      !sameUntil(actual, offer) ||
      actual.revision !== expectedNext
    )
      return {
        status: "not-kept",
        directionId: offer.directionId,
        expectedRevision: offer.expectedRevision,
        ...(offer.until ? { until: { task: offer.until.key } } : {}),
        message: offer.until
          ? `Read the direction before retrying. A newer revision must not be overwritten. Save it with until {task: "${offer.until.key}"}, as the offer keeps it.`
          : "Read the direction before retrying. A newer revision must not be overwritten.",
      };
    if (!offer.savedRevision) {
      this.options.inbox.transaction(() => {
        this.save(id, { ...input, offer: { ...offer, savedRevision: actual.revision } });
        if (explicitlyRequested) {
          const open = this.options.cards.get(offer.cardId);
          if (open && this.options.supervisor.cards.has(offer.cardId))
            this.options.supervisor.cards.resolve(
              open,
              offer.keepActionId,
              offer.keepActionId,
              undefined,
              "firstmate",
            );
        }
        const row = this.options.tasks.capture.openCardTaskFor(offer.cardId);
        if (row)
          this.options.tasks.close(row.id, {
            status: "done",
            reason: "answered",
            actor: "firstmate",
            said: said("recordClosedHostDirectionSaved"),
            feed: false,
          });
        const reach: KeepReach = this.reachOf(offer.projectId) ?? {
          kind: "project",
          name: actual.scopeName,
        };
        this.tell(
          input,
          offer.cardId,
          keptDirection(reach, actual.text),
          keptDirectionSaid(reach, actual.text),
        );
      });
    }
    return {
      status: "kept",
      direction: actual,
      next: "Declare only affected running task ids with guide, or an empty list when none need immediate guidance.",
    };
  }
  private async guide(request: CorrectionCaseRequest, input: CorrectionInput): Promise<unknown> {
    const offer = input.offer;
    if (!offer?.savedRevision)
      throw new Error("Recover and verify the saved direction before guidance.");
    const verifyCurrent = () => {
      const current = this.options.direction(offer.directionId);
      if (
        !current ||
        current.retired ||
        current.revision !== offer.savedRevision ||
        current.text !== offer.text ||
        current.scope !== offer.projectId ||
        !sameUntil(current, offer)
      )
        throw new Error(
          "The direction changed after saving; read its current wording before guiding work.",
        );
    };
    verifyCurrent();
    if (request.affectedTaskIds === undefined)
      throw new Error("Declare affected task ids, or an explicit empty list.");
    const sent: string[] = [];
    for (const id of new Set(request.affectedTaskIds)) {
      const task = this.options.tasks.get(id);
      if (
        task?.status !== "active" ||
        (offer.projectId !== EVERYWHERE_SCOPE && task.repoId !== offer.projectId)
      )
        continue;
      const once = `kept-direction:${offer.directionId}:${offer.savedRevision}`;
      if (this.options.inbox.woken(id, once)) continue;
      verifyCurrent();
      await this.options.supervisor.steer.steerInternal(
        id,
        {
          facts: {
            kind: "kept-project-direction",
            id: offer.directionId,
            revision: offer.savedRevision,
            text: offer.text,
            ...(offer.projectId === EVERYWHERE_SCOPE ? { everywhere: true as const } : {}),
          },
          once,
        },
        { actor: "firstmate", via: "tool", decision: null, cardId: offer.cardId },
      );
      sent.push(id);
    }
    this.finish(request.inputId);
    return { status: "complete", told: sent };
  }
  sweep(): void {
    for (const { id, input } of this.pending()) {
      const offer = input.offer;
      if (!offer) continue;
      const choice = this.options.cards.chosenAction(offer.cardId);
      const kept = pressed(offer, choice) !== undefined;
      if (!this.reaches(offer.projectId) && !kept && !input.explicitSourceId) {
        this.withdrawOffer(
          input,
          CORRECTION_OFFER_WORDS.endedNoProject,
          said("correctionEndedNoProject"),
        );
        this.finish(id);
        continue;
      }
      if (choice === offer.declineActionId) {
        this.finish(id);
        continue;
      }
      if (kept || input.explicitSourceId) {
        const result = this.recover(id, input) as { status: string };
        const current = this.options.consumer.input(id);
        const selected = current?.choiceOfferId ?? input.explicitSourceId;
        if (
          result.status === "not-kept" &&
          selected &&
          this.unwritten(current?.offer ?? offer) &&
          !this.asking(id)
        )
          this.queueSelected(
            id,
            input,
            selected,
            this.options.inbox.woken(input.source.key, `correction-save:${selected}`),
          );
        if (result.status === "kept")
          this.options.inbox.enqueueWake(
            FIRSTMATE_RECIPIENT,
            {
              facts: { kind: "correction-review", inputId: id, source: input.source, saved: true },
              once: "correction-guidance",
            },
            "agent",
            input.source.key,
          );
      } else if (
        this.options.supervisor.cards.has(offer.cardId) &&
        !this.options.tasks.capture.openCardTaskFor(offer.cardId)
      ) {
        this.options.tasks.capture.fileHostCardTask({
          id: randomUUID(),
          title: CORRECTION_OFFER_WORDS.title,
          cardId: offer.cardId,
        });
      }
    }
  }
}

const isOpen = (task: TaskRecord) => task.status === "open" || task.status === "active";

const KEEP_ACTION = "keep";
const SECOND_KEEP_ACTION = "keep-other";

/**
 * The offer a Keep press saves: the offer itself for its own Keep, or the same
 * wording at the second reach for the second Keep, which then stands as the
 * offer's one Keep; undefined for any other action.
 */
function pressed(offer: CorrectionOffer, action: string | undefined): CorrectionOffer | undefined {
  if (action === undefined) return undefined;
  if (action === offer.keepActionId) return offer;
  if (!offer.second || action !== offer.second.keepActionId) return undefined;
  const { second, ...rest } = offer;
  return { ...rest, projectId: second.projectId, keepActionId: second.keepActionId };
}

/** A blank the catalog's sentence leaves for markup the host draws in it, such as a name in bold. */
const SLOT = "\u0000";
const filled = (sentence: string, html: string) =>
  escapeCardText(sentence).replace(escapeCardText(SLOT), () => html);

/**
 * The Keep card's body, in the captain's language. A replacement holds the
 * current and proposed wording in the old and new wording figure, which every
 * reader draws with its labels and marks (docs/card-authoring.md, "Old and new
 * wording"); the proposed wording is what Keep saves, so it is written exactly
 * as offered.
 */
function offerBody(offer: {
  reach: KeepReach;
  second: KeepReach | undefined;
  taskKey: string | undefined;
  crewmateHas: boolean;
  current: string | undefined;
  proposed: string;
  quote: string;
  until: { key: string; doneTitle: string | undefined } | undefined;
  fileKey: string | undefined;
}): string {
  const words = CORRECTION_OFFER_WORDS;
  const link = (task: string) => {
    const key = escapeCardText(task);
    return `<a href="#" data-inf-task="${key}">${key}</a>`;
  };
  const source = offer.taskKey
    ? filled(words.fromTask(SLOT), link(offer.taskKey))
    : escapeCardText(words.fromConversation);
  const { lead, lines } = words.place(offer.reach, offer.second);
  const place = `<p>${[lead, ...lines].map(escapeCardText).join("<br>")}</p>`;
  const { until, fileKey } = offer;
  // One task's merge is said once: its own line says the retirement too. A
  // task that ships nothing never merges, so its until line stands alone.
  const sameTask = until !== undefined && until.key === fileKey;
  const file =
    fileKey === undefined || (sameTask && until.doneTitle !== undefined)
      ? ""
      : `<p>${filled(sameTask ? words.fileRetires(SLOT) : words.fileStays(SLOT), link(fileKey))}</p>`;
  const untilLine =
    until === undefined || (sameTask && file)
      ? ""
      : `<p>${filled(
          until.doneTitle !== undefined
            ? words.untilDone(SLOT, until.doneTitle)
            : words.untilMerges(SLOT),
          link(until.key),
        )}</p>`;
  const reword =
    offer.reach.kind === "project" && fileKey === undefined ? words.rewordOrFile : words.reword;
  const already =
    offer.crewmateHas && offer.taskKey
      ? `<p>${filled(words.alreadyHas(SLOT), link(offer.taskKey))}</p>`
      : "";
  const wording =
    offer.current === undefined
      ? `<blockquote style="white-space:pre-wrap">${escapeCardText(offer.proposed)}</blockquote>`
      : `<figure data-inf-wording><blockquote data-inf-before>${escapeCardText(offer.current)}</blockquote><blockquote data-inf-after>${escapeCardText(offer.proposed)}</blockquote></figure>`;
  return (
    `<p>${
      offer.reach.kind === "project"
        ? filled(
            words.question({ kind: "project", name: SLOT }),
            `<strong>${escapeCardText(offer.reach.name)}</strong>`,
          )
        : escapeCardText(words.question(offer.reach))
    }</p>` +
    `${place}<p>${source}</p>${file}${wording}${untilLine}<p>${escapeCardText(reword)}</p>` +
    `<details><summary>${escapeCardText(words.yourCorrection)}</summary><p>${escapeCardText(offer.quote)}</p>${already}</details>`
  );
}

/** A saved direction names the task the offer keeps it until, or neither names one. */
function sameUntil(
  actual: { until?: { taskId: string } },
  offer: Pick<CorrectionOffer, "until">,
): boolean {
  return actual.until?.taskId === offer.until?.taskId;
}
