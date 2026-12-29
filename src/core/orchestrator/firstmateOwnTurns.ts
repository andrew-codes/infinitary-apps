import type { ModelSession, SessionEvent } from "../session/session";
import type { AnswerDeliveryCheck } from "./answerDeliveryCheck";
import type { AskCapture } from "./askCapture";
import type { DecisionCapture, ServedInput } from "./decisionCapture";
import type { FirstmateAgentOptions } from "./firstmateAgentOptions";
import type { FirstmateLane } from "./firstmateLane";
import type { FirstmateSteers, HeldSteer } from "./firstmateSteers";
import type { FirstmateTurn } from "./firstmateTurn";
import type { TakeBacks } from "./takeBack";

/** What the client's own turns borrow from the agent, which opens and closes every turn. */
export type FirstmateOwnTurnsHost = {
  options: FirstmateAgentOptions;
  turn: FirstmateTurn;
  asks: AskCapture;
  decisions: DecisionCapture;
  delivery: AnswerDeliveryCheck;
  takeBacks: TakeBacks;
  steers(): FirstmateSteers;
  lane(): FirstmateLane;
  session(): ModelSession | undefined;
  disposed(): boolean;
  running(): boolean;
  openTurn(wokenBy: string | undefined): void;
  serveTurn(session: ModelSession, input: ServedInput | null): void;
  /** The turn stopped for `error`, which no `turn_failed` told. */
  turnThrew(error: string): void;
  endTurn(session: ModelSession, threw: boolean): void;
  drain(): void;
  /** One event back through the agent, in the order the session said it. */
  replay(event: SessionEvent): void;
};

/**
 * The turns the first mate's client starts by itself (`continuation_started`):
 * a captain's message that reached it as a turn closed is answered in one
 * (`HeldSteer`). Each is the first mate's own turn from its start to its end,
 * as `CrewTurns.startAutonomousTurn` makes it a crewmate's.
 */
export class FirstmateOwnTurns {
  private current: ModelSession | undefined;
  /**
   * What the session said since its client went on while the agent still
   * closes the turn before: a read there belongs to the next turn, never to
   * the closing one.
   */
  private waiting: SessionEvent[] | undefined;

  constructor(private readonly host: FirstmateOwnTurnsHost) {}

  /** Whether the event is a boundary of these turns, or waits for one. */
  takes(event: SessionEvent): boolean {
    if (this.waiting) {
      this.waiting.push(event);
      return true;
    }
    if (event.type === "continuation_started") {
      if (this.host.running()) this.waiting = [event];
      else this.begin();
      return true;
    }
    if (event.type === "continuation_ended") {
      this.end(event.error);
      return true;
    }
    return false;
  }

  /** The turn before one of these closed: what waited for it happens now. */
  turnClosed(): void {
    const waiting = this.waiting;
    this.waiting = undefined;
    for (const event of waiting ?? []) this.host.replay(event);
  }

  /**
   * The session is let go: no later event of it arrives to end its turn,
   * which ends quietly, as a prompt's does when its session is let go.
   */
  released(): void {
    this.waiting = undefined;
    this.end(undefined);
  }

  private begin(): void {
    const session = this.host.session();
    if (!session || this.host.disposed()) return;
    this.current = session;
    const [first, ...rest] = this.host.steers().held;
    const lane = this.host.lane();
    lane.clearCoalesceTimer();
    lane.servedSources.clear();
    this.host.openTurn(first ? "captain-turn" : undefined);
    this.host.serveTurn(session, first?.input ?? null);
    for (const held of rest) this.host.decisions.noteSteer(held.input);
  }

  private end(cut: string | undefined): void {
    const session = this.current;
    if (!session) return;
    this.current = undefined;
    // A failure the turn already told is the same one ending the client's stream.
    const threw = cut !== undefined && !this.host.turn.failed;
    if (threw && !this.host.disposed()) this.host.turnThrew(cut);
    this.host.endTurn(session, threw);
  }

  /**
   * The client read a message a closed turn left with it. The running turn
   * holds it as any steer it read. With none running, the client folded it
   * into the turn that already closed: the answer check judges it, since no
   * later turn will.
   */
  steerRead(sha: string): void {
    const steers = this.host.steers();
    const held = steers.readHeld(sha);
    if (!held) return;
    if (this.host.running()) {
      steers.accepted.push(held.steer);
      return;
    }
    const asks = held.steer.askId ? [held.steer.askId] : [];
    this.host.asks.endTurn({ asks, failed: false });
    this.host.delivery.endTurn({ asks, held: false, unread: [] });
    this.settled(asks);
  }

  /**
   * The client is gone without reading it, or read it after the conversation
   * was let go, in a turn nobody follows: its copy on the lane is the message now.
   */
  steerHandedBack({ sha, steer }: HeldSteer): void {
    const { turn } = this.host;
    turn.pendingReads = turn.pendingReads.filter((input) => input.sha !== sha);
    this.settled(steer.askId ? [steer.askId] : []);
  }

  private settled(asks: readonly string[]): void {
    if (this.host.running()) return;
    // Taken back while the client held it: it leaves the lane and is undone as one a turn held.
    this.host.takeBacks.ended(asks);
    if (this.host.steers().held.length === 0)
      this.host.options.broadcastEvent({ type: "firstmate_state", busy: false });
    this.host.drain();
  }
}
