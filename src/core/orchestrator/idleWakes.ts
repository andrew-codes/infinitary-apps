/**
 * The idle ladder's wakes: a crewmate left idle with nothing running, one
 * stalled after its nudge, an ask the first mate has not acted on, a task
 * held for the captain with no card up, finished work still open an hour
 * on, and the retired round caps an
 * older build queued, whose saved rows still read.
 *
 * The wake envelope, `renderWake` and `WAKE_WORDS`, the map of every
 * kind's words, are in `wakes.ts`.
 */

import { formatDurationShort } from "@shared/quotaSignals";
import type { WorkWait } from "@shared/recovery";
import type { CrewStop } from "@shared/tasks";
import { appTool, seatTool } from "../axi/appToolWords";
import { mergeWaitWords } from "../batches/lineBehind";
import { CAPTAIN_WAIT_WORDS } from "../prompts/captainWait";
import { type UnstartedReview, unstartedReviewWords } from "./carefulReview";
import { type HeldMergeFact, heldMergeWords } from "./heldMergeWake";
import { type HoldRefusal, type HoldWay, renderHold } from "./holds";
import type { KeptMergeStop } from "./keptMergeStop";
import {
  builtOnText,
  type ReviewVerdictFacts,
  renderReviewVerdict,
  type WakeBuiltOn,
} from "./reportWakes";
import type { WaitingMessage } from "./waitingWords";
import { waitingWords } from "./waitingWords";
import type { KindWords, TypedWake, WakeTask } from "./wakes";

