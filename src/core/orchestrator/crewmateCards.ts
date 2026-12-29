import { rm } from "node:fs/promises";
import { basename, dirname, extname } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { allowanceOfferOf } from "@shared/captainAllowances";
import { cardPictureFiles } from "@shared/cardPictures";
import {
  type Card,
  type CardMutation,
  isStoryNote,
  MERGE_NOT_NOW_ID,
  type MergeEffect,
  mergeEffectOf,
  requestWriteEffectOf,
  settleEffectOf,
} from "@shared/cards";
import { type MergeCardRequest, readyPresentation } from "@shared/changePresentation";
import { currentCheckStatus, failedBatch } from "@shared/checkSnapshot";
import { CONTRIBUTION_MERGE_REFUSAL } from "@shared/contributions";
import { forgePlace } from "@shared/forge";
import { fixedHoldWords, softHoldWords } from "@shared/holds";
import { saidMark } from "@shared/i18n/said";
import { checksLeftOut, runWithCarried, type ValidationScenario } from "@shared/liveValidation";
import { mergeActionsOf } from "@shared/mergeHeld";
import type { MergeReview } from "@shared/mergeReview";
import { hostedPresentation } from "@shared/presentationDestination";
import { opensPullRequest, type RepoDelivery } from "@shared/repos";
import type { Rigor } from "@shared/rigor";
import type { RiskAssessment } from "@shared/risk";
import {
  failedChecksMergeWords,
  MERGE_NOT_NOW_WORDS,
  MERGE_WORDS,
  mergeWordsFor,
  REVIEW_CAREFULLY_WORDS,
  sendWriteWords,
  shareWords,
  skipRulesMergeWords,
  submitFeedbackWords,
} from "@shared/vocabulary";
import { NEVER_SENT_AGAIN, type WriteAsk } from "@shared/writeAsk";
import { appTool } from "../axi/appToolWords";
import { withoutBrowserActions } from "../browser/browserPolicy";
import { type ContractChangeName, contractChange } from "../connection/contractChanges";
import type { CaptainPlace } from "../devices/captainPlaces";
import { shareStrip } from "../listings/shareStrip";
import { crewmateCardPicturesDir } from "../paths";
import { lintCrewmateCard } from "../pi/cardLint";
import {
  emittedAction,
  parseStableCardId,
  STABLE_CARD_ID_MAX,
  savedStoryRefusal,
} from "../pi/cardTool";
import { verifyKeptValidationRunsSync } from "../pi/validationEvidence";
import { LOCAL_MACHINE_ID } from "../session/session";
import {
  CardRefusedError,
  cardRefusalOf,
  type DeclaredCardInput,
  type EmittedAction,
  type EmittedCardInput,
  labeledActions,
} from "../session/tools";
import { currentChange } from "../storage/changeProjection";
import type { MergeReceipt } from "../storage/decisionStore";
import type { CardRefusal, CompletionOffer, TaskRecord } from "../storage/taskRecords";
import { keptYeses } from "../tasks/alreadyAllowed";
import { recordValidation as checkValidationTransition } from "../tasks/liveValidation";
import { TaskService } from "../tasks/taskService";
import { followBase } from "./baseFollow";
import { CardBrowserActions } from "./cardBrowserActions";
import { revisionNotice } from "./cardChanges";
import { crewmateCardId, ownCardId, ownCardShown } from "./cardEmit";
import type { CardService } from "./cardService";
import { checkStepsNow, stepsAnswerWords } from "./cardSteps";
import type { CardCaller } from "./cardThreads";
import {
  allowsStop,
  reviewYesRefusal,
  standingAction,
  standingRefusal,
  standingStrip,
  yesStrip,
} from "./cardYeses";
import { type CardChecksDeps, pendingCiGate } from "./crewmateCardChecks";
import { CrewmateCardMerges, mergeOf } from "./crewmateCardMerges";
import type { TaskRuntime } from "./crewRuntime";
import type { CrewSupervisorOptions, FirstmateHooks } from "./crewSupervisorOptions";
import { currentHandoff, mergeHandoff } from "./draftHandoff";
import {
  type CoveredFailure,
  coveredNextStep,
  coveringApproval,
  keptApprovalLine,
  mergeHold,
} from "./mergeAuthorization";
import { type MergeCardShown, type MergeCardWalk, mergeCardShown } from "./mergeCardSteps";
import { mergeAnswerWords, SupersededMergeOffer } from "./mergeDirections";
import { keepPlanShown, withPlanCritique } from "./planCritiques";
import { planCardBody } from "./planPartsStrip";
import { checkPlanDeclaration, keepPlanSteps, type PlanEventCheck } from "./planStarts";
import { skipRulesStrip, writeAskStrip } from "./requestStrips";
import { keepFindingShown, withReviewAdvice } from "./reviewAdvices";
import type { MergeBehind } from "./settleCardFacts";
import type { SettleOwners } from "./settleOwners";
import { contributionStatusLine } from "./settleWords";
import { seenBefore, sinceSeenNotice, sinceSeenSection } from "./sinceSeen";
import { stepsMomentUnsaidWake } from "./startWakes";
import {
  leftOutNotice,
  refuseValidationBinding,
  stackAsks,
  type ValidationBinding,
  validationPermissionsOf,
  validationRequestStrip,
  validationRequestsOf,
} from "./validationQuestion";
import { deliverableOf, mergesInOwnBatch, taskContributesUpstream } from "./workShape";

/** A crewmate can name the answered card it asks again (`asks_again`). */
const CARD_ASKS_AGAIN = contractChange("card-asks-again");
/** Steps that say when they can be done (`step-moment.md`). */
const STEP_MOMENT = contractChange("step-moment");

/**
 * The tool's answer when a completion card's revision went up while its
 * checks run (INF-834 friction 4): the words are the captain's to read now,
 * and the merge waits for the checks on its own.
 */
export const COMPLETION_REVISED_WHILE_RUNNING =
  "The card is shown; its merge waits on the checks. Do not emit it again just for that. Read missing results and fix failures as usual.";

/** Whether a card merges the task's own current change. */
function mergesOwn(actions: readonly { effect?: unknown }[] | undefined): boolean {
  return (actions ?? []).some((action) => {
    const merge = mergeEffectOf(action as Parameters<typeof mergeEffectOf>[0]);
    return merge !== undefined && !merge.review;
  });
}

function settles(actions: readonly { effect?: unknown }[] | undefined): boolean {
  return (actions ?? []).some((action) => {
    const typed = action as Parameters<typeof settleEffectOf>[0];
    return mergeEffectOf(typed) !== undefined || settleEffectOf(typed) !== undefined;
  });
}

/** What a crewmate's cards reach of the supervisor beyond its options. */
export type CrewmateCardsHost = PlanEventCheck & {
  mergeDirections?: import("./mergeDirections").MergeDirections;
  now(): number;
  readonly cards: CardService;
  /** Settling and closing, for the merge approval a new merge card replaces. */
  readonly settling: SettleOwners;
  /** Where a task runs, in its card's words (`TaskPlacement.cardPlace`). */
  cardPlace(taskId: string): string | undefined;
  /** A task's delivery posture: the merge mode a settle resolves to. */
  taskDelivery(taskId: string): RepoDelivery | undefined;
  /** Whether a task merges on its own. */
  taskAutonomy(taskId: string): boolean;
  /** Whether a task builds in place on the personal workspace. */
  isPersonalTask(taskId: string): boolean;
  /** Whether the host filed a task to work in place in its project's folder. */
  worksInPlace(taskId: string): boolean;
  /** A merge effect in the task's own words: its pull request's, or a local merge. */
  mergeModeFor(taskId: string): "merge-pr" | "land";
  /** Where a task's crewmate runs: the computer that runs work its record names, or this Mac. */
  machineOf(taskId: string): string;
  /** The version a validation question, or a merge offered after a passed review, answers. */
  validationHead(record: TaskRecord): Promise<string>;
  /** One card's completion offer, replacing that card's earlier entry. */
  keepOffer(taskId: string, offers: readonly CompletionOffer[], offer: CompletionOffer): void;
  /** Tell the first mate (`FirstmateHooks.notifyOp`). */
  notifyOp: FirstmateHooks["notifyOp"];
};

/**
 * A crewmate's own cards as the crew takes them (docs/card-authoring.md,
 * docs/card-threads.md "Shared cards"): its emit_card - its own card, or a
 * contribution to someone else's - the completion card the host finishes
 * with its buttons and holds on its checks, the offer it keeps, the strip
 * of what a request card's click sends, the refusals the task keeps, and
 * whether its crewmate still owes its completion card. The crew
 * supervisor composes it and its callers reach it as
 * `CrewSupervisor.crewmateCards`.
 */
