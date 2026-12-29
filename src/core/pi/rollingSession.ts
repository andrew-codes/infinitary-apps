import { createHash } from "node:crypto";
import {
  type AssistantMessage,
  type Context,
  getCurrentSystemPrompt,
  getCurrentTools,
  isContextOverflow,
} from "@earendil-works/pi-ai";
import {
  type AgentSession,
  DEFAULT_COMPACTION_SETTINGS,
  estimateTokens,
  type SessionManager,
} from "@earendil-works/pi-coding-agent";
import type { ShellAuditBody } from "@shared/auditEvents";
import { isCustomApiProvider } from "@shared/customApi";
import { isMessageTooBig, isProviderRefusal } from "@shared/plainProblem";
import type { Reasoning } from "@shared/reasoning";
import { SEAT_COMMAND_TOOL_NAME } from "../axi/seatCommands";
import type { ServedInstructions, ServedMessage, ServedState } from "../orchestrator/seat";
import { modelTurnsErrorMessage } from "../session/bounds";
import { compactionNow } from "../session/compaction";
import {
  type ContractStamp,
  type ModelSession,
  type RunningCall,
  SAFE_STOP_BLOCKED_TEXT,
  type SafeStopOptions,
  type SafeStopOutcome,
  type SessionEvent,
  type SessionImage,
  type SessionResume,
  type SessionSpec,
  StoppedBeforeStartError,
  type ThinkingLevel,
  type WritingModel,
} from "../session/session";
import type { ShellCalls } from "../session/shellCalls";
import { budgetCustomCompaction } from "./compactionBudget";
import { PI_CONTROL_PROFILE } from "./controlProfile";
import type { PersistentState } from "./crewPersistent";
import { withoutCompactedThinking } from "./customCompactedThinking";
import { customPictureContext } from "./customPictureContext";
import {
  cutShortTurn,
  eventType,
  holdingRecoverableAttempt,
  isFailedTurnEnd,
  preserveMeasuredUsage,
  rewriteTimedOutTurn,
} from "./failedTurns";
import { inputTokens, LOCAL_CONTEXT_RESERVE, localInputFits } from "./ollamaStream";
import { piCardWriter, replyEffort, type WireEffort } from "./piCardWriter";
import { piSessionEvents } from "./piEvents";
import { cutPiConversation, piCutUnanswered, undoPiCut } from "./piLateTurnCut";
import { type PromptParts, refuseUnreadablePictures, toImageContents } from "./promptImages";
import { requestClock, sentRequests } from "./requestClock";
import type { ServedPrefix } from "./servedPrefix";
import { keepSentEffort, withReportFacts } from "./sessionReportFacts";
import { type QueuedMessage, steeringQueue } from "./steeringQueue";
import { SUMMARY_FAILED_TEXT, type SummaryGuard, summaryAtLimit } from "./summaryLimit";
import { summaryCrowded } from "./summaryRoom";
import { typedWordsBlocks } from "./typedWordsBlocks";

/** A rolling session's custom entry recording the contract that served it. */
export const FIRSTMATE_CONTRACT_ENTRY = "fm-contract";

const ENDED_SESSION_TEXT = "This conversation has ended.";

/**
 * A line Pi adds after a message's words for one of its pictures: shrunk
 * (`[Image: original 1320x2868, displayed at ...]`), converted or left out.
 */
const PI_PICTURE_NOTE = /^\[Image\b.*\]$/;

/** A crewmate prompt that would not fit its model's context window, even after shortening. */
// i18n-exempt: a turn's failure text; a person reads the catalog's conversation-full line for it (`crewProblem`)
export const PAST_WINDOW_TEXT =
  "This conversation and its next message do not fit the model's context window, even after shortening it, so the request was not sent.";

/** A custom model whose window its instructions, tool schemas and output limit already fill (`budgetCustomCompaction`). */
// i18n-exempt: a turn's failure text; a person reads the catalog's conversation-full line for it (`crewProblem`)
export const NO_HISTORY_ROOM_TEXT =
  "This model's context window is too small for these instructions, tools and its output limit together, so no conversation on it has room and the request was not sent. Choose a model with a larger context window, or a smaller output limit.";

/**
 * A rolling Pi session: one file-backed Pi session in the spec's record
 * dir that survives restarts, compacted by Pi as it grows. It serves the
 * captain's instructions after the base prompt and re-serves a change only
 * at an idle boundary, stamps the spec's contract in its own file, and
 * stops a prompt whose model turns reach the spec's cap. A session held to
 * watched bounds also strips a failed turn's thinking so it cannot poison
 * the next prompt. A local binding (the dev local seat) gets bounded
 * compaction and terminal failures, empty answers included.
 */