export type IdleFacts =
  | {
      /** The idle ladder's first rung, to the crewmate. */
      kind: "idle-nudge";
      /** The captain wrote last under one of its cards. */
      thread: boolean;
      /** The cards whose captain reply waits on the crewmate, when `thread` (INF-990 friction 4). */
      waiting?: WakeNote[];
      /** The newest note up on the task, when one is (FI3-438). */
      note?: WakeNote;
      /** The Firstmate declared the task an internal step (`shape.internal_step`, FI3-801). */
      step?: true;
      /** The task's deliverable is an answer the captain asked for (INF-1732). */
      answer?: true;
      /** A card in `waiting` offers a merge of the task's own change (INF-8206). */
      merge?: true;
      /** Where the task's kept merge stopped, when the nudge is not about a thread (`keptMergeStop`, INF-12323). */
      stop?: KeptMergeStop;
    }
  | {
      /** Rung 2 (and its repeat): an idle crewmate nobody is moving. */
      kind: "idle-stall";
      heldMerge?: HeldMergeFact;
      task: WakeTask;
      /** The live crewmate's name; absent when no runtime holds the task. */
      crewmate?: string;
      /** The task's key (or id), naming the crewmate when no runtime does. */
      key: string;
      idleMs: number;
      /** The captain wrote under its card and nothing queued will answer him. */
      thread: boolean;
      /** The cards whose captain reply waits on the crewmate, when `thread` (INF-990 friction 4). */
      waiting?: WakeNote[];
      /** This episode's nudge actually went out. */
      nudged: boolean;
      /** The work wait with an end its newest report declared, which is why no nudge went (INF-2600). */
      wait?: WorkWait;
      /** 1 for the first wake, 2 for its repeat, and on for each repeat of a wait the first mate owns. */
      wakes: number;
      /** The wait is the first mate's own (`WaitOwners`), so no card of the host's follows it. */
      yours?: true;
      /** The task's newest report or failure, already capped for a wake. */
      last?: { kind: "report" | "failed"; excerpt: string };
      /** The newest note up on the task, when one is: never "no card up" beside it (FI3-438). */
      note?: WakeNote;
      /** Its review whose start was refused, which only the first mate's start moves. */
      unstartedReview?: UnstartedReview;
    }
  | {
      /**
       * The idle ladder's reminder (FI3-714): a crewmate asked the Firstmate
       * to act (`needs_firstmate`), or declared its work finished with no
       * card of its own up (INF-1428), and it has not acted on the task since.
       */
      kind: "idle-asked";
      heldMerge?: HeldMergeFact;
      task: WakeTask;
      /** The live crewmate's name; absent when no runtime holds the task. */
      crewmate?: string;
      /** The task's key (or id), naming the crewmate when no runtime does. */
      key: string;
      /** What it asked the Firstmate to do, in its own words; absent when `finished`. */
      request?: string;
      /** It declared its work finished with no card of its own up: its close is asked. */
      finished?: boolean;
      askedMs: number;
      /** 1 when the captain read its finished crewmate's card; 2 for the first reminder, 3 for the last: the report's own wake was the first. */
      wakes: number;
      /** The work built on the task, open or closed, when there is any (INF-976). */
      builtOn?: WakeBuiltOn[];
      /** The task's newest report, already capped for a wake. */
      last?: { kind: "report" | "failed"; excerpt: string };
    }
  | {
      /**
       * Work its crewmate declared finished is still open an hour on, with
       * no card of the task up and no reminder about it left to come
       * (INF-4072, finding 4): told once per finish.
       */
      kind: "finished-open";
      task: WakeTask;
      /** The task's key, or its id when it has none. */
      key: string;
      finishedMs: number;
      /** The messages still waiting for its crewmate, which hold the first mate's close. */
      waiting: WaitingMessage[];
    }
  | {
      /**
       * The host's news reached a started task in the backlog, where it waits
       * on its lane until a Start (INF-3143, direction A): told once per stay
       * there, so a parked blocker that changes is not missed.
       */
      kind: "backlog-news";
      task: WakeTask;
      waitedMs: number;
      /** The news as its lane holds it, already capped for a wake. */
      news: string;
      /** The stop its crew declared, which holds it there (#357). */
      stop?: CrewStop;
    }
  | {
      /**
       * A part of begun work with no next move (INF-3846 piece 2): it waits
       * for a start nobody gave, no card of it asks the captain anything,
       * and no stop from the captain is recorded on it. Told once per stay
       * in that state and again each time a wake goes unanswered; with no
       * owner, the captain gets one card after two (INF-15889's plan, part
       * owner-first), and a wait the first mate owns never becomes a card.
       */
      kind: "next-move";
      task: WakeTask;
      key: string;
      /**
       * How it waits: open on request, started and back in the backlog, or
       * a crewmate's filing on request that nobody judged (#690's plan,
       * part 2), told once and never carded.
       */
      stands: "on-request" | "backlog" | "filing";
      /**
       * Why it is read: why it counts as begun work, and the task that makes
       * it so when another does, or, for a filing, the task it was filed from.
       */
      begun: NextMoveBegun;
      standingMs: number;
      /** The stop its crew declared, when that is what moved it to the backlog (#357). */
      stop?: CrewStop;
      /**
       * Started work in the backlog whose stay began when the last work it
       * waited on closed done: that work, the reason a start may cite.
       */
      cleared?: NamedTask;
      /** Work it waited on that closed without finishing, so that wait never ends. */
      dropped?: NamedTask[];
      /** Which unanswered wake about this stay this is, from 1; absent on a wake an older build saved. */
      wake?: number;
      /** How long a wake goes unanswered before the next, in milliseconds. */
      repeatMs?: number;
      /** Why the first mate owns its wait, when it does (`WaitOwners`): it only ever wakes the first mate. */
      firstmate?: "assigned" | "stop" | "go";
      /** Its crew stop said someone outside the captain and crew ends the wait: told once a stay, never a card. */
      outside?: true;
    }
  | {
      /**
       * Rung 2 (and its repeat) on a task a captain gate holds with no card up.
       * `ci-cap` and `review-cap` are on rows an older build queued for a
       * round cap; they read as a retired count hold.
       */
      kind: "idle-owed";
      held: "ci-cap" | "review-cap" | "captain-gate";
      task: WakeTask;
      /** What holds it: the gate's reason. */
      reason?: string;
      idleMs: number;
      wakes: number;
    }
  | {
      /** A retired CI round cap, only on a row an older build queued. */
      kind: "ci-cap";
      task: WakeTask;
      rounds: number;
      cap: number;
      head: string;
    }
  | {
      /**
       * A retired review round cap, only on a row an older build queued: it
       * rode the findings wake that reached it.
       */
      kind: "review-cap";
      /** Missing on queued legacy wakes means captain. */
      owner?: "firstmate" | "captain";
      task: WakeTask;
      rounds: number;
      cap: number;
      findings?: ReviewVerdictFacts;
      /**
       * A row the previous build queued (#348) carried the findings wake as
       * its own prose; such a row still words it.
       */
      report?: string;
    };

/** The plain, step and answer nudges' one opening; a stopped kept merge's nudge is it followed by the stop's words, with no ask to finish. */
// i18n-exempt: served to the crewmate, never shown to a person
const IDLE_OPENING = "You stopped with nothing running and nothing up for the captain to decide.";

export const IDLE_NUDGE_TEXT = `${IDLE_OPENING} Either finish with your report and merge card, as your instructions say, or say what blocks you.`;