export class CrewmateCards {
  /** A card's browser door: its browser button, its page and its hand-off. */
  private readonly browser: CardBrowserActions;
  /** The app's own merge from a merge card, and the offer that card keeps. */
  private readonly merges: CrewmateCardMerges;
  /** Each card and story the app redrew a card behind its change at (`redrawBehind`), once. */
  private readonly redrawn = new Set<string>();
  /** Tasks whose show_merge_card call is running (`whileShowing`). */
  private readonly showing = new Map<string, number>();
  /** Each task's app redraw still writing (`redrawBehind`), which its author's story calls wait for. */
  private readonly redrawing = new Map<string, Promise<void>>();

  /** The supervisor's options and card host the checks gate reads (`crewmateCardChecks.ts`). */
  private readonly checksDeps: CardChecksDeps;

  constructor(
    private readonly options: CrewSupervisorOptions,
    private readonly host: CrewmateCardsHost,
  ) {
    this.checksDeps = { options, host };
    this.browser = new CardBrowserActions(options, (id) => this.host.cards.get(id));
    this.merges = new CrewmateCardMerges(options, host, (taskId, reviewId) =>
      this.mergeReviewOf(taskId, reviewId),
    );
  }

  /**
   * A crewmate's emit_card: its own card as ever, or a contribution to
   * someone else's (docs/card-threads.md, "Shared cards"), which keeps that
   * card's author, task and answerer and returns the typed result of what
   * the host saved. A card id the record lacks outside the crewmate's own
   * namespace is refused, never filed as a new card.
   */
  crewmateCardWrite(
    task: TaskRuntime,
    input: DeclaredCardInput & { selectedRequest?: number },
  ): string | CardMutation | Promise<string> {
    const caller: CardCaller = { actor: "crewmate", taskId: task.id };
    const target = this.host.cards.targetOf(caller, input.id);
    // A script shares the frame with the bridge that reports the captain's
    // answers, so it could forge which words are theirs; a reader's words are
    // marked by that split (`answersWithAuthorWordsMarked`).
    if (
      this.options.tasks.get(task.id)?.shape?.unsafe_data_reader === true &&
      /<script\b/i.test(input.body)
    ) {
      // i18n-exempt: a refusal served to the crewmate, never shown to a person
      const why = "an unsafe data reader's card carries no script; send the body as plain HTML.";
      throw new CardRefusedError(`Card refused: ${why}`, "shape", why);
    }
    // A computer from before shared cards would read the typed result as
    // its own card shown: it is refused before anything is written.
    const machine = this.host.machineOf(task.id);
    if (input.files?.length) {
      // A write on someone else's card naming files is refused where every
      // writer's is (`CardThreads.contribute`). The home names the computer
      // holding each kept copy: the one this task runs on.
      input = {
        ...input,
        files: input.files.map(({ computer: _claimed, ...file }) =>
          machine === LOCAL_MACHINE_ID ? file : { ...file, computer: machine },
        ),
      };
    }
    if (
      target.kind !== "new" &&
      target.kind !== "own" &&
      machine !== LOCAL_MACHINE_ID &&
      !this.options.machines?.takesSharedCards?.(machine)
    ) {
      const why = `card ${target.id} is not this task's, and ${this.options.machines?.placeOf(machine).who ?? "the computer this task runs on"} runs an older Infinitary that cannot write on someone else's card. Nothing was written; reply on it or report the gap to the first mate.`;
      throw new CardRefusedError(`Card refused: ${why}`, "other", why);
    }
    if (target.kind === "new" || target.kind === "own") {
      if (input.expectedRevision !== undefined) {
        const own = target.kind === "own" ? this.host.cards.cardRead(target.id) : undefined;
        // The card's own title as it wrote it: `cardRead` marks a reader's as data.
        const title = own && (this.host.cards.get(own.id) ?? this.host.cards.stored(own.id))?.title;
        if (own && own.revision !== input.expectedRevision)
          throw new Error(
            `Nothing changed on card "${title ?? ""}" (${own.id}): you read revision ${input.expectedRevision}, and it is at ${own.revision ?? "none"} now. Read it again before revising it.`,
          );
      }
      return this.readerChecked(task, input, this.addCrewmateCard(task, input));
    }
    const unlabeled = input.actions.find((action) => !action.label?.trim());
    if (unlabeled)
      return cardRefusedMutation(
        this.host.cards,
        caller,
        target.id,
        `choice "${unlabeled.id}" needs its label.`,
      );
    const actions = input.actions.map((action) => ({ ...action, label: action.label ?? "" }));
    return this.host.cards.contribute(
      caller,
      { ...input, actions },
      {
        ...(input.expectedRevision !== undefined
          ? { expectedRevision: input.expectedRevision }
          : {}),
        ...(input.contributionReason ? { reason: input.contributionReason } : {}),
        ...(input.operationId ? { operationId: input.operationId } : {}),
        ...(input.answersMessage !== undefined ? { answersMessage: input.answersMessage } : {}),
      },
    );
  }

  /**
   * The reader check on a crewmate's own card (docs/card-authoring.md, "The
   * reader check"): once the card is up, its readings are asked and
   * any that did not pass are added to the answer as facts. A refused card
   * is never read, and a check that is off, fails or finds nothing adds
   * nothing; the card is never held for it.
   */
  private readerChecked(
    task: TaskRuntime,
    input: DeclaredCardInput,
    shown: string | Promise<string>,
  ): string | Promise<string> {
    const check = this.options.readerCheck;
    if (!check?.on()) return shown;
    const card = { title: input.title, body: input.body ?? "" };
    return Promise.resolve(shown).then(async (answer) => {
      const facts = await check.read(task.id, card).catch(() => "");
      return `${answer}${facts}`;
    });
  }

