import { cardAnswerLines } from "@shared/cardAnswerLines";
import { ANSWER_DONE_ACTION_ID } from "@shared/cardLeave";
import { cardPlaceWords } from "@shared/cardPlace";
import {
  type Card,
  cardMessageText,
  cardPresentation,
  cardWord,
  isPlayableBody,
} from "@shared/cards";
import { HOME } from "@shared/deviceNames";
import { forgePlace } from "@shared/forge";
import { inLanguage } from "@shared/i18n/current";
import { SOURCE_LANGUAGE } from "@shared/i18n/languages";
import { levelForFirstmate } from "@shared/levelWords";
import { offModelsOf } from "@shared/modelSlots";
import { pastCardEndingWords } from "@shared/pastCard";
import { catalogEntry } from "@shared/providers";
import { PREMIUM_SLOT, SLOTS, type Slot, servedModelKey, servedProviderOf } from "@shared/quota";
import { opensPullRequest, type RepoView } from "@shared/repos";
import { assignedToFirstmate } from "@shared/routingPolicy";
import { STAGE_GREETING_ANSWER, STAGE_GREETING_TITLE } from "@shared/stageGreeting";
import { cutText } from "@shared/textCut";
import { encode } from "@toon-format/toon";
import { inSeatCommands, seatTool } from "../axi/appToolWords";
import type { CaptainInputPlace } from "../devices/captainPlaces";
import { fromWords } from "../integrations/commandWords";
import { contextSavedKnowledge, savedKnowledge } from "../knowledge/context";
import { directionsTable, renderDirections } from "../knowledge/directions";
import {
  type SequencesFallback,
  SequencesSource,
  type ServedSequences,
  sequencesSha,
} from "../personal/sequencesSkill";
import type { CrewStatusEntry } from "../pi/crewTools";
import {
  listSurfaces,
  panelsOffLine,
  refusedRunbookPanels,
  SURFACES_CONTEXT_LIMIT,
  servedFailingReads,
  surfaceOwner,
  surfaceState,
} from "../pi/personalizeTool";
import { captainLanguageFact } from "../prompts/captainLanguage";
import { timeZoneFact } from "../prompts/timeZone";
import type { SelfSourceFacts } from "../selfSource/resolve";
import type { AskRecord } from "../storage/askStore";
import type { CardResolution } from "../storage/cardStore";
import type { ProjectRecord } from "../storage/projectStore";
import type { ScheduleRecord } from "../storage/scheduleStore";
import type { TaskRecord } from "../storage/taskRecords";
import { standingDependencyWaits } from "../tasks/dependencyWaits";
import { FIRSTMATE_TASK_CLOSE_WORDS, liveFirstmateTasks } from "../tasks/firstmateTasks";
import { RESTART_RESUMED_WORDS } from "../tasks/recordActivity";
import { askingDecision, blockerCleared, liveGate } from "../tasks/taskHolds";
import { type TaskCardClick, TaskService } from "../tasks/taskService";
import { waitedTaskWords } from "../tasks/taskWaits";
import type { TurnOrigin } from "./askCapture";
import type { AskThread } from "./askEnding";
import { cardEmitter } from "./cardEmit";
import { putOffRefusal } from "./cardPutOff";
import { firstmateSettleRefusal, firstmateSignOffRefusal } from "./cardSignOff";
import type { ThreadOwed } from "./cardThreads";
import {
  CARD_FILES_RULE,
  COMPUTERS_RULE,
  OWN_BUILD_NOTE,
  SSH_REACH_RULE,
} from "./contextComputerRules";
import {
  ContextDelivery,
  type ContextRow,
  type ContextSection,
  DELIVERY_CHANGES,
  DELIVERY_COMPACT,
  DELIVERY_COMPLETE,
  oneTable,
} from "./contextDelivery";
import { ContextReadAhead, type OpenAskRows } from "./contextReadAhead";
import { ContextRecovery } from "./contextRecovery";
import type { FirstmateAgentOptions } from "./firstmateAgent";
import type { FirstmateSeatHost } from "./firstmateSeatHost";
import { askLine, asksInTurn, cardLine, IN_TURN, lineText, openWorkHost } from "./openWork";
import type { ProjectFilter } from "./projectFilter";
import {
  answersWithAuthorWordsMarked,
  readerDataLine,
  servedTaskTitle,
  withReaderDataReminder,
} from "./readerData";
import { crewBrowserSite } from "./requiredActionCard";
import { ageText } from "./savedPlan";
import { scheduleText } from "./scheduler";
import { choiceOrigin } from "./turnOrigins";

/** The open messages the context block lists, newest first; open_work reads them all. */
export const OPEN_ASKS_LISTED = 12;
/**
 * What the captain did outside the conversation that a context block lists -
 * his card choices and closes and his task card clicks: the newest this many,
 * this recent, then a count of the rest (FI3-695; the captain raised it from 8).
 */
const RESOLVED_CONTEXT_LIMIT = 32;
const RESOLVED_CONTEXT_WINDOW_MS = 6 * 60 * 60 * 1000;
/** Steps a process's first read of that window takes: its cards' pages came off the disk in 120 ms at once. */
const RESOLVED_FIRST_READ_STEPS = 12;
/**
 * The card threads a context block lists, bounded like the captain's actions
 * beside it (cards-as-threads phase 1, captain's C9 A): a busy conversation
 * must never swell the block, and the record holds the rest.
 */
const THREAD_CONTEXT_LIMIT = 8;
const THREAD_CONTEXT_WINDOW_MS = RESOLVED_CONTEXT_WINDOW_MS;
/** How much of a thread's newest message the section quotes. */
const THREAD_EXCERPT_CHARS = 120;
/** How a thread activity line ends: who owes the captain an answer on that card now. */
const THREAD_OWED_WORDS: Record<ThreadOwed, string> = {
  author: "awaiting the author",
  firstmate: "awaiting your answer",
  none: "no answer owed",
  closed: "card closed, no answer owed",
};

const CARD_EXCERPT_LIMIT = 80;

/**
 * A body's scripts and style sheets, an unclosed one running to the end as
 * the browser reads it: code, not copy, so no excerpt of the body quotes
 * them, and a card with its own style sheet still reads from its words.
 */
const CODE_ELEMENTS = /<(script|style)\b[\s\S]*?(?:<\/\1\s*>|$)/gi;

/** A task line's title and what it waits on after a fold; the whole is one read by key away. */
const LINE_TITLE = 40;
const LINE_WAIT = 28;
/** Long enough for "not ready for its Careful review", whose end tells it from any other wait. */
const LINE_REVIEW = 32;

/** Why the captain's sequences file was not served, in the feed's words. */
const SEQUENCES_FALLBACK_WORDS: Record<SequencesFallback, string> = {
  unreadable: "the file could not be read",
  empty: "the file is empty",
  oversized: "the file is larger than 16 KB",
};

function contextText(context: Record<string, unknown>): string {
  // An unsafe data reader's words sit inline between reader-data marks
  // wherever a line names them; one reminder after everything covers them all.
  return withReaderDataReminder(`[fm-op] context (not the user)\n${encode(context)}`);
}

/**
 * A maybe-line for the on-screen card. The line carries its own caveat
 * (contract v1, spec 2.2) so the prompt needs no rule about it: a hint
 * only, never assumed to be the topic.
 */
function maybeCardContextLine(card: Card, mark: (words: string) => string): string {
  const head = `maybe on screen, a hint only, not necessarily the topic: card ${card.id} (${cardPresentation(card)}) "${mark(card.title)}"`;
  // A playable preview's body is markup, not copy: an 80-character excerpt of
  // it is noise in the prompt, so the line stops at the title (isPlayableBody).
  if (isPlayableBody(card.body)) return head;
  const excerpt = card.body.replace(CODE_ELEMENTS, " ").replace(/\s+/g, " ").trim();
  if (!excerpt) return head;
  const clipped =
    excerpt.length <= CARD_EXCERPT_LIMIT
      ? excerpt
      : `${cutText(excerpt, CARD_EXCERPT_LIMIT).trimEnd()}…`;
  return `${head}: ${mark(clipped)}`;
}

/** Served with the context after a fold, whose quiet tasks are lines. */
const CREW_LINES_NOTE =
  // i18n-exempt: served to the first mate model, not shown to a person
  "A line in crew_lines only points at a task: it leaves out what its crewmate reported and settled. Before you steer, change, settle or start anything on such a task, read it with the tasks tool by key and act on what that says, however short or clear the captain's ask is. What is open or waits on the captain needs no such read, and no open_work or crew_status list: started tasks are in crew and these lines, your own in firstmate_tasks, cards in open_cards and open_card_lines, messages in open_asks and open_ask_lines. Answer from them, reading one card by its id when its words matter. Unstarted tasks are only counted, in backlog: when the question covers them, as what waits on the captain does wherever backlog has waiting_on_you, read them with the tasks tool as backlog_note says before you answer.";

/** The body digest an open card carries into the context block (WI-12). */
const OPEN_CARD_DIGEST_CHARS = 200;

/** Beside the backlog's rows, which say how many tasks wait unstarted in each project. */
const BACKLOG_NOTE =
  // i18n-exempt: served to the first mate model, not shown to a person
  "backlog counts unstarted tasks per project, not listed here: read them with the tasks tool (project, status open; skip pages past limit). The about line and open cards still name one when they point at it.";

/**
 * Served beside `open_cards` (the plan for bringing up a card from loose
 * words): the moves a bring-up takes, their card_id, and the search that
 * comes first. The first mate once told the captain it could not bring a
 * card forward, since show-card was named only in app_state's catalog,
 * which keeps the move's own rule. A live check showed an open card that
 * fits hiding a closed one that fits too, so a bring-up searches before it
 * picks. When two fit it asks, the captain's answer on that plan.
 */
const OPEN_CARDS_NOTE =
  // i18n-exempt: served to the first mate model, not shown to a person
  "When the captain asks to bring up, show or revisit a card, or to put one aside, it is app_change show-card or card-aside with value.cardId set to a card_id from open_cards. For a bring-up, first run open_work search with a few distinctive words or word stems from their ask, unless they named a card_id: it lists open and closed cards, and show-card brings a closed one back read-only. Bring up the card the captain means; when two or more cards fit, open or closed, ask which, naming the two or three closest titles.";