export class PiRollingSession implements ModelSession {
  readonly controlProfile = PI_CONTROL_PROFILE;
  /** The failure an `abort(failure)` asked the cut turn to report. */
  private failure: string | undefined;
  /** The first request of the summary Pi is writing now, while it writes one. */
  private summaryFrom: number | undefined;
  /** The summary before the last prompt failed at the limit (`SummaryGuard.early`). */
  private endsNext = false;
  /** The summary before the prompt (`SummaryGuard.early`) is being written; the prompt is not sent yet. */
  private earlySummary = false;
  private promptOpen = false;
  /** The prompt's model turns that answered, for the model-turn cap. */
  private modelTurns = 0;
  private readonly unsubscribeTracking: () => void;
  private readonly readListeners = new Set<(event: SessionEvent) => void>();
  /** User messages Pi appended while the current prompt was open, in order. */
  private served: Array<{
    message: object;
    textSha256: string;
    parentEntryId: string | null;
    order?: string;
    /** The prompt's own: the messages it was appended to, fingerprinted when read. */
    prefix?: readonly object[];
  }> = [];
  private readonly servedPrefix: ServedPrefix;
  private servedPromptPending = false;
  /** The order of the prompt open now, and of each steer queued into it not yet served, oldest first. */
  private promptOrder: string | undefined;
  private steerOrders: Array<{ textSha256: string; order: string }> = [];
  /** The words of the prompt open now and of each steer given into it, as their owners gave them. */
  private given: string[] = [];
  private lastAssistant: AssistantMessage | undefined;
  private writer: WritingModel | undefined;
  /** What the newest request's payload sent as its level (`wireEffort`). */
  private sent: WireEffort | undefined;
  /** The conversation goes on in a late turn's cut (`cutForLateTurn`) the model has not answered in. */
  private cut: boolean;
  /** The provider refused that cut, and the running prompt goes again to the whole conversation. */
  private resending = false;
  private disposed = false;
  /** `letGoNow` released it already, ahead of a `dispose` still waiting for the run. */
  private letGo = false;
  /** Includes host-side prompt preparation before Pi itself becomes busy, and a cut being written. */
  private readonly promptFinishes = new Set<Promise<void>>();
  /** The app's own inputs that go before every queued steer (`steerFirst`). */
  private readonly firstSteers = new WeakSet<object>();
  /** Calls the tool gate let run in this prompt whose result Pi has not recorded yet. */
  private readonly executing = new Map<string, RunningCall>();
  /** A tool batch is running: from its first call until its turn ends. */
  private inToolBatch = false;
  /** The safe stop under way (`stopSafely`): no tool starts while it stands. */
  private stop:
    | { promise: Promise<SafeStopOutcome>; cut: boolean; options: SafeStopOptions }
    | undefined;
  /** Steers the safe stop took out of Pi's queue before its cut, for the owner. */
  private keptSteers: string[] = [];
  private markClosed!: () => void;
  private failClosed!: (error: unknown) => void;
  private readonly closedPromise = new Promise<void>((resolve, reject) => {
    this.markClosed = resolve;
    this.failClosed = reject;
  });

  constructor(
    private readonly session: AgentSession,
    private readonly options: {
      owner: string;
      /** The spec's `maxModelTurns`; 0 is no cap. */
      maxModelTurns: number;
      local: boolean;
      perTurn: boolean;
      compaction: SessionSpec["compaction"];
      onRequestTokens?: SessionSpec["onRequestTokens"];
      summaryBudget: { maxTokens: number | undefined };
      /** Drop a failed turn's thinking from the live state (the runaway hardening). */
      stripFailed: boolean;
      stamp: ContractStamp | undefined;
      instructions: { current: ServedInstructions | undefined };
      /** What a coding session opened at on its spec's model. */
      reasoning?: Reasoning;
      /** What a crew session's Persistent requests last went at (`persistentRuntime`). */
      persistent?: { state: PersistentState; opens: boolean };
      /** A coding session's shell commands, which its bash runner shares (`openCoding`). */
      shellCalls?: ShellCalls;
      /** The runtime's summary guard; a local session has none (`guardSummaries`). */
      summaries?: SummaryGuard;
      /** The failure the watched request bound cuts a turn with (`requestTimeoutErrorMessage`). */
      requestCut?: string;
      /**
       * Built by the factory: its import of `servedPrefix.ts` is what lets a change to
       * `failedTurns.ts` still select the Pi session's tests (`inheritedFrom`, `scripts/unit-reach.ts`).
       */
      servedPrefix: ServedPrefix;
    },
  ) {
    this.servedPrefix = options.servedPrefix;
    // Only the first mate's seat is ever cut (`cutForLateTurn`), and it alone is opened watched.
    this.cut = options.stripFailed && piCutUnanswered(session);
    if (options.stripFailed) this.servedPrefix.stripFailedThinking(session.messages);
    this.unsubscribeTracking = session.subscribe((event) => this.onPiEvent(event));
    // Pi polls for steers after preparing its next request (where it folds
    // before the next response) only when it holds none already, so an input
    // that must reach that request - the first mate's recovery from the fold -
    // goes with it, ahead of the steers Pi holds (INF-1746 R43). Every other
    // steer keeps Pi's order.
    const agent = session.agent;
    if (agent?.convertToLlm) {
      const convert = agent.convertToLlm;
      const pictures = customPictureContext(session.sessionManager);
      agent.convertToLlm = async (messages) =>
        typedWordsBlocks(
          await convert.call(
            agent,
            isCustomApiProvider(session.model?.provider ?? "")
              ? withoutCompactedThinking(
                  pictures(messages),
                  session.model,
                  session.thinkingLevel,
                  session.sessionManager,
                )
              : messages,
          ),
        );
    }
    // The safe stop's gate (`stopSafely`), after Pi's own check: a call
    // asked once the stop stands never runs and says why, and a call it
    // lets run is one the stop waits on.
    if (agent) {
      keepSentEffort(agent, (sent) => (this.sent = sent));
      const before = agent.beforeToolCall;
      agent.beforeToolCall = async (context, signal) => {
        if (this.stop) return { block: true, reason: SAFE_STOP_BLOCKED_TEXT };
        const result = await before?.call(agent, context, signal);
        if (result?.block) return result;
        if (this.stop) return { block: true, reason: SAFE_STOP_BLOCKED_TEXT };
        const { id, name } = context.toolCall;
        if ((name === "emit_card" || name === SEAT_COMMAND_TOOL_NAME) && options.perTurn)
          this.writer = piCardWriter(
            context.assistantMessage,
            session.modelRuntime,
            this.sent,
            options.local,
          );
        this.executing.set(id, { callId: id, toolName: name });
        return result;
      };
    }
    const prepare = agent?.prepareNextTurnWithContext;
    if (agent && prepare)
      agent.prepareNextTurnWithContext = async (turn, signal) => {
        const update = await prepare.call(agent, turn, signal);
        const first = this.takeFirstSteers();
        return first.length > 0
          ? { ...update, messages: [...(update?.messages ?? []), ...first] }
          : update;
      };
  }

