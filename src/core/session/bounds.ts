import { isProgressTool } from "@shared/events";
import type { Reasoning } from "@shared/reasoning";
import type { ServedInstructions, ServedState } from "../orchestrator/seat";
import { TICK_PERIOD_MS, type Ticker } from "../orchestrator/ticker";
import type {
  ControlProfile,
  ModelSession,
  SessionBounds,
  SessionEvent,
  SessionFactory,
  SessionImage,
  SessionRenewal,
  SessionResume,
  SteerInQuestion,
  ThinkingLevel,
} from "./session";

/**
 * The watched bounds (`SessionBounds.watched`) on the host's one clock: one
 * neutral watcher for every backend, so a Pi session and a Claude session
 * are held to the same time bounds by the same arithmetic, and no session
 * owns a timer. The watcher reads only the contract - the prompt's own
 * boundaries and the session's events - and cuts a turn past a bound with
 * `abort(failure)`, which the backend reports as that turn's `turn_failed`
 * with the bound's sentence.
 *
 * Two clocks run while a prompt is open:
 * - the per-inference clock restarts when a model request starts
 *   (`request_started`) and when the last tool in flight ends, and stops
 *   while any tool runs. A backend's own housekeeping shown as a tool
 *   (`isProgressTool`: a compaction, a retry's wait) is model work, not a
 *   tool the model called, so it does not stop the clock;
 * - the whole-turn backstop runs from the prompt's start, tools or not.
 *
 * Both are checked on the ticker, so a bound fires at the first tick after
 * it is due (a 300-second bound between 300 and 360 seconds in). Once a
 * bound has cut a turn, nothing more is checked until that turn closes,
 * unless the request bound ended only a summary written before the prompt
 * was sent (`cutSummary`): the reply then runs under a fresh request clock
 * and the same whole-turn backstop; a
 * prompt that goes on after it (a steer the backend still held, answered in
 * a turn of its own) starts both clocks again. A backend that does not
 * answer a bound's cut keeps its turn open: only a person's stop ends it
 * (`ModelSession.endTurn`), which waits `END_TURN_WAIT_MS` for the backend
 * and then settles the prompt itself. So a session that closes with its
 * prompt still open stays watched until that prompt ends.
 */

/** How long a turn a person stopped has to end by itself before it is ended for it. */
export const END_TURN_WAIT_MS = 5_000;

/** The host's one clock, as the watcher and a backend's own upkeep ride it (the ticker, or a test's). */
export type SessionClock = Pick<Ticker, "now" | "register">;

/** The failure line a turn reports when the per-inference bound cut it. */
export function requestTimeoutErrorMessage(timeoutMs: number): string {
  const seconds = timeoutMs / 1000;
  if (seconds >= 1 && Number.isInteger(seconds)) {
    return `Request timed out after ${seconds} seconds`;
  }
  return `Request timed out after ${timeoutMs}ms`;
}

/**
 * The failure line a turn reports when the whole-turn backstop cut it, and
 * the app command it waited on then: `commandWaitedOn` reads the name back.
 */
export function turnTimeoutErrorMessage(timeoutMs: number, waitedOn?: string): string {
  const minutes = timeoutMs / 60_000;
  const limit = minutes >= 1 && Number.isInteger(minutes) ? `${minutes} minutes` : `${timeoutMs}ms`;
  // i18n-exempt: a failure code `plainProblem` puts in the person's words
  return `Turn timed out after ${limit}${waitedOn ? ` waiting on the app command ${waitedOn}` : ""}`;
}

/**
 * The failure line a turn reports when a backend that counts its own model
 * requests stopped it at the spec's `maxModelTurns` (Pi; Claude's client
 * stops at `maxTurns` in its own words).
 */
export function modelTurnsErrorMessage(maxModelTurns: number): string {
  return `Turn stopped after ${maxModelTurns} model requests`;
}

/**
 * The failure line a turn reports when the model's answer kept running past
 * the spec's `maxOutputTokens` (Claude, whose client asks the model to carry
 * on three times before it gives the turn up).
 */
export function outputCapErrorMessage(maxOutputTokens: number): string {
  return `Answer kept running past the ${maxOutputTokens}-token limit`;
}

type WatchedBounds = NonNullable<SessionBounds["watched"]>;

/** What one watched session's two clocks read, over a prompt's turn and one the client starts by itself. */
class Watch {
  private promptOpen = false;
  /** The open turn is one the client started by itself, which can begin before the last prompt settled. */
  private continuing = false;
  private promptStartedAt = 0;
  private requestStartedAt = 0;
  private toolsInFlight = 0;
  /** A bound cut the running turn; nothing is checked until it closes. */
  private cut = false;
  /** Called once no turn is open. */
  private idle: (() => void)[] = [];

  constructor(
    private readonly session: ModelSession,
    private readonly bounds: WatchedBounds,
    private readonly clock: SessionClock,
  ) {}

  /** Calls `tell` once no turn is open, before it returns when none is. */
  whenIdle(tell: () => void): void {
    if (this.promptOpen) this.idle.push(tell);
    else tell();
  }