/**
 * The first 200 characters of a card body's visible text, unmarked; a
 * playable preview's body is markup, not copy, and gives none.
 */
function openCardDigest(body: string): string {
  if (isPlayableBody(body)) return "";
  const text = body
    .replace(CODE_ELEMENTS, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text.length <= OPEN_CARD_DIGEST_CHARS
    ? text
    : `${cutText(text, OPEN_CARD_DIGEST_CHARS).trimEnd()}…`;
}

/**
 * One open card under its task in the context block (WI-12): id, kind, who
 * emitted it, title, its body's digest (`openCardDigest`), and the choices it
 * offers - enough to revise it or tell it apart, never the whole body.
 */
function openCardContextLine(
  card: {
    id: string;
    title: string;
    digest: string;
    actions: { id: string }[];
    emitter: "firstmate" | "crewmate" | "host";
  },
  mark: (words: string) => string,
): string {
  const choices = card.actions.map((action) => action.id);
  const by =
    card.emitter === "host" ? "the app" : card.emitter === "firstmate" ? "you" : "its crewmate";
  return `open card ${card.id} (${cardWord(card)}, from ${by}) "${mark(card.title)}"${card.digest ? `: ${mark(card.digest)}` : ""}${
    choices.length > 0 ? ` [actions: ${choices.join(", ")}]` : ""
  }`;
}

/** The card a turn's message was typed under, and its line there when the message saved one. */
export type AboutCard = { cardId: string; line?: number };

/**
 * What each first mate input carries besides its words (INF-1712): the
 * context block, complete once per model context and then only what
 * changed, built as one JavaScript object and encoded as TOON. The saved
 * facts - projects, crew, backlog, open cards and messages, quota, own
 * source, how much knowledge is saved - and this input's own facts - what
 * the captain did, what the turn points at. `ContextDelivery` keeps
 * what this model context has read; a fold makes the next input complete.
 */
export class FirstmateContext {
  /** What this model context has read of the saved facts (INF-1712). */
  readonly delivery = new ContextDelivery();
  /** The project filter at the captain's latest message that said one (docs/project-focus.md). */
  captainFilter: ProjectFilter | undefined;
  /** When the last turn's context block was built: its resolutions are already told. */
  private resolutionsSeenThrough = 0;
  /** The same watermark for thread activity: a message already listed is not listed again. */
  private threadsSeenThrough = 0;
  private readonly recovery = new ContextRecovery();
  /** Prepared source facts for fold recovery; ordinary turns pass their own fresh reading. */
  private source: SelfSourceFacts | undefined;
  /**
   * Each open card's digest by card id, with the body it was read from. A
   * context reads every open card, and on a record the captain's size its 40
   * open cards held 970 KB of markup to strip at each read (INF-16816).
   */
  private readonly openCardDigests = new Map<string, { body: string; digest: string }>();
  /** The next context's long reads, made before the turn that builds it. */
  readonly ahead: ContextReadAhead;

  constructor(
    private readonly options: FirstmateAgentOptions,
    private readonly now: () => number,
    /** Hears the card choices a read context listed in `captain_resolutions`. */
    private readonly onChoicesRead: (told: readonly TurnOrigin[]) => void = () => {},
  ) {
    const { tasks, supervisor } = options;
    this.ahead = new ContextReadAhead({
      mainThreadTurn: options.mainThreadTurn,
      // Each form of context says the same facts in rows of its own, so rows read for one never serve another.
      stamp: () =>
        `${tasks.writeStamp()} ${this.linesNext ? "lines" : this.delivery.compact ? "compact" : "whole"}`,
      together: (read) => tasks.readProjection(read),
      roster: () => this.roster(),
      rows: (records) =>
        this.rosterRows(records, this.linesNext ? supervisor.cards.taskSnapshot() : undefined),
      asks: () =>
        this.delivery.compact ? this.openAskRows(supervisor.cards.taskSnapshot()) : undefined,
      others: [
        () => this.openCardRows(supervisor.cards.taskSnapshot(), false),
        () => this.openAskRows(supervisor.cards.taskSnapshot()),
        ...Array.from({ length: RESOLVED_FIRST_READ_STEPS }, (_, step) => () => {
          const back = ((step + 1) * RESOLVED_CONTEXT_WINDOW_MS) / RESOLVED_FIRST_READ_STEPS;
          return supervisor.cards.captainResolutionHeadsSince(Date.now() - back);
        }),
        () => this.renderCaptainResolutions(Date.now()),
        () => this.renderThreadActivity(Date.now()),
        () => [this.firstmateTaskRows(), this.backlogRows()],
      ],
    });
  }

  /**
   * The backend folded the conversation into a summary: the next input is
   * complete, its rows with nothing under way as lines, and carries the recovery instruction until one is read.
   */
  noteFold(): void {
    this.delivery.reset("compact");
    this.recovery.folded();
  }

  /** What the seat tells of its conversation (`FirstmateSeatHost`); `stopped` ends a read ahead. */
  conversationHost(
    stopped: () => boolean,
  ): Pick<
    FirstmateSeatHost,
    "contextChanged" | "sessionOpened" | "conversationCut" | "conversationWhole"
  > {
    return {
      contextChanged: () => this.delivery.reset(),
      sessionOpened: (conversation) => this.sessionOpened(conversation),
      conversationCut: (conversation) => this.noteCut(conversation, stopped),
      conversationWhole: (conversation) => this.noteWhole(conversation),
    };
  }

  /**
   * The conversation goes on in its cut copy, `conversation`: the state it
   * read there became notes, so the next input is complete, as compact as
   * after a fold, and says so until one is read. The rows read ahead were for
   * the context this one replaces, so they are read again, until `stopped`.
   */
  private async noteCut(conversation: string, stopped: () => boolean): Promise<void> {
    this.delivery.carry(conversation);
    this.delivery.reset("compact");
    this.recovery.cut();
    if (this.options.mainThreadTurn) await this.ahead.read(stopped);
  }

  /** The cut copy did not serve: the conversation goes on whole, as `conversation`. */
  private noteWhole(conversation: string): void {
    this.delivery.carry(conversation);
    this.recovery.uncut();
  }

  /** A session opened on `conversation` (`ContextDelivery.attach`). */
  private sessionOpened(conversation: string): void {
    if (this.delivery.attach(conversation)) this.recovery.uncut();
  }

  /** Whether the next context is the one after a fold or a cut, the only one that says rows as lines. */
  private get linesNext(): boolean {
    return this.delivery.compact && this.delivery.completeNext;
  }

  /**
   * The context block an input actually carries (INF-1712): complete for a
   * model context that has not read one, else only the saved facts that
   * changed since it did. What it lists counts as read - the captain's
   * resolutions and thread lines behind the first mate, a fold's recovery
   * done - only once the backend witnesses the read (`ContextDelivery`).
   */
  forTurn(
    visibleCardId?: string,
    hintTaskId?: string,
    about?: AboutCard,
    pastCardId?: string,
    sourceFacts = this.source,
    captainPlace?: CaptainInputPlace,
  ): string {
    this.source = sourceFacts;
    const builtAt = Date.now();
    const parts = this.options.tasks.readProjection(() =>
      this.contextParts(
        visibleCardId,
        hintTaskId,
        about,
        pastCardId,
        this.captainFilter,
        sourceFacts,
        captainPlace,
      ),
    );
    const rendered = this.delivery.render(parts.saved);
    const recovery = this.recovery.next();
    const body = contextText({
      delivery: !rendered.complete
        ? DELIVERY_CHANGES
        : inSeatCommands(this.delivery.compact ? DELIVERY_COMPACT : DELIVERY_COMPLETE),
      ...recovery.said,
      ...rendered.payload,
      ...parts.turn,
    });
    this.delivery.offer(body, rendered.offer, () => {
      this.onChoicesRead(parts.told);
      this.resolutionsSeenThrough = Math.max(this.resolutionsSeenThrough, builtAt);
      this.threadsSeenThrough = Math.max(this.threadsSeenThrough, builtAt);
      recovery.read();
    });
    return body;
  }

  /**
   * What the captain did outside this conversation since the Firstmate's
   * last turn, newest first, in one list: his card choices and closes (fable
   * review Q4a and the captain's note) and his clicks on a task card's own
   * buttons (FI3-695). None wakes anybody on its own, so the next turn is
   * told - bounded to the newest few inside a few hours, with a count of the
   * rest. Card lines cover tasks and the Firstmate's own task-less cards.
   * `told` is each listed choice as the origin work answering it may name.
   */
  private renderCaptainResolutions(now: number): { lines: string[]; told: TurnOrigin[] } {
    const since = Math.max(this.resolutionsSeenThrough + 1, now - RESOLVED_CONTEXT_WINDOW_MS);
    // Every resolution counts, but only the lines shown read a card's words:
    // read whole for each, a busy few hours' cards held the main thread for
    // a quarter second on a record the captain's size (INF-3957).
    const cards = this.options.supervisor.cards;
    const cardLines = cards
      .captainResolutionHeadsSince(since)
      .filter(({ cardId, taskId }) => taskId !== undefined || cardId.startsWith("card-fm-"))
      .map((head) => ({
        at: head.resolvedAt,
        cardId: head.cardId,
        shown: (
          resolutions: ReadonlyMap<string, CardResolution>,
        ): { lines: string[]; told?: TurnOrigin } => {
          const resolution = resolutions.get(head.cardId);
          if (!resolution) return { lines: [] };
          const origin = choiceOrigin(resolution);
          return {
            lines: this.cardResolutionLines(resolution, now),
            ...(origin ? { told: { origin, refs: [head.cardId] } } : {}),
          };
        },
      }));
    const clickLines = this.options.tasks.taskCardClicksSince(since).map((click) => ({
      at: click.at,
      shown: (): { lines: string[]; told?: TurnOrigin } => ({
        lines: [this.taskCardClickLine(click, now)],
      }),
    }));
    const entries = [...cardLines, ...clickLines].sort((a, b) => b.at - a.at);
    if (entries.length === 0) return { lines: [], told: [] };
    const rest = entries.length - RESOLVED_CONTEXT_LIMIT;
    const newest = entries.slice(0, RESOLVED_CONTEXT_LIMIT);
    // Only the shown cards' words are read, all in one pass.
    const resolutions = cards.resolutionsOf(
      newest.flatMap((entry) => ("cardId" in entry ? [entry.cardId] : [])),
    );
    const shown = newest.map((entry) => entry.shown(resolutions));
    return {
      lines: [
        `what the captain did outside this conversation since your last turn (already done; not a request; a card line summarizes the choice and submitted answers; ${seatTool("tasks")} by key carries the full saved report and closing offer):`,
        ...shown.flatMap((entry) => entry.lines),
        ...(rest > 0
          ? [
              `- and ${rest} more, older; each task's record holds them (${seatTool("tasks")} by key)`,
            ]
          : []),
      ],
      told: shown.flatMap((entry) => (entry.told ? [entry.told] : [])),
    };
  }

  private cardResolutionLines(
    { card: stored, offer, ending, resolvedAt, answers, through }: CardResolution,
    now: number,
  ): string[] {
    const card = offer
      ? { ...stored, title: offer.title, body: offer.body, actions: offer.actions }
      : stored;
    const task = card.taskId ? this.options.tasks.get(card.taskId) : undefined;
    const about = card.taskId
      ? `on ${task?.key || card.taskId} (task_id: ${card.taskId})`
      : "no task";
    const mark = this.readerMark(card);
    // A captain's resolution that chose no action is only ever a live note's
    // own button (INF-2794): Done on a saved answer, which closes its task
    // answered, or Got it on any other note; a declared action spelled
    // `close` is a choice like any other. Putting a card aside resolves
    // nothing (INF-8358). A row saved before its ending was typed reads
    // Done from the line it writes on the task with the note's resolution,
    // never from the task's close: that is recorded only once the crewmate
    // has stopped, and a turn built in between heard Got it (INF-11523).
    // i18n-exempt: the first mate's context line, never shown to a person
    const what =
      ending.how === "chose"
        ? `chose "${mark(card.actions.find((entry) => entry.id === ending.choice)?.label ?? ending.choice)}"`
        : ending.how === "answer-done" ||
            (card.taskId !== undefined &&
              this.options.tasks.capture.cardResolvedAs(
                card.taskId,
                card.id,
                ANSWER_DONE_ACTION_ID,
              ))
          ? "marked the answer Done"
          : "read the note (Got it)";
    // A choice the captain's own command made says so, as a panel's click names its panel.
    const from = through ? `${fromWords(through)}, ` : "";
    const line = `- card ${card.id} (${cardPresentation(card)}) "${mark(card.title)}" ${about}: ${what}, ${from}${ageText(now - resolvedAt)}`;
    // The answers to the body's own questions ride the choice (contract
    // 4.22), indented under it.
    if (!answers?.length) return [line];
    return [
      `${line}, answering its questions:`,
      ...cardAnswerLines(answersWithAuthorWordsMarked(answers, mark)).map(
        (answer) => `  ${answer}`,
      ),
    ];
  }

  /**
   * How a card's own words go into a context line: an unsafe data reader's
   * card's between reader-data marks, the same on every turn, inline after
   * any cut (`contextText` adds the one reminder), and every other card's
   * as written.
   */
  private readerMark(card: Pick<Card, "id" | "author" | "taskId">): (words: string) => string {
    const cards = this.options.supervisor.cards;
    return (words) => cards.threads.servedCardLine(card, words);
  }

  /** A task's title inside a context line, a reader's follow-up's marked (`servedTaskTitle`). */
  private taskTitle(task: { id: string; title: string }): string {
    return servedTaskTitle(task, this.options.tasks.graph, "line");
  }

  private taskCardClickLine(
    { taskId, at, op, panel, through }: TaskCardClick,
    now: number,
  ): string {
    const task = this.options.tasks.get(taskId);
    // A move a panel made on his click names it, so "task card" never says where it did not happen;
    // a move his own command made names it the same way.
    const where = panel ? `from the ${panel} panel` : through ? fromWords(through) : undefined;
    const age = where ? `${where}, ${ageText(now - at)}` : ageText(now - at);
    const what =
      op === "start-again"
        ? `the captain started it again as ${this.options.tasks.graph.replacementOf(taskId) ?? "a new task"} (Start again), ${age}; the old task stays dropped`
        : op === "start-task"
          ? `the captain started it ${where ? "" : "from its task card, "}${age}${task?.status === "active" ? "; a crewmate is on it" : ""}`
          : op === "continue-task"
            ? `the captain told its crewmate to carry on (Continue), ${age}`
            : op === "drop-task"
              ? `the captain dropped it before it started, ${age}`
              : op === "queue-task"
                ? `the captain queued it to start by itself when nothing holds it, ${age}`
                : op === "unqueue-task"
                  ? `the captain moved it back to the backlog; it starts only on request, ${age}`
                  : op === "close-done"
                    ? `the captain closed it as done from its record (Close as done), ${age}; its unmerged work is kept and an open pull request stays open`
                    : `the captain stopped it and dropped it; its unfinished work is kept, ${age}`;
    return `- task ${task?.key || taskId} (task_id: ${taskId}) "${task ? this.taskTitle(task) : ""}": ${what}`;
  }

  /**
   * What happened in the cards' threads since the Firstmate's last turn
   * (cards-as-threads phase 1, the captain's C9 A). A thread message wakes
   * nobody - the captain's words go to the card's author and the author
   * answers there - so this is the only way the Firstmate hears of it, and
   * it costs nothing until the next turn runs anyway.
   *
   * One line per card: who wrote last, the first ~120 characters, how many
   * messages the thread holds, and who owes an answer now - read from the
   * card's current lifecycle (`ThreadOwed`), never from who wrote last, so a
   * captain message a closed or reopened card kept owes nothing. Bounded the
   * way the resolutions beside it are; the task record holds the rest for
   * the `tasks` query when the Firstmate wants more.
   */
  private renderThreadActivity(now: number): string[] {
    const since = Math.max(this.threadsSeenThrough + 1, now - THREAD_CONTEXT_WINDOW_MS);
    const summaries = this.options.supervisor.cards.threadActivitySince(
      since,
      THREAD_CONTEXT_LIMIT,
    );
    if (summaries.length === 0) return [];
    const cards = this.options.supervisor.cards;
    return [
      "thread activity since your last turn (already on the record; not a request - the card's author answers it; each line ends with what its card waits on now, not who wrote last):",
      ...summaries.map(({ card, count, last, owed }) => {
        const task = card.taskId ? this.options.tasks.get(card.taskId) : undefined;
        const about = card.taskId
          ? `on ${task?.key || card.taskId} (task_id: ${card.taskId})`
          : "no task";
        const text = cardMessageText(last);
        const cut = cutText(text.replace(/\s+/g, " ").trim(), THREAD_EXCERPT_CHARS);
        // A line its card read marks any of - an unsafe data reader's, or a
        // reply whose notes carry a reader card's words - is marked whole
        // after the cut, so no cut splits its marks.
        const excerpt =
          cards.threads.servedLine(card, last) === text ? cut : readerDataLine(cut, last.at);
        return `- card ${card.id} "${this.readerMark(card)(card.title)}" ${about}: ${count} message${
          count === 1 ? "" : "s"
        }, last from ${last.who}${last.through ? ` ${fromWords(last.through)}` : ""} ${ageText(now - last.at)} - "${excerpt}" (${THREAD_OWED_WORDS[owed]})`;
      }),
    ];
  }

  /**
   * Every available offering the user has placed in a bucket (premium is
   * opt-in only - the automatic ladder never reaches it), grouped
   * strongest-first. An offering placed in more than one bucket is listed
   * under each. Bucket order and names are the same four words the
   * work-shape tier table and defer_until's bucket:<x> speak, each with the
   * word the captain reads for it (`levelForFirstmate`).
   *
   * Offerings in no bucket (off) get no rows, only one line counting them per
   * provider and naming the read that lists them: a provider can offer
   * hundreds by name, and this context is served on every conversation.
   */
  private modelBucketLines(): string[] {
    const available = this.options.availableModels();
    const availableKeys = new Set(available.map((model) => `${model.provider}/${model.id}`));
    const byBucket = new Map<Slot, string[]>();
    for (const model of this.options.quotaModels()?.models ?? []) {
      const piProvider = servedProviderOf(model.provider);
      const key = servedModelKey(model);
      if (!availableKeys.has(key)) continue;
      const memberSlots = this.options.slotsOf?.({ provider: piProvider, id: model.id }) ?? [];
      if (memberSlots.length === 0) continue;
      const providerName = catalogEntry(piProvider)?.name ?? piProvider;
      for (const slot of memberSlots) {
        const rows = byBucket.get(slot) ?? [];
        rows.push(`  - ${key} "${model.label}" (${providerName})`);
        byBucket.set(slot, rows);
      }
    }
    const off = this.offModelsLine();
    if (byBucket.size === 0)
      return ["- none placed; settings > models assigns a bucket", ...(off ? [off] : [])];
    const lines: string[] = [];
    for (const bucket of SLOTS) {
      const rows = byBucket.get(bucket);
      if (!rows || rows.length === 0) continue;
      lines.push(
        `${levelForFirstmate(bucket)}${bucket === PREMIUM_SLOT ? " (crew: never picked automatically)" : ""}:`,
      );
      lines.push(...rows);
    }
    if (off) lines.push(off);
    return lines;
  }

  /**
   * The off offerings' count line. While nothing placed is available routing
   * stands on a fallback rung that does route them, so the line says which
   * (`ModelSlots.routable`).
   */
  private offModelsLine(): string | undefined {
    const view = this.options.offeredModels?.();
    if (!view) return undefined;
    const perProvider = new Map<string, number>();
    for (const row of offModelsOf(view))
      perProvider.set(row.providerLabel, (perProvider.get(row.providerLabel) ?? 0) + 1);
    if (perProvider.size === 0) return undefined;
    const counts = [...perProvider]
      .map(([provider, count]) => `${count} on ${provider}`)
      .join(", ");
    // i18n-exempt: the model list's line, served only to the first mate's model
    const read = `${inSeatCommands("app_state read models.offered")} lists their keys and names`;
    const rung = this.options.routingRung?.() ?? "placed";
    // i18n-exempt: the model list's line, served only to the first mate's model
    if (rung === "placed") return `off, run only when named: ${counts} - ${read}`;
    // i18n-exempt: the model list's line, served only to the first mate's model
    const fallback =
      rung === "starter"
        ? "the starter levels new sign-ins get"
        : `every ${rung === "listed" ? "listed" : "signed-in"} model at ${levelForFirstmate("medium")}`;
    // i18n-exempt: the model list's line, served only to the first mate's model
    return `nothing placed, so automatic routing uses ${fallback}; all offered also run when named: ${counts} - ${read}`;
  }

  /** The snapshot whose lifetime is the current model context, not an app setting. */
  private projectScopes(
    repos: readonly RepoView[],
    projects: ReadonlyMap<string, ProjectRecord | undefined>,
    compact: boolean,
  ) {
    const rows = repos
      .filter((repo) => repo.kind !== "personal")
      .map((repo) => ({
        repo_id: repo.id,
        name: repo.name,
        ...projectFact(repo, projects.get(repo.id)),
        scope: repo.scope || "not set",
        // What decides how its work merges, which its row in repos gives a new conversation.
        ...(compact
          ? { delivery: repo.delivery, autonomy: repo.autonomy, rigor: repo.rigor ?? "" }
          : {}),
      }));
    return compact ? oneTable(rows) : rows;
  }

  /**
   * The project filter's line (INF-6860, the captain's answers: scope new
   * work, answers and actions, naming what it left out; a phone message
   * at All projects covers every project, and one focused on a project says
   * its phone's filter, INF-2820 piece 2). Which words outrank the filter is the first
   * mate's judgment, so the order rides the line and the host parses none.
   */
  private projectFilterLine(filter: ProjectFilter | undefined): string | undefined {
    if (filter === "all")
      // i18n-exempt: the project filter line, served only to the first mate's model
      return "All projects - the project filter at the top of the captain's window shows every project, so nothing narrows new work, answers or actions";
    const project =
      filter && filter !== "phone" ? this.options.tasks.projects.get(filter.project) : undefined;
    const phone = filter === "phone" || (typeof filter === "object" && filter.phone === true);
    // A phone lets go of a project it no longer offers, so a project the board cannot name reads as All projects there.
    if (phone && (!project || project.archivedAt !== null))
      // i18n-exempt: the project filter line, served only to the first mate's model
      return "every project - the captain's latest message came from their phone, whose project filter is at All projects and shows every project, so nothing narrows new work, answers or actions";
    if (!project || project.archivedAt !== null) return undefined;
    // i18n-exempt: the project filter line, served only to the first mate's model
    const onPhone = "the project filter on the captain's phone, which they wrote from";
    // i18n-exempt: the project filter line, served only to the first mate's model
    const inWindow = "the project filter at the top of the captain's window";
    const where = phone ? onPhone : inWindow;
    // i18n-exempt: the project filter line, served only to the first mate's model
    return `${project.key} "${project.name}" - ${where}. What decides a message's project, strongest first: a project, repository or task their words name; the card they replied under; the shown record or card; this filter. Where nothing stronger names one, new work goes in ${project.key}, answers cover ${project.key}'s work and say how much waits elsewhere, and actions on many tasks act on ${project.key}'s alone and name what they left out. Say in a few words when the filter decided something they did not say. Never change the filter; only the captain does`;
  }

  /**
   * Where the captain's input came from (INF-9312 Part 1, docs/devices.md
   * "Where the captain is"): served on a captain turn only while another
   * computer or phone is paired. Which computer the words mean stays the
   * first mate's judgment.
   */
  private captainAtLine(place: CaptainInputPlace | undefined, now: number): string | undefined {
    if (!place) return undefined;
    if (place.kind === "computer") {
      // i18n-exempt: served only to the first mate's model
      return `${place.name} - the captain wrote or clicked from that computer's window. A window's own setting (window true in ${seatTool("app_state")}) goes to ${place.name} via ${seatTool("app_change")} computer unless their words name another computer`;
    }
    if (place.kind === "home") {
      const label = place.name ? `${place.name}, ${HOME.the}` : HOME.the;
      // i18n-exempt: served only to the first mate's model
      return `${label} - the captain wrote or clicked from the window here on this computer. Omit ${seatTool("app_change")} computer for a window's own setting unless their words name another computer`;
    }
    // i18n-exempt: served only to the first mate's model
    const base = `${place.name}, a phone - window settings belong to a computer, not a phone`;
    if (!place.lastComputer) return base;
    const lastLabel =
      place.lastComputer.kind === "home"
        ? place.lastComputer.name
          ? `${place.lastComputer.name}, ${HOME.the}`
          : HOME.the
        : place.lastComputer.name;
    // i18n-exempt: served only to the first mate's model
    return `${base}. The computer whose window they last used was ${lastLabel}, ${ageText(Math.max(0, now - place.lastComputer.at))}`;
  }

  /**
   * The complete context block, as a context that has read nothing would
   * get it. Small on purpose: crew_status and the read tools are the query
   * side. The marker stays plain model-facing
   * wording; every byte after it is one TOON-encoded JavaScript object.
   */
  buildContextBlock(
    visibleCardId?: string,
    hintTaskId?: string,
    about?: AboutCard,
    pastCardId?: string,
    filter?: ProjectFilter,
  ): string {
    const parts = this.options.tasks.readProjection(() =>
      this.contextParts(visibleCardId, hintTaskId, about, pastCardId, filter),
    );
    const { payload } = new ContextDelivery().render(parts.saved);
    return contextText({ delivery: inSeatCommands(DELIVERY_COMPLETE), ...payload, ...parts.turn });
  }

  /**
   * A context's two halves (INF-1712): the saved facts, which a model
   * context reads whole once and then only as they change
   * (`ContextDelivery`), and this input's own facts - what the captain did
   * and what the turn points at - which every input carries.
   */
  private contextParts(
    visibleCardId?: string,
    hintTaskId?: string,
    replied?: AboutCard,
    pastCardId?: string,
    filter?: ProjectFilter,
    sourceFacts?: SelfSourceFacts,
    captainPlace?: CaptainInputPlace,
  ): {
    saved: Record<string, ContextSection>;
    turn: Record<string, unknown>;
    told: TurnOrigin[];
  } {
    // Taken before anything below reads: a home's first reading of a setting can save its default, which voids them.
    const ahead = this.ahead.take();
    const repos = this.options.repos.list();
    const projects = this.options.tasks.projects.forRepos(repos.map((repo) => repo.id));
    const schedules = this.options.scheduler?.list() ?? [];
    const outcomes = this.options.supervisionLog?.(5) ?? [];
    // The stack once per build, as the author wrote each card: the lines
    // below read a card's id, task, author, title, body and actions, which
    // the full presentation (`snapshot`) only adds to, and that walks each
    // card's task origins and seen marks (INF-15626).
    const stage = this.options.supervisor.cards.taskSnapshot();
    const shown =
      visibleCardId !== undefined ? stage.find((card) => card.id === visibleCardId) : undefined;
    // An ended card still on the captain's screen keeps its thread with its
    // author (docs/card-authoring.md, "A card its author ended while the
    // captain had seen it"), so a reply under it is about it as under an open one.
    const aboutCard = replied
      ? (this.options.supervisor.cards.snapshot().find((card) => card.id === replied.cardId) ??
        this.options.supervisor.cards.ended.get(replied.cardId))
      : undefined;
    const requiredActionTask =
      aboutCard?.taskId && this.options.tasks.get(aboutCard.taskId)?.delivery?.captainAction
        ? aboutCard.taskId
        : undefined;
    // INF-1137 friction 2: guidance belongs to this conversation, not the
    // fixed instructions every unrelated turn pays for.
    const stepSite = requiredActionTask
      ? crewBrowserSite(this.options.tasks.get(requiredActionTask)?.delivery?.captainAction)
      : undefined;
    const requiredActionGuide = requiredActionTask
      ? // i18n-exempt: the about line, served only to the first mate's model
        `; required captain action task_id ${requiredActionTask}. Answer with ${seatTool("emit_card")} using this same id, task_id and reply; the host preserves instructions and controls. For failure, read the output, arrange repair through the crew and keep repair status in this thread. On the captain’s ask, or when another task does this work, use ${seatTool("update_task")} drop with a reason; name that task with replaced_by. When its thread shows the step must wait for something first, or the captain puts it off until something happens, record that wait this turn, as the outside-actions guide says; only a recorded wait brings its card back, and ${seatTool("close_card")} on it with none is refused. For a release, ${seatTool("link_tasks")} blocks from the task whose change it needs, then ${seatTool("update_task")} side_effect true with moment tag and a moment_tag read from the person's words, or from the project's own tag names when they name no kind of release. For other work, ${seatTool("link_tasks")} blocks from the task that does or watches it. For an outside event, ${seatTool("update_task")} hold with on_event naming an event that tells only the outcome it needs, such as a run that succeeds, for a run not yet started; a run already going or to be re-run takes the link from a crew task watching it. The card comes down by itself while the wait holds and comes back when it clears. When the captain should read that wait on the card, name it in the step's words with ${seatTool("update_task")} revise_required_action. Never confirm for the captain.${
          stepSite
            ? // i18n-exempt: the about line, served only to the first mate's model
              ` Its "${stepSite.label}" choice asks the crew to do this step on ${stepSite.site} in a task's browser: start a crewmate task with the step's words, which asks the captain there only for a sign-in, a code, a payment or a choice, then drop this step with replaced_by naming it.`
            : ""
        }`
      : "";
    // A host card naming the first mate as its answerer: every host card
    // but a crewmate's ask and one taking no reply (`withHostAnswerer`).
    const hostAlertGuide =
      aboutCard?.author === "host" && aboutCard.answeredBy === "firstmate"
        ? `; the app's own card${aboutCard.taskId ? `, task_id ${aboutCard.taskId}` : ""}, which you answer and cannot revise: any act it asks goes through your tools, and its buttons stay the captain's`
        : "";
    // Only a line naming the captain's message answers it; the closing
    // words are a line that leaves it open (the captain's "Only a line that
    // says it answers it; a handoff stays open"). The line is the one the
    // message was saved as, never the card's newest (INF-6115 piece 3).
    const asked = aboutCard ? replied?.line : undefined;
    // The sign-off is said only where the host would take it: a reply under
    // the first mate's own card that nothing only the captain's click ends
    // (INF-6317 part 1). Whether the words say "done" is
    // its judgment; the host never reads them.
    const signOffGuide =
      asked !== undefined &&
      !aboutCard?.ended &&
      firstmateSignOffRefusal({
        card: aboutCard,
        answersMessage: asked,
        waitingOn: asked,
      }) === undefined
        ? // i18n-exempt: the about line, served only to the first mate's model
          `; when their words, however put, say they need nothing more from this card and ask, correct or approve nothing, pass signs_off true with that reply instead of ${seatTool("close_card")}`
        : "";
    // The settles mark is said only where the host would take it, as the
    // sign-off is (#454): whether the words decide the question is the
    // first mate's judgment.
    const settleGuide =
      asked !== undefined &&
      !aboutCard?.ended &&
      firstmateSettleRefusal({
        card: aboutCard,
        answersMessage: asked,
        waitingOn: asked,
        interim: false,
        reason: "settled",
        signsOff: false,
        consent: false,
      }) === undefined
        ? // i18n-exempt: the about line, served only to the first mate's model
          "; when their words decide what this decision asks, however put, pass settles with that reply, naming what they decided: its choices go and their message is its answer"
        : "";
    // The puts_off mark is said only where the host would take it, as the
    // settles mark is (INF-13176): whether the words ask to see the card
    // later, and when, is the first mate's judgment.
    const putOffGuide =
      asked !== undefined &&
      !aboutCard?.ended &&
      putOffRefusal({
        caller: { actor: "firstmate" },
        card: aboutCard,
        record: aboutCard?.taskId ? this.options.tasks.get(aboutCard.taskId) : undefined,
        answersMessage: asked,
        waitingOn: asked,
        interim: false,
        settles: false,
        signsOff: false,
      }) === undefined
        ? // i18n-exempt: the about line, served only to the first mate's model
          "; when their words ask to see this card later, however put, pass puts_off with that reply naming the moment: the same card comes back then, so never promise to raise it yourself"
        : "";
    // i18n-exempt: the about line, served only to the first mate's model
    const endedGuide = !aboutCard?.ended
      ? ""
      : aboutCard.ended.by === "host"
        ? "; its task closed before the captain answered, so nothing on it was done, and it stays on the captain's screen marked ended"
        : "; its author ended it, and it stays on the captain's screen marked ended";
    const answerGuide =
      asked !== undefined
        ? ` as message ${asked}; answer it with an ${seatTool("emit_card")} reply on this id naming answers_message ${asked}, since your closing words alone leave it open; when your reads leave its question open, start the read that settles it first (a steer's response_context names this card and message), and that reply says what you started${signOffGuide}${settleGuide}${putOffGuide}`
        : "";
    const aboutCardLine = aboutCard
      ? `about: card ${aboutCard.id} (${cardPresentation(aboutCard)}) "${this.readerMark(aboutCard)(aboutCard.title)}" - the captain replied in its thread${answerGuide}${endedGuide}${requiredActionGuide}${hostAlertGuide}`
      : undefined;
    const maybeCard = aboutCardLine
      ? undefined
      : shown
        ? maybeCardContextLine(shown, this.readerMark(shown))
        : undefined;
    // The task the turn points at (the open card, or the record card): the
    // fallback prefers it, and the agent should pass its task_id (P1). A
    // Firstmate-card reply names the card instead - that card IS the topic.
    const hinted = hintTaskId ? this.options.tasks.get(hintTaskId) : undefined;
    const past = pastCardId ? this.options.supervisor.cards.past(pastCardId) : undefined;
    const pastLine = past
      ? `past card ${past.id} "${this.readerMark(past)(past.title)}" (${inLanguage(SOURCE_LANGUAGE, () => pastCardEndingWords(past))}) - the captain is reading it as history${
          hinted ? ` on ${hinted.key || hinted.id}` : ""
        }; it is closed and nothing on it can be clicked, so any change comes through your tools`
      : undefined;
    const about =
      aboutCardLine ??
      pastLine ??
      (hinted
        ? `about: ${hinted.key || hinted.id} "${this.taskTitle(hinted)}" (${indexStatus(hinted)}) - task_id ${hinted.id}; the open card points at it`
        : undefined);
    const filterLine = this.projectFilterLine(filter);
    const captainAt = this.captainAtLine(captainPlace, this.now());
    // The first mate reads every standing direction whoever's words the turn
    // carries: reading one grants nothing.
    const standing = this.options.knowledge?.directions.standing({
      kind: "firstmate",
      origin: "agent",
      canCreate: false,
    });
    const surfaces = this.renderSurfaces();
    const integrations = this.options.integrations?.rosterLine();
    const { lines: captainResolutions, told } = this.renderCaptainResolutions(Date.now());
    const backlog = this.backlogRows();
    const threadActivity = this.renderThreadActivity(Date.now());
    const firstRun = this.options.settings.getFirstRun();
    const introductionId = firstRun.welcomeCardId;
    const introduction = introductionId
      ? this.options.tasks.capture.taskForCard(introductionId)
      : undefined;
    const computerVersions = this.options.computerVersions?.();
    const compact = this.delivery.compact;
    // Each in one form for as long as the conversation builds on a compact context, so a
    // section that did not change never reads as changed.
    const directions =
      standing && (compact ? directionsTable(standing) : renderDirections(standing));
    // Lines are read only for the one context that carries them.
    const lines = this.linesNext;
    const openAsks = ahead?.asks ?? this.openAskRows(stage);
    const whole = (value: unknown): ContextSection => ({ kind: "whole", value });
    const rows = (
      entries: readonly ContextRow[],
      shape: { rolling?: true; lines?: string; lineId?: string } = {},
    ): ContextSection => ({ kind: "rows", rows: entries, ...shape });

    // Plain JavaScript values; the whole payload goes to the TOON encoder at
    // once (`contextText`). No section concatenates its own syntax into the
    // envelope.
    const saved: Record<string, ContextSection> = {
      project_scopes: whole({
        note: "Project scopes: use these to choose where new work goes. Not repeated until a project or scope changes, or this context is lost.",
        projects: this.projectScopes(repos, projects, compact),
      }),
      repos: rows(
        repos.map((repo) => ({
          id: repo.id,
          value: {
            name: repo.name,
            repo_id: repo.id,
            ...projectFact(repo, projects.get(repo.id)),
            path: repo.path,
            setup: repo.setupKind,
            workspace: repo.kind,
            // Where the project lives and, where its changes go there, the
            // app's sign-in (git integration PR 1.3).
            lives: this.livesFact(repo),
            // The computer keeping its folder, and where its tasks run (INF-567).
            ...this.placesFact(repo),
            ...(repo.kind === "personal"
              ? { delivery: "builds in place" }
              : {
                  delivery: repo.delivery,
                  autonomy: repo.autonomy,
                  ...(repo.rigor ? { rigor: repo.rigor } : {}),
                }),
          },
          // project_scopes names every project but a personal one, whose row goes whole.
          ...(lines && repo.kind !== "personal" ? { line: { repo_id: repo.id } } : {}),
        })),
        { lines: "project_scopes" },
      ),
      crew: rows(ahead?.rows ?? this.rosterRows(undefined, lines ? stage : undefined), {
        lines: "crew_lines",
        lineId: "key",
      }),
      // Beside the lines it governs: said only in `delivery`, the model steered from a line.
      crew_lines_note: whole(compact ? inSeatCommands(CREW_LINES_NOTE) : undefined),
      // Served only while another computer runs work, so one computer pays nothing (INF-992).
      computers: whole(
        this.options.supervisor.placement.computersListed()
          ? [
              inSeatCommands(COMPUTERS_RULE),
              ...(this.options.supervisor.placement.everyComputerTakesCardFiles()
                ? [CARD_FILES_RULE]
                : []),
              ...(computerVersions?.some((line) => line.ssh)
                ? [inSeatCommands(SSH_REACH_RULE)]
                : []),
            ].join(" ")
          : undefined,
      ),
      own_build_note: whole(computerVersions ? OWN_BUILD_NOTE : undefined),
      computer_versions: whole(computerVersions),
      secrets_locked: whole(
        this.options.secretAsks?.restartLocked?.()
          ? // i18n-exempt: served to the first mate model, not shown to a person
            "Secrets started locked on Linux. Point the captain to the unlock card in any computer’s window, or Settings → Secrets if hidden. Never write an unlock script or ask for the password."
          : undefined,
      ),
      // Per project, so a count that moves sends that project's count alone (INF-16819).
      backlog_note: whole(backlog.length > 0 ? inSeatCommands(BACKLOG_NOTE) : undefined),
      backlog: rows(backlog),
      // Every task assigned to the first mate stays listed until it closes
      // it (part 1 of INF-8221's plan, and the captain's "build it" on it):
      // whole in each new conversation and after each fold, then as it changes.
      firstmate_tasks: rows(this.firstmateTaskRows()),
      // Beside the rows it points into, so a bring-up never browses the
      // catalog for its move.
      open_cards_note: whole(inSeatCommands(OPEN_CARDS_NOTE)),
      open_cards: rows(this.openCardRows(stage, lines), { lines: "open_card_lines" }),
      // By ask id, so a wake sends only the messages that changed (INF-8684's
      // fix 2). The count past the listed few sits apart from the note, so a
      // count that moves never resends the note's words (INF-16819).
      open_asks_note: whole(openAsks.note),
      open_asks_unlisted: whole(openAsks.unlisted),
      open_asks: rows(openAsks.rows, { lines: "open_ask_lines" }),
      introduction: whole(
        introduction && introductionId
          ? {
              card_id: introductionId,
              title: introduction.title,
              body: introduction.outcome,
              already_created: true,
            }
          : firstRun.greetingState === "stage"
            ? {
                surface: "stage",
                title: STAGE_GREETING_TITLE,
                body: STAGE_GREETING_ANSWER,
                already_created: true,
              }
            : undefined,
      ),
      schedules: rows(
        schedules.map((record) => ({
          id: record.id,
          value: {
            id: record.id,
            timing: scheduleTextOf(record),
            prompt: cutText(record.prompt, 80),
          },
        })),
      ),
      // Rolling: a wake adds the new outcome alone, and the oldest drops off unannounced (INF-16819).
      recent_fleet_outcomes: rows(
        outcomes.map((outcome) => ({
          id: String(outcome.id),
          value: {
            verdict: outcome.verdict,
            task_id: outcome.taskId,
            summary: cutText(outcome.summary, 100),
          },
        })),
        { rolling: true },
      ),
      directions: whole(directions),
      // How much is saved, never a saved word: the first mate searches when a
      // message needs it (docs/knowledge.md, "Knowledge as needed").
      saved_knowledge: whole(
        this.options.knowledge
          ? contextSavedKnowledge(savedKnowledge(this.options.knowledge))
          : undefined,
      ),
      surfaces: whole(surfaces),
      // One name per connected integration; its actions are read on request.
      integrations: whole(integrations),
      models_by_intelligence_bucket: whole(this.modelBucketLines()),
      // Sent again only when an account's typed state changes; percentages are read by lookup
      // between (INF-16819, DELIVERY_COMPLETE).
      quota: {
        kind: "whole",
        value: this.options.quotaLine(),
        ...(this.options.quotaState ? { same: this.options.quotaState() } : {}),
      },
      // The zone CARD_AUTHORING's time rule says times in (FI3-1006).
      captain_time_zone: whole(timeZoneFact(this.now())),
      // The language CARD_AUTHORING's language rule says cards and replies in (INF-3674).
      captain_language: whole(captainLanguageFact()),
      self_source: whole(this.options.selfSourceDir),
      self_source_facts: whole(sourceFacts ?? this.options.selfSourceFacts?.() ?? null),
      // Saved, not per input, so a filter that stays put goes once (INF-16819).
      project_filter: whole(filterLine),
    };
    const turn = {
      // When this input's facts were read: the times above count from it.
      as_of: new Date(this.now()).toISOString(),
      ...(captainResolutions.length > 0 ? { captain_resolutions: captainResolutions } : {}),
      ...(threadActivity.length > 0 ? { thread_activity: threadActivity } : {}),
      ...(maybeCard ? { visible_card_hint: maybeCard } : {}),
      ...(about ? { about } : {}),
      ...(captainAt ? { captain_at: captainAt } : {}),
    };
    return { saved, turn, told };
  }

  /**
   * Where a project lives, as the context's `lives` fact (git integration
   * PR 1.1, sign-in added by PR 1.3): the host's kind from its origin -
   * github, gitlab, bitbucket, git, or none for a project kept only on
   * this Mac - and, only where the project's changes go there, the app's
   * sign-in: `github (signed in as octo)`, `github (not signed in)`. A
   * project whose work goes straight in never needs a sign-in, so its fact
   * names none (the captain's constraint: a host is never required); a
   * plain host names its address, which is all there is to know about it.
   */
  /** A project's folder computer and where its tasks run, while another computer runs work. */
  private placesFact(repo: RepoView): { folder_on?: string; tasks_run_on?: string } {
    const places = this.options.supervisor.placement.projectPlaces(repo);
    return places ? { folder_on: places.folder, tasks_run_on: places.tasks } : {};
  }

  private livesFact(repo: RepoView): string {
    const host = repo.host;
    if (!host) return "none";
    if (repo.kind === "personal" || !opensPullRequest(repo.delivery)) return host.kind;
    const signIn = host.name
      ? this.options.forges?.signInOn(host.name, repo.forgeAccount)
      : undefined;
    if (signIn === undefined) {
      // A plain host has no name of its own but its address.
      const place = forgePlace({ kind: host.kind, host: host.name });
      return place && place === host.name ? `${host.kind} (${place})` : host.kind;
    }
    if (signIn === null) return `${host.kind} (not signed in)`;
    const who = signIn.login ? `signed in as ${signIn.login}` : "signed in";
    if (signIn.state === "needs_reauth") {
      return `${host.kind} (${signIn.name} no longer accepts the sign-in)`;
    }
    if (signIn.state === "unavailable") return `${host.kind} (${who}; not reachable just now)`;
    return `${host.kind} (${who})`;
  }

  /**
   * The captain's surfaces (talk-to-personalize Step 1): the theme and every
   * panel with its rail, position, place in its slot and visibility under
   * the layout, in the layout's own order (INF-2344) - bounded, one row per
   * surface, each carrying the id `personalize` takes. Absent in a build
   * with no personalize tool.
   */
  private renderSurfaces(): Record<string, unknown> | undefined {
    const personalize = this.options.personalize;
    if (!personalize) return undefined;
    const preferences = personalize.preferences.get();
    const personal = personalize.personal();
    const all = listSurfaces(preferences.layout, personal, personalize.gates());
    const mounts = personalize.mounts?.() ?? null;
    // The captain's own panels and the ones added, a runbook's included.
    const personalSurfaces = all.filter((surface) => surface.kind !== "app");
    const listed = new Set(personalSurfaces.slice(0, SURFACES_CONTEXT_LIMIT));
    const shown = all.filter((surface) => surface.kind === "app" || listed.has(surface));
    const omitted =
      personalSurfaces.length - Math.min(personalSurfaces.length, SURFACES_CONTEXT_LIMIT);
    const panelsOff = panelsOffLine(preferences.panels);
    const refused = refusedRunbookPanels(personal);
    return {
      // i18n-exempt: the first mate's context note, served only to its model
      description: `${seatTool("app_change")} panel and ${seatTool("personalize")} remove act on these ids`,
      theme: preferences.appearance.theme,
      panels: shown.map((surface) => {
        const failing = servedFailingReads(surface, personal);
        return {
          id: surface.id,
          title: surface.title,
          ...surfaceOwner(surface, personal),
          rail: surface.placement.x,
          position: surface.placement.y,
          // Its place in that slot, from the top: "2 of 3".
          ...(surface.place ? { order: surface.place, of: surface.of } : {}),
          // The window's own word on it (docs/personal-panels.md, "Placed on the rail").
          state: surfaceState(surface, mounts),
          ...(failing ? { reads_failing: failing } : {}),
        };
      }),
      ...(omitted > 0 ? { personal_panels_omitted: omitted } : {}),
      // A runbook's panel left off, beside the one that holds its id (docs/runbooks.md, "Panels").
      ...(refused.rows.length > 0 ? { refused_runbook_panels: refused.rows } : {}),
      ...(refused.more > 0 ? { refused_runbook_panels_omitted: refused.more } : {}),
      ...(panelsOff ? { panels_off: panelsOff } : {}),
    };
  }

  /**
   * The captain's sequences (docs/sequences.md), read at each idle boundary
   * and served after the prompt. Created on first use, because the personal
   * workspace is an option the constructor has not unpacked yet.
   */
  private sequences: SequencesSource | undefined;
  /** The fallback last announced, so a broken file is one feed line, not one per turn. */
  private sequencesFallback: SequencesFallback | undefined;

  servedSequences(): ServedSequences {
    const read = this.readSequences();
    const text = inSeatCommands(read.text);
    // A seat that changes words must be served the guide again, so the digest follows the words.
    return text === read.text ? read : { ...read, text, sha: sequencesSha(text) };
  }

  private readSequences(): ServedSequences {
    if (this.options.runbooks) return this.options.runbooks.firstmate();
    this.sequences ??= new SequencesSource(this.options.personalize?.personalWorkspaceDir);
    const served = this.sequences.current();
    if (served.fallback !== this.sequencesFallback) {
      this.sequencesFallback = served.fallback;
      if (served.fallback) {
        this.options.broadcastEvent({
          type: "firstmate_note",
          text: `Your instructions on how to approach work could not be used (${SEQUENCES_FALLBACK_WORDS[served.fallback]}); following the built-in ones`,
        });
      }
    }
    return served;
  }

  /**
   * The captain's messages that have not ended on an answer they accepted
   * (INF-1610, docs/task-capture.md "How a message ends"), newest first and
   * bounded (`OPEN_ASKS_LISTED`): so "what is still open?" needs no
   * crewmate, one row per message by its id. A message the notice answered stays listed while its notice
   * is up. Answered ones are read through the tasks tool. After a fold every
   * one is listed, as its line in the context that carries lines: the summary
   * may have lost the older ones' words too.
   */
  private openAskRows(stage: readonly Card[]): OpenAskRows {
    const all = this.delivery.compact;
    const openWork = this.linesNext ? this.openWork() : undefined;
    const ending = this.options.supervisor.askEnding;
    const capture = this.options.tasks.capture;
    const shown = new Set(stage.map((card) => card.id));
    const row = (ask: AskRecord, state: string, running: string[] = []) => ({
      ask_id: ask.id,
      sent: new Date(ask.at).toISOString(),
      state,
      ...(running.length > 0 ? { running } : {}),
    });
    let open = 0;
    const rows: ContextRow[] = [];
    try {
      const unended = capture.openThreadAsks();
      const found: { ask: AskRecord; state?: string }[] = [
        ...asksInTurn(
          this.options.tasks,
          unended.map((ask) => ({ ask })),
        ).map((ask) => ({ ask, state: IN_TURN })),
        ...unended.map((ask) => ({ ask })),
        ...capture
          .listAsksByDelivery("unresolved")
          .filter((ask) => ask.followed && ask.noticeCardId && shown.has(ask.noticeCardId))
          .map((ask) => ({
            ask,
            state: `unanswered: the app's notice ${ask.noticeCardId} is up`,
          })),
      ].sort((a, b) => b.ask.at - a.ask.at);
      // The three readings above are taken apart, and a delivered row id must
      // name one row, so the first reading of each message stands.
      const unique = new Map<string, { ask: AskRecord; state?: string }>();
      for (const entry of found) if (!unique.has(entry.ask.id)) unique.set(entry.ask.id, entry);
      open = unique.size;
      const listed = all ? [...unique.values()] : [...unique.values()].slice(0, OPEN_ASKS_LISTED);
      // A thread is every task its message caused, so only the listed ones are
      // walked, once: walking all 126 open messages on a record the captain's
      // size took a third of a context's time (INF-17270). A context that
      // lists them all has them read ahead of its turn (`ContextReadAhead`).
      const threads = new Map(
        ending
          .threadsFor(listed.flatMap(({ ask, state }) => (state === undefined ? [ask] : [])))
          .map((thread) => [thread.ask.id, thread] as const),
      );
      for (const { ask, state } of listed) {
        const thread = threads.get(ask.id);
        rows.push({
          id: ask.id,
          value: thread ? row(ask, ...this.threadWords(thread)) : row(ask, state ?? IN_TURN),
          ...(openWork ? { line: askLine(openWork, ask, thread ?? state ?? IN_TURN) } : {}),
        });
      }
    } catch (caught) {
      console.warn("[firstmate] the open messages could not be read:", caught);
      return { rows: [] };
    }
    if (rows.length === 0) return { rows: [] };
    const more = open - rows.length;
    return {
      // i18n-exempt: the first mate's context note, served only to its model
      note: `open_asks lists the captain's messages not yet answered on a card they accepted, one per row by ask_id, ${
        all
          ? "every one, newest first; open_ask_lines gives how each one's words begin. A row leaves when its message ends."
          : `at most the newest ${OPEN_ASKS_LISTED}, by when each was sent; their words are in your conversation. A row leaves when its message ends or newer ones push it past the listed few.`
      } Each ends on its own accepted answering card; two messages about one task can end on the same card. ${seatTool("open_work")} reads every one, with its words.`,
      ...(more > 0 ? { unlisted: `${more} more, older, are not listed.` } : {}),
      rows,
    };
  }

  /** Where a message's thread stands, in the row's words, and its work still running. */
  private threadWords(thread: AskThread): [state: string, running: string[]] {
    const ending = this.options.supervisor.askEnding;
    const state = ending.state(thread);
    const live = ending.listedWork(thread).filter((task) => !TaskService.isClosed(task));
    return [
      state.kind === "working"
        ? "working"
        : state.kind === "waiting"
          ? `waiting on the captain: card ${state.cardId}`
          : state.kind === "accepted"
            ? "answer accepted"
            : "no answer yet",
      live
        .slice(0, 4)
        .map(
          (task) =>
            `${task.key || task.id}: ${this.taskTitle({ id: task.id, title: cutText(task.title, 80) })}`,
        ),
    ];
  }

  /** The started tasks in the order their rows go. */
  private roster(): TaskRecord[] {
    return this.options.tasks
      .listActive()
      .slice()
      .sort((a, b) => a.priority - b.priority || a.createdAt - b.createdAt);
  }

  /**
   * The roster (INF-1712): every started task that has not closed - running,
   * idle, paused, held or on a computer out of reach - read from the task
   * record, with the crew's facts where the supervisor has them. Unstarted
   * work is the backlog's count, read by lookup. Times are the times they
   * run from, so a row changes when its facts do, never with the clock.
   * A field that is only a clock - the report time, the since-times of a
   * line wait and a job, a check-back's time - decides nothing by its time
   * (`same`), so it is sent again only when its words move or the row goes
   * whole (INF-16819); `crew_status` reads it now. Given the open cards, a
   * task with nothing under way also names its line for a fold's context.
   */
  private rosterRows(records = this.roster(), lineCards?: readonly Card[]): ContextRow[] {
    const asking = new Set(
      lineCards?.flatMap((card) =>
        card.taskId && cardPresentation(card) === "decision" ? [card.taskId] : [],
      ),
    );
    const crew = new Map(
      this.options.supervisor.facts.startedCrew(records).map((entry) => [entry.taskId, entry]),
    );
    const iso = (at: number) => new Date(at).toISOString();
    return records.map((record) => {
      const entry = crew.get(record.id);
      const times = entry?.times ?? {};
      const answer = this.options.supervisor.cards.answerNoteForTask(record.id);
      const graph = this.indexGraphNote(record).replace(/^ \[|\]$/g, "");
      return {
        id: record.id,
        value: {
          task_id: record.id,
          ...(record.key ? { key: record.key } : {}),
          ...(record.kind === "work" ? {} : { kind: record.kind }),
          status: entry?.status ?? indexStatus(record),
          title: this.taskTitle(record),
          ...(answer
            ? {
                answer_waiting: {
                  since: iso(answer.createdAt),
                  completion: "Done in its record; time does not close it",
                },
              }
            : {}),
          repo:
            entry?.repoName ??
            (record.repoId ? this.options.repos.get(record.repoId)?.name : undefined) ??
            "default workspace",
          // The computer it runs on, while another computer runs work (INF-992).
          ...(entry?.computer ? { runs_on: entry.computer } : {}),
          ...(entry?.away ? { away: entry.away } : {}),
          // The model it runs on, so a start on the model asked for needs no wake (INF-5123).
          ...(record.model ? { model: record.model } : {}),
          ...(graph ? { graph } : {}),
          // The backlog gate's since-time, never its age, which moves every minute.
          ...(entry?.gate ? { gate: times.gate ?? entry.gate } : {}),
          ...(entry?.hold ? { hold: entry.hold } : {}),
          ...(entry?.rigor ? { rigor: entry.rigor } : {}),
          ...(entry?.autonomy === undefined ? {} : { autonomy: entry.autonomy }),
          ...(entry?.review ? { review: entry.review } : {}),
          ...(entry?.thread ? { thread: entry.thread } : {}),
          ...(entry?.restart ? { restart: entry.restart } : {}),
          // Times to count from as_of, never guess (INF-1244).
          ...(times.stalledSince !== undefined
            ? {
                stalled: `idle since ${iso(times.stalledSince)} · ${times.stalledWakes ?? 0} wake${times.stalledWakes === 1 ? "" : "s"}`,
              }
            : {}),
          ...(times.jobSince !== undefined
            ? {
                // i18n-exempt: served to the first mate, which reads English
                job: `${times.jobWaiting ? "waiting in line" : "running"} since ${iso(times.jobSince)}: ${times.job ?? ""}`,
              }
            : {}),
          // What a quiet turn waits on, once the twenty-minute check named it (INF-2603).
          ...(times.calls?.length || times.steersUnread
            ? {
                waiting: [
                  ...(times.calls ?? []).map(
                    (call) =>
                      `inside ${call.tool} since ${iso(call.since)}${call.step ? ` at ${call.step}` : ""}`,
                  ),
                  ...(times.steersUnread
                    ? [
                        `${times.steersUnread} steer${times.steersUnread === 1 ? "" : "s"} unread since ${iso(times.steersSince ?? 0)}`,
                      ]
                    : []),
                ].join("; "),
              }
            : {}),
          ...(times.line
            ? {
                // i18n-exempt: served to the first mate, which reads English
                line_wait: `waiting since ${iso(times.line.since)} in ${times.line.computer}'s heavy-run line`,
              }
            : {}),
          ...(times.reportedAt !== undefined ? { reported_at: iso(times.reportedAt) } : {}),
          ...(times.checkBackUntil !== undefined
            ? { check_back: `${iso(times.checkBackUntil)}: ${times.checkBackFor ?? ""}` }
            : {}),
          ...(entry?.override ? { override: entry.override.passes } : {}),
          ...(entry?.allowed
            ? { allowed: entry.allowed.map((yes) => `${yes.card}: ${yes.covers}`) }
            : {}),
        },
        same: {
          reported_at: null,
          line_wait: times.line?.computer ?? null,
          // Its run's admission moves the words, so the row says it once it runs.
          job:
            times.jobSince === undefined
              ? null
              : // i18n-exempt: a change key for the first mate's crew row, never shown to a person
                `${times.jobWaiting ? "waiting in line" : "running"}: ${times.job ?? ""}`,
          check_back: times.checkBackUntil === undefined ? null : (times.checkBackFor ?? ""),
        },
        ...(lineCards && entry && nothingUnderWay(entry)
          ? { line: this.crewLine(record, entry, asking.has(record.id), answer !== undefined) }
          : {}),
      };
    });
  }

  /** A quiet task's line after a fold: its key, short title and what it waits on. */
  private crewLine(
    record: TaskRecord,
    entry: CrewStatusEntry,
    asking: boolean,
    answered: boolean,
  ): Record<string, unknown> {
    const holding = this.options.tasks.graph.waitsHolding(record.id);
    const backlog = entry.status === "backlog";
    const inLine = entry.times?.line !== undefined;
    // i18n-exempt: served to the first mate model, not shown to a person
    const waitsOn = asking
      ? // The card's own line or row says it is open: no card change moves the task's row, so
        // `DELIVERY_COMPACT` ends this wait with the card.
        "its open card"
      : answered
        ? "the captain's Done"
        : holding.length > 0
          ? holding.map((blocker) => blocker.key || blocker.id).join(" ")
          : (entry.hold ??
            // A backlog gate's words lead with how long it stood, which a kept line outdates;
            // the wait in them is what its crew's stop named.
            (backlog ? this.options.tasks.starts.crewStopOf(record)?.until : entry.gate) ??
            // While its run waits in line, a check-back waits on that run.
            (inLine ? "" : (entry.times?.checkBackFor ?? "")));
    return {
      key: record.key || record.id,
      title: this.taskTitle({
        id: record.id,
        title: lineText(record.shortTitle || record.title, LINE_TITLE),
      }),
      // i18n-exempt: served to the first mate model, not shown to a person
      waits_on: [
        lineText(backlog ? ["backlog", waitsOn].filter(Boolean).join(": ") : waitsOn, LINE_WAIT),
        // Beside any other wait, which never holds back a review only the first mate can start.
        lineText(entry.review ?? "", LINE_REVIEW),
        // When the run starts, the row changes and goes whole.
        inLine ? "the heavy-run line" : "",
      ]
        .filter(Boolean)
        .join("; "),
    };
  }

  private openWork() {
    return openWorkHost(this.options.tasks, this.options.supervisor);
  }

  /**
   * The live tasks assigned to the first mate (`WorkShape.doer`), oldest
   * first: whether each is in its hands, waits on other tasks or waits for a
   * start, and, for one a merge filed, the change it came from. Its since is
   * a time, not an age, so a row changes only when the task does.
   */
  private firstmateTaskRows(): { id: string; value: unknown }[] {
    const tasks = this.options.tasks;
    return liveFirstmateTasks(tasks).map((record) => {
      const step = record.delivery?.firstmateStep;
      const origin = step ? tasks.get(step.origin) : undefined;
      const waits = tasks.graph
        .blockers(record.id)
        .filter((blocker) => !blockerCleared(blocker))
        .map((blocker) => blocker.key || blocker.id);
      return {
        id: record.id,
        value: {
          task: record.key || record.id,
          task_id: record.id,
          title: this.taskTitle(record),
          goal: record.goal ?? "",
          // i18n-exempt: served to the first mate, never shown to a person
          state: tasks.starts.handedToFirstmate(record.id)
            ? "yours now: it was handed to you"
            : waits.length > 0
              ? "waits for its blocked_by tasks; it is handed to you when they close"
              : record.startPolicy === "when-ready"
                ? "handed to you at the next sweep"
                : `unstarted: ${seatTool("update_task")} start_now or the captain's Start hands it to you`,
          ...(waits.length ? { blocked_by: waits } : {}),
          ...(step
            ? {
                after_merge_of: origin ? origin.key || origin.id : step.origin,
                ...(step.why ? { why: step.why } : {}),
              }
            : {}),
          since: new Date(record.createdAt).toISOString(),
          close: inSeatCommands(FIRSTMATE_TASK_CLOSE_WORDS),
        },
      };
    });
  }

  /**
   * The backlog (INF-1712): unstarted work, counted per project, one row
   * each. The rows are read with the tasks tool; a count is never a reason
   * to start one.
   */
  private backlogRows(): ContextRow[] {
    const tasks = this.options.tasks;
    const byProject = new Map<string, TaskRecord[]>();
    for (const record of tasks.listLive()) {
      if (record.status !== "open") continue;
      // A task assigned to the first mate is listed in its own section, never crew work.
      if (assignedToFirstmate(record)) continue;
      byProject.set(record.projectId, [...(byProject.get(record.projectId) ?? []), record]);
    }
    if (byProject.size === 0) return [];
    return tasks.projects.list().flatMap((project) => {
      const open = byProject.get(project.id);
      if (!open?.length) return [];
      const count = (predicate: (record: TaskRecord) => boolean) => open.filter(predicate).length;
      const waiting = count((record) => indexRank(record) === 0);
      const onRequest = count((record) => record.startPolicy === "on-request");
      return [
        {
          id: project.key,
          value: {
            project: project.key,
            name: project.name,
            unstarted: open.length,
            ...(waiting > 0 ? { waiting_on_you: waiting } : {}),
            ...(onRequest > 0 ? { on_request: onRequest } : {}),
          },
        },
      ];
    });
  }

  /**
   * Every open card (WI-12, INF-1712), whatever its task's state and
   * including cards with no task: the agent revises an overlapping card,
   * steers a crewmate that already carded it, and adds a card only for
   * something distinct. A card the stack does not draw, put aside, waiting
   * or a row of an automation card, says its place (`cardPlaceWords`); one
   * with no place is on the stack. Full cards are read with open_work.
   */
  private openCardRows(stage: readonly Card[], lines: boolean): ContextRow[] {
    const supervisor = this.options.supervisor;
    const openWork = lines ? this.openWork() : undefined;
    const open = new Set(stage.map((card) => card.id));
    for (const id of this.openCardDigests.keys())
      if (!open.has(id)) this.openCardDigests.delete(id);
    return stage.map((card) => {
      const task = card.taskId ? this.options.tasks.get(card.taskId) : undefined;
      const emitter =
        card.author === "host"
          ? "host"
          : card.taskId
            ? cardEmitter(card.id, card.taskId)
            : card.author;
      const owed = supervisor.cards.owed(card.id);
      const place = supervisor.cards.place(card.id);
      return {
        id: card.id,
        value: {
          card_id: card.id,
          ...(card.taskId ? { task: task?.key || card.taskId, task_id: card.taskId } : {}),
          line: openCardContextLine(
            { ...card, digest: this.openCardDigest(card), emitter },
            this.readerMark(card),
          ),
          ...(place && place.place !== "on_stack"
            ? {
                place: cardPlaceWords(
                  place,
                  (taskId) => this.options.tasks.get(taskId)?.key || taskId,
                ),
              }
            : {}),
          ...(owed === "firstmate" || owed === "author"
            ? { waits_on: THREAD_OWED_WORDS[owed] }
            : {}),
        },
        ...(openWork ? { line: cardLine(openWork, card) } : {}),
      };
    });
  }

  /** `openCardDigest` of the card's body, read again only once its body changed. */
  private openCardDigest(card: Pick<Card, "id" | "body">): string {
    const known = this.openCardDigests.get(card.id);
    if (known?.body === card.body) return known.digest;
    const digest = openCardDigest(card.body);
    this.openCardDigests.set(card.id, { body: card.body, digest });
    return digest;
  }

  /**
   * The graph in a few words on an index row (P2): the parent, where a
   * follow-up was found, and what the row waits on - blockers by key, an
   * on-request policy - so the agent can answer "why has this not started"
   * (or "why can this not merge") without a query.
   */
  private indexGraphNote(record: TaskRecord, nested = false): string {
    const tasks = this.options.tasks;
    const parts: string[] = [];
    // A nested row sits under its parent already; saying so again is noise.
    const parent = record.parentId && !nested ? tasks.get(record.parentId) : undefined;
    if (parent) parts.push(`under ${parent.key || parent.id}`);
    // A parent no crewmate holds is a container: say so, and how the work
    // under it stands, since nothing else on its row would.
    const children = record.status === "open" ? tasks.graph.children(record.id) : [];
    const container = children.length > 0;
    if (container) {
      const count = (status: TaskRecord["status"]) =>
        children.filter((child) => child.status === status).length;
      parts.push(
        `no crewmate; children: ${count("active")} running, ${count("open")} open, ${count("done")} done`,
      );
    }
    // A follow-up is no longer a child of the task it was found on, so its
    // discovered-from edge is the only thing that places it.
    const origins = tasks.graph.discoveredOrigins(record.id);
    if (origins.length > 0) {
      parts.push(`found on ${origins.map((origin) => origin.key || origin.id).join(", ")}`);
    }
    if (record.status === "active") {
      // The waits that hold its merge until that work closes, as the close
      // gate reads them: a wait the captain's words passed holds nothing.
      const holding = tasks.graph.holdingClose(record.id, record);
      if (holding.length > 0) {
        parts.push(
          `cannot merge until ${holding.map((blocker) => blocker.key || blocker.id).join(", ")} ${holding.length === 1 ? "closes" : "close"}`,
        );
      }
      // A baseline wait holds no close, but the task waits on that work
      // all the same; it resumes when that work closes (FI3-250).
      const waits = standingDependencyWaits(tasks, record.delivery)
        .map((wait) => wait.task)
        .filter((task) => TaskService.blockerHoldsClose(task))
        .filter((task) => !holding.some((blocker) => blocker.id === task.id));
      if (waits.length > 0) {
        parts.push(`waits on ${waits.map((task) => task.key || task.id).join(", ")}`);
      }
    }
    if (record.status === "open" && record.kind === "work") {
      const waiting = tasks.graph.waitingOn(record.id);
      if (waiting.length > 0) {
        parts.push(
          `blocked by ${inLanguage(SOURCE_LANGUAGE, () => waiting.map(waitedTaskWords).join(", "))}`,
        );
      } else if (!liveGate(record) && record.startPolicy === "on-request" && !container) {
        parts.push("on request");
      }
    }
    return parts.length > 0 ? ` [${parts.join("; ")}]` : "";
  }
}

/**
 * A task whose whole row a fold's context can leave to a read: idle or back
 * in the backlog, with nothing running, stalled, held up by a restart or out
 * of reach. Any of those is what the first mate acts on next, so it goes whole.
 * A run waiting in the heavy-run line is nothing to act on, and its line says so:
 * on a full line, whole rows for those tasks took the context past its size limit.
 */
function nothingUnderWay(entry: CrewStatusEntry): boolean {
  const times = entry.times;
  return (
    (entry.status === "idle" || entry.status === "backlog") &&
    // A restart it carried on from, or has reported since, stays on its row as history.
    (!entry.restart ||
      entry.restart.text === RESTART_RESUMED_WORDS ||
      (times?.reportedAt ?? 0) > Date.parse(entry.restart.at)) &&
    !entry.away &&
    times?.stalledSince === undefined &&
    // A heavy run is its crewmate's background job from when its command starts, its wait in
    // line included. A line wait alone does not say the job waits: a task can have one run
    // running and a second in line.
    (times?.jobSince === undefined || times.jobWaiting === true) &&
    !times?.calls?.length &&
    !times?.steersUnread
  );
}

function scheduleTextOf(record: ScheduleRecord): string {
  return record.state === "paused" || record.state === "draft"
    ? `${scheduleText(record.spec)} (${record.state})`
    : scheduleText(record.spec);
}

/** The status word an index row shows: the record's, or its activity while active. */
function indexStatus(record: TaskRecord): string {
  if (record.status === "active") return record.activity ?? "active";
  if (record.status === "open") {
    if (record.kind === "decision") return "waiting on you";
    if (askingDecision(record) !== null) return "waiting on you";
    return "open";
  }
  return record.closedReason ?? record.status;
}

/** Index order: needs-you first, then live before closed, then priority, then recency. */
function indexRank(record: TaskRecord): number {
  const needsYou =
    record.status === "open" && (record.kind === "decision" || askingDecision(record) !== null);
  if (needsYou) return 0;
  if (record.status === "active") return 1;
  if (record.status === "open") return 2;
  return 3;
}

/**
 * The project a repository belongs to (INF-4220): its key, and its name
 * where it is not the repository's, as in a project of several.
 */
function projectFact(
  repo: { name: string },
  project: ProjectRecord | undefined,
): Record<string, string> {
  if (!project) return {};
  return {
    project: project.key,
    ...(project.name !== repo.name ? { project_name: project.name } : {}),
  };
}
