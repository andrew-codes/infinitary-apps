import { randomUUID } from "node:crypto";
import { type Query, query as sdkQuery } from "@anthropic-ai/claude-agent-sdk";
import { FULL_ACCESS } from "@shared/approvalMode";
import { isProviderRefusal } from "@shared/plainProblem";
import type { Reasoning } from "@shared/reasoning";
import type { ServedInstructions, ServedState } from "../orchestrator/seat";
import { TICK_PERIOD_MS } from "../orchestrator/ticker";
import { fseventsdGeneration } from "../placed/fseventsdReading";
import { hostPlatform } from "../platform";
import { outputCapErrorMessage, type SessionClock } from "../session/bounds";
import { personalResourcesChanged } from "../session/personalResources";
import {
  ClientStartShortage,
  type ContractStamp,
  type ModelSession,
  type SafeStopOptions,
  type SafeStopOutcome,
  type SessionEvent,
  type SessionImage,
  type SessionRenewal,
  type SessionResume,
  type SessionSpec,
  type SteerInQuestion,
  StoppedBeforeStartError,
  type ThinkingLevel,
  type WritingModel,
} from "../session/session";
import type { SessionRecordStore } from "../storage/sessionRecordStore";
import { accessForClient, sessionPolicy } from "./claudeAccess";
import { ClaudeBackgroundWork } from "./claudeBackgroundWork";
import { ClaudeCallUsage, requestTokens } from "./claudeCallUsage";
import { claudeEnvFor } from "./claudeCli";
import { ClaudeClientExit } from "./claudeClientProcess";
import { clientStartOptions, subscribeCostReports } from "./claudeClientStart";
import { moveShellCommands } from "./claudeCommandMove";
import type { ClaudeCostSubscription } from "./claudeCostReports";
import {
  type ClaudeNormalizeResult,
  type ClaudeTurnFailure,
  createNormalizerState,
} from "./claudeEvents";
import { ClaudeFoldProgress } from "./claudeFoldProgress";
import { canonicalClaudeModelId } from "./claudeModelCatalog";
import { claudeModelName } from "./claudeModels";
import { withClaudeNetwork } from "./claudeNetwork";
import { ClaudeOpeningResources } from "./claudeOpeningResources";
import {
  CLAUDE_CONTROL_PROFILE,
  CLAUDE_MODEL_PROVIDER,
  ClaudeQueryCore,
  type ClaudeSessionDeps,
  configDirFor,
  MessageQueue,
  noteTo,
  refuseMissingClient,
  userMessage,
} from "./claudeQueryCore";
import { ClaudeSafeStop } from "./claudeSafeStop";
import { ClaudeServedModel } from "./claudeServedModel";
import { ClaudeSessionMode } from "./claudeSessionMode";
import { CLAUDE_STEER_PRIORITY, claudeFreesTurn } from "./claudeSessionOptions";
import { ClaudeSessionRecord, type Pushed, sha256 } from "./claudeSessionRecord";
import { type HandedSettings, handedSettings } from "./claudeSettingsFile";
import { folderToRestore, lastRecordedFolder, shellFolderRestore } from "./claudeShellFolder";
import { acquireSessionLease } from "./claudeStoreLease";
import { ClaudeTranscriptLookup, carryTranscript } from "./claudeTranscript";
import { claudeCodingReasoning } from "./reasoning";

/**
 * The rolling Claude session: one conversation across prompts, steers and
 * client attachments, for the seat and the crewmate (`session.ts` says how
 * the shape is served). It owns its attachment, turn and life. Its durable record is `ClaudeSessionRecord`, its
 * safe stop `ClaudeSafeStop`, its clients' permission mode
 * `ClaudeSessionMode`, its model `ClaudeServedModel`, the resources its
 * conversation opened with `ClaudeOpeningResources`, its shortenings
 * `ClaudeFoldProgress`, and what each attachment hands the client
 * `claudeClientStart.ts`.
 */

/** What a prompt or steer on a disposed rolling session is told. */
const ENDED_TEXT = "This Claude session has ended.";

/** What a continuation the client's exit cut short, or a prompt it stranded, is told. */
const STOPPED_TEXT = "Claude stopped before the turn finished.";

/**
 * How long a client may take to go once its session is disposed: its
 * background tasks stopped, its turn cut and its transcript written, 0.1 s
 * measured on 2.1.234. Past it the client is stopped outright. It has its own
 * timer because a quit stops the app's ticker first, and waits for the client.
 */
export const DISPOSE_LIMIT_MS = 5_000;

type Connection = {
  /** The session id this client runs, which a renewal can leave behind. */
  sessionId: string;
  fileEventsGeneration: number;
  query: Query;
  input: MessageQueue;
  /** The effort the client is serving at right now. */
  effort: ThinkingLevel | "off";
  /** The client moves a command that holds the turn by itself (`claudeFreesTurn`). */
  freesTurn: boolean;
  /** The session is ending this attachment itself; its stream's end is expected. */
  closing: boolean;
  /** When the session ended its input; a client still running a tick later is stopped. */
  closedAt?: number;
  /** Resolves once the stream is over, the client has exited and the lease is back. */
  done: Promise<void>;
  /** Hands this client's lease on the account's store back, and removes its settings file. */
  release: () => void;
  costReports?: ClaudeCostSubscription;
  /** Watches the clients this attachment spawned, and whether the system refused to start one. */
  exit: ClaudeClientExit;
};

/** One prompt's caller, owned by its starting or running turn. */
type Completion = { resolve: () => void; reject: (error: Error) => void };
type Steer = { text: string; images?: SessionImage[]; order?: string };
/** A steer waiting for its owner; one already written to a client names it and its input. */
type Held = { text: string; sent?: { input: Pushed; connection: Connection } };
/** A steer its owner asked about (`steersInQuestion`), until its client reads it or is gone. */
type Questioned = {
  input: Pushed;
  connection: Connection;
  since: number;
  answer: (taken: boolean) => void;
};
/**
 * `withheld`: the cut is the client's mode refusing a crewmate's work
 * (`ClaudeSessionMode.notePermissionMode`), because a Claude Code policy left it there.
 */
type Interrupt = { at: number; cut?: string; withheld?: "policy" };
type Starting = {
  kind: "starting";
  completion: Completion;
  early: Steer[];
  stopAsked?: Interrupt;
};
type Running = {
  kind: "running";
  pushed: Pushed[];
  ran: boolean;
  failed: boolean;
  interrupt?: Interrupt;
} & (
  | { by: "prompt"; completion: Completion }
  | {
      by: "continuation";
      joined?: { input?: Pushed; resolve: (result: undefined | "unread") => void };
    }
);
/** Idle keeps the last inputs only for a replay acknowledgement arriving after the boundary. */
type Turn = { kind: "idle"; pushed: Pushed[] } | Starting | Running;
type Life = "open" | "disposing" | "disposed" | "retired";