  get sessionId(): string {
    return this.session.sessionId;
  }

  resume(): SessionResume | undefined {
    const sessionFile = this.session.sessionFile;
    return sessionFile ? { backend: "pi", sessionFile } : undefined;
  }

  recordPath(): string | undefined {
    return this.session.sessionFile;
  }

  isStreaming(): boolean {
    return this.session.isStreaming;
  }

  modelRef(): { provider: string; id: string } | undefined {
    const model = this.session.model;
    return model ? { provider: model.provider, id: model.id } : undefined;
  }

  modelLabel(): string | undefined {
    return this.session.model?.name;
  }

  writingModel(): WritingModel | undefined {
    return this.writer;
  }

  subscribe(listener: (event: SessionEvent) => void): () => void {
    const translate = piSessionEvents(
      this.options.owner,
      () => this.modelRef()?.provider,
      requestClock(this.session),
    );
    const deliver = holdingRecoverableAttempt((event) => {
      const rewritten = rewriteTimedOutTurn(event, this.failure !== undefined, this.failure ?? "");
      for (const sessionEvent of translate(rewritten)) {
        listener(
          withReportFacts(
            sessionEvent,
            rewritten,
            (reply) => replyEffort(reply, this.session.modelRuntime, this.sent, this.options.local),
            this.modelRef(),
          ),
        );
      }
    });
    this.readListeners.add(listener);
    const unsubscribe = this.session.subscribe((event) => {
      // Pi may recover an overflow by compacting and retrying. A local session
      // raises no failure card until that recovery has settled; prompt() throws
      // the final failure through the owner's existing visible-error path instead.
      if (this.resending && isFailedTurnEnd(event)) {
        preserveMeasuredUsage(deliver, event);
      } else if (!(this.options.local && isFailedTurnEnd(event))) {
        // A local session keeps its own path: prompt() reads a length stop as unfinished.
        deliver(
          this.options.local ? event : cutShortTurn(event, sentRequests.get(this.session) ?? []),
        );
      }
      if (this.options.stripFailed && (this.failure !== undefined || isFailedTurnEnd(event))) {
        this.servedPrefix.stripFailedThinking(this.session.messages);
      }
    });
    return () => {
      this.readListeners.delete(listener);
      unsubscribe();
    };
  }

  serveInstructions(instructions: ServedInstructions): void {
    const holder = this.options.instructions;
    if (holder.current?.sha === instructions.sha) return;
    // Never mid-turn: a change waits for the next prompt's own boundary.
    if (this.promptOpen || this.session.isStreaming) return;
    holder.current = instructions;
    // Pi rebuilds its prompt sections from the loader on a loadout change;
    // the same loadout is the cheapest way to ask for that. The next prompt
    // then patches only the changed section into the transcript.
    this.session.setActiveToolsByName(this.session.getActiveToolNames());
    recordContract(this.session.sessionManager, this.options.stamp, instructions.sha);
  }

  /** Pi serves its prompt afresh on every request: a resumed session never starts over. */
  takeRenewal(): undefined {
    return undefined;
  }

  async prompt(text: string, images?: SessionImage[], order?: string): Promise<void> {
    if (this.disposed) throw new Error(ENDED_SESSION_TEXT);
    refuseUnreadablePictures(this.session.model, images);
    const parts = toImageContents(images);
    this.promptOrder = order;
    this.steerOrders = [];
    this.given = [text];
    this.keptSteers = [];
    this.failure = undefined;
    if (this.endsNext) this.options.summaries?.stop();
    this.endsNext = false;
    this.modelTurns = 0;
    this.lastAssistant = undefined;
    this.served = [];
    this.servedPromptPending = true;
    this.promptOpen = true;
    let finished!: () => void;
    const promptFinished = new Promise<void>((resolve) => {
      finished = resolve;
    });
    this.promptFinishes.add(promptFinished);
    try {
      await this.send(text, parts);
      if (this.cut && isProviderRefusal(this.lastReply()?.errorMessage)) {
        const again = this.resending;
        this.backToWhole(again);
        if (again) await this.send(text, parts);
      }
      if (this.options.local) this.checkLocalReply();
    } finally {
      this.resending = false;
      this.promptOpen = false;
      this.executing.clear();
      this.inToolBatch = false;
      this.promptFinishes.delete(promptFinished);
      finished();
    }
  }