  /**
   * show_merge_card's last steps (INF-3717 piece 2), after the walk up to
   * the card: the checks passed, no open work the task waits on, then the
   * saved story's merge card with the one merge action the app builds. The
   * card path is emit_card's own, so the card, its strip and its approval
   * rules are the same. The answer names what was done and the first step
   * someone else supplies; a card the app refused is kept as a refusal.
   */
  async showMergeCard(
    task: TaskRuntime,
    walk: MergeCardWalk,
    request: MergeCardRequest,
  ): Promise<MergeCardShown> {
    if (walk.stop || !walk.ready) return mergeCardShown(walk);
    const { did } = walk;
    const stop = (
      step: "checks" | "waits" | "card",
      missing: string,
      by: "checks" | "first-mate" | "crewmate",
    ) => mergeCardShown({ did, stop: { step, missing, by } });
    // Checks still running are a step not yet true, whose finish wakes the
    // crewmate. Failed checks, an empty reading, an unreadable change or a
    // review gate are the crewmate's, with the refusal's whole guidance,
    // recorded as emit_card records it.
    const checksStop = (refused: CardRefusedError, title: string) => {
      if (refused.running) return stop("checks", refused.why, "checks");
      this.recordCardRefusal(task, { title, ...cardRefusalOf(refused) });
      return stop("checks", refused.message, "crewmate");
    };
    // A version the captain's approval already covers takes no new card
    // (INF-4018): the answer says so, and nothing is recorded as refused.
    const covered = this.coveredMergeRefusal(task.id, undefined, walk.ready.head);
    if (covered) return mergeCardShown(walk, covered);
    let stableId: string;
    try {
      stableId = parseStableCardId(request.id) ?? "";
      if (!stableId) throw new Error("Give the merge card an id, such as merge-footer-fix.");
    } catch (caught) {
      return stop("card", caught instanceof Error ? caught.message : String(caught), "crewmate");
    }
    // The task's open merge card is revised whatever id the call gives
    // (INF-4031), so an older card never stands beside a newer one. The note
    // the app made of that card, held for its merge, is that card too: left
    // held, it would show beside the newer one (INF-17450).
    const open = this.openMergeCard(task.id) ?? this.heldNote(task.id);
    const openId = open?.id.slice(crewmateCardId(task.id, "").length);
    if (openId && openId !== stableId) {
      did.push(
        `Your open merge card is ${openId}, so this revises it instead of putting up ${stableId}.`,
      );
      stableId = openId;
    }
    // The captain already chose on a card under this id, and the choice
    // reached the crewmate: the card goes up under a new id instead of being
    // refused for asking again. A choice still on its way keeps the refusal,
    // which carries it.
    const answered = (id: string) => {
      const full = crewmateCardId(task.id, id);
      const past = this.host.cards.past(full);
      return (
        past?.ending.how === "chose" &&
        (past.ending.by ?? "captain") === "captain" &&
        !this.options.inbox.holdsUndeliveredChoice(task.id, full)
      );
    };
    let id = stableId;
    for (let next = 2; answered(id); next++) {
      const suffix = `-${next}`;
      id = `${stableId.slice(0, STABLE_CARD_ID_MAX - suffix.length)}${suffix}`;
    }
    if (id !== stableId) {
      const chose = this.host.cards.past(crewmateCardId(task.id, stableId))?.ending.label;
      did.push(
        `You answered card ${stableId} already${chose ? ` (the captain chose "${chose}")` : ""}, so the merge card goes up as ${id}.`,
      );
    }
    const merge = emittedAction({
      id: "merge",
      default: true,
      effect: {
        kind: "merge",
        after: request.after ?? "close",
        ...(request.asksFirst?.trim() ? { asks_first: request.asksFirst } : {}),
      },
    });
    // 7 and 8: checks before the wait, so a wait never hides checks still running.
    if (merge.effect?.kind === "merge" && merge.effect.after === "close") {
      const waiting = this.options.tasks.graph.blockerRefusal(task.id);
      if (waiting) {
        try {
          const reading = await pendingCiGate(this.checksDeps, task.id, id, mergeOf([merge]));
          if (reading === "running")
            return stop("checks", "The pull request's checks are still running.", "checks");
        } catch (caught) {
          if (caught instanceof CardRefusedError && caught.reason === "checks")
            return checksStop(caught, walk.ready.title);
          throw caught;
        }
        return stop("waits", waiting.text, "first-mate");
      }
    }
    try {
      const shown = await this.crewmateCardWrite(task, {
        title: walk.ready.title,
        body: "",
        presentationRevision: walk.ready.revision,
        selectedRequest: walk.ready.selectedRequest,
        actions: [merge],
        id: ownCardId(task.id, id),
        ...(request.reply?.trim() ? { reply: request.reply.trim() } : {}),
        ...(request.reply?.trim() && request.interim === true ? { interim: true } : {}),
        ...(request.answersMessage !== undefined ? { answersMessage: request.answersMessage } : {}),
        ...(request.sinceSeen?.trim() ? { sinceSeen: request.sinceSeen.trim() } : {}),
      });
      const said = ownCardShown(shown);
      return mergeCardShown(
        walk,
        `Showed the merge card from story revision ${walk.ready.revision}${said ? ` (${said})` : ""}.`,
      );
    } catch (caught) {
      if (caught instanceof CardRefusedError && caught.reason === "checks")
        return checksStop(caught, walk.ready.title);
      this.recordCardRefusal(task, { title: walk.ready.title, ...cardRefusalOf(caught) });
      return stop("card", caught instanceof Error ? caught.message : String(caught), "crewmate");
    }
  }

  /**
   * A task's show_merge_card call from its story's preparation to its card
   * write (INF-4031): the app redraws none of that task's cards meanwhile,
   * so the two writes never race and the call's own revision, its reply and
   * what changed since the captain looked are the ones that go up.
   */
  async whileShowing<T>(taskId: string, call: () => Promise<T>): Promise<T> {
    this.showing.set(taskId, (this.showing.get(taskId) ?? 0) + 1);
    try {
      await this.redrawing.get(taskId);
      return await call();
    } finally {
      const left = (this.showing.get(taskId) ?? 1) - 1;
      if (left > 0) this.showing.set(taskId, left);
      else this.showing.delete(taskId);
    }
  }

  /**
   * The task's open merge card of its own change, as its crewmate put it up:
   * one with that merge, or one whose Merge the app holds (INF-4031).
   */
  openMergeCard(taskId: string): Card | undefined {
    const own = crewmateCardId(taskId, "");
    for (const card of this.host.cards.values()) {
      if (card.taskId !== taskId || !card.id.startsWith(own)) continue;
      if (mergesOwn(mergeActionsOf(card))) return card;
    }
    return undefined;
  }

  /**
   * The story note of the task's own current change that still waits off the
   * stack for the merge the app approved, under a direction or the task's own
   * setting (INF-17474), whether or not a newer version ended that approval.
   */
  private heldNote(taskId: string): Card | undefined {
    const record = this.options.tasks.get(taskId);
    const top = record?.delivery?.mergeAuthorization;
    if (!record || !top) return undefined;
    const change = currentChange(record.delivery, record.branch);
    for (const approval of [top, ...(top.queued ?? []), ...(top.replaced ?? [])]) {
      if (approval.issuer === "captain" || approval.review || approval.status === "consumed")
        continue;
      // A task may hold the note of an earlier change of its own too: only this change's is revised.
      const { branch, prNumber } = approval.target;
      const otherNumber =
        prNumber !== undefined && change.number !== undefined && prNumber !== change.number;
      if (branch !== change.branch || otherNumber) continue;
      const card = this.host.cards.get(approval.card.id);
      if (!card || !isStoryNote(card) || !card.id.startsWith(crewmateCardId(taskId, ""))) continue;
      if (this.host.cards.place(card.id)?.place === "waiting") return card;
    }
    return undefined;
  }

  /**
   * A story call of the task's author after the app's redraw of its merge
   * card ends (INF-4031): the redraw holds the task's story operation, which
   * refuses a second one, so the author's call waits for it instead.
   */
  afterRedraw<T>(taskId: string, call: () => T): T | Promise<Awaited<T>> {
    const running = this.redrawing.get(taskId);
    return running ? (running.then(call) as Promise<Awaited<T>>) : call();
  }

  /**
   * A crewmate's merge card behind its change, redrawn by the app at the
   * newest story once that story is ready at the current version (INF-4031):
   * show_merge_card's own write, under the card's id, so the checks rule,
   * an approval that covers the version, change marks and the strip apply as
   * they do to the crewmate's call. The story's words are always the
   * crewmate's: with no story at the current version, nothing is redrawn.
   * Whether a redraw started or already ran for that story; `failed` hears a
   * redraw the app refused.
   */
  redrawBehind(task: TaskRuntime, card: Card, behind: MergeBehind, failed: () => void): boolean {
    // The task's own show_merge_card is writing this card: it brings it current.
    if (this.showing.has(task.id)) return true;
    const record = this.options.tasks.get(task.id);
    const ledger = this.options.tasks.delivery.changePresentation(task.id);
    const newest = ledger?.revisions.at(-1);
    const current = behind.current ?? record?.delivery?.headSha;
    if (!record || !ledger || !newest || !current || newest.head !== current) return false;
    // On a hosted project the redraw waits for the story's publication to be
    // confirmed: a revision at this version not yet published is redrawn
    // once it is, with no wake meanwhile, since its author is publishing it;
    // the confirmation is a new reading (`MergeBehind.published`). An
    // uncertain write wakes the author.
    if (
      hostedPresentation(newest.destination) &&
      (ledger.published?.revision !== newest.revision || ledger.publication?.state !== "confirmed")
    )
      return !(
        ledger.publication?.revision === newest.revision && ledger.publication.state === "uncertain"
      );
    const once = `${card.id}:${newest.revision}:${newest.head}`;
    if (this.redrawn.has(once)) return true;
    this.redrawn.add(once);
    const merge = mergeActionsOf(card)
      .map((action) => mergeEffectOf(action))
      .find((effect) => effect !== undefined && !effect.review);
    const write = async () =>
      this.crewmateCardWrite(task, {
        title: newest.title,
        body: "",
        presentationRevision: newest.revision,
        actions: [
          emittedAction({
            id: "merge",
            default: true,
            effect: {
              kind: "merge",
              after: merge?.after ?? "close",
              ...(merge?.asksFirst ? { asks_first: merge.asksFirst } : {}),
            },
          }),
        ],
        id: ownCardId(task.id, card.id.slice(crewmateCardId(task.id, "").length)),
      });
    const running: Promise<void> = write()
      .then(ownCardShown)
      .then(() => {
        // The redraw is the app's write, not a turn's: with its author idle,
        // no close-out would bring it to the stage, so it goes there now.
        if (this.options.tasks.get(task.id)?.activity !== "running")
          this.host.cards.closeOut({ kind: "crewmate", taskId: task.id }, "idle");
      })
      .catch((caught: unknown) => {
        console.warn(`Could not redraw merge card ${card.id}:`, caught);
        failed();
      })
      .finally(() => {
        if (this.redrawing.get(task.id) === running) this.redrawing.delete(task.id);
      });
    this.redrawing.set(task.id, running);
    return true;
  }