/** What a rolling session runs on, resolved at open. */
type RollingConfig = {
  accountId: string;
  env: NodeJS.ProcessEnv;
  /** The app's own record of the session, in the spec's record dir. */
  store: SessionRecordStore;
  stamp: ContractStamp | undefined;
  clock: SessionClock;
};

export class ClaudeRollingSession extends ClaudeQueryCore<SessionEvent> implements ModelSession {
  readonly controlProfile = CLAUDE_CONTROL_PROFILE;
  private connection: Connection | undefined;
  private calls = this.callUsage();
  private instructions: ServedInstructions | undefined;
  /** New instructions wait for the next prompt's attachment. */
  private reopen = false;
  private wantedEffort: ThinkingLevel | "off";
  private turn: Turn = { kind: "idle", pushed: [] };
  private life: Life = "open";
  private joinedInput: { input?: Pushed } | undefined;
  private afterJoined: (() => void)[] | undefined;
  /** Steers that arrived while no prompt could take them, for the next one. */
  private held: Held[] = [];
  private questioned: Questioned[] = [];
  /** The client reports its session state; without it a result settles. */
  private statesSeen = false;
  private acksSeen = false;
  /** Run once the open turn settles: a dispose or a detach waiting for it. */
  private afterSettle: (() => void)[] = [];
  /** The last settled prompt's messages, where `servedState` locates them. */
  private served: Pushed[] | undefined;
  /** The inputs of the turn that settled last, whose acknowledgements can still arrive. */
  private settled: Pushed[] = [];
  /** The session this one started over from, until the owner takes it. */
  private renewal: SessionRenewal | undefined;
  /** The client took a prompt under the current id: a reattach resumes it. */
  private tookPrompt = false;
  /**
   * The cut copy this session goes on in while its first request is
   * unanswered (`cutForLateTurn`): the conversation it was cut from, what the
   * open prompt sent into the copy, to send there instead if the copy does
   * not open, and whether a prompt before it failed there, such as in an
   * outage, whose input only the copy holds.
   */
  private copy: { from: string; sent: Steer[]; failedBefore?: true } | undefined;
  private readonly retirement: { promise: Promise<void>; resolve: () => void };
  private readonly record: ClaudeSessionRecord;
  private readonly safeStop = new ClaudeSafeStop(() => void this.interrupt());
  private readonly background = new ClaudeBackgroundWork();
  private readonly fold: ClaudeFoldProgress;
  private readonly model: ClaudeServedModel;
  private readonly mode: ClaudeSessionMode;
  private readonly opening: ClaudeOpeningResources;
  private disposeLimit: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private id: string,
    private readonly spec: SessionSpec,
    private readonly config: RollingConfig,
    private readonly deps: ClaudeSessionDeps,
    private readonly unregister: () => void,
    transcripts: ClaudeTranscriptLookup,
  ) {
    super(spec.owner);
    this.record = new ClaudeSessionRecord(config.store, transcripts, config.clock, (line) =>
      this.note(line),
    );
    this.fold = new ClaudeFoldProgress(this.taskId, (event) => this.emit(event));
    this.model = new ClaudeServedModel(
      spec,
      () => this.connection?.effort,
      (event) => this.emit(event),
    );
    this.mode = new ClaudeSessionMode(spec, {
      connection: () => this.connection,
      reopen: () => {
        this.reopen = true;
      },
      interrupt: (failure, withheld) => void this.interrupt(failure, withheld),
      withheld: () => this.deps.onBypassWithheld?.(this.config.accountId),
      note: (line) => this.note(line),
    });
    this.opening = new ClaudeOpeningResources(spec, config.env, (line) => this.note(line));
    this.instructions = spec.instructions.served;
    // Coding care is fixed at open; only the seat changes effort per turn.
    this.wantedEffort = spec.thinking.quick ? "off" : spec.thinking.level;
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    this.retirement = { promise, resolve };
  }

  /** Resolves once the session is disposed, its client has exited and the account's store is free. */
  closed(): Promise<void> {
    return this.retirement.promise;
  }

  /** The id the client runs under: the resumed one, or the one a renewal minted. */
  get sessionId(): string {
    return this.id;
  }

  resume(): SessionResume {
    return { backend: "claude", sessionId: this.sessionId };
  }

  /** The app's copy of the client's transcript: the session's durable record. */
  recordPath(): string;
  recordPath(options: { refresh?: boolean }): string | Promise<string>;
  recordPath(options?: { refresh?: boolean }): string | Promise<string> {
    const path = this.config.store.transcriptPath(this.sessionId);
    if (!options?.refresh) return path;
    // A retired session's final copy is its last: a pass after it could
    // run on the copy thread while the words-from-outside pass rewrites
    // the copy, which it does only once the session is closed.
    if (this.life === "retired") return this.retirement.promise.then(() => path);
    return this.record.bringUp(this.connection?.sessionId ?? this.id).then(() => path);
  }

  isStreaming(): boolean {
    return this.turn.kind !== "idle";
  }

  modelRef(): { provider: string; id: string } | undefined {
    const id = this.model.current;
    return id ? { provider: CLAUDE_MODEL_PROVIDER, id } : undefined;
  }

  modelLabel(): string | undefined {
    return claudeModelName(this.model.current);
  }

  prompt(text: string, images?: SessionImage[], order?: string): Promise<void> {
    if (this.life !== "open") return Promise.reject(new Error(ENDED_TEXT));
    if (this.isStreaming()) {
      // Overwriting the running turn would orphan whoever awaits it; work
      // for a running turn belongs in steer().
      return Promise.reject(new Error("This session is still working on its current turn."));
    }
    this.served = undefined;
    this.joinedInput = undefined;
    if (this.copy?.sent.length) this.copy = { from: this.copy.from, sent: [], failedBefore: true };
    return new Promise<void>((resolve, reject) => {
      const mine: Starting = { kind: "starting", completion: { resolve, reject }, early: [] };
      this.turn = mine;
      void this.start(mine, text, images, order);
    });
  }

  promptOrJoin(
    text: string,
    images?: SessionImage[],
    order?: string,
  ): Promise<undefined | "unread"> {
    if (this.afterJoined)
      return new Promise((resolve, reject) => {
        this.afterJoined?.push(() => {
          void this.promptOrJoin(text, images, order).then(resolve, reject);
        });
      });
    const turn = this.turn;
    if (
      this.life !== "open" ||
      turn.kind !== "running" ||
      turn.by !== "continuation" ||
      turn.joined
    )
      return this.prompt(text, images, order).then(() => undefined);
    return new Promise<undefined | "unread">((resolve) => {
      const connection = this.connection;
      const input =
        connection && !this.safeStop.stopping
          ? this.push(connection, "steer", text, images, order)
          : undefined;
      turn.joined = { input, resolve };
      this.joinedInput = turn.joined;
    });
  }

  private async start(
    mine: Starting,
    text: string,
    images?: SessionImage[],
    order?: string,
  ): Promise<void> {
    let connection: Connection;
    try {
      connection = await this.attach(mine);
      await this.applyEffort(connection);
    } catch (caught) {
      if (this.turn === mine) this.settle(caught);
      return;
    }
    // A late attach never hands an abandoned prompt to the client.
    if (this.turn !== mine) return;
    if (this.safeStop.cut) {
      this.settle(new StoppedBeforeStartError());
      return;
    }
    const running: Running = {
      kind: "running",
      by: "prompt",
      completion: mine.completion,
      pushed: [],
      ran: false,
      failed: false,
    };
    this.turn = running;
    this.push(connection, "prompt", text, images, order);
    for (const steer of mine.early)
      this.push(connection, "steer", steer.text, steer.images, steer.order);
    // Keep a stop asked before attachment; only interrupt after the prompt
    // and its early steers are in the client's input.
    if (mine.stopAsked || this.life === "disposing") {
      // A bound watches from its request; a plain stop watches from send.
      if (mine.stopAsked?.cut !== undefined) running.interrupt = mine.stopAsked;
      void this.interrupt();
    } else void this.readAhead();
  }

  /** A seat's record is read ahead of its turns' ends (`ClaudeSessionRecord.readAhead`); a coding session's owner never asks. */
  async readAhead(): Promise<void> {
    if (this.spec.builtins === "coding") return;
    const sessionId = this.sessionId;
    await this.record.readAhead(
      sessionId,
      () => sessionId === this.sessionId && this.life !== "retired",
    );
  }

  /** Honored when the spec asked for a per-turn level (WI-13). */
  setThinkingLevel(level: ThinkingLevel): void {
    if (!this.spec.thinking.perTurn) return;
    this.wantedEffort = level;
  }

  writingModel(): WritingModel | undefined {
    return this.model.writing();
  }

  /** A coding session's effort is set once, on its opening query. */
  reasoning(): Reasoning | undefined {
    return this.spec.builtins === "coding" && this.spec.model
      ? claudeCodingReasoning(this.spec)
      : undefined;
  }

  serveInstructions(instructions: ServedInstructions): void {
    if (this.instructions?.sha === instructions.sha) return;
    // Never mid-turn: a change waits for the next prompt's own boundary. A
    // prompt cannot be patched in place, so the next prompt reattaches -
    // under a new id when the client has recorded this one (`renewIfChanged`).
    if (this.isStreaming()) return;
    this.instructions = instructions;
    this.reopen = true;
    this.renewIfChanged();
    void this.stampContract().catch((error: unknown) =>
      this.note(`the contract stamp was not written: ${String(error)}`),
    );
  }

  takeRenewal(): SessionRenewal | undefined {
    const renewal = this.renewal;
    this.renewal = undefined;
    return renewal;
  }

  /**
   * Start over under a new id when the prompt array this session would serve
   * is not the one its client started under (`changedSinceStart` says when).
   * The app's copy of the old session stays; a client still attached exits
   * at the next attach and its copy is finished under its own id.
   */
  renewIfChanged(): void {
    const changed = this.record.changedSinceStart(
      this.id,
      this.config.stamp,
      this.instructions?.sha,
      this.tookPrompt,
    );
    if (changed) this.renewFor(changed.changed, changed.parts);
  }

  /**
   * Go on in a cut copy under a new id (`claudeCutCopy.ts`). The client lets
   * go first, which is when it writes the last of its transcript; the next
   * prompt resumes the copy. The original's files are never written again.
   */
  async cutForLateTurn(): Promise<boolean> {
    if (this.spec.builtins === "coding" || this.copy) return false;
    const from = this.id;
    const ours = () => this.life === "open" && !this.isStreaming() && this.id === from;
    if (!ours()) return false;
    const to = randomUUID();
    const cut = await this.record.cut(from, to, async () => {
      await this.detach();
      return ours();
    });
    if (!cut) return false;
    this.record.release(from);
    this.id = to;
    this.tookPrompt = false;
    this.served = undefined;
    this.copy = { from, sent: [] };
    // i18n-exempt: a log line, not shown
    this.note(`session ${from} goes on in its cut copy ${to}`);
    return true;
  }

  /**
   * The copy did not open, or the provider refused what it holds: the running
   * prompt starts again in the whole conversation, with every steer sent
   * beside it. False leaves the turn to fail: one that is being stopped, or
   * one whose words build on input only the copy holds, which its owner
   * serves again whole.
   */
  private backToWhole(why: string): boolean {
    const copy = this.copy;
    const turn = this.turn;
    if (!copy || this.life !== "open") return false;
    if (turn.kind !== "running" || turn.by !== "prompt" || turn.interrupt) return false;
    const [prompt, ...early] = copy.sent;
    if (!prompt) return false;
    // i18n-exempt: a log line, not shown
    this.note(`the cut copy ${this.id} did not open (${why}); going on in ${copy.from}`);
    this.leaveCopy();
    const connection = this.connection;
    if (connection) this.close(connection);
    if (copy.failedBefore) return false;
    const mine: Starting = { kind: "starting", completion: turn.completion, early };
    this.turn = mine;
    void this.start(mine, prompt.text, prompt.images, prompt.order);
    return true;
  }

  private leaveCopy(): void {
    const copy = this.copy;
    if (!copy) return;
    const left = this.id;
    this.id = copy.from;
    this.copy = undefined;
    this.tookPrompt = false;
    this.record.mirror(left);
    this.record.release(left);
    this.emit({
      type: "late_cut",
      outcome: "refused",
      ...(copy.failedBefore ? { inputLost: true } : {}),
    });
  }

  /** Claude restores its recorded opening prompt; renew when the personal opt-in or files changed. */
  async renewPersonalIfChanged(): Promise<void> {
    if (this.spec.builtins !== "coding" || this.record.clientTranscript(this.id) === null) return;
    const previous = this.record.personalAtStart(this.id);
    const current = await this.opening.currentPersonal();
    if (personalResourcesChanged(previous, current)) this.renewFor(["instructions"]);
  }

  private renewFor(changed: SessionRenewal["changed"], parts?: SessionRenewal["parts"]): void {
    const from = this.id;
    this.record.mirror(from);
    // The old id's entries are never read again; its copy on disk stays.
    this.record.release(from);
    this.id = randomUUID();
    this.copy = undefined;
    this.tookPrompt = false;
    this.reopen = true;
    this.served = undefined;
    this.renewal = { from, changed, ...(parts ? { parts } : {}) };
    this.note(
      `the ${changed.join(" and ")} changed since session ${from} started; starting ${this.id}`,
    );
  }

  /**
   * Into the running turn - a prompt's or a continuation's - at its next
   * step; with no turn to join, held for the owner to take back.
   */
  steer(text: string, images?: SessionImage[], order?: string): Promise<void> {
    if (this.life !== "open") return Promise.reject(new Error(ENDED_TEXT));
    const connection = this.connection;
    if (this.safeStop.stopping) {
      // A stopping turn takes nothing more: the owner has it back at its end.
      this.held.push({ text });
    } else if (this.turn.kind === "running" && connection) {
      this.push(connection, "steer", text, images, order);
    } else if (this.turn.kind === "starting") {
      // The client is still starting: the steer follows the prompt in.
      this.turn.early.push({ text, ...(images ? { images } : {}), ...(order ? { order } : {}) });
    } else {
      this.held.push({ text });
    }
    return Promise.resolve();
  }

  /**
   * Asks the client for each waiting shell command by its call, since asking
   * for all of them would move a running subagent too. A client that frees
   * the turn by itself is never asked: its own move keeps the command's time
   * limit, and this one leaves it 30 minutes, even of 3 days (measured on
   * 2.1.358), so a steer waits at most those two minutes for it.
   */
  async backgroundCommands(): Promise<boolean> {
    const connection = this.connection;
    if (this.life !== "open" || !connection || connection.closing) return false;
    if (connection.freesTurn) return false;
    if (this.turn.kind !== "running" || this.safeStop.stopping) return false;
    return moveShellCommands(connection.query, this.safeStop.running, (line) => this.note(line));
  }

  hasUnreadPrompt(): boolean {
    return this.joinedInput !== undefined && !this.joinedInput.input?.acked;
  }

  protected override apply(message: unknown): void {
    if (this.afterJoined) {
      const event = message as { type?: string; isReplay?: boolean; uuid?: string } | null;
      if (
        event?.type !== "user" ||
        !event.isReplay ||
        event.uuid !== this.joinedInput?.input?.uuid
      ) {
        this.afterJoined.push(() => super.apply(message));
        return;
      }
    }
    super.apply(message);
  }

  takeUndeliveredSteers(): string[] {
    if (this.isStreaming()) return [];
    return this.held.splice(0).map((steer) => steer.text);
  }

  steersInQuestion(): SteerInQuestion[] {
    const connection = this.connection;
    if (!connection || connection.closing) return [];
    const asked: SteerInQuestion[] = [];
    this.held = this.held.filter(({ text, sent }) => {
      if (sent?.connection !== connection) return true;
      const { input } = sent;
      const taken = input.acked
        ? Promise.resolve(true)
        : new Promise<boolean>((answer) => {
            this.questioned.push({ input, connection, since: this.config.clock.now(), answer });
          });
      asked.push({ text, taken });
      return false;
    });
    return asked;
  }

  /** Settles what the owner asked about the steers `of` picks. */
  private answerQuestions(taken: boolean, of: (asked: Questioned) => boolean): void {
    const answered = this.questioned.filter(of);
    this.questioned = this.questioned.filter((asked) => !answered.includes(asked));
    for (const { answer } of answered) answer(taken);
  }

  /**
   * Interrupt the running turn. With a failure (a watched bound's, say), the
   * cut turn reports it as a failed turn. A client that does not answer the
   * interrupt within a tick is stopped, and the turn ends anyway.
   */
  async abort(failure?: string): Promise<void> {
    await this.interrupt(failure);
  }

  /** The safe stop (`ModelSession.stopSafely`, `ClaudeSafeStop`); a steer from now on is held for the owner. */
  stopSafely(options: SafeStopOptions = {}): Promise<SafeStopOutcome> {
    return this.safeStop.ask(options, this.isStreaming());
  }

  protected get disposed(): boolean {
    return this.life === "disposed" || this.life === "retired";
  }

  protected get interrupted(): boolean {
    return this.turn.kind === "running" && this.turn.interrupt !== undefined;
  }

  private async interrupt(failure?: string, withheld?: "policy"): Promise<void> {
    const turn = this.turn;
    if (turn.kind === "idle") return;
    const previous = turn.kind === "starting" ? turn.stopAsked : turn.interrupt;
    const interrupt: Interrupt =
      failure !== undefined && previous?.cut === undefined
        ? { at: this.config.clock.now(), cut: failure, ...(withheld ? { withheld } : {}) }
        : (previous ?? { at: this.config.clock.now() });
    if (turn.kind === "starting") {
      turn.stopAsked = interrupt;
      return;
    }
    const connection = this.connection;
    if (!connection || connection.closing) return;
    turn.interrupt = interrupt;
    try {
      await connection.query.interrupt();
    } catch (caught) {
      this.note(`interrupt failed: ${String(caught)}`);
    }
  }

  /**
   * Ends input only after a settled turn - an open prompt or continuation
   * is interrupted first - and lets the client exit on its own, which is
   * when it writes the last of its transcript. The store stays leased until
   * it has, at most `DISPOSE_LIMIT_MS` before the client is stopped.
   */
  dispose(): void {
    if (this.life !== "open") return;
    this.life = "disposing";
    this.disposeLimit = setTimeout(() => this.letGoNow(), DISPOSE_LIMIT_MS);
    const finish = () => {
      this.life = "disposed";
      const connection = this.connection;
      if (connection) this.close(connection);
      else this.retire();
    };
    if (this.isStreaming()) {
      this.afterSettle.push(finish);
      void this.interrupt();
    } else {
      finish();
    }
  }

  /** `dispose` without its wait: the client is stopped now, and what it still says reaches no turn. */
  letGoNow(): void {
    this.dispose();
    if (this.isStreaming()) this.abandon();
    if (this.connection) this.close(this.connection, true);
  }

  /**
   * End the client at an idle boundary - after the open prompt or
   * continuation settles, never mid-turn - and hand the account's store
   * back once it has exited. The next prompt reattaches, resuming the
   * session. The owner detaches before anything else may rewrite that store
   * (a sign-in or sign-out) and while the session is benched.
   */
  detach(): Promise<void> {
    return new Promise((resolve) => {
      const end = () => {
        const connection = this.connection;
        if (!connection) {
          resolve();
          return;
        }
        this.close(connection);
        void connection.done
          .then(() => this.record.refreshMirror(connection.sessionId))
          .then(resolve);
      };
      if (this.isStreaming()) this.afterSettle.push(end);
      else end();
    });
  }

  /**
   * Where the last prompt and its steers landed in the recorded transcript
   * (R2 provenance), read from the app's copy as it stands. The client
   * writes its transcript on its own schedule, so a location it has not
   * written yet is null here; the sidecar's served stamp keeps the ids to
   * find it by once it has. Its turn close reads it at once, so this copy
   * pass is the one the main thread waits for.
   */
  servedState(): ServedState | undefined {
    const served = this.served;
    if (!served) return undefined;
    this.record.mirrorNow(this.id);
    return this.record.locate(this.sessionId, served);
  }

  /**
   * One tick of the host's clock. The client writes its transcript on its
   * own schedule, so the tail of a turn can land after the idle boundary
   * copied it; while a client stays attached (a crewmate's does, between
   * prompts), each tick brings the app's copy up to it. Then the client's
   * hygiene.
   */
  tick(now: number): void {
    if (this.connection) this.record.mirror(this.connection.sessionId);
    this.checkClient(now);
  }

  /**
   * A client that has not done what it was asked a tick later is stopped:
   * one still running after its input ended, an idle one that has not read a
   * steer its owner asked about, and one that never answered an interrupt -
   * that turn ends anyway, failed when a failing abort cut it.
   */
  checkClient(now: number): void {
    const connection = this.connection;
    if (
      connection?.closing &&
      connection.closedAt !== undefined &&
      now - connection.closedAt >= TICK_PERIOD_MS
    ) {
      this.close(connection, true);
    }
    // An idle client that has not taken a steer in a tick may never do so,
    // and only its exit makes delivering that steer again safe from a second read.
    if (
      connection &&
      !connection.closing &&
      !this.isStreaming() &&
      this.questioned.some(
        (asked) => asked.connection === connection && now - asked.since >= TICK_PERIOD_MS,
      )
    ) {
      this.close(connection, true);
    }
    // The interrupt never landed within a tick: the client is wedged.
    const turn = this.turn;
    const asked =
      turn.kind === "starting"
        ? turn.stopAsked?.cut !== undefined
          ? turn.stopAsked.at
          : undefined
        : turn.kind === "running" && !connection?.closing
          ? turn.interrupt?.at
          : undefined;
    if (this.isStreaming() && asked !== undefined && now - asked >= TICK_PERIOD_MS) this.abandon();
  }

  /** Write the spec's contract stamp when it differs from the session's newest one. */
  stampContract(): Promise<void> {
    return this.record.stampContract(this.sessionId, this.config.stamp, this.instructions?.sha);
  }

  /**
   * The live attachment, reopened when it ended or new instructions wait,
   * for the starting turn `mine`. An attach can outlive its prompt
   * (the bounds give up on it while it waits for a sign-in to finish), so
   * after every wait it checks the prompt is still the one it serves and
   * spawns nothing otherwise: a later attach, a detach or a dispose never
   * has an orphaned client beside it.
   */
  private async attach(mine: Starting): Promise<Connection> {
    const current = this.connection;
    if (
      current &&
      !current.closing &&
      !this.reopen &&
      current.fileEventsGeneration === fseventsdGeneration()
    )
      return current;
    if (current) {
      this.close(current);
      await current.done;
    }
    // A copy whose file is gone would open as an empty conversation.
    if (this.copy && !(await this.record.clientHolds(this.id))) this.leaveCopy();
    // Whatever the client wrote since the last boundary, before it runs again.
    await this.record.refreshMirror(this.id);
    this.stillServing(mine);
    this.reopen = false;
    let env = this.config.env;
    // The machine's own client (F14), checked at every attachment: refuse
    // with its sentence, before anything is leased, when it is gone or old.
    const clientVersion = await refuseMissingClient(this.deps, env);
    this.stillServing(mine);
    // This client holds the account's store for as long as it runs: it
    // refreshes its own login inside the run, and the refresh token behind
    // it is single use. A sign-in in progress is waited out first.
    const lease = await acquireSessionLease(configDirFor(this.deps, this.config.accountId), () =>
      this.record.refreshMirror(this.connection?.sessionId ?? this.id),
    );
    let flags: HandedSettings | undefined;
    // Every exit before the connection holds the lease hands it back: a
    // resume reads its transcript copy here, and that read can fail.
    const release = () => {
      void flags?.remove();
      lease();
    };
    const input = new MessageQueue();
    const exit = new ClaudeClientExit();
    let query: Query;
    let costReports: ClaudeCostSubscription | undefined;
    const fileEventsGeneration = fseventsdGeneration();
    const calls = this.callUsage();
    try {
      this.stillServing(mine);
      const configDir = configDirFor(this.deps, this.config.accountId);
      await this.followFolder(configDir);
      this.stillServing(mine);
      // A session the client has recorded resumes; one it has not (no turn
      // yet) starts under the same id.
      const recorded = this.record.clientTranscript(this.id) !== null;
      // A resume that names no model would get back the model the client
      // swapped in (it restores its transcript's last one): ask for the one
      // it swapped out instead.
      if (this.model.wanted === undefined && recorded)
        this.model.want(this.record.swappedFrom(this.id));
      const project = await this.opening.read(() => this.id);
      const folder = recorded ? this.shellFolder() : undefined;
      const policy = await sessionPolicy(
        this.deps,
        configDir,
        this.spec.shell,
        this.mode.bypassRefused,
      );
      const approval = this.spec.approval?.() ?? FULL_ACCESS;
      const permission = this.mode.ask(policy);
      const access = await accessForClient(
        await this.deps.accessSettings?.().catch(() => undefined),
        claudeEnvFor(env, configDir),
      );
      const network = await this.deps.network?.().catch(() => undefined);
      if (network) env = withClaudeNetwork(env, network);
      costReports = await subscribeCostReports({
        deps: this.deps,
        env,
        sessionId: () => this.id,
        cwd: this.spec.cwd,
        calls,
        stillServing: () => this.stillServing(mine),
        note: (line) => this.note(line),
      });
      this.stillServing(mine);
      const options = clientStartOptions({
        spec: this.spec,
        env,
        configDir,
        clientVersion,
        exit,
        access,
        permission,
        approval,
        costReports,
        model: this.model.wanted,
        served: this.instructions?.text,
        recorded,
        sessionId: () => this.sessionId,
        transcriptPath: () => this.recordPath(),
        project,
        toolGate: this.safeStop.toolGate,
        shellFolder: folder ? shellFolderRestore(folder) : undefined,
        note: (line) => this.note(line),
      });
      flags = await handedSettings(options.settings);
      options.settings = flags.settings;
      this.stillServing(mine);
      query = (this.deps.query ?? sdkQuery)({ prompt: input, options });
    } catch (caught) {
      costReports?.close();
      release();
      throw caught;
    }
    // A new client starts the normalizer over: its running totals are its
    // own, and a client that resumed the session may start them from what it
    // restored rather than from zero, so each result's share is the one the
    // client states for it (`claudeEvents.ts`, "turnUsage"). Nothing the
    // last client said about its turn - a pushed reading, an error, a tool
    // in flight - classifies this one's.
    this.normalizer = createNormalizerState();
    this.model.clientStarted();
    this.calls = calls;
    if (this.spec.builtins === "coding")
      this.emit({ type: "background_work_changed", count: undefined });
    const connection: Connection = {
      fileEventsGeneration,
      sessionId: this.id,
      query,
      input,
      effort: this.spec.thinking.quick ? "off" : this.spec.thinking.level,
      freesTurn: claudeFreesTurn(clientVersion),
      closing: false,
      done: Promise.resolve(),
      release,
      exit,
      ...(costReports ? { costReports } : {}),
    };
    this.connection = connection;
    connection.done = this.pumpQuery(query, exit);
    return connection;
  }

  /**
   * An account's sign-in can move it into another Claude Code folder while
   * this session stays open (the own-folder sign-in, `claudeAuth.ts`). The
   * client then runs in the new folder, so the conversation's transcript is
   * carried there and read there from now on: resuming from the old
   * folder's copy would have the client answer "No conversation found". A carry that fails leaves the old folder in place, so the next
   * attach tries again.
   */
  private async followFolder(configDir: string): Promise<void> {
    const from = this.record.clientFolder;
    if (configDir === from) return;
    const transcripts = new ClaudeTranscriptLookup(configDir, this.spec.cwd);
    const carried = await carryTranscript(
      transcripts,
      [from, ...(this.deps.loginFolders?.() ?? [])],
      this.spec.cwd,
      this.id,
      this.spec.builtins === "coding" ? this.config.store.transcriptPath(this.id) : undefined,
    );
    if (!carried && this.record.clientTranscript(this.id) !== null) {
      // i18n-exempt: a log line, not shown
      this.note(`the transcript of session ${this.id} could not be carried to ${configDir}`);
      return;
    }
    // i18n-exempt: a log line, not shown
    if (carried) this.note(`carried session ${this.id}'s transcript from ${from} to ${configDir}`);
    this.record.follow(transcripts);
  }

  /**
   * Where a resumed coding session's shell goes back to (`claudeShellFolder.ts`).
   * Not on Windows: its shell's handling of the quoted folder is unmeasured.
   */
  private shellFolder(): string | undefined {
    if (this.spec.builtins !== "coding" || hostPlatform() === "win32") return undefined;
    const transcript = this.record.clientTranscript(this.id);
    return transcript ? folderToRestore(lastRecordedFolder(transcript), this.spec.cwd) : undefined;
  }

  private stillServing(mine: Starting): void {
    if (this.disposed) throw new Error(ENDED_TEXT);
    if (this.turn !== mine) {
      throw new Error("The turn ended before Claude attached.");
    }
  }

  /** Per turn (WI-13): the client changes effort from its next request on. */
  private async applyEffort(connection: Connection): Promise<void> {
    if (connection.effort === this.wantedEffort || this.wantedEffort === "off") return;
    const effort = this.wantedEffort;
    try {
      await connection.query.applyFlagSettings({ effortLevel: effort });
      connection.effort = effort;
    } catch (caught) {
      // The turn still runs, at the effort the client has.
      this.note(`effort ${effort} was not applied: ${String(caught)}`);
    }
  }

  private push(
    connection: Connection,
    kind: Pushed["kind"],
    text: string,
    images: SessionImage[] | undefined,
    order?: string,
  ): Pushed | undefined {
    const uuid = randomUUID();
    if (this.turn.kind !== "running") return;
    const input: Pushed = { uuid, kind, text, acked: false, ...(order ? { order } : {}) };
    this.turn.pushed.push(input);
    this.copy?.sent.push({ text, ...(images ? { images } : {}), ...(order ? { order } : {}) });
    connection.input.push(
      userMessage(text, kind === "steer" ? CLAUDE_STEER_PRIORITY : undefined, images, uuid),
    );
    return input;
  }

  /**
   * End an attachment: its input ends and the client exits on its own,
   * writing the last of its transcript; `hard` stops it outright (a client
   * that stopped answering). Background tasks it runs are stopped first,
   * since a client whose input ended runs on until each is done.
   */
  private close(connection: Connection, hard = false): void {
    if (!connection.closing) {
      connection.closing = true;
      connection.closedAt = this.config.clock.now();
      const running = this.connection === connection && !hard ? this.background.running : [];
      if (running.length === 0) connection.input.close();
      else void this.stopTasks(connection.query, running).finally(() => connection.input.close());
    }
    if (hard) connection.query.close();
  }

  /**
   * Stops the client's background tasks, each of which it then says ended.
   * The interrupt comes first: measured on 2.1.234, a task stopped without
   * one makes the client ask its model once more before it goes.
   */
  private async stopTasks(client: Query, tasks: readonly string[]): Promise<void> {
    try {
      await client.interrupt();
      await Promise.all(tasks.map((id) => client.stopTask(id)));
    } catch (caught) {
      // i18n-exempt: a log line.
      this.note(`background work was not stopped: ${String(caught)}`);
    }
  }

  private nameBackground(): void {
    this.emit({ type: "background_work_changed", ...this.background.named });
  }

  /** The session is gone: its record is final, the store is free, the clock forgets it. */
  private retire(): void {
    if (this.life === "retired") return;
    this.life = "retired";
    clearTimeout(this.disposeLimit);
    this.unregister();
    this.opening.release();
    void this.record
      .settled()
      .then(() => this.record.refreshMirror(this.id))
      .then(() => {
        // The session's record is final: its parsed entries are no longer read.
        this.record.release(this.id);
        this.retirement.resolve();
      });
  }

  /** What of this session's own would stop a background task now. */
  private stoppingBy(): "interrupt" | "close" | undefined {
    if (this.connection?.closing) return "close";
    return this.interrupted ? "interrupt" : undefined;
  }

  private callUsage(): ClaudeCallUsage {
    return new ClaudeCallUsage(
      (usage) =>
        this.emit({ type: "turn_end", taskId: this.taskId, usage: this.model.withEffort(usage) }),
      (model) => canonicalClaudeModelId({ value: model }),
    );
  }

  protected normalized(result: ClaudeNormalizeResult, message: unknown): ClaudeNormalizeResult {
    if ((message as { type?: unknown } | null)?.type !== "result") return result;
    return {
      ...result,
      events: this.calls
        .settle(result.events, this.normalizer.totals)
        .map((event) =>
          event.type === "turn_end" && event.usage
            ? { ...event, usage: this.model.withEffort(event.usage) }
            : event,
        ),
    };
  }

  protected observe(message: unknown, result: ClaudeNormalizeResult): void {
    this.calls.observe(message, this.model.current);
    const record = message as {
      type?: unknown;
      subtype?: unknown;
      model?: unknown;
      state?: unknown;
      status?: unknown;
      compact_result?: unknown;
      permissionMode?: unknown;
      isReplay?: unknown;
      uuid?: unknown;
      parent_tool_use_id?: unknown;
      message?: { model?: unknown };
      event?: { type?: unknown; message?: { model?: unknown; usage?: unknown } };
    };
    if (record.parent_tool_use_id == null) {
      if (record.type === "stream_event" && record.event?.type === "message_start") {
        this.background.requestStarted();
        if (this.copy) {
          this.copy = undefined;
          this.emit({ type: "late_cut", outcome: "answered" });
        }
        const held = requestTokens(record.event.message?.usage);
        if (held > 0) this.spec.onRequestTokens?.(held);
      }
      const model =
        record.type === "assistant"
          ? record.message?.model
          : record.type === "stream_event" && record.event?.type === "message_start"
            ? record.event.message?.model
            : undefined;
      if (typeof model === "string" && model) this.model.replying(model);
    }
    this.safeStop.track(message);
    if (record.type === "system" && record.subtype === "status") {
      this.fold.status(record);
      // The client says so when it moves to another mode while it runs: a
      // policy it fetched as it started can turn bypass off.
      this.mode.notePermissionMode(record.permissionMode);
    }
    if (record.type === "system" && record.subtype === "compact_boundary") {
      this.fold.boundary();
      // Claude's client folds between its own requests; whether more follow
      // is not said.
      this.emit({ type: "context_compacted", turn: "unknown" });
    }
    if (this.spec.builtins === "coding" && this.background.read(result, this.stoppingBy()))
      this.nameBackground();
    if (record.type === "system" && record.subtype === "init")
      this.mode.notePermissionMode(record.permissionMode);
    if (record.type === "system" && record.subtype === "init" && typeof record.model === "string") {
      // A session that named no model keeps the one it opened on.
      this.model.want(record.model);
      this.model.serve(record.model);
    }
    // The client moved the session off the model it asked for (a refusal
    // fallback). A subagent's own fallback leaves the session's model as it was.
    if (result.fallback?.scope === "session") this.model.serve(result.fallback.to, result.fallback);
    if (record.type === "system" && record.subtype === "session_state_changed") {
      this.statesSeen = true;
      if (record.state === "running") {
        // Running with no prompt open is the client resuming on its own.
        if (this.turn.kind === "running" && this.turn.by === "prompt") this.turn.ran = true;
        else if (this.turn.kind === "idle") this.beginContinuation();
      }
      if (record.state === "idle") {
        if (this.background.idle()) this.nameBackground();
        const turn = this.turn;
        if (turn.kind === "running" && (turn.by === "continuation" || turn.ran)) this.settle();
      }
      return;
    }
    if (record.type === "user" && record.isReplay === true && typeof record.uuid === "string") {
      this.acksSeen = true;
      const joined = this.joinedInput?.input;
      // An acknowledgement can arrive after its turn ended, even once the next one started.
      const pushed =
        joined?.uuid === record.uuid
          ? joined
          : [
              ...(this.turn.kind === "starting" ? [] : this.turn.pushed),
              ...this.settled,
              ...this.questioned.map((asked) => asked.input),
            ].find((entry) => entry.uuid === record.uuid);
      if (pushed) this.acknowledge(pushed);
    }
    if (record.type === "stream_event" && record.event?.type === "message_start") {
      // One model request begins: the per-inference clock starts over.
      this.emit({ type: "request_started" });
    }
    if (result.rateLimit) this.deps.onRateLimit?.(this.config.accountId, result.rateLimit);
    if (result.failure?.limitRefused) this.deps.onLimitRefused?.(this.config.accountId);
    if (result.failure?.loginMissing) this.deps.onLoginMissing?.(this.config.accountId);
  }

  protected resultFailed(result: ClaudeNormalizeResult, failure: ClaudeTurnFailure): void {
    const elsewhere = failure.cutOff ?? failure.limitRefused ?? failure.loginMissing;
    if (!elsewhere && (isProviderRefusal(failure.error) || !this.promptAcked())) {
      if (this.backToWhole(failure.error)) return;
    }
    if (this.turn.kind === "running") this.turn.failed = true;
    // An answer that kept running past the spec's output cap is the cap's
    // failure, said in the session's words rather than the client's.
    const cap = this.spec.bounds?.request?.maxOutputTokens;
    this.emit({
      type: "turn_failed",
      taskId: this.taskId,
      error: failure.outputCapped && cap !== undefined ? outputCapErrorMessage(cap) : failure.error,
      ...(failure.cutOff ? { cutOff: failure.cutOff } : {}),
      ...(failure.contextOverflow ? { contextOverflow: true } : {}),
      ...(failure.refused ? { refused: failure.refused } : {}),
    });
    this.closeTurn(result, undefined);
  }

  /** The client took the running turn's own input: it opened the conversation it was given. */
  private promptAcked(): boolean {
    return this.turn.kind === "running" && this.turn.pushed[0]?.acked === true;
  }

  protected resultInterrupted(result: ClaudeNormalizeResult): void {
    // An abort with a failure (a watched bound's) interrupted the turn: say
    // it, the way the Pi session rewrites its cut turn. A plain abort ends
    // quietly.
    const turn = this.turn;
    if (turn.kind === "running" && turn.interrupt?.cut !== undefined && !turn.failed) {
      turn.failed = true;
      this.emit({
        type: "turn_failed",
        taskId: this.taskId,
        error: turn.interrupt.cut,
        ...withheldFields(turn.interrupt.withheld),
      });
    }
    this.closeTurn(result, undefined);
  }

  protected resultClean(result: ClaudeNormalizeResult): void {
    this.deps.onServed?.(this.config.accountId);
    this.closeTurn(result, result.finalText?.trim() || undefined);
  }

  protected streamFailed(caught: unknown, stream: AsyncIterable<unknown>): void {
    if (this.afterJoined) {
      this.afterJoined.push(() => this.streamFailed(caught, stream));
      return;
    }
    const connection = this.connection;
    if (!connection || connection.query !== stream || connection.closing) return;
    const message = caught instanceof Error ? caught.message : String(caught);
    this.note(`the client stopped: ${message}`);
    // Its stream is over, but the client may not have exited yet: a prompt
    // in between waits for it before attaching a new one.
    this.close(connection);
    // The failure was already told; the throw is the same failure ending the stream.
    const turn = this.turn;
    if (turn.kind === "idle") return;
    if (!this.promptAcked() && this.backToWhole(message)) return;
    // The child's error event came before the SDK's wrapped error, so the
    // typed fact is already there.
    const shortage = connection.exit.startShortage();
    const failure = shortage !== undefined ? new ClientStartShortage(shortage, message) : caught;
    this.settle(turn.kind === "running" && turn.failed ? undefined : failure);
  }

  protected streamEnded(stream: AsyncIterable<unknown>): void {
    if (this.afterJoined) {
      this.afterJoined.push(() => this.streamEnded(stream));
      return;
    }
    const connection = this.connection;
    if (!connection || connection.query !== stream) return;
    this.connection = undefined;
    this.background.clear();
    this.answerQuestions(false, (asked) => asked.connection === connection);
    if (this.spec.builtins === "coding")
      this.emit({ type: "background_work_changed", count: undefined });
    connection.costReports?.close();
    connection.release();
    this.record.mirror(connection.sessionId);
    if (this.turn.kind === "running" && this.turn.by === "continuation") this.settle(STOPPED_TEXT);
    if (connection.closing) {
      if (this.life !== "open") this.retire();
      return;
    }
    if (!this.promptAcked() && this.backToWhole(STOPPED_TEXT)) return;
    this.settle(new Error(STOPPED_TEXT));
  }

  private closeTurn(result: ClaudeNormalizeResult, text: string | undefined): void {
    const turn = this.turn;
    if (turn.kind === "running") turn.ran = true;
    this.emitAll(result.events);
    this.emit({ type: "turn_closed", ...(text ? { text } : {}) });
    if (turn.kind !== "running") return;
    // A result answers the interrupt. A queued steer can have its own
    // result and its own bound before this prompt reaches idle.
    if (turn.interrupt?.cut !== undefined) turn.failed = false;
    turn.interrupt = undefined;
    if (!this.statesSeen && (!this.acksSeen || turn.pushed.every((entry) => entry.acked))) {
      this.settle();
    }
  }

  /** The client did not answer: stop it and settle the prompt; a continuation ends on stream exit. */
  private abandon(): void {
    const turn = this.turn;
    const asked =
      turn.kind === "starting"
        ? turn.stopAsked
        : turn.kind === "running"
          ? turn.interrupt
          : undefined;
    const cut = asked?.cut;
    const prompt = turn.kind === "starting" || (turn.kind === "running" && turn.by === "prompt");
    if (prompt && !(turn.kind === "running" && turn.failed)) {
      if (cut !== undefined)
        this.emit({
          type: "turn_failed",
          taskId: this.taskId,
          error: cut,
          ...withheldFields(asked?.withheld),
        });
      this.emit({ type: "turn_end", taskId: this.taskId });
      this.emit({ type: "turn_closed" });
    }
    // A continuation can still drain an interrupted result before stream
    // exit. Keep its interrupt classification, but spend the bound's cut.
    if (turn.kind === "running" && turn.interrupt) {
      turn.interrupt = { at: turn.interrupt.at };
    }
    const connection = this.connection;
    if (connection) this.close(connection, true);
    if (prompt) this.settle();
  }

  private acknowledge(input: Pushed): void {
    if (input.acked) return;
    // A client whose input has ended works on it in no turn anyone counts:
    // the steer goes back to its owner once that client is gone.
    const asked = this.questioned.find((entry) => entry.input === input);
    if (asked?.connection.closing && !this.isStreaming()) return;
    input.acked = true;
    // The transcript records a prompt under this uuid, a folded steer naming it as its source.
    this.emit({
      type: "input_read",
      textSha256: sha256(input.text),
      entry: `id:${input.uuid}`,
      ...(input.order ? { order: input.order } : {}),
    });
    this.answerQuestions(true, (entry) => entry === asked);
  }

  private async settleJoined(joined: {
    input?: Pushed;
    resolve: (read: undefined | "unread") => void;
  }): Promise<void> {
    const input = joined.input;
    // The transcript can name the exact consumed input before its replay
    // reaches this stream, including when idle and replay arrive in different reads.
    if (input && !input.acked && (await this.record.hasRecordedInput(this.id, input.uuid)))
      this.acknowledge(input);
    joined.resolve(input?.acked ? undefined : "unread");
    setImmediate(() => {
      const pending = this.afterJoined;
      this.afterJoined = undefined;
      for (const apply of pending ?? []) apply();
    });
  }

  /** One exit for a prompt or continuation: return inputs, record, then notify its owner. */
  private settle(caught?: unknown): void {
    const turn = this.turn;
    if (turn.kind === "idle") return;
    const pushed = turn.kind === "running" ? turn.pushed : [];
    this.turn = { kind: "idle", pushed };
    this.settled = pushed;
    const joined = turn.kind === "running" && turn.by === "continuation" ? turn.joined : undefined;
    for (const entry of pushed) {
      if (entry.kind === "steer" && !entry.acked && entry !== joined?.input)
        this.held.push({
          text: entry.text,
          ...(this.connection ? { sent: { input: entry, connection: this.connection } } : {}),
        });
    }
    if (turn.kind === "starting") {
      for (const steer of turn.early) this.held.push({ text: steer.text });
    }
    this.record.mirror(this.id);
    this.safeStop.turnOver();
    if (turn.kind === "running" && turn.by === "continuation") {
      if (joined && caught !== undefined && !turn.failed)
        this.emit({
          type: "turn_failed",
          taskId: this.taskId,
          error: String(caught instanceof Error ? caught.message : caught),
        });
      this.emit({
        type: "continuation_ended",
        ...(caught !== undefined
          ? { error: caught instanceof Error ? caught.message : String(caught) }
          : {}),
      });
      // This prompt owned only the input, not the continuation. Even if the
      // client went idle without reading it, the owner gets the input back.
      if (joined) {
        // Drain the SDK's replay behind idle before the owner settles. A new
        // boundary and its events must follow that settlement, not replace it.
        this.afterJoined = [];
        setImmediate(() => {
          void this.settleJoined(joined);
        });
      }
    } else {
      this.served = pushed;
      if (pushed.some((entry) => entry.acked)) {
        this.tookPrompt = true;
        this.opening.tookPrompt(this.id);
        this.record.stampServed(this.sessionId, pushed, this.opening.personalDigests);
      }
      if (caught === undefined) turn.completion.resolve();
      else turn.completion.reject(caught instanceof Error ? caught : new Error(String(caught)));
    }
    for (const after of this.afterSettle.splice(0)) after();
  }

  /** The client resumed on its own; a closing client cannot start a continuation. */
  private beginContinuation(): void {
    const connection = this.connection;
    if (this.turn.kind !== "idle" || this.life !== "open" || !connection || connection.closing)
      return;
    this.turn = { kind: "running", by: "continuation", pushed: [], ran: false, failed: false };
    this.emit({ type: "continuation_started" });
  }

  private note(line: string): void {
    if (!line) return;
    noteTo(this.deps)(line);
  }
}

/** A stopped turn's typed reason: the client's policy withheld the mode its work needs. */
function withheldFields(withheld: "policy" | undefined): { bypassWithheld?: true } {
  return withheld ? { bypassWithheld: true } : {};
}