  private async send(text: string, parts: PromptParts): Promise<void> {
    const { reserve, roomless } = budgetCustomCompaction(
      this.session,
      compactionNow(this.options.compaction),
      this.options.summaryBudget,
      this.options.local ? LOCAL_CONTEXT_RESERVE : DEFAULT_COMPACTION_SETTINGS.reserveTokens,
    );
    if (this.options.local) {
      const fits = async () =>
        localInputFits(await this.nextInput(text, parts), this.session.model?.contextWindow ?? 0);
      // Pi's built-in pre-prompt check excludes the incoming user message.
      // Include it here, use Pi's real compactor, and recheck before sending.
      if (!(await fits())) {
        try {
          await this.session.compact();
        } catch {
          throw new Error(
            this.failure ??
              "Your first mate could not shorten this conversation enough for the local model. Send less at once or choose a model with more room.",
          );
        }
        if (!(await fits()))
          throw new Error(
            "This request is too large for the local model, even after shortening the conversation. Send less at once or choose a model with more room.",
          );
      }
    }
    // Every Pi conversation is measured whole before sending (`fitsWindow`); a local
    // model keeps its own measure above.
    // With no history room a reply gets a token or none and every fold has
    // only its summary to shorten (#1509): end on the limit, sending nothing.
    const roomFailure = { error: NO_HISTORY_ROOM_TEXT, contextOverflow: true } as const;
    const fits = this.options.local
      ? true
      : roomless
        ? roomFailure
        : await this.fitsWindow(text, parts, reserve);
    if (this.disposed) throw new Error(ENDED_SESSION_TEXT);
    if (this.failure !== undefined) throw new Error(this.failure);
    // A safe stop came while the prompt was prepared: Pi never takes it,
    // and its input goes again.
    if (this.stop?.cut) throw new StoppedBeforeStartError();
    if (fits !== true) {
      this.failUnsent(fits);
      return;
    }
    await this.session.prompt(text, parts ? { source: "rpc", images: parts } : { source: "rpc" });
  }

  private lastReply(): AssistantMessage | undefined {
    return this.lastAssistant;
  }

  private checkLocalReply(): void {
    if (this.failure !== undefined) throw new Error(this.failure);
    const last = this.lastAssistant;
    if (last && isContextOverflow(last, this.session.model?.contextWindow)) {
      throw new Error(
        "Your first mate could not shorten this conversation enough for the local model. Send less at once or choose a model with more room.",
      );
    }
    if (
      !last ||
      last.stopReason === "error" ||
      last.stopReason === "aborted" ||
      last.stopReason === "length"
    ) {
      throw new Error(
        last?.errorMessage ||
          "The local model did not finish its answer. Try again or choose a different model.",
      );
    }
  }

  /** Pi's own edits to what the model reads (`piLateTurnCut.ts`): the same session and file go on. */
  async cutForLateTurn(): Promise<boolean> {
    const open = () => !this.disposed && !this.promptOpen && !this.session.isStreaming;
    if (this.cut || !open()) return false;
    const cutting = cutPiConversation(this.session, open);
    // `dispose` waits for it, so nothing is written once the file is another session's.
    const finished = cutting.then(
      () => {},
      () => {},
    );
    this.promptFinishes.add(finished);
    try {
      this.cut = await cutting;
    } finally {
      this.promptFinishes.delete(finished);
    }
    // A digest of the messages before the edits says nothing of the ones after.
    if (this.cut) this.servedPrefix.release();
    return this.cut;
  }

  /**
   * A cut the provider refused before any answer in it is taken back; any
   * other failure, such as an outage, says nothing about the cut. A steer the
   * refused request carried waits again, ahead of the ones that came later.
   */
  private backToWhole(again: boolean): void {
    const [prompt, ...steers] = this.served;
    undoPiCut(this.session, again ? prompt?.message : undefined);
    this.cut = false;
    this.resending = false;
    this.servedPrefix.release();
    if (again) {
      this.served = [];
      this.servedPromptPending = true;
      this.lastAssistant = undefined;
      const queue = steeringQueue(this.session.agent);
      queue?.messages.unshift(...steers.map(({ message }) => this.steerAgain(message)));
      this.steerOrders.unshift(
        ...steers.flatMap(({ textSha256, order }) => (order ? [{ textSha256, order }] : [])),
      );
    }
    this.tell({ type: "late_cut", outcome: "refused" });
  }

  /** A copy, since a read finds the entry Pi saved a message as by the message itself. */
  private steerAgain(message: object): QueuedMessage {
    const again = { ...message } as QueuedMessage;
    if (this.firstSteers.has(message)) this.firstSteers.add(again);
    return again;
  }

  private tell(event: SessionEvent): void {
    for (const listener of [...this.readListeners]) listener(event);
  }

  /** The request the next prompt would send, as Pi's compactor counts it. */
  private async nextInput(text: string, parts: PromptParts): Promise<Context> {
    const messages = await this.session.agent.convertToLlm([
      ...this.session.messages,
      { role: "user", content: [{ type: "text", text }, ...(parts ?? [])], timestamp: Date.now() },
    ]);
    // Pi 0.87 keeps the prompt and the tool list on transcript system
    // messages. The estimator's prefix already counts those, so leaving
    // the system messages in the chat list counts them twice: a short
    // retry then looks too big to send and too small for Pi to compact.
    const prompt = getCurrentSystemPrompt(messages) || this.session.systemPrompt;
    const tools = getCurrentTools(messages);
    return {
      systemPrompt: prompt,
      tools: tools.length > 0 ? tools : this.session.agent.state.tools,
      messages: messages.filter((message) => message.role !== "system"),
    };
  }