  get open(): boolean {
    return this.promptOpen;
  }

  /** Nothing more of the open turn arrives: a turn the client started itself has no caller to settle it. */
  over(): void {
    this.continuing = false;
    this.closed();
  }

  private closed(): void {
    this.promptOpen = false;
    for (const tell of this.idle.splice(0)) tell();
  }

  /** A closed session's own turn ends with it; `drop` waits for a prompt still open, which its caller settles. */
  sessionClosed(drop: () => void): void {
    if (this.continuing) this.over();
    this.whenIdle(drop);
  }

  promptStarted(): void {
    const now = this.clock.now();
    this.promptOpen = true;
    this.cut = false;
    this.toolsInFlight = 0;
    this.promptStartedAt = now;
    this.requestStartedAt = now;
  }

  promptEnded(): void {
    if (!this.continuing) this.closed();
  }

  observe(event: SessionEvent): void {
    if (event.type === "continuation_started") {
      this.continuing = true;
      this.promptStarted();
      return;
    }
    if (event.type === "continuation_ended") {
      this.continuing = false;
      this.closed();
      return;
    }
    if (!this.promptOpen) return;
    switch (event.type) {
      case "request_started":
        this.requestStartedAt = this.clock.now();
        return;
      case "tool_start":
        if (!isProgressTool(event.toolName)) this.toolsInFlight += 1;
        return;
      case "tool_end":
        if (isProgressTool(event.toolName)) return;
        this.toolsInFlight = Math.max(0, this.toolsInFlight - 1);
        if (this.toolsInFlight === 0) this.requestStartedAt = this.clock.now();
        return;
      case "turn_closed":
        // The cut turn closed and the prompt goes on: its next turn runs
        // under bounds of its own.
        if (this.cut) this.promptStarted();
        return;
      default:
        return;
    }
  }

  check(now: number): void {
    if (!this.promptOpen || this.cut) return;
    const { requestTimeoutMs = 0, turnTimeoutMs = 0 } = this.bounds;
    if (turnTimeoutMs > 0 && now - this.promptStartedAt >= turnTimeoutMs) {
      this.cutWith(turnTimeoutErrorMessage(turnTimeoutMs, this.bounds.waitingOn?.()));
    } else if (
      requestTimeoutMs > 0 &&
      this.toolsInFlight === 0 &&
      now - this.requestStartedAt >= requestTimeoutMs
    ) {
      const failure = requestTimeoutErrorMessage(requestTimeoutMs);
      // Only a summary before the prompt was cut and the turn goes on: its reply runs under a
      // fresh request clock, and the whole-turn backstop keeps counting from the prompt's start.
      if (this.session.cutSummary?.(failure)) this.requestStartedAt = now;
      else this.cutWith(failure);
    }
  }

  private cutWith(failure: string): void {
    this.cut = true;
    void this.session.abort(failure);
  }
}

/**
 * A session held to its watched bounds: the owner's session, unchanged but
 * for a prompt's boundaries, which start and stop its clocks.
 */
class WatchedSession implements ModelSession {
  /** Settles the open prompt whatever its backend does. */
  private settlePrompt: (() => void) | undefined;
  private ending: Promise<void> | undefined;

  constructor(
    private readonly inner: ModelSession,
    private readonly watch: Watch,
  ) {}

  get sessionId(): string {
    return this.inner.sessionId;
  }

  get controlProfile(): ControlProfile {
    return this.inner.controlProfile;
  }

  async prompt(text: string, images?: SessionImage[], order?: string): Promise<void> {
    // A prompt the session refuses (one is already running) moves no clock.
    if (this.inner.isStreaming()) return this.inner.prompt(text, images, order);
    await this.watched(() => this.inner.prompt(text, images, order));
  }

  /** Runs a prompt under the clocks, over once it settles or a person's stop ends it. */
  private async watched<T>(prompt: () => Promise<T>): Promise<T | undefined> {
    this.watch.promptStarted();
    try {
      return await new Promise<T | undefined>((resolve, reject) => {
        this.settlePrompt = () => resolve(undefined);
        prompt().then(resolve, reject);
      });
    } finally {
      this.settlePrompt = undefined;
      this.watch.promptEnded();
    }
  }

  endTurn(): Promise<void> {
    this.ending ??= this.stopTurn().finally(() => {
      this.ending = undefined;
    });
    return this.ending;
  }

  private async stopTurn(): Promise<void> {
    if (!this.watch.open) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<"late">((resolve) => {
      timer = setTimeout(() => resolve("late"), END_TURN_WAIT_MS);
    });
    const ended = new Promise<"ended">((resolve) => this.watch.whenIdle(() => resolve("ended")));
    // The turn ends whatever the stop answers, a throw of its own included.
    void (async () => this.inner.abort())().catch(() => {});
    const outcome = await Promise.race([ended, late]);
    clearTimeout(timer);
    if (outcome === "ended") return;
    try {
      this.letGoNow();
    } catch (caught) {
      // i18n-exempt: a log line, not shown
      console.warn("[session] a stopped turn's session did not let go cleanly:", caught);
    }
    this.settlePrompt?.();
    this.watch.over();
  }