/** How the nudge naming a note up on the task begins (`idleNoteNudgeText`). */
// i18n-exempt: served to the crewmate, never shown to a person
const IDLE_NOTE_OPENING = "You stopped with nothing running, and the note ";

/** How the nudge naming the captain's unanswered words under a card begins (`idleThreadNudgeText`). */
// i18n-exempt: served to the crewmate, never shown to a person
const IDLE_THREAD_OPENING = "The captain wrote under your ";

/**
 * Whether a crewmate's served words are the ladder's nudge, in any of its
 * forms (`IDLE_WORDS["idle-nudge"]`): the replay plays a nudge its
 * recording never saw as a silent turn.
 */
export function isIdleNudge(text: string): boolean {
  return [IDLE_OPENING, IDLE_NOTE_OPENING, IDLE_THREAD_OPENING].some((opening) =>
    text.startsWith(opening),
  );
}

/**
 * What a declared internal step is told it is (FI3-801): its brief makes
 * its report the answer the next step builds on and takes no completion
 * card, so the nudge never asks it for one.
 */
const STEP_ANSWER_WORDS =
  "This task is a step whose answer the next step builds on: your report is that answer, and it takes no merge card - a card is only for something the captain must decide or see before the next step can start.";

const STEP_FINISH_WORDS =
  "report the whole answer, if your report does not carry it yet, or say what blocks you. If it already does, nothing is left for you: say so in one line, and the first mate decides the next step.";

/** The nudge to a task the Firstmate declared an internal step (`shape.internal_step`). */
export const IDLE_STEP_NUDGE_TEXT = `${IDLE_OPENING} ${STEP_ANSWER_WORDS} Either ${STEP_FINISH_WORDS}`;

/**
 * A captain-asked answer task shows its outcome on a card marked answering.
 * Its saved answer waits for explicit Done, never the minimize corner.
 * Other acknowledged work reaches settlement through the typed `finished`
 * report flag, not the word "finished" in prose.
 */
const ANSWER_WORDS =
  "This task's deliverable is an answer, shown on your card marked answering; it takes no merge card.";

/** How the nudge asks an answer task to finish: the typed flag, never the words. */
function answerFinishWords(): string {
  // i18n-exempt: served to the crewmate, never shown to a person
  return `when nothing is left for you, ${appTool("report")} with finished true - saying so in words does not close the task - or say what blocks you.`;
}

export const IDLE_ANSWER_NUDGE_TEXT = `${IDLE_OPENING} ${ANSWER_WORDS} Either post that card, or ${answerFinishWords()}`;

/**
 * The nudge while a note is up on the task (FI3-438). A note does not hold
 * the turn, so the ladder still nudges, but it names the note: a crewmate
 * whose outcome it is says it waits, and is never asked to post it again.
 * A declared internal step is asked for its answer, never a completion card.
 */
export function idleNoteNudgeText(
  note: WakeNote,
  step = false,
  answer = false,
  stop?: KeptMergeStop,
): string {
  const noted = `${IDLE_NOTE_OPENING}"${note.title}" (${note.id}) is up, asking the captain nothing.${stop ? ` ${keptMergeStopWords(stop)}` : ""}`;
  const waits = `If that note is your outcome and only the captain can act next, ${appTool("report")} with waiting_on_captain naming it; do not post it again.`;
  if (step) return `${noted} ${STEP_ANSWER_WORDS} ${waits} Otherwise either ${STEP_FINISH_WORDS}`;
  if (answer) return `${noted} ${ANSWER_WORDS} ${waits} Otherwise, ${answerFinishWords()}`;
  return `${noted} ${waits} Otherwise either finish with your report and merge card, as your instructions say, or say what blocks you.`;
}

/**
 * The kept merge's stop in the nudge (INF-12323): on Dec 11 the nudge named only the
 * merge note, and its crewmate answered from an earlier summary that every check passed
 * while one cancelled check in the host's reading kept the change out of every batch.
 */
function keptMergeStopWords(stop: KeptMergeStop): string {
  const red =
    stop.red.length > 0
      ? // i18n-exempt: served to the crewmate, never shown to a person
        ` The host's own reading of that version has these checks red: ${stop.red.map((name) => JSON.stringify(name)).join(", ")}.`
      : "";
  // i18n-exempt: served to the crewmate, never shown to a person
  return `The kept approval of your change has not merged: it stopped at ${stop.head} because ${mergeWaitWords(stop.on)}.${red} Read that reading with ${appTool("check_change")} before you answer, never an earlier report's summary. When a red check is not your change's own, such as a cancelled duplicate run, rerun it or fix it; when only the captain can pass it, ${appTool("report")} with needs_firstmate naming it.`;
}

