import type { AttachmentRef } from "@shared/attachments";
import { type CutOff, isAuthFailureMessage } from "@shared/authFailure";
import type { ReplyRefused } from "@shared/customReplyRules";
import type { TurnFailureReason } from "@shared/diagnostics";
import { said, saidLine } from "@shared/i18n/said";
import { commandWaitedOn, isRunawayProviderError } from "@shared/plainProblem";
import type { CaptainInputPlace } from "../devices/captainPlaces";
import type { TurnOrigin } from "./askCapture";
import type { InterruptedRun } from "./firstmateInterrupt";
import type { ReplyFacts } from "./replyLine";
import type { TagSuggestionFacts } from "./tagSuggestionNote";
import type { HeldRead } from "./turnSources";

/**
 * The running turn, field by field: what it read, did and met. One record
 * for the agent and the owners its tools and context reach; `runTurn`
 * clears what each turn starts afresh, and the wake that begins a turn
 * stamps its origin first.
 */
export type FirstmateTurn = {
  /**
   * Set when the current turn ends in a provider error (Pi resolves such
   * turns instead of rejecting), so runTurn's ack-after-handling releases
   * the inbox batch for retry instead of deleting it.
   */
  failed: boolean;
  contextOverflow: boolean;
  /** The app itself refused the custom connection's reply, or the conversation holding one, by this rule. */
  replyRefused?: ReplyRefused;
  /** The running turn's failure text, for the ask it files. */
  error?: string;
  /** The coarse kind of this turn's first failure, for Diagnostics; never its text. */
  failureKind?: TurnFailureReason;
  /** The closing assistant text of the running turn: its reply line, a card-thread answer, a fallback question's answer. */
  closingText?: string;
  delivered: boolean;
  replyFacts: ReplyFacts;
  /** Exact inputs waiting for the backend's read witness, in send order. */
  pendingReads: { sha: string; asks: string[]; inboxIds: number[] }[];
  read: Set<string>;
  /**
   * Every inbox row the running turn has read other than a message of the
   * captain's, in reading order: the sources an action may name for its
   * authority (`./turnSources`), beside the messages in `read`.
   */
  sourcesRead: HeldRead[];
  /**
   * The captain's card choices the running turn read in its context's
   * `captain_resolutions`, such as a choice on a crewmate's card, which wakes
   * that crewmate and never the first mate: an action may name one as the
   * origin of work answering it, and none is ever the default (INF-14715).
   */
  toldChoices: TurnOrigin[];
  /**
   * The Firstmate card this captain turn is about (phase 2). Set only for
   * an idle runTurn so closing prose can land in that card's thread.
   */
  aboutCardId?: string;
  /** The tools the running turn called, for the digest. */
  tools: string[];
  cutOff?: CutOff;
  /**
   * The turn was refused, in the words the stuck count compares
   * (`turnRefusalWords`), how many in a row that makes and how many stop the
   * lane (`refusalsToStop`). `ofConversation`: the model's typed refusal, or
   * the app's own of the conversation, which says nothing of its account.
   */
  refusal?: { words: string; inARow: number; stopsAt: number; ofConversation: boolean };
  /** That cut-off paused the seat: the ladder's card speaks for it. */
  pausing: boolean;
  /** The captain's live words the running turn carries on no inbox row. */
  liveCaptain?: AcceptedSteer;
  /** The captain interrupted the turn, and what it was doing then: it takes in and runs nothing more. */
  interrupted?: InterruptedRun;
};

/** What each turn starts afresh: its card and live words were stamped before it. */
export function beginTurn(turn: FirstmateTurn): void {
  Object.assign(turn, {
    failed: false,
    contextOverflow: false,
    replyRefused: undefined,
    error: undefined,
    failureKind: undefined,
    closingText: undefined,
    delivered: false,
    replyFacts: {},
    pendingReads: [],
    sourcesRead: [],
    toldChoices: [],
    tools: [],
    cutOff: undefined,
    refusal: undefined,
    pausing: false,
    interrupted: undefined,
  } satisfies Partial<FirstmateTurn>);
  turn.read.clear();
}

/** What a command that outlives its turn keeps of it: the turn, and the captain's messages it held. */
export type LateTurn = { turn: FirstmateTurn; messages: readonly string[] };