  /**
   * Whether the conversation and this prompt fit the model's context window
   * less the smaller of Pi's 16,384 and `reserve`, the session's compaction
   * reserve: a custom connection's small window reserves less
   * (`budgetCustomCompaction`), and a reserve a connection file states above
   * Pi's own leaves the room as it is
   * (docs/inbox.md, "The honest retry"), shortened first by Pi's own
   * compactor when they do not. A conversation that alone already passes the
   * window is never compacted: the summary request would carry all of it,
   * as large as the request it replaces. A model with no known window is
   * not measured. A prompt that fits is still preceded by a summary when
   * Pi's next summary would no longer have `reserve` tokens to be
   * written in (`summaryCrowded`); that summary failing fails nothing, since
   * the prompt fits without it, and one failing at the limit ends the
   * conversation at the next prompt instead (`SummaryGuard.early`). True when it fits; otherwise the turn's
   * failure: the context limit, also when the summary could not be written
   * at it (`summaryAtLimit`), or the summary request's own error when the
   * provider failed it otherwise, which says nothing about the window.
   */
  private async fitsWindow(
    text: string,
    parts: PromptParts,
    reserve: number,
  ): Promise<true | { error: string; contextOverflow?: true }> {
    const window = this.session.model?.contextWindow ?? 0;
    if (window <= 0) return true;
    const room = window - Math.min(reserve, DEFAULT_COMPACTION_SETTINGS.reserveTokens);
    const measure = async () => {
      const input = await this.nextInput(text, parts);
      const total = inputTokens(input);
      const prompt = input.messages.at(-1);
      return { total, conversation: total - (prompt ? estimateTokens(prompt) : 0) };
    };
    const pastWindow = { error: PAST_WINDOW_TEXT, contextOverflow: true } as const;
    const first = await measure();
    if (first.total <= room) {
      if (await summaryCrowded(this.session, reserve)) {
        // The prompt fits as it is, so a summary failing here fails nothing. One that failed
        // at the limit, or that the request bound cuts (`cutSummary`), would only fail again before
        // every later prompt: the next prompt ends the conversation instead (`summaryAtLimit`).
        const compact = () => this.session.compact();
        const summaries = this.options.summaries;
        if (summaries) {
          this.earlySummary = true;
          try {
            this.endsNext = await summaries.early(compact);
          } finally {
            this.earlySummary = false;
          }
        } else await compact().catch(() => {});
      }
      return true;
    }
    if (first.conversation > window) return pastWindow;
    const sentBefore = sentRequests.get(this.session)?.at(-1)?.seq ?? -1;
    try {
      await this.session.compact();
    } catch (caught) {
      const error = caught instanceof Error ? caught.message : String(caught);
      // Pi's two refusals before any request: nothing older to fold, so no shortening can help.
      if (error === "Nothing to compact (session too small)" || error === "Already compacted")
        return pastWindow;
      // The summary request itself too long for the provider: Pi throws its overflow text, or the
      // connection closes as too big (`isMessageTooBig`), which a retry would only send again, so
      // it is the context limit too.
      const refused = {
        role: "assistant",
        stopReason: "error",
        errorMessage: error,
        provider: this.session.model?.provider,
      } as AssistantMessage;
      if (isContextOverflow(refused) || isMessageTooBig(error)) return pastWindow;
      // A summary cut for room, cut at its whole allowance or out of time had no way to be written either.
      const sent = sentRequests.get(this.session) ?? [];
      if (sent.some((call) => call.seq > sentBefore && summaryAtLimit(call))) return pastWindow;
      return { error };
    }
    return (await measure()).total <= room ? true : pastWindow;
  }

  /**
   * The turn ends with no request sent, as a provider's failure would end
   * it: past the window it is the context limit and its owner opens a fresh
   * conversation (`CrewTurns.endTurn`); a failed summary request goes to the
   * same retry as any other provider failure.
   */
  private failUnsent(failure: { error: string; contextOverflow?: true }): void {
    const taskId = this.options.owner;
    for (const listener of [...this.readListeners]) {
      listener({ type: "turn_failed", taskId, ...failure });
      listener({ type: "turn_end", taskId });
    }
  }

  setThinkingLevel(level: ThinkingLevel): void {
    if (!this.options.perTurn) return;
    this.session.setThinkingLevel(level);
  }

  reasoning(): Reasoning | undefined {
    const reasoning = this.options.reasoning;
    const persistent = this.options.persistent;
    if (reasoning?.level !== "max" || !persistent) return reasoning;
    const sent = persistent.state.sent ?? (persistent.opens ? "persistent" : "max");
    return sent === "persistent" ? { ...reasoning, persistent: true } : reasoning;
  }

  async steer(text: string, images?: SessionImage[], order?: string): Promise<void> {
    if (this.disposed) throw new Error(ENDED_SESSION_TEXT);
    refuseUnreadablePictures(this.session.model, images);
    this.given.push(text);
    // Pi 0.99 returns the queued input disposition; callers only need the
    // queueing to finish, not its internal placement decision.
    await this.session.steer(text, toImageContents(images));
    if (order) this.steerOrders.push({ textSha256: sha256(text), order });
  }