export const IDLE_THREAD_NUDGE_TEXT = `${IDLE_THREAD_OPENING}card and you have not answered: answer in the thread with ${appTool("reply")}, or pass your answer as the reply of your ${appTool("emit_card")} revision, naming their message in answers_message.`;

/**
 * The nudge naming the cards the captain wrote under (INF-990 friction 4):
 * a crewmate with another card, or one it already closed, answers the
 * card that waits rather than the one it last touched.
 */
export function idleThreadNudgeText(waiting?: readonly WakeNote[], merge = false): string {
  const asked = !waiting?.length
    ? IDLE_THREAD_NUDGE_TEXT
    : `${IDLE_THREAD_OPENING}${waitingCardWords(waiting)} and you have not answered: answer in ${waiting.length === 1 ? "that card's" : "each card's"} thread with ${appTool("reply")}, naming its card_id, or pass your answer as the reply of ${waiting.length === 1 ? "that card's" : "its"} ${appTool("emit_card")} revision under the same id, naming their message in answers_message.`;
  return merge ? `${asked} ${mergeThreadWords()}` : asked;
}

/**
 * The merge-card rule of the thread steer (`THREAD_STEER_PREAMBLE`), repeated
 * when the nudge names a merge card (INF-8206): a thread answer there
 * returns the card at once, before the revised version is ready.
 */
// i18n-exempt: served to the crewmate, never shown to a person
function mergeThreadWords(): string {
  return `On your merge card, when their words change the work, do not answer before the revised version is ready: post one line with ${appTool("reply")} and interim true saying what you are doing, then answer with the revised card once the checks on the version you pushed pass. The app keeps the card from them until then.`;
}

type NamedTask = { id: string; key: string; title: string };

/**
 * Why a task counts as begun work (INF-3846 piece 2): it sits under a parent
 * where building work has started (`part`, naming the parent), started work
 * waits on it (`waited-on`, naming that work, and `via`, the parent above it
 * that work waits on when it is not the task itself), or it started itself
 * (`started`). A crewmate's filing nobody judged is not begun work: it is
 * read because a crewmate filed it from its origin (`filed`).
 */
export type NextMoveBegun =
  | { why: "part"; task: NamedTask }
  | { why: "waited-on"; task: NamedTask; via?: NamedTask }
  | { why: "started" }
  | { why: "filed"; task: NamedTask };

/**
 * A change its crew stopped (#357): the first mate starts it only on the
 * captain's words or on the reason that cleared, and the host keeps every
 * review handoff until that start. The stop's owner (INF-15889's plan, part
 * wait-owner) leads the moves, so a wait another task, the first mate or
 * someone outside ends is settled without the captain.
 */
function crewStopWake(facts: NextMoveFacts, stop: CrewStop) {
  // i18n-exempt: served to the first mate's model, never shown to a person
  const who = stop.by === "review" ? `its review ${stop.review ?? ""}` : "its crewmate";
  // i18n-exempt: served to the first mate's model, never shown to a person
  const cleared = facts.cleared
    ? ` The last work it waited on closed done: ${facts.cleared.key} "${facts.cleared.title}". If that is what it waits until, start it with ${seatTool("update_task")} start_now and reason naming that close.`
    : "";
  return `[fm-op] task ${facts.key} "${facts.task.title}" was stopped by ${who} ${formatDurationShort(facts.standingMs)} ago and waits in the backlog: ${stop.why}.${cleared}${droppedWaitWords(facts.key, facts.dropped)} ${crewStopRule(stop)}. ${stopOwnerWords(facts.key, stop)} ${CAPTAIN_WAIT_WORDS} ${nextMoveTail(facts)}`;
}

type NextMoveFacts = Extract<IdleFacts, { kind: "next-move" }>;

/**
 * What answers a next-move wake and what follows it (INF-15889's plan, part
 * owner-first): one outcome the first mate records, the next wake while the
 * part stands, and the captain's card only after two wakes went unanswered
 * on work no one else owns. A wait the first mate owns is never put to the
 * captain by the app.
 */