/** The turn as it stands, for a command that outlives it: nothing written here reaches a later turn. */
export function keptTurn(turn: FirstmateTurn, messages: readonly string[]): LateTurn {
  return {
    messages,
    turn: {
      ...turn,
      read: new Set(turn.read),
      sourcesRead: [...turn.sourcesRead],
      toldChoices: [...turn.toldChoices],
      pendingReads: [],
      tools: [],
      replyFacts: {},
    },
  };
}

/** The captain's messages accepted as steers that the session has not marked read, each once. */
export function unreadSteerAsks(
  steers: readonly { askId?: string }[],
  read: ReadonlySet<string>,
): string[] {
  const unread = steers.flatMap(({ askId }) => (askId && !read.has(askId) ? [askId] : []));
  return [...new Set(unread)];
}

/** One conclusion for every owner settling a running turn. */
export type TurnEnd =
  | { kind: "clean"; failure?: never }
  | {
      kind: "broke" | "failed";
      failure: {
        reason: TurnFailureReason;
        error: string | undefined;
        cutOff: CutOff | undefined;
        /** Absent when something else explains the failure, such as a cut-off or a full conversation. */
        refusal: FirstmateTurn["refusal"];
        replyRefused: ReplyRefused | undefined;
        pausing: boolean;
        recoverContext: boolean;
      };
    };

/**
 * Whether the turn failed on its conversation, which every later turn in it
 * would fail on too: it is over the model's context limit, or a custom
 * connection's rules refuse something it holds. Only a fresh conversation
 * can carry the messages on.
 */
export function conversationSpent(
  turn: Pick<FirstmateTurn, "contextOverflow" | "replyRefused">,
): boolean {
  return turn.contextOverflow || turn.replyRefused?.conversation === true;
}

/** Why a fresh conversation takes over a spent one: what the first mate is told, and the feed's line for a refused one. */
export function spentConversationWords(refused: ReplyRefused | undefined) {
  // i18n-exempt: served to the first mate model, not shown to a person
  if (!refused) return { told: "The previous conversation reached the model's context limit." };
  return {
    // i18n-exempt: served to the first mate model, not shown to a person
    told: `The previous conversation held something its custom connection's rules refuse (${refused.rule}), so no more could be sent in it.`,
    line: saidLine(said("feedFirstMateConversationUnsendable")),
  };
}

export function endedTurn(
  turn: FirstmateTurn,
  threw: boolean,
  recoveryAttempted: boolean,
): TurnEnd {
  if (!threw && !turn.failed) return { kind: "clean" };
  const recoverContext = conversationSpent(turn) && !recoveryAttempted && !threw;
  return {
    kind: threw ? "broke" : "failed",
    failure: {
      reason: turn.failureKind ?? turnFailureReason(turn.error, turn.failed),
      error: turn.error,
      cutOff: turn.cutOff,
      refusal:
        threw || turn.cutOff || turn.contextOverflow || recoverContext ? undefined : turn.refusal,
      replyRefused: threw ? undefined : turn.replyRefused,
      pausing: turn.cutOff !== undefined && turn.pausing,
      recoverContext,
    },
  };
}

/**
 * The coarse kind of a failed turn, for Diagnostics: a refused sign-in,
 * the provider's time limit, a provider-failed turn, or anything else that
 * threw. Only the kind leaves; the message never does.
 */
export function turnFailureReason(
  error: string | undefined,
  providerFailed: boolean,
): TurnFailureReason {
  // Classified from the raw message: the model-labelled one moves a status
  // code out of the position the auth classifier reads.
  const message = error ?? "";
  if (isAuthFailureMessage(message) || message.includes("No signed-in model")) return "sign_in";
  if (isRunawayProviderError(message) || commandWaitedOn(message) !== undefined)
    return "time_limit";
  return providerFailed ? "provider" : "error";
}

export type AcceptedSteer = {
  words: string;
  attachments?: AttachmentRef[];
  aboutCardId?: string;
  askId?: string;
  /** The Suggest tags press these words came from; its note rides every copy of them. */
  tagSuggestion?: TagSuggestionFacts;
  /** Where the captain wrote from, kept for parked turns and retries. */
  place?: CaptainInputPlace;
};