  /**
   * Queued at once, ahead of every steer still queued and behind earlier
   * first steers, so the turn's next request takes it: the first poll of a
   * run (a prompt, or the retry after a fold) takes the queue's head, and a
   * request after Pi prepares a step takes it from `takeFirstSteers`. It
   * skips Pi's own input handling, which awaits before queueing and would let
   * a retry start without it.
   */
  async steerFirst(text: string, images?: SessionImage[]): Promise<void> {
    if (this.disposed) throw new Error(ENDED_SESSION_TEXT);
    refuseUnreadablePictures(this.session.model, images);
    const message = {
      role: "user" as const,
      content: [{ type: "text" as const, text }, ...(toImageContents(images) ?? [])],
      timestamp: Date.now(),
    };
    this.firstSteers.add(message);
    this.given.push(text);
    this.session.agent.steer(message);
    const queue = steeringQueue(this.session.agent);
    if (!queue) return;
    const rest = queue.messages.filter((queued) => queued !== message);
    const ahead = rest.filter((queued) => this.firstSteers.has(queued));
    queue.messages = [...ahead, message, ...rest.filter((queued) => !this.firstSteers.has(queued))];
  }

  private takeFirstSteers(): QueuedMessage[] {
    const queue = steeringQueue(this.session.agent);
    if (!queue) return [];
    const first = queue.messages.filter((queued) => this.firstSteers.has(queued));
    if (first.length > 0)
      queue.messages = queue.messages.filter((queued) => !this.firstSteers.has(queued));
    return first;
  }

  takeUndeliveredSteers(): string[] {
    // A first steer no turn took is the app's own input; its owner sends it
    // again with the next input, so it is dropped here, never handed back.
    if (!this.session.isStreaming) this.takeFirstSteers();
    if (this.session.isStreaming) return [];
    const kept = this.keptSteers.splice(0);
    if (this.session.getSteeringMessages().length === 0) return kept;
    return [...kept, ...this.session.clearQueue().steering];
  }

  servedState(): ServedState | undefined {
    if (this.served.length === 0 && this.servedPromptPending) {
      return { sessionFile: this.session.sessionFile ?? null, prompt: null, steers: [] };
    }
    if (this.served.length === 0) return undefined;
    const entries = this.session.sessionManager.getEntries();
    const locate = (message: object): string | null =>
      entries.find((entry) => entry.type === "message" && entry.message === message)?.id ?? null;
    const [first, ...rest] = this.served;
    const asServed = (item: (typeof this.served)[number]): ServedMessage => ({
      textSha256: item.textSha256,
      entryId: locate(item.message),
      parentEntryId: item.parentEntryId,
    });
    const prompt = first?.prefix
      ? { ...asServed(first), prefix: this.servedPrefix.fingerprint(first.prefix) }
      : null;
    const steers = (prompt ? rest : this.served).map(asServed);
    return { sessionFile: this.session.sessionFile ?? null, prompt, steers };
  }

  cutSummary(failure: string): boolean {
    if (!this.earlySummary || !this.promptOpen || this.failure !== undefined) return false;
    if (this.summaryFrom === undefined || failure !== this.options.requestCut) return false;
    const summaries = this.options.summaries;
    if (!summaries) return false;
    // The prompt fits without the summary written before it, so only that summary is cut:
    // the prompt is sent and answered, and the next one ends the conversation (`early`).
    summaries.stop();
    this.session.abortCompaction();
    return true;
  }

  /** With a failure, the cut turn reports it as a failed turn: a bound's, or the owner's own. */
  abort(failure?: string): Promise<void> {
    if (failure !== undefined && this.promptOpen && this.failure === undefined) {
      // The request bound cutting a summary is that summary out of time (`summaryAtLimit`);
      // the whole-turn bound or the owner's own cut says nothing about the summary.
      const timedOut = this.summaryFrom !== undefined && failure === this.options.requestCut;
      const summaries = timedOut ? this.options.summaries : undefined;
      summaries?.stop();
      this.failure = summaries ? SUMMARY_FAILED_TEXT : failure;
    }
    if (this.options.local) this.session.abortCompaction();
    // Pi reads its queue once more after a running tool returns, and would
    // write the steers it holds into the turn being cut, where no request
    // carries them (outside issue #1507). Taken out first, they stay the
    // owner's (`takeUndeliveredSteers`), as the safe stop's do.
    if (this.session.isStreaming) this.keptSteers.push(...this.session.clearQueue().steering);
    return this.session.abort();
  }

  /**
   * The safe stop (`ModelSession.stopSafely`): the gate refuses every call
   * from now on, the calls it let run finish and Pi records their results,
   * the batch's refused calls record why they did not run, and then the
   * turn is cut - before Pi polls for steers, so the ones it holds stay the
   * owner's. A second ask joins the first.
   */
  stopSafely(options: SafeStopOptions = {}): Promise<SafeStopOutcome> {
    if (this.stop) return this.stop.promise;
    const finishes = [...this.promptFinishes];
    if (finishes.length === 0 && !this.session.isStreaming) return Promise.resolve("stopped");
    const { signal } = options;
    if (signal?.aborted) return Promise.resolve("withdrawn");
    let settle!: (outcome: SafeStopOutcome) => void;
    const promise = new Promise<SafeStopOutcome>((resolve) => {
      settle = resolve;
    });
    const stop = { promise, cut: false, options };
    this.stop = stop;
    const end = (outcome: SafeStopOutcome) => {
      if (this.stop === stop) this.stop = undefined;
      signal?.removeEventListener("abort", withdraw);
      settle(outcome);
    };
    const withdraw = () => {
      if (!stop.cut) end("withdrawn");
    };
    signal?.addEventListener("abort", withdraw, { once: true });
    void Promise.all(finishes)
      .then(() => this.session.waitForIdle())
      .then(
        () => end("stopped"),
        () => end("stopped"),
      );
    this.checkStop();
    return promise;
  }