  /** Whether the computer a task runs on lists a contract change, such as `card-asks-again.md`. */
  private takesChange(taskId: string, change: ContractChangeName): boolean {
    const machine = this.host.machineOf(taskId);
    return (
      machine === LOCAL_MACHINE_ID || this.options.machines?.listsChange?.(machine, change) === true
    );
  }

  /** One card as it stands, for a writer about to revise or answer it. */
  readCard(cardId: string): string {
    const read = this.host.cards.cardRead(cardId.trim());
    if (!read) return `No card "${cardId.trim()}" is on the record. Read the id again.`;
    return JSON.stringify(read, null, 2);
  }

  /** The planned checks a card asking about checks leaves out; none for a gap's or an effect's card. */
  private leftOut(taskId: string, binding: ValidationBinding): ValidationScenario[] {
    const record = this.options.tasks.get(taskId);
    const requests = validationRequestsOf(binding);
    if (validationPermissionsOf(record, requests)[0]?.request.kind !== "check" || !record)
      return [];
    const head = record.delivery?.validationHead;
    return checksLeftOut(
      record.delivery?.liveValidation,
      requests,
      keptYeses(this.options.tasks, record, head, this.options.knowledge?.directions),
    );
  }

  private addCrewmateCard(
    task: TaskRuntime,
    input: DeclaredCardInput & { selectedRequest?: number },
    checkedHead?: string,
    presentationChecked?: { revision: number; head: string },
    drawnShare?: string,
  ): string | Promise<string> {
    const share = drawnShare === undefined ? this.shareAsked(task.id, input.actions) : undefined;
    if (share)
      // Its files are read off the card's own turn, then the card comes back here with them drawn.
      return shareStrip(share).then((drawn) =>
        this.addCrewmateCard(task, input, checkedHead, presentationChecked, drawn),
      );
    reviewYesRefusal(input, this.options.tasks.get(task.id));
    const stopped = allowsStop(input, () => this.options.tasks.timeline(task.id));
    const asked = mergeOf(input.actions);
    // The version a card shows: its saved story's, once the story is read
    // (the call that names a presentation comes back here with it).
    const covered =
      asked && input.presentationRevision === undefined
        ? this.coveredMergeRefusal(
            task.id,
            asked.review,
            presentationChecked?.head ?? this.options.tasks.get(task.id)?.delivery?.headSha,
          )
        : undefined;
    if (covered) throw new Error(covered);
    if (input.presentationRevision !== undefined) {
      const revision = input.presentationRevision;
      // The story is shown on the merge card of the task's own change, with
      // autonomy on or off: the app decides who clicks it (INF-2744).
      const contributing = this.contributing(task.id);
      const offer = contributing
        ? input.actions.length === 0
        : input.actions.length === 1 && mergesOwn(input.actions);
      if (!this.options.completionPresentation || !offer)
        throw new Error(
          contributing
            ? `${CONTRIBUTION_MERGE_REFUSAL} Show the published presentation as a note with no actions.`
            : "A saved-story card is only the merge card of this task's current change: one merge action and the story.",
        );
      const { selectedRequest } = input;
      const completion =
        selectedRequest === undefined
          ? this.options.completionPresentation(task.id, revision)
          : this.options.completionPresentation(task.id, revision, selectedRequest);
      return completion.then(async (presented) => {
        const { revision: shownRevision, ...story } = presented;
        const record = this.options.tasks.get(task.id);
        try {
          // A copy of the story's risk or required actions the call repeated
          // is left out only when it is exactly the story's; one that differs
          // competes with it and is refused (INF-3060, the captain's "we
          // should not take any guesses here"). Inside the try, so the story
          // media copied for this card go with the refusal.
          const differs = [
            ...(input.riskDeclaration !== undefined &&
            !isDeepStrictEqual(input.riskDeclaration, story.riskDeclaration)
              ? ["risk (differs from the saved revision's)"]
              : []),
            ...(input.requiredActions !== undefined &&
            !isDeepStrictEqual(input.requiredActions, story.requiredActions ?? [])
              ? ["required_actions (differ from the saved revision's)"]
              : []),
          ];
          if (differs.length) throw new Error(savedStoryRefusal(differs));
          // The version is the one `publish` checks the story against again:
          // a story confirmed on its pushed branch and later published on a
          // pull request keeps that older confirmation beside its publication
          // (INF-14726).
          const head = readyPresentation(
            this.options.tasks.get(task.id)?.delivery?.presentation,
          )?.head;
          if (!head)
            throw new Error(
              "The current story has not been published or completed for this destination.",
            );
          // A part built on another part's approved version offers only a
          // version holding that part's newest approved version, as its
          // batch carries it (docs/task-graph.md, "Following the part under it").
          const behind = contributing
            ? undefined
            : await followBase(this.options.tasks, task.id, head, this.options.repos);
          if (behind) throw new Error(`Card refused: ${behind}.`);
          const { presentationRevision: _revision, selectedRequest: _selected, ...rest } = input;
          return await this.addCrewmateCard(
            task,
            {
              ...rest,
              ...story,
              ...(contributing
                ? {
                    body: `${record ? contributionStatusLine(record) : ""}${story.body}`,
                  }
                : {}),
            },
            undefined,
            {
              revision: shownRevision ?? revision,
              head,
            },
          );
        } catch (caught) {
          const files = cardPictureFiles(story.body, this.options.paths.crewmatesDir);
          // Only the copies minted for this card go: the body also shows
          // the live proof the task's validation record keeps, which every
          // later merge card re-reads (INF-3323).
          const minted = new Set(
            (story.pictures ?? []).flatMap((picture) => [
              picture.id,
              ...(picture.demo ? [picture.demo.id] : []),
            ]),
          );
          // A late failure after persistence must not delete a shown card's own evidence.
          const kept = cardPictureFiles(
            this.host.cards.newestForTask(task.id)?.body ?? "",
            this.options.paths.crewmatesDir,
          );
          const retained = new Set([...kept.pictures, ...kept.recordings]);
          const dir = crewmateCardPicturesDir(this.options.paths, task.id);
          await Promise.all(
            [...files.pictures, ...files.recordings].map(async (file) => {
              if (
                dirname(file) !== dir ||
                retained.has(file) ||
                !minted.has(basename(file, extname(file)))
              )
                return;
              await rm(file, { force: true }).catch((error: unknown) => {
                console.warn("Could not remove refused merge card story copy", error);
              });
            }),
          );
          throw caught;
        }
      });
    }
    const ownPresentation = this.options.tasks.get(task.id)?.delivery?.presentation;
    if (ownPresentation && mergesOwn(input.actions) && !presentationChecked) {
      // INF-961: the refusal names the way to a current story, so a crewmate
      // never takes its story as lost; a push after publication needs no new
      // one, since the host republishes it (INF-2509).
      const story = ownPresentation.revisions.at(-1);
      const newest = story?.revision;
      const local = this.host.taskDelivery(task.id) === "local-only";
      const hosted = story !== undefined && hostedPresentation(story.destination);
      throw new Error(
        `Use presentation on the merge card so it shows the current ${local ? "committed" : "published"} story, not a second account of the change. ${newest === undefined ? "" : `This task's newest story is revision ${newest}. `}${local ? `After another commit, prepare a new story with ${appTool("prepare_change")}, then show its revision as presentation; local-only work skips ${appTool("open_change")}.` : hosted ? "After a push since the story was published, show the same revision as presentation: the app republishes it at the pushed version. Prepare and publish a new revision only when what the story says changed." : `After a push since the story was published, prepare a new story revision at the pushed version with ${appTool("prepare_change")} and publish it with ${appTool("open_change")}, then show the merge card with the revision ${appTool("prepare_change")} returns as presentation.`}`,
      );
    }
    const before = this.options.tasks.get(task.id);
    const reviewedMerge = before?.delivery?.reviewVerdict === "pass" && mergesOwn(input.actions);
    if (!checkedHead && (input.validationDecision || reviewedMerge)) {
      // INF-994: a validation question is kept at every rigor level, and a
      // merge offered after a passed review reads the version it answers.
      if (!before) throw new Error("The task no longer exists.");
      return this.host.validationHead(before).then(async (head) => {
        const current = this.options.tasks.get(task.id);
        if (!current) throw new Error("The task closed while reading its version.");
        const binding = input.validationDecision;
        if (binding) {
          const requests = validationRequestsOf(binding);
          refuseValidationBinding(
            input,
            binding,
            current.delivery?.liveValidation?.permissions ?? [],
            {
              id: input.id ? crewmateCardId(task.id, input.id) : undefined,
              asks: stackAsks(this.host.cards),
              owns: (other) => other.startsWith(crewmateCardId(task.id, "")),
            },
          );
          let state = current.delivery?.liveValidation;
          for (const request of requests)
            state = checkValidationTransition(
              state,
              {
                kind: "decision",
                request,
                card: input.id ?? "pending",
                action: binding.action,
              },
              {
                head,
                deviceId: current.deviceId ?? null,
                at: this.host.now(),
                decision: { offer: "pending" },
                allowances: keptYeses(
                  this.options.tasks,
                  current,
                  head,
                  this.options.knowledge?.directions,
                ),
              },
            );
        }
        if (reviewedMerge) {
          const state = current.delivery?.liveValidation;
          verifyKeptValidationRunsSync(
            runWithCarried(state, state?.runs.at(-1)),
            crewmateCardPicturesDir(this.options.paths, task.id),
            task.id,
          );
        }
        this.options.tasks.delivery.recordChangeEvidence(task.id, { validationHead: head });
        return this.addCrewmateCard(task, input, head, presentationChecked, drawnShare);
      });
    }
    // The task's holds speak before the card's shape: a card the task
    // cannot take at all is refused for that, not for its headings.
    if (this.host.isPersonalTask(task.id) && settles(input.actions)) {
      throw new Error(
        "Card refused: this task builds in place on the personal workspace - there is no merge, land, or discard. Show what you built on a note with no actions, then report; a card with actions is only for a genuine decision the captain must make.",
      );
    }
    if (this.host.worksInPlace(task.id) && settles(input.actions)) {
      throw new Error(
        "Card refused: this task works in place in the project's folder - there is no merge, land, or discard, and a merge card is never emitted. Report what you did with report; Infinitary closes the task once what it was for is done. A card is only for a question the captain must answer.",
      );
    }
    if (deliverableOf(this.options.tasks.get(task.id)) === "operation" && settles(input.actions))
      throw new Error(
        "Card refused: an operation has no change to merge or discard. Show the verified effect on a note, then report its evidence for a finished close.",
      );
    // An answer task ships nothing (Task B), so it has no merge card
    // either: the card carrying the answer IS the deliverable, and the task
    // closes when the captain resolves it.
    if (this.isAnswerTask(task.id) && settles(input.actions)) {
      throw new Error(
        "Card refused: this task's deliverable is an answer, not a change - it commits nothing, pushes nothing, and opens no pull request, so there is nothing to merge or discard. Show the answer on this card without a merge or discard action; the captain's choice on it, or your finished report after they close it, is what closes the task.",
      );
    }
    // A merge card names one pull request (INF-2490, INF-2744): its line
    // says what follows its click. A task may have a merge card up for each
    // of its pull requests at once.
    if ((input.actions ?? []).filter((action) => mergeEffectOf(action)).length > 1)
      throw new Error(
        "Card refused: a merge card offers one merge. Put each pull request's merge on its own merge card.",
      );
    const record = this.options.tasks.get(task.id);
    if (mergesOwn(input.actions) && input.requiredActions === undefined)
      throw new CardRefusedError(
        "Card refused: declare required_actions, including [] when none. Name every action the captain must take after merging.",
        "shape",
        "required_actions is missing",
      );
    const stepsAtMerge =
      mergeOf(input.actions) !== undefined || input.riskDeclaration !== undefined;
    const unsaidSteps = checkPlanDeclaration(
      this.options,
      task.id,
      this.isAnswerTask(task.id),
      input,
      this.host,
      stepsAtMerge,
      !this.takesChange(task.id, STEP_MOMENT),
    );
    checkStepsNow(input.requiredActions ?? [], input.stepsNow ?? [], {
      merges: stepsAtMerge,
      parts: input.planParts ?? [],
    });
    // A merge the blocks rule would refuse on the click is refused here
    // instead: only Firstmate can clear the wait, so the card would be a
    // button that cannot work. (Open children stay a click-time decision:
    // the captain can override that one.)
    if (mergeOf(input.actions)?.after === "close") {
      const waiting = this.options.tasks.graph.blockerRefusal(task.id);
      if (waiting) {
        throw new Error(
          `Card refused: this task still waits on open work, so the merge would be refused. ${waiting.text} Report that wait with report instead; the first mate clears the wait and tells you when to emit the merge card. ${softHoldWords("waits", "crewmate")}`,
        );
      }
    }
    // A card that asks to send a kept write asks for exactly one, and
    // nothing else that sends (FI3-1571 piece 4); the ask must be this
    // task's and never sent.
    const writes = (input.actions ?? []).flatMap((action) => requestWriteEffectOf(action) ?? []);
    if (writes.length > 0) {
      if (writes.length > 1 || settles(input.actions)) {
        throw new Error(
          "Card refused: a card that asks to send a write asks for exactly one, and carries no merge or discard.",
        );
      }
      const ask = this.writeAskOf(task.id, writes[0]?.ask ?? "");
      if (ask?.kind === "integration")
        throw new Error(
          "The app already presents integration approval cards. Wait for its answer; do not emit another card.",
        );
      if (ask?.card !== undefined)
        throw new Error(
          `Card refused: the app already shows ask ${ask.id} on its own approval card. Wait for its write-answered; do not emit another card.`,
        );
      if (!ask) {
        throw new Error(
          `Card refused: ask ${writes[0]?.ask} is not on this task. Name the id ${appTool("github_write")} or an integration's call answered with.`,
        );
      }
      if (ask.sentAt !== undefined) {
        throw new Error(
          `Card refused: ask ${ask.id} was already sent once and is ${NEVER_SENT_AGAIN}. Make a new write with ${appTool("github_write")}, or call the integration again, to ask again. ${fixedHoldWords("sent-once")}`,
        );
      }
    }
    if (input.standing)
      standingRefusal(
        input,
        writes[0] ? this.writeAskOf(task.id, writes[0].ask) : undefined,
        this.options.tasks.get(task.id),
      );
    // The merge card's BUTTONS are the host's (contract v3.6, captain
    // lock 3; audit 4.4b row 2): a crewmate declares the merge and the host
    // attaches the pair the task's posture calls for, so no agent learns
    // merge-pr from land and no prompt asks one to transcribe a label it
    // cannot see. Done before the lint, so the lint reads the card the
    // captain will actually get. So is the browser button: the crewmate
    // names its label and the host names the browser it opens.
    const {
      browserButton,
      browserHandoff,
      browserPage,
      attachment: _undeclared,
      risk: _undeclaredRisk,
      riskDeclaration,
      sinceSeen: sinceSeenGiven,
      ...declared
    } = input;
    const browserDisabled = this.options.browserDisabled?.(task.id) === true;
    if (browserDisabled && declared.actions) {
      declared.actions = withoutBrowserActions(declared.actions);
    }
    const sinceSeen = sinceSeenGiven?.trim() || undefined;
    const handoff = browserDisabled
      ? undefined
      : this.browser.browserHandoffOf(declared.actions ?? [], browserHandoff);
    // A browser button with a page opens that page from the project
    // (docs/task-browser.md, "A page from the project"); without one it is
    // the door to the browser the task holds now.
    const attachment = browserDisabled
      ? undefined
      : browserPage !== undefined
        ? this.browser.pageAttachment(task.id, browserButton, browserPage, handoff !== undefined)
        : this.browser.browserAttachment(task.id, browserButton, handoff !== undefined);
    const finished = this.withCompletionActions(task.id, {
      ...declared,
      ...(attachment ? { attachment } : {}),
    });
    // The shape lint runs at the crewmate boundary too (WI-11), whichever
    // backend's tool emitted the card; a refusal is the tool's error text.
    const refusal = lintCrewmateCard(finished, {
      rigor: this.options.tasks.policiesOf(this.options.tasks.get(task.id))?.rigor.value,
      tieredStory:
        presentationChecked !== undefined &&
        ownPresentation?.revisions.find((story) => story.revision === presentationChecked.revision)
          ?.version === 2,
    });
    if (refusal) throw new CardRefusedError(`Card refused: ${refusal}`, "shape", refusal);
    // The crewmate says the saved sign-in its browser was given did not
    // sign the page in: that save keeps the mark before anything is offered
    // (docs/task-browser.md, "Signed-in sites").
    const unmarked =
      handoff?.savedFailed && !this.options.browsers?.markSavedSignInFailed?.(task.id, handoff.site)
        ? ` Your browser uses no saved sign-in for ${handoff.site}, so saved_failed marked nothing.`
        : "";
    // A saved sign-in is offered after the lint: the crewmate never learns
    // which sites are saved, so it is never counted for an action it could
    // not declare.
    const shown = handoff
      ? {
          ...finished,
          actions: this.browser.withSavedSignIn(task.id, handoff.site, finished.actions),
        }
      : finished;
    // What the click sends, drawn by the host from its own record after the
    // lint (FI3-1571): the author words why, never the call itself.
    const strip =
      (drawnShare ?? this.requestStrip(task.id, shown.actions) ?? "") +
      (input.validationDecision
        ? validationRequestStrip(
            validationPermissionsOf(
              this.options.tasks.get(task.id),
              validationRequestsOf(input.validationDecision),
            ),
            shown.actions.find((action) => action.id === input.validationDecision?.action)?.label ??
              input.validationDecision.action,
            this.leftOut(task.id, input.validationDecision),
          )
        : "") +
      (input.standing ? standingStrip(input.standing.covers) : "") +
      (input.allows ? yesStrip(shown.actions, input.allows, stopped, input.body) : "");
    // What changed since the captain's last merge card (INF-3715): the app
    // hands the crewmate the facts in the answer, and draws its label naming
    // the captain's last act there, with the crewmate's own summary under
    // it, first, above the story, only while a merge card the captain saw
    // at another version or story stands behind this one (INF-5035).
    const ownMerge = mergesOwn(shown.actions);
    const offered = {
      head: presentationChecked?.head ?? record?.delivery?.headSha,
      revision: presentationChecked?.revision,
      change: record ? currentChange(record.delivery, record.branch).number : undefined,
    };
    const seen = ownMerge ? seenBefore(record?.delivery, offered) : undefined;
    const summary = seen ? sinceSeenSection(sinceSeen, seen) : "";
    const merges = mergeOf(shown.actions) !== undefined || riskDeclaration !== undefined;
    const body = planCardBody(
      this.options,
      task.id,
      { ...input, body: shown.body },
      merges,
      this.isAnswerTask(task.id),
    );
    const card =
      strip || summary || body !== shown.body
        ? { ...shown, body: `${summary}${body}${strip}` }
        : shown;
    // The merge card of a task that merges on its own is the app's own
    // merge (INF-2744): the app approves it as it goes up (`mergeFromCard`).
    // Its crewmate's asks-first declaration, or a hold, leaves it to the
    // captain's click instead.
    const declaredMerge = mergeOf(card.actions);
    let decision: MergeReceipt | undefined;
    // A request for the captain's help pauses the browser before the card
    // goes up (docs/task-browser.md, "Asking for help").
    // A revision of the request the captain holds the browser for redraws
    // where it docks beside the page; it pauses nothing again.
    const revisesHeld = handoff !== undefined && this.browser.holdsRequest(task.id, input.id);
    const paused =
      handoff && !revisesHeld ? this.browser.pauseForCaptain(task.id, handoff) : undefined;
    const publish = (checked: boolean, risk?: RiskAssessment) => {
      // What the card did with its steps, told to its author (`stepsAnswerWords`).
      let stepsWords = "";
      // The task may have closed while its completion checks were read.
      // A late tool result must not recreate choices retirement removed.
      const current = this.options.tasks.get(task.id);
      if (!current || TaskService.isClosed(current)) {
        throw new Error("Card refused: this task has closed.");
      }
      if (presentationChecked) {
        const ready = readyPresentation(current.delivery?.presentation);
        if (
          ready?.revision !== presentationChecked.revision ||
          ready.head !== presentationChecked.head ||
          (opensPullRequest(this.host.taskDelivery(task.id)) &&
            current.delivery?.headSha !== presentationChecked.head)
        )
          throw new Error(
            "The story or the checked code changed before the merge card could be shown. Publish the current story first.",
          );
      }
      // The model rides beside the meta line as its own chip (the
      // captain's 1C, 2026-09-28), and where the task runs as its own
      // words, never inside it.
      const appMerges =
        !!declaredMerge &&
        this.merges.appMergesFromCard(
          task.id,
          declaredMerge,
          // A start-set task merges on its setting, never on a grant of the answer's.
          decision?.choice.startsWith("merge:") && !decision.start ? decision.row : undefined,
        );
      // An unsure answer tells the captain nothing they can act on, so the
      // card says nothing about it; Activity still records it.
      const reason =
        !appMerges &&
        decision &&
        (decision.start
          ? decision.start.hold !== undefined
          : !decision.choice.startsWith("merge:") && decision.choice !== "unsure")
          ? mergeAnswerWords(decision)
          : undefined;
      // The card is itself the asking, so what the change is comes first and
      // why it asks last, muted.
      const withReason = reason
        ? {
            ...card,
            body: `${card.body}${saidMark(reason, "p", 'class="inf-muted" style="margin-top: var(--space-4)"')}`,
          }
        : card;
      const id = this.host.cards.emitCrewmateCard(
        task.id,
        withReviewAdvice(
          this.options.tasks,
          task.id,
          input.id ? crewmateCardId(task.id, input.id) : undefined,
          input,
          withPlanCritique(
            this.options.tasks,
            task.id,
            input,
            risk ? { ...withReason, risk } : withReason,
          ),
        ),
        task.title,
        task.session?.modelLabel() ?? task.session?.modelRef()?.id ?? "Unknown model",
        this.host.cardPlace(task.id),
        this.takesChange(task.id, CARD_ASKS_AGAIN),
      );
      keepPlanShown(this.options.tasks, task.id, id, input);
      keepFindingShown(this.options.tasks, this.host.cards, task.id, id, input);
      // An older computer's steps were taken with no moment, so the first mate hears which.
      if (unsaidSteps.length)
        this.host.notifyOp(
          stepsMomentUnsaidWake(
            this.options.tasks.get(task.id) ?? { id: task.id, key: task.id, title: task.title },
            id,
            unsaidSteps,
          ),
          "agent",
          task.id,
        );
      // INF-3170 piece 2: the card's marked yes, bound to the offer it was
      // shown on; a revision without one offers none.
      const allowsOffer = input.allows ? this.host.cards.get(id)?.offerId : undefined;
      this.options.tasks.delivery.offerAllowance(
        task.id,
        id,
        allowanceOfferOf(input.allows, allowsOffer),
      );
      if (input.validationDecision) {
        const offered = this.host.cards.get(id);
        if (!offered?.offerId) throw new Error("The validation decision has no kept offer.");
        for (const request of validationRequestsOf(input.validationDecision))
          this.options.tasks.delivery.recordLiveValidation(
            task.id,
            {
              kind: "decision",
              request,
              card: id,
              action: input.validationDecision.action,
            },
            {
              head: current.delivery?.validationHead ?? "",
              allowances: keptYeses(
                this.options.tasks,
                this.options.tasks.get(task.id) ?? current,
                current.delivery?.validationHead,
                this.options.knowledge?.directions,
              ),
              decision: {
                offer: offered.offerId,
                ...(offered.lifecycleId ? { lifecycle: offered.lifecycleId } : {}),
              },
            },
          );
      }
      if (this.contributing(task.id) && presentationChecked && input.actions.length === 0)
        this.merges.recordCompletionOffer(task.id, id, checked, presentationChecked, false, true);
      if (declaredMerge) {
        this.options.tasks.delivery.clearCardRefusal(task.id);
        if (!declaredMerge.review)
          this.merges.recordCompletionOffer(
            task.id,
            id,
            checked,
            presentationChecked,
            declaredMerge.after === "continue",
          );
        // A new card for the same pull request asks again; one for another
        // pull request stands beside its approval (INF-2744, INF-2746).
        else this.host.settling.approvals.askAgain(task.id, declaredMerge.review);
        const offered = this.host.cards.get(id);
        if (card.requiredActions !== undefined && offered?.offerId)
          this.options.tasks.delivery.declareRequiredActions(task.id, {
            cardId: id,
            offerId: offered.offerId,
            head:
              (declaredMerge.review
                ? this.mergeReviewOf(task.id, declaredMerge.review)?.headSha
                : undefined) ??
              presentationChecked?.head ??
              current.delivery?.headSha,
            actions: card.requiredActions,
          });
        // The task keeps the risk of its newest merge card; one without any
        // leaves none standing.
        if (risk || current.delivery?.risk)
          this.options.tasks.delivery.recordChangeEvidence(task.id, { risk });
        // The app took the merge: the card loses its buttons, since the
        // merge is not the captain's to click, and opens with the line that
        // says so in the app's words from the setting (INF-1219); the merge
        // rewrites that line on the same card (`SettleService`). When the
        // app could not take it, the card keeps the captain's buttons, so
        // the merge is never left with no one.
        const shownCard = this.host.cards.get(id);
        const grant =
          decision?.choice.startsWith("merge:") && decision.direction && !decision.start
            ? { ...decision.direction, cardId: id, head: decision.head, row: decision.row }
            : undefined;
        if (
          appMerges &&
          shownCard &&
          this.merges.mergeFromCard(task.id, id, declaredMerge, grant, decision?.head)
        ) {
          this.merges.showMerging(task.id, shownCard, grant);
        }
        if (!appMerges) this.merges.mergeOnceHeard(task.id, declaredMerge);
      } else
        stepsWords = stepsAnswerWords(
          card.requiredActions ?? [],
          keepPlanSteps(this.options.tasks, task.id, this.host.cards.get(id), {
            ...input,
            ...card,
          }).map((row) => ({ row, shown: this.host.cards.presentRequiredAction(row.id) })),
          { merges, answer: this.isAnswerTask(task.id) },
        );
      const since =
        ownMerge || sinceSeen
          ? sinceSeenNotice({
              seen,
              head: offered.head,
              revision: offered.revision,
              lines: current.delivery?.changeLines,
              summary: sinceSeen !== undefined,
            })
          : "";
      const leftOut = input.validationDecision
        ? leftOutNotice(this.leftOut(task.id, input.validationDecision))
        : "";
      return `${id}${revisionNotice(this.host.cards.revisionChanges(id))}${since}${leftOut}${stepsWords}`;
    };
    const gate = pendingCiGate(this.checksDeps, task.id, card.id, mergeOf(card.actions));
    const advisory =
      card.actions?.length &&
      !declaredMerge &&
      !settles(card.actions) &&
      !card.actions.some((action) => requestWriteEffectOf(action)) &&
      currentCheckStatus(record?.delivery) === "green" &&
      record?.delivery &&
      (record.delivery.changeLabel || record.delivery.prNumber !== undefined)
        ? ` No button on this card can merge ${record.delivery.changeLabel ?? `#${record.delivery.prNumber}`}. If the rest needs that merged first, list it in the story's afterMerge and emit the merge card.`
        : "";
    const pausedWords = revisesHeld
      ? " The captain has control of your browser and reads this card beside its page. Return control wakes you once."
      : handoff
        ? ` Your browser is paused for the captain: your browser commands refuse until the captain takes control and returns it, which wakes you once. End your turn when nothing else needs doing; ${appTool("report")} with waiting_on_captain naming this card.`
        : "";
    const placeWords = captainPlaceWords(this.options.captainPlaces?.latest(), this.host.now());
    const startLine = this.browser.startReminder(task.id, attachment);
    const answer = (text: string) =>
      `${text}${advisory}${unmarked}${pausedWords}${placeWords}${startLine}`;
    // A revision that went up while the checks run says what still holds
    // the merge, and what to do once they pass.
    const decideThenPublish = (
      checked: boolean,
      risk?: RiskAssessment,
    ): string | Promise<string> => {
      const owner = this.host.mergeDirections;
      const current = this.options.tasks.get(task.id);
      if (
        !current ||
        !declaredMerge ||
        !owner ||
        !owner.decides(current) ||
        declaredMerge.asksFirst ||
        (!declaredMerge.review && mergeHandoff(current.delivery)) ||
        mergeHold(current.delivery) ||
        (declaredMerge.review && this.mergeReviewOf(task.id, declaredMerge.review)?.skips)
      )
        return publish(checked, risk);
      return owner
        .offer(current, declaredMerge.review, card, riskDeclaration)
        .catch((cause: unknown) => {
          if (cause instanceof SupersededMergeOffer) throw cause;
          return undefined;
        })
        .then((receipt) => {
          decision = receipt;
          return publish(checked, risk);
        });
    };
    const gated = (risk?: RiskAssessment) =>
      (gate as Promise<"checked" | "running" | "draft">).then(async (reading) => {
        const shown = await decideThenPublish(true, risk);
        return reading === "running" ? `${shown} ${COMPLETION_REVISED_WHILE_RUNNING}` : shown;
      });
    const show = (risk?: RiskAssessment) => (gate ? gated(risk) : decideThenPublish(false, risk));
    const result = paused
      ? paused.then(() => show())
      : show(riskDeclaration ? { declared: riskDeclaration } : undefined);
    return typeof result === "string" ? answer(result) : result.then(answer);
  }