  letGoNow(): void {
    if (this.inner.letGoNow) this.inner.letGoNow();
    else this.inner.dispose();
  }

  async promptOrJoin(
    text: string,
    images?: SessionImage[],
    order?: string,
  ): Promise<undefined | "unread"> {
    if (!this.inner.promptOrJoin) {
      await this.prompt(text, images, order);
      return undefined;
    }
    if (this.inner.isStreaming()) return this.inner.promptOrJoin(text, images, order);
    const join = this.inner.promptOrJoin.bind(this.inner);
    return this.watched(() => join(text, images, order));
  }

  resume(): SessionResume | undefined {
    return this.inner.resume();
  }

  recordPath(): string | undefined;
  recordPath(options: { refresh?: boolean }): string | undefined | Promise<string | undefined>;
  recordPath(options?: { refresh?: boolean }): string | undefined | Promise<string | undefined> {
    return options ? this.inner.recordPath(options) : this.inner.recordPath();
  }

  modelRef(): { provider: string; id: string } | undefined {
    return this.inner.modelRef();
  }

  writingModel() {
    return this.inner.writingModel?.();
  }

  modelLabel(): string | undefined {
    return this.inner.modelLabel();
  }

  isStreaming(): boolean {
    return this.inner.isStreaming();
  }

  subscribe(listener: (event: SessionEvent) => void): () => void {
    return this.inner.subscribe(listener);
  }

  steer(text: string, images?: SessionImage[], order?: string): Promise<void> {
    return this.inner.steer(text, images, order);
  }

  steerFirst(text: string, images?: SessionImage[]): Promise<void> {
    return this.inner.steerFirst
      ? this.inner.steerFirst(text, images)
      : this.inner.steer(text, images);
  }

  async backgroundCommands(): Promise<boolean> {
    return (await this.inner.backgroundCommands?.()) ?? false;
  }

  hasUnreadPrompt(): boolean {
    return this.inner.hasUnreadPrompt?.() ?? false;
  }

  takeUndeliveredSteers(): string[] {
    return this.inner.takeUndeliveredSteers();
  }

  steersInQuestion(): SteerInQuestion[] {
    return this.inner.steersInQuestion?.() ?? [];
  }

  setThinkingLevel(level: ThinkingLevel): void {
    this.inner.setThinkingLevel(level);
  }

  reasoning(): Reasoning | undefined {
    return this.inner.reasoning();
  }

  serveInstructions(instructions: ServedInstructions): void {
    this.inner.serveInstructions(instructions);
  }

  takeRenewal(): SessionRenewal | undefined {
    return this.inner.takeRenewal();
  }

  servedState(): ServedState | undefined {
    return this.inner.servedState();
  }

  abort(failure?: string): Promise<void> {
    return this.inner.abort(failure);
  }

  get cutSummary(): ((failure: string) => boolean) | undefined {
    const inner = this.inner;
    return inner.cutSummary ? (failure) => inner.cutSummary?.(failure) ?? false : undefined;
  }

  detach(): Promise<void> {
    return this.inner.detach();
  }

  get letGoIdle(): (() => Promise<boolean>) | undefined {
    const inner = this.inner;
    return inner.letGoIdle ? () => inner.letGoIdle?.() ?? Promise.resolve(false) : undefined;
  }

  dispose(): void {
    this.inner.dispose();
  }

  closed(): Promise<void> {
    return this.inner.closed();
  }
}

/**
 * The one watcher on the host's clock. `factory` wraps a backend's session
 * factory so every session whose spec carries watched bounds is held to
 * them; a session with none is handed back as its backend opened it. One
 * registration on the clock serves every watched session of every backend,
 * from the first one opened until the last one is closed.
 */
export class BoundsWatcher {
  private readonly live = new Set<Watch>();
  private unregister: (() => void) | undefined;

  constructor(private readonly clock: SessionClock) {}

  factory(inner: SessionFactory): SessionFactory {
    return {
      backend: inner.backend,
      controlProfile: inner.controlProfile,
      open: async (spec) => {
        const session = await inner.open(spec);
        const bounds = spec.bounds?.watched;
        return bounds ? this.watch(session, bounds) : session;
      },
    };
  }

  private watch(session: ModelSession, bounds: WatchedBounds): ModelSession {
    const watch = new Watch(session, bounds, this.clock);
    const unsubscribe = session.subscribe((event) => watch.observe(event));
    this.live.add(watch);
    this.unregister ??= this.clock.register("session-bounds", TICK_PERIOD_MS, (now) => {
      for (const watched of this.live) watched.check(now);
    });
    const drop = () => {
      unsubscribe();
      this.live.delete(watch);
      if (this.live.size === 0) {
        this.unregister?.();
        this.unregister = undefined;
      }
    };
    const closed = () => watch.sessionClosed(drop);
    void session.closed().then(closed, closed);
    return new WatchedSession(session, watch);
  }
}