  /** The safe stop cuts the turn once nothing it let run is still running. */
  private checkStop(): void {
    const stop = this.stop;
    if (!stop || stop.cut) return;
    const calls = [...this.executing.values()];
    if (calls.length > 0 || this.inToolBatch) {
      stop.options.waiting?.(calls);
      return;
    }
    stop.cut = true;
    stop.options.waiting?.([]);
    this.keptSteers.push(...this.session.clearQueue().steering);
    void this.abort().catch(() => {});
  }

  /** Nothing is held between turns: an in-process session has no client to let go of. */
  async detach(): Promise<void> {}

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    // abort() waits for Pi's run (including noncancellable callbacks), unlike
    // dispose(), which immediately disconnects the transcript writer.
    void this.session
      .abort()
      .then(async () => {
        await Promise.all(this.promptFinishes);
        if (!this.letGo) this.release();
      })
      .catch(this.failClosed);
  }

  /**
   * Pi's own dispose disconnects the transcript's writer at once, so a run
   * that ignores its signal writes nothing more, and its prompt may stay open.
   */
  letGoNow(): void {
    this.disposed = true;
    if (this.letGo) return;
    this.letGo = true;
    void this.session.abort().catch(() => {});
    this.release();
  }

  private release(): void {
    this.unsubscribeTracking();
    this.servedPrefix.release();
    this.options.shellCalls?.close();
    this.session.dispose();
    this.markClosed();
  }

  closed(): Promise<void> {
    return this.closedPromise;
  }

  shellCommands(listener: (body: ShellAuditBody) => void): () => void {
    return this.options.shellCalls?.listen(listener) ?? (() => {});
  }

  private onPiEvent(event: unknown): void {
    const type = eventType(event);
    if (type === "tool_execution_start" || type === "tool_execution_end") this.noteShell(event);
    // A run Pi began after the safe stop's cut is cut too.
    if (this.stop?.cut && (type === "agent_start" || type === "turn_start"))
      void this.session.abort().catch(() => {});
    if (type === "tool_execution_start") this.inToolBatch = true;
    if (type === "compaction_start")
      this.summaryFrom = (sentRequests.get(this.session)?.at(-1)?.seq ?? -1) + 1;
    if (type === "compaction_end") this.summaryEnded(event);
    if (type === "message_end") {
      const message = (event as { message?: { role?: unknown; toolCallId?: unknown } }).message;
      if (message?.role === "toolResult" && typeof message.toolCallId === "string") {
        if (this.executing.delete(message.toolCallId)) this.checkStop();
      }
    }
    if (type === "turn_end") {
      const { usage } = (event as { message?: Partial<AssistantMessage> }).message ?? {};
      const held = usage ? usage.input + usage.cacheRead + usage.cacheWrite : 0;
      if (held > 0) this.options.onRequestTokens?.(held);
    }
    if (type === "turn_end" && this.inToolBatch) {
      this.inToolBatch = false;
      this.checkStop();
    }
    if (this.promptOpen && type === "message_end") {
      this.noteServed(event);
      const message = (event as { message?: AssistantMessage }).message;
      if (message?.role === "assistant") {
        this.lastAssistant = message;
        if (this.cut && message.stopReason !== "error" && message.stopReason !== "aborted") {
          this.cut = false;
          this.tell({ type: "late_cut", outcome: "answered" });
        }
        this.resending =
          this.cut &&
          this.failure === undefined &&
          !this.disposed &&
          !this.stop?.cut &&
          isProviderRefusal(message.errorMessage);
      }
    }
    if (this.promptOpen && this.failure === undefined && type === "turn_end") {
      this.countModelTurn(event);
    }
  }

  /** A failed summary with a try at the limit (`summaryAtLimit`) ends the conversation. */
  private summaryEnded(event: unknown): void {
    const from = this.summaryFrom;
    this.summaryFrom = undefined;
    if (from === undefined || !(event as { errorMessage?: unknown }).errorMessage) return;
    const sent = sentRequests.get(this.session) ?? [];
    if (sent.some((call) => call.seq >= from && summaryAtLimit(call)))
      this.options.summaries?.stop();
  }

  /**
   * A bash call as Pi runs it: its arguments as the model gave them, so a
   * shell prefix or wrapper of the person's own cannot hide the command.
   */
  private noteShell(event: unknown): void {
    const shells = this.options.shellCalls;
    const call = event as {
      type: string;
      toolCallId?: unknown;
      toolName?: unknown;
      args?: unknown;
      isError?: unknown;
    };
    if (!shells || call.toolName !== "bash" || typeof call.toolCallId !== "string") return;
    if (call.type === "tool_execution_end") {
      shells.ended(call.toolCallId, call.isError === true);
      return;
    }
    const args = (call.args ?? {}) as { command?: unknown; description?: unknown };
    if (typeof args.command !== "string") return;
    shells.started(call.toolCallId, {
      command: args.command,
      ...(typeof args.description === "string" ? { description: args.description } : {}),
    });
  }

  /**
   * One model turn answered. Its tools have run by the time Pi ends the
   * turn, and their results are what the loop would ask the model about
   * next, so a turn at the cap whose tools ran is where the loop stops,
   * before that request - where Claude's client stops at `maxTurns`. A
   * failed attempt Pi retries is not a turn that answered.
   */
  private countModelTurn(event: unknown): void {
    const cap = this.options.maxModelTurns;
    const turn = event as { message?: { stopReason?: unknown }; toolResults?: unknown };
    const stopReason = turn.message?.stopReason;
    if (cap <= 0 || stopReason === "error" || stopReason === "aborted") return;
    this.modelTurns += 1;
    const toolsRan = Array.isArray(turn.toolResults) && turn.toolResults.length > 0;
    if (this.modelTurns >= cap && toolsRan) void this.abort(modelTurnsErrorMessage(cap));
  }

  /**
   * The words an input was given with. Pi shrinks a picture past the model's
   * size (2000 pixels a side by default) and adds a line saying so after the
   * words it serves, so a message served with only those lines added reads
   * as the words its owner gave and knows it by.
   */
  private givenWords(served: string): string {
    if (this.given.includes(served)) return served;
    const given = this.given.find(
      (words) =>
        served.startsWith(`${words}\n\n`) &&
        served
          .slice(words.length + 2)
          .split("\n")
          .every((line) => PI_PICTURE_NOTE.test(line)),
    );
    return given ?? served;
  }

  private takeSteerOrder(textSha256: string): string | undefined {
    const at = this.steerOrders.findIndex((queued) => queued.textSha256 === textSha256);
    return at < 0 ? undefined : this.steerOrders.splice(at, 1)[0]?.order;
  }

  /**
   * A user message reached the model's context. Agent state already holds
   * it and Pi persists it right after the listeners, so the tree's current
   * leaf is the entry it follows, and its read names the entry Pi saved it
   * as once the listeners return. A save that failed stops the prompt
   * before its model request, so it reads nothing: the input never
   * reached the model. The first
   * one of a prompt is the prompt itself; later ones are steers queued into
   * the running turn, each the oldest queued with its words, as Pi serves
   * its queue in order.
   */
  private noteServed(event: unknown): void {
    const message = (event as { message?: unknown }).message;
    if (!message || typeof message !== "object") return;
    if ((message as { role?: unknown }).role !== "user") return;
    const text = this.givenWords(userText((message as { content?: unknown }).content));
    const item: (typeof this.served)[number] = {
      message,
      textSha256: sha256(text),
      parentEntryId: this.session.sessionManager.getLeafId(),
    };
    if (this.servedPromptPending) {
      this.servedPromptPending = false;
      item.prefix = this.servedPrefix.take(this.session.messages, message);
    }
    const order = item.prefix ? this.promptOrder : this.takeSteerOrder(item.textSha256);
    if (order) item.order = order;
    this.served.push(item);
    queueMicrotask(() => {
      const manager = this.session.sessionManager;
      const saved = manager
        .getEntries()
        .find((entry) => entry.type === "message" && entry.message === message);
      if (!saved) return;
      for (const listener of this.readListeners) {
        listener({
          type: "input_read",
          textSha256: item.textSha256,
          entry: `id:${manager.getSessionId()}/${saved.id}`,
          ...(order ? { order } : {}),
        });
      }
    });
  }
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function userText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) =>
      part && typeof part === "object" && (part as { type?: unknown }).type === "text"
        ? String((part as { text?: unknown }).text ?? "")
        : "",
    )
    .join("");
}