function nextMoveTail(facts: NextMoveFacts): string {
  // i18n-exempt: served to the first mate's model, never shown to a person
  const every = facts.repeatMs ? formatDurationShort(facts.repeatMs) : "a while";
  if (facts.firstmate) {
    // i18n-exempt: served to the first mate's model, never shown to a person
    const why =
      facts.firstmate === "assigned"
        ? "it is assigned to you"
        : facts.firstmate === "stop"
          ? "its stop said you end the wait"
          : "it waits for your go";
    // i18n-exempt: served to the first mate's model, never shown to a person
    return `This wait is yours (${why}): you are told again every ${every} while it stands, and the app never asks the captain about it, so give it its move now.`;
  }
  if (facts.outside)
    // i18n-exempt: served to the first mate's model, never shown to a person
    return "You are told this once a stay, and the app never asks the captain about a wait someone outside ends.";
  // i18n-exempt: served to the first mate's model, never shown to a person
  const outcome = `Answer this with one outcome: start it, link it, settle it, or, only when the captain alone can give what it needs - a choice, consent, a sign-in, money or a device - put that question to them on your own card naming it in task_id, or on its crewmate's card when one about it is up (revise that card with ${seatTool("emit_card")} and its id, or steer the crewmate to ask it there), and record which with ${seatTool("update_task")} captain_part.`;
  const wake = facts.wake ?? 1;
  // i18n-exempt: served to the first mate's model, never shown to a person
  const next =
    wake >= 2
      ? `This is wake ${wake} with no outcome recorded: if it still stands in ${every}, the app shows the captain one card saying you did not answer.`
      : `If it still stands with no outcome, you are told again in ${every}, and after that second wake the app shows the captain one card saying you did not answer.`;
  return `${outcome} ${next}`;
}

/** What a crew stop holds and the only starts it takes, for each wake that meets one. */
function crewStopRule(stop: CrewStop): string {
  // i18n-exempt: served to the first mate's model, never shown to a person
  return `It waits until ${stop.until}. While it waits nothing returns to review and no review handoff reaches it. Start it with ${seatTool("update_task")} start_now only on the captain's words to start it (from naming where they are, or this turn's) or once what it waits for has cleared (reason naming what cleared)`;
}

/**
 * Who the stop said ends its wait, and the moves the tools take for started
 * work in the backlog: a link, a start naming what cleared, a close, and
 * the captain's part last, only for a wait the captain owns. A stop saved
 * before owners were typed names none, so every move is listed.
 */
function stopOwnerWords(key: string, stop: CrewStop): string {
  // i18n-exempt: served to the first mate's model, never shown to a person
  const lead =
    stop.owner === "task"
      ? "Its stop said other work ends the wait, and that work closed."
      : stop.owner === "firstmate"
        ? "Its stop said you end the wait: do what it waits until, then start it with reason naming what you did."
        : stop.owner === "outside"
          ? "Its stop said someone outside the captain and crew ends the wait: once that has happened, start it with reason naming it."
          : stop.owner === "captain"
            ? "Its stop said the captain ends the wait."
            : "Its stop names no owner, so read its why and until for who ends the wait.";
  // i18n-exempt: served to the first mate's model, never shown to a person
  const kept = `, and when they say to keep it waiting, record that with ${seatTool("update_task")} captain_stop true`;
  return `${lead} ${backlogMoves(key, stop.owner === "captain" ? "owns" : "may-own", kept)}`;
}

/**
 * The moves the tools take for started work waiting in the backlog. A drop
 * is refused there (`Intake.dropTask`), so its close is settle_task's.
 */
function backlogMoves(key: string, captain: "owns" | "may-own" = "may-own", kept = ""): string {
  // i18n-exempt: served to the first mate's model, never shown to a person
  const link = `When another task's close ends the wait, link it with ${seatTool("link_tasks")} blocks from that task to ${key}: nothing asks about it while that task is open.`;
  // i18n-exempt: served to the first mate's model, never shown to a person
  const close = `When it is no longer needed, close it with ${seatTool("settle_task")} done why carried_on and carried_by naming the task that carries its work, or discard when nothing worth keeping is unmerged.`;
  // i18n-exempt: served to the first mate's model, never shown to a person
  const ask = `${captain === "owns" ? "Put" : "Only when the captain owns the wait, put"} it to them on a card naming it in task_id${kept}.`;
  return `${link} ${close} ${ask}`;
}

/** The moves the tools take for open work waiting on request. */
function openMoves(): string {
  // i18n-exempt: served to the first mate's model, never shown to a person
  return `When another task's close ends the wait, queue it behind that task with ${seatTool("update_task")} start_policy when-ready and blocked_by naming that task: it starts once that task closes, and nothing asks about it meanwhile. When it is no longer needed, drop it with ${seatTool("update_task")} drop and a reason, with replaced_by naming the task that covers it when one does. Only when the captain owns the wait, put it to them on a card naming it in task_id.`;
}