  /** The cards the app merges from itself once a task merges on its own (`CrewmateCardMerges`). */
  mergeOpenCards(taskId: string): void {
    this.merges.mergeOpenCards(taskId);
  }

  /**
   * The completion card as the host finishes it (contract v3.6, captain lock
   * 3 of 2026-09-19 on the visual-density audit, 4.4b row 2). Until v3.5 the
   * crewmate descriptor spelled out the two buttons - their exact labels by
   * posture, the discard's `danger`, its `confirm` - and every Pi crewmate
   * dutifully transcribed facts the host already held, while the Claude
   * crewmates that never received the text got the label right 4 times in 8.
   * Now a crewmate declares the merge and nothing else: the host reads the
   * posture and writes the pair.
   *
   * `confirm` is deliberately NOT host-set. It means "the body already says
   * this branch has unlanded commits or uncommitted edits", which is a claim
   * about the body, not a fact the host holds. It asks the captain nothing:
   * the `unlanded-work` refusal it passes holds only the first mate's own
   * discard, never a card's press (`taskDrop.ts`). What asks the captain is
   * the `confirmDiscard` mark every discard gets as its card is written
   * (`discardsAsk`).
   *
   * The crewmate declares the merge without a label, as it is told
   * (FI3-249): every action the host keeps as declared needs words of its
   * own, and one without them refuses the card (`labeledActions`).
   */
  /**
   * A merge card of the pull request `review` names (the task's own change
   * when undefined) at a version the captain's standing approval already
   * covers (INF-4018), from either issuer: the approval's own words and
   * what to do instead. Such a card would only end that approval, so it is
   * refused before anything is written. Undefined when no approval covers it.
   */
  private coveredMergeRefusal(
    taskId: string,
    review: string | undefined,
    shown: string | undefined,
  ): string | undefined {
    const record = this.options.tasks.get(taskId);
    const head = review ? this.mergeReviewOf(taskId, review)?.headSha : shown;
    const kept = coveringApproval(record, head, review);
    // A pull request merged outside the app leaves nothing for the approval
    // to merge: its card closes the task out instead.
    if (
      !kept ||
      (!review && (record?.delivery?.ci === "merged" || currentHandoff(record?.delivery)?.draft))
    )
      return undefined;
    const reading = review ? undefined : record?.delivery;
    const failure: CoveredFailure =
      !reading || !head || reading.headSha !== head || currentCheckStatus(reading) !== "red"
        ? "none"
        : failedBatch(reading, head)
          ? "batch"
          : "checks";
    return `Card refused: ${keptApprovalLine(kept)} ${coveredNextStep(kept, failure)}`;
  }