/**
 * Record the contract that serves this session in the session file itself
 * (contract v1.1 provenance): a custom entry, which never reaches the
 * model, appended when the session's newest one names a different contract
 * version, prompt, tool surface, or served instructions. The stamp is the
 * spec's - the role computed it - and the dispatch corpus stamps every
 * later turn with it. `prompt_sha` covers the byte-stable prompt alone, so
 * the trainable contract is never moved by the captain's own text;
 * `instructions_sha` is that text's (docs/sequences.md).
 */
export function recordContract(
  sessionManager: SessionManager,
  stamp: ContractStamp | undefined,
  instructionsSha?: string,
): void {
  if (!stamp) return;
  const recorded = sessionManager
    .getEntries()
    .filter((entry) => entry.type === "custom" && entry.customType === FIRSTMATE_CONTRACT_ENTRY)
    .at(-1) as
    | {
        data?: {
          version?: unknown;
          prompt_sha?: unknown;
          tools_sha?: unknown;
          instructions_sha?: unknown;
        };
      }
    | undefined;
  if (
    recorded?.data?.version === stamp.version &&
    recorded.data.prompt_sha === stamp.promptSha &&
    recorded.data.tools_sha === stamp.toolsSha &&
    recorded.data.instructions_sha === instructionsSha
  ) {
    return;
  }
  sessionManager.appendCustomEntry(FIRSTMATE_CONTRACT_ENTRY, {
    version: stamp.version,
    prompt_sha: stamp.promptSha,
    ...(instructionsSha ? { instructions_sha: instructionsSha } : {}),
    tools_sha: stamp.toolsSha,
  });
}