/**
 * Work it waited on that closed without finishing, so that wait can never
 * end, and its start stays refused while that edge stands
 * (`HostOps.startRefusal`): a new link leaves the dead edge, so only
 * its removal or a replaced-by link, which moves the wait, frees the start.
 */
function droppedWaitWords(key: string, dropped: readonly NamedTask[] | undefined): string {
  if (!dropped?.length) return "";
  const named = dropped.map((task) => `${task.key} "${task.title}"`).join(", ");
  const edges = dropped.map((task) => `blocks ${task.key} -> ${key}`).join(", ");
  // i18n-exempt: served to the first mate's model, never shown to a person
  return ` Work it waited on closed without finishing, so that wait never ends and its start is refused while the dead edge stands: ${named}. When another task carries that work, move the wait onto it with ${seatTool("link_tasks")} replaced-by from the closed task to that task; otherwise remove the dead edge (${edges}) with ${seatTool("link_tasks")} remove, or close it.`;
}

function begunWords(begun: Exclude<NextMoveBegun, { why: "filed" }>): string {
  if (begun.why === "started") return "it started before";
  const named = `${begun.task.key} "${begun.task.title}"`;
  if (begun.why === "part") return `it is a part of ${named}, where work has started`;
  return begun.via
    ? `started work waits on ${begun.via.key} "${begun.via.title}", which it is a part of: ${named}`
    : `started work waits on it: ${named}`;
}

/** A note up on a task: a card with no actions, which holds no turn. */
export type WakeNote = { id: string; title: string };

export function waitingCardWords(cards: readonly WakeNote[]): string {
  const named = cards.map((card) => `"${card.title}" (${card.id})`);
  return `card${cards.length === 1 ? "" : "s"} ${named.join(" and ")}`;
}

/**
 * The nudge as a typed wake: the ladder's rung 1, and the stall card's
 * Continue. The thread's nudge outranks the note's and the step's: the
 * captain spoke, and its words are the same for a step. A step's words
 * outrank an answer's: its answer goes to the next step, not to a card.
 */
export function idleNudge(
  thread = false,
  note?: WakeNote,
  step = false,
  waiting: readonly WakeNote[] = [],
  answer = false,
  merge = false,
  stop?: KeptMergeStop,
): TypedWake {
  return {
    facts: {
      kind: "idle-nudge",
      thread,
      ...(thread && waiting.length > 0 ? { waiting: [...waiting] } : {}),
      ...(thread && merge ? { merge: true as const } : {}),
      ...(note && !thread ? { note } : {}),
      ...(!thread && stop ? { stop } : {}),
      ...(step && !thread ? { step: true as const } : {}),
      ...(answer && !step && !thread ? { answer: true as const } : {}),
    },
  };
}

const SECOND_WAKE =
  " This is the second time: if nothing is done about it in 30 minutes, the host puts it to the captain on a card of its own.";

/** Typed legacy count notices remain readable, but no longer ask the agents to enforce a hold. */
function retiredCountHold(task: WakeTask): string {
  return `[fm-op] An earlier version recorded a count hold on task ${task.id} "${task.title}". Repair, re-review and rerun count holds are retired. This record places no hold and grants no authorization. Read current facts and judge the next action from your delivery guidance.`;
}

function repeat(wakes: number): string {
  return wakes >= 2 ? SECOND_WAKE : "";
}

function hold(
  held: HoldRefusal["held"],
  task: WakeTask,
  ways: HoldWay[] | undefined,
  text: string,
): HoldRefusal {
  return { held, task: { id: task.id, title: task.title }, ways: ways ?? [], text };
}

export function finishedOpenOnce(finishedAt: number): string {
  return `finished-open:${finishedAt}`;
}

/** The one wake when finished work is still open an hour on (INF-4072, finding 4). */
export function finishedOpenWake(
  task: WakeTask & { key: string },
  finishedAt: number,
  waiting: WaitingMessage[],
  now: number,
): TypedWake {
  return {
    facts: {
      kind: "finished-open",
      task: { id: task.id, title: task.title },
      key: task.key,
      finishedMs: now - finishedAt,
      waiting,
    },
    once: finishedOpenOnce(finishedAt),
  };
}