  mergeReviewOf(taskId: string, reviewId: string): MergeReview | undefined {
    return this.options.tasks
      .get(taskId)
      ?.delivery?.mergeReviews?.find((review) => review.id === reviewId);
  }

  /** A write this task's crewmate asked to send, by the id `github_write` answered with. */
  private writeAskOf(taskId: string, askId: string): WriteAsk | undefined {
    return this.options.tasks.get(taskId)?.delivery?.writeAsks?.find((ask) => ask.id === askId);
  }

  /** The share a card's button would publish (docs/listing-share.md, "The card"). */
  private shareAsked(taskId: string, actions: readonly DeclaredCardInput["actions"][number][]) {
    for (const action of actions) {
      const write = requestWriteEffectOf(action);
      const ask = write ? this.writeAskOf(taskId, write.ask) : undefined;
      if (ask && "share" in ask && ask.share) return ask.share;
    }
    return undefined;
  }

  /**
   * The host's strip for a card whose button sends something where the
   * project lives (`./requestStrips.ts`): a kept write, or a merge past the
   * branch rules. Undefined for every other card.
   */
  private requestStrip(taskId: string, actions: readonly EmittedAction[]): string | undefined {
    for (const action of actions) {
      const write = requestWriteEffectOf(action);
      const ask = write ? this.writeAskOf(taskId, write.ask) : undefined;
      if (ask) return writeAskStrip(ask);
      const merge = mergeEffectOf(action);
      const review = merge?.review ? this.mergeReviewOf(taskId, merge.review) : undefined;
      if (review?.skips) {
        return skipRulesStrip(
          review,
          forgePlace({ kind: "github", host: review.host }) ?? "GitHub",
        );
      }
    }
    return undefined;
  }

