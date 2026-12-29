import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { ModelSession, SessionEvent, SessionImage } from "../session/session";
import { PI_CONTROL_PROFILE } from "./controlProfile";
import { holdingRecoverableAttempt, rewriteTimedOutTurn } from "./failedTurns";
import { replyEffort, type WireEffort } from "./piCardWriter";
import { piSessionEvents } from "./piEvents";
import { refuseUnreadablePictures, toImageContents } from "./promptImages";
import { requestClock } from "./requestClock";
import { keepSentEffort, withReportFacts } from "./sessionReportFacts";

/** What a second prompt, a steer, or a prompt after dispose is told. */
const ONE_QUESTION_TEXT = "A one-shot session answers one question.";

export class PiOneShotSession implements ModelSession {
  readonly controlProfile = PI_CONTROL_PROFILE;
  private asked = false;
  private disposed = false;
  /** The failure an `abort(failure)` asked the cut turn to report. */
  private failure: string | undefined;
  private markClosed!: () => void;
  private readonly closedPromise = new Promise<void>((resolve) => {
    this.markClosed = resolve;
  });

  private sent: WireEffort | undefined;

  constructor(
    private readonly session: AgentSession,
    private readonly owner: string,
  ) {
    if (session.agent) keepSentEffort(session.agent, (sent) => (this.sent = sent));
  }

  get sessionId(): string {
    return this.session.sessionId;
  }

  resume(): undefined {
    return undefined;
  }

  recordPath(): undefined {
    return undefined;
  }

  modelRef(): { provider: string; id: string } | undefined {
    const model = this.session.model;
    return model ? { provider: model.provider, id: model.id } : undefined;
  }

  modelLabel(): string | undefined {
    return this.session.model?.name;
  }

  isStreaming(): boolean {
    return this.session.isStreaming;
  }

  subscribe(listener: (event: SessionEvent) => void): () => void {
    const translate = piSessionEvents(
      this.owner,
      () => this.modelRef()?.provider,
      requestClock(this.session),
    );
    const deliver = holdingRecoverableAttempt((event) => {
      const reported = rewriteTimedOutTurn(event, this.failure !== undefined, this.failure ?? "");
      for (const sessionEvent of translate(reported))
        listener(
          withReportFacts(
            sessionEvent,
            reported,
            (reply) => replyEffort(reply, this.session.modelRuntime, this.sent, false),
            this.modelRef(),
          ),
        );
    });
    return this.session.subscribe((event) => deliver(event));
  }

  async prompt(text: string, images?: SessionImage[]): Promise<void> {
    if (this.disposed || this.asked) throw new Error(ONE_QUESTION_TEXT);
    this.asked = true;
    refuseUnreadablePictures(this.session.model, images);
    const parts = toImageContents(images);
    return this.session.prompt(text, parts ? { source: "rpc", images: parts } : { source: "rpc" });
  }

  steer(): Promise<void> {
    return Promise.reject(new Error(ONE_QUESTION_TEXT));
  }

  takeUndeliveredSteers(): string[] {
    return [];
  }

  /** A one-shot's thinking is fixed by its spec. */
  setThinkingLevel(): void {}

  reasoning(): undefined {
    return undefined;
  }

  /** A one-shot's instructions are fixed by its spec. */
  serveInstructions(): void {}

  takeRenewal(): undefined {
    return undefined;
  }

  servedState(): undefined {
    return undefined;
  }

  abort(failure?: string): Promise<void> {
    if (failure !== undefined && this.session.isStreaming) this.failure = failure;
    return this.session.abort();
  }

  /** Nothing is held between turns: an in-process session has no client to let go of. */
  async detach(): Promise<void> {}

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.session.dispose();
    this.markClosed();
  }

  closed(): Promise<void> {
    return this.closedPromise;
  }
}