export const IDLE_WORDS: KindWords<IdleFacts> = {
  "idle-nudge": (facts) => {
    if (facts.thread) return idleThreadNudgeText(facts.waiting, facts.merge === true);
    if (facts.note)
      return idleNoteNudgeText(facts.note, facts.step === true, facts.answer, facts.stop);
    const stop = facts.stop ? ` ${keptMergeStopWords(facts.stop)}` : "";
    if (facts.step) return `${IDLE_STEP_NUDGE_TEXT}${stop}`;
    if (facts.answer) return `${IDLE_ANSWER_NUDGE_TEXT}${stop}`;
    // A change already approved owes no merge card: the stop says what it owes instead.
    return facts.stop ? `${IDLE_OPENING}${stop}` : IDLE_NUDGE_TEXT;
  },
  "idle-stall": (facts, wake) => {
    const state = facts.thread
      ? `since the captain wrote under ${facts.waiting?.length ? waitingCardWords(facts.waiting) : "its card"}, without answering them, and nothing queued will`
      : facts.note
        ? `with nothing running, nothing queued and only the note "${facts.note.title}" (${facts.note.id}) up, which asks the captain nothing`
        : "with nothing running, nothing queued and no card up";
    const noted =
      facts.note && !facts.thread
        ? " If that note is its outcome, steer it to report waiting on the captain naming the note, never to post it again."
        : "";
    const crewmate = facts.crewmate ?? `the crewmate on ${facts.key}`;
    const last = !facts.last
      ? ""
      : facts.last.kind === "report"
        ? ` Its last report: ${facts.last.excerpt}`
        : ` Its last turn ${facts.last.excerpt}`;
    // i18n-exempt: served to the first mate's model, never shown to a person
    const unstarted = facts.unstartedReview
      ? {
          unnudged: "; it waits on its review, so the host did not nudge it",
          review: ` It waits on its review: ${unstartedReviewWords(facts.unstartedReview)}.`,
        }
      : { unnudged: "", review: "" };
    return renderHold(
      hold(
        "idle-stall",
        facts.task,
        wake.ways,
        `[fm-op] ${crewmate} on task ${facts.task.id} "${facts.task.title}" has been idle for ${formatDurationShort(facts.idleMs)} ${state}${facts.nudged ? "; the host's nudge did not move it" : facts.wait ? "; it reported a wait with an end, so the host did not nudge it" : unstarted.unnudged}.${unstarted.review}${noted}${facts.wait && !facts.nudged ? ` Work wait: ${JSON.stringify(facts.wait)}.` : ""}${facts.yours ? "" : repeat(facts.wakes)}${last}${heldMergeWords(facts.heldMerge)}`,
      ),
    );
  },
  "idle-asked": (facts) => {
    const crewmate = facts.crewmate ?? `the crewmate on ${facts.key}`;
    const last = facts.last?.kind === "report" ? ` Its report: ${facts.last.excerpt}` : "";
    const reminder =
      facts.wakes >= 3
        ? " This is the last reminder: nothing more is sent about it, and its crew line says it is stalled."
        : " If nothing is done about it in 30 minutes, you are reminded once more.";
    const since =
      "You have not acted on that task since: no steer, card or change to it, and no task built on it or under it was created or started.";
    if (facts.finished)
      return `[fm-op] ${crewmate} on task ${facts.task.id} "${facts.task.title}" declared its work finished ${formatDurationShort(facts.askedMs)} ago with no card of its own up, so nothing is left for it and it is not nudged. ${since}${builtOnText(facts.builtOn)}${reminder} Close the task if the record bears that out, or steer the crewmate with what is still missing.${last}`;
    return `[fm-op] ${crewmate} on task ${facts.task.id} "${facts.task.title}" asked you ${formatDurationShort(facts.askedMs)} ago to act: ${facts.request ?? ""}. ${since}${builtOnText(facts.builtOn)}${reminder} The ask authorizes nothing by itself; the captain's own words do. Act on it, or steer the crewmate to tell it why not.${last}${heldMergeWords(facts.heldMerge)}`;
  },
  "finished-open": (facts) => {
    const waiting =
      facts.waiting.length > 0
        ? ` A message still waits for its crewmate, which holds your close. ${waitingWords(facts.waiting)}`
        : "";
    return `[fm-op] task ${facts.key} "${facts.task.title}" declared its work finished ${formatDurationShort(facts.finishedMs)} ago and is still open, with nothing up for the captain to decide and no reminder about it left to come. Close it with ${seatTool("settle_task")} done if the record bears that out, or steer its crewmate with what is still missing. You are told this once.${waiting}`;
  },
  "backlog-news": (facts) => {
    // i18n-exempt: served to the first mate's model, never shown to a person
    const link = `If it waits on another task's close, link it with ${seatTool("link_tasks")} blocks from that task to ${facts.task.id}, so that close reaches you.`;
    // i18n-exempt: served to the first mate's model, never shown to a person
    const next = facts.stop
      ? `${facts.stop.by === "review" ? `Its review ${facts.stop.review ?? ""}` : "Its crewmate"} stopped it there: ${facts.stop.why}. ${crewStopRule(facts.stop)}; otherwise leave it parked. ${link}`
      : `If the news means it can move, start it with ${seatTool("update_task")} start_now; otherwise leave it parked. ${link}`;
    return `[fm-op] task ${facts.task.id} "${facts.task.title}" has waited in the backlog for ${formatDurationShort(facts.waitedMs)}, and news from the app reached it there; its crewmate hears it only once it starts again. ${next} You are told this once per stay in the backlog. The news: ${facts.news}`;
  },
  "next-move": (facts) => {
    if (facts.stop) return crewStopWake(facts, facts.stop);
    if (facts.begun.why === "filed") {
      const origin = `${facts.begun.task.key} "${facts.begun.task.title}"`;
      return `[fm-op] task ${facts.key} "${facts.task.title}", a crewmate's filing from ${origin}, has waited on request for ${formatDurationShort(facts.standingMs)} with no verdict, no start, no drop and no stop from the captain, so nobody has judged it. Give it one of four outcomes: start it now with ${seatTool("update_task")} start_now; queue it behind its wait with ${seatTool("update_task")} start_policy when-ready and blocked_by naming the work it waits on; leave it for the captain's Start with ${seatTool("update_task")} verdict and priority, saying why it waits for their Start and what waiting costs; or drop it with ${seatTool("update_task")} drop and a reason, with replaced_by naming the task that covers it when one does. If the captain asked for it to wait, record that with ${seatTool("update_task")} captain_stop true. ${CAPTAIN_WAIT_WORDS} You are told this once.`;
    }
    const open = facts.stands === "on-request";
    const stands = open
      ? `has waited on request for ${formatDurationShort(facts.standingMs)} for a start nobody has given`
      : `went back to the backlog ${formatDurationShort(facts.standingMs)} ago and waits there for a start`;
    const start = open
      ? `start it with ${seatTool("update_task")} start_now, or start_policy when-ready with blocked_by naming what it waits on ([] for nothing) to start once nothing holds it`
      : `start it with ${seatTool("update_task")} start_now`;
    // i18n-exempt: served to the first mate's model, never shown to a person
    const cleared = facts.cleared
      ? ` The last work it waited on closed done: ${facts.cleared.key} "${facts.cleared.title}"; start it with ${seatTool("update_task")} start_now and reason naming that close.`
      : "";
    const moves = open ? openMoves() : backlogMoves(facts.key);
    return `[fm-op] task ${facts.key} "${facts.task.title}" is begun work (${begunWords(facts.begun)}), and nothing will move it: it ${stands}, no card of it asks the captain anything, and no stop from the captain is recorded on it.${cleared}${droppedWaitWords(facts.key, facts.dropped)} Begun work is always moving, waiting on the captain with a card up, or stopped by the captain. First read its history with ${seatTool("tasks")}: if the captain asked for it to wait, record that with ${seatTool("update_task")} captain_stop true and leave it. ${CAPTAIN_WAIT_WORDS} Otherwise give it a next move: ${start}. ${moves} ${nextMoveTail(facts)}`;
  },
  "idle-owed": (facts, wake) => {
    if (facts.held !== "captain-gate") return retiredCountHold(facts.task);
    return renderHold(
      hold(
        facts.held,
        facts.task,
        wake.ways,
        `[fm-op] task ${facts.task.id} "${facts.task.title}" is held for the captain${facts.reason ? ` (its crewmate waits on them to ${facts.reason})` : ""} and has had no card up for ${formatDurationShort(facts.idleMs)}: its crewmate cannot move until the captain answers one.${repeat(facts.wakes)}`,
      ),
    );
  },
  "ci-cap": (facts) => retiredCountHold(facts.task),
  "review-cap": (facts) => {
    const rode = facts.findings ? renderReviewVerdict(facts.findings, false) : facts.report;
    return rode ? `${retiredCountHold(facts.task)} ${rode}` : retiredCountHold(facts.task);
  },
};