  /** Whether the task's change joins the person's own batch (docs/forge.md, "Batches of your own"). */
  private inOwnBatch(taskId: string): boolean {
    const record = this.options.tasks.get(taskId);
    return mergesInOwnBatch(
      record,
      record?.repoId ? this.options.repos.get(record.repoId) : undefined,
    );
  }

  private contributing(taskId: string): boolean {
    const record = this.options.tasks.get(taskId);
    return taskContributesUpstream(
      record,
      record?.repoId ? this.options.repos.get(record.repoId) : undefined,
    );
  }

  private withCompletionActions(taskId: string, input: DeclaredCardInput): EmittedCardInput {
    const actions = input.actions ?? [];
    if (actions.some((action) => requestWriteEffectOf(action))) {
      // The host names the send, after where it goes (FI3-1571 piece 4), or
      // Submit feedback for a /feedback report; the crewmate's own Not now
      // stays beside it.
      const labeled = actions.map((action) => {
        const declared = requestWriteEffectOf(action);
        if (!declared) return action;
        // Only the host's own standing yes carries words to keep.
        const { standing: _words, ...effect } = declared;
        const ask = this.writeAskOf(taskId, effect.ask);
        return {
          ...action,
          id: action.id || "send",
          label:
            ask?.kind !== "integration" &&
            ask?.kind !== "web" &&
            ask?.kind !== "build" &&
            (ask?.feedback || ask?.share)
              ? ask.share
                ? shareWords(ask.share.change)
                : submitFeedbackWords()
              : sendWriteWords(ask?.place ?? "GitHub"),
          default: true,
          effect,
        };
      });
      return { ...input, actions: labeledActions([...labeled, ...standingAction(input, labeled)]) };
    }
    const declaredMerge = mergeOf(actions);
    if (!declaredMerge) return { ...input, actions: labeledActions(actions) };
    if (this.contributing(taskId))
      throw new Error(
        "This contribution waits for the project's maintainers. Show its published presentation as a note with no actions; never offer a merge or mark their queue.",
      );
    // Only the merge card's own buttons are the host's (INF-2744): the
    // merge, Discard beside a merge that closes the task and drops its own
    // working copy, Not now beside any other, and Review carefully below
    // Careful. A card still carries the other actions its author declared
    // (cards/tasks/agents P0): a question it wants answered with the merge
    // is its offer to make and comes back to it on the click.
    const declared = labeledActions(
      actions.filter((action) => !mergeEffectOf(action) && !settleEffectOf(action)),
    );
    const review = declaredMerge.review
      ? this.mergeReviewOf(taskId, declaredMerge.review)
      : undefined;
    const reviewed = declaredMerge.review
      ? review
      : this.options.tasks.get(taskId)?.delivery?.checkTarget;
    const merge: EmittedAction = {
      id: "merge",
      label: review?.skips
        ? review.skips.rules.length
          ? skipRulesMergeWords()
          : failedChecksMergeWords()
        : reviewed?.batch
          ? MERGE_WORDS.batch
          : declaredMerge.review
            ? MERGE_WORDS["merge-pr"]
            : mergeWordsFor(this.host.taskDelivery(taskId), this.inOwnBatch(taskId)),
      default: true,
      effect: declaredMerge,
    };
    const closesOwnCopy =
      declaredMerge.after === "close" &&
      !declaredMerge.review &&
      Boolean(this.options.tasks.get(taskId)?.worktreeDir);
    const beside: EmittedAction[] = closesOwnCopy
      ? [
          {
            id: "discard",
            label: "Discard",
            danger: true,
            effect: { kind: "settle", mode: "discard" },
          },
        ]
      : declared.some((action) => action.id === MERGE_NOT_NOW_ID)
        ? []
        : [{ id: MERGE_NOT_NOW_ID, label: MERGE_NOT_NOW_WORDS }];
    // A Quick or Default pull request can be made Careful from its merge
    // card (INF-562): drawn between Discard and Merge, so it takes ⌘2.
    const careful: EmittedAction[] = this.offersCareful(taskId, declaredMerge)
      ? [{ id: "review-carefully", label: REVIEW_CAREFULLY_WORDS, care: "reviewed" }]
      : [];
    return { ...input, actions: [...declared, merge, ...beside, ...careful] };
  }

  /**
   * Whether a task's merge card offers Review carefully: pull-request work
   * the captain merges himself, below Careful. A card declaring asks_first
   * waits for the captain's click even where autonomy is on, so it counts
   * as theirs (INF-11293). Local merges, work that merges on its own and a
   * Careful task get no button.
   */
  private offersCareful(taskId: string, merge: MergeEffect): boolean {
    if (this.host.mergeModeFor(taskId) !== "merge-pr") return false;
    const policies = this.options.tasks.policiesOf(this.options.tasks.get(taskId));
    return reviewCarefullyOffered({
      autonomy: policies?.autonomy.value,
      rigor: policies?.rigor.value,
      asksFirst: Boolean(merge.asksFirst),
    });
  }

  /**
   * Whether a task's own crewmate is still the one that emits its completion
   * card (contract v3.6, captain lock 3; audit 4.4b row 9). True while the
   * work is active on a posture that settles at all and no completion card
   * has been emitted on it yet - which is exactly the window in which a
   * Firstmate merge card would duplicate the one the crewmate is about to
   * write. Once that card exists the window closes: a settle refusal's ways
   * out are then a legitimate Firstmate card on the same task.
   */
  crewmateOwesCompletion(taskId: string): boolean {
    const record = this.options.tasks.get(taskId);
    if (record?.status !== "active" || record.kind !== "work") return false;
    if (record.shape?.kind === "review" || this.host.isPersonalTask(taskId)) return false;
    if (record.shape?.in_place) return false;
    // An answer task emits no completion card at all (Task B): it ships
    // nothing, so nobody owes one.
    if (deliverableOf(record) !== "change") return false;
    return !this.host.cards.hasCompletionCard(taskId);
  }

  /**
   * The card tool refused this task's completion card (FI3-401). The
   * refusal stands on the record until a completion card goes up, and the
   * report wake and `crew_status` carry it, so a report that says the card
   * went up is read beside the fact that it did not. A task that has no
   * completion card - the personal workspace, an answer task - or one
   * already closed records nothing: its refusal already says so.
   */
  recordCardRefusal(task: TaskRuntime, refusal: Omit<CardRefusal, "at">): void {
    const record = this.options.tasks.get(task.id);
    if (!record || TaskService.isClosed(record)) return;
    if (this.host.isPersonalTask(task.id) || deliverableOf(record) !== "change") return;
    if (record.shape?.in_place) return;
    this.options.tasks.delivery.recordCardRefusal(task.id, refusal);
  }

  private isAnswerTask(taskId: string): boolean {
    return deliverableOf(this.options.tasks.get(taskId)) === "answer";
  }
}

/** A contribution refused before it reached the card's writer, in its typed shape. */
function cardRefusedMutation(
  cards: CardService,
  caller: CardCaller,
  cardId: string,
  refusal: string,
): CardMutation {
  const read = cards.cardRead(cardId);
  return {
    effect: "refused",
    cardId,
    ...(read?.title ? { title: read.title } : {}),
    ...(read?.lifecycle ? { lifecycleId: read.lifecycle } : {}),
    ...(read?.revision ? { revision: read.revision } : {}),
    contributor: cards.contributorOf(caller),
    display: "available",
    refusal,
  };
}

/**
 * Where the captain was at their latest input, in emit_card's answer
 * (docs/devices.md, "Where the captain is"), so a card that needs them at
 * a named computer can say which one they are using now; nothing with one
 * computer or before any input.
 */
export function captainPlaceWords(place: CaptainPlace | undefined, now: number): string {
  if (!place) return "";
  const minutes = Math.max(0, Math.round((now - place.at) / 60_000));
  const ago =
    minutes === 0
      ? "less than a minute ago"
      : minutes === 1
        ? "1 minute ago"
        : `${minutes} minutes ago`;
  return ` The captain's latest click or words came from their window on ${place.words}, ${ago}.`;
}

/**
 * Whether a pull request's merge card offers Review carefully, from the
 * task's policies and its card (INF-562, INF-11293): below Careful, and
 * only where the captain's own click merges it - autonomy off, or a card
 * whose merge declares asks_first. Unknown policies offer nothing.
 */
export function reviewCarefullyOffered(facts: {
  autonomy: boolean | undefined;
  rigor: Rigor | undefined;
  asksFirst: boolean;
}): boolean {
  if (facts.autonomy === undefined || facts.rigor === undefined) return false;
  return facts.rigor !== "reviewed" && (!facts.autonomy || facts.asksFirst);
}
