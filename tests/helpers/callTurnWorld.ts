import { type CallTurnEvent, CallTurns } from "@core/call/callTurns";
import type { DrawnTurn } from "@shared/callShare";
import type { CallTurn } from "@shared/liveVoice";
import { placeTurns, turnsAfterRecord, turnTaken } from "../../src/renderer/src/call/callTurns";

/**
 * A call as its window sees it, step by step: the first mate's computer's own
 * turn rule, the record it writes and the window's own placing. The bounded
 * check walks it, and the phones' readings are recorded from it
 * (scripts/generate-phone-call-turns.ts).
 */

export type Message = { id: string; at: number; turn?: string; text: string };

export const STEPS = [
  "speaks",
  "stops",
  "words",
  "asks",
  "finishes",
  "answers",
  "voice",
  "types",
  "presses",
  "recorded",
  "quiet",
] as const;
export type Step = (typeof STEPS)[number];

export class World {
  readonly core = new CallTurns("c.");
  at = 0;
  count = 0;
  lastAsk: string | undefined;
  readonly saved: Message[] = [];
  /** Messages the window has heard of; the rest are still on their way. */
  read: Message[] = [];
  live: readonly DrawnTurn[] = [];
  /** Each turn the computer sent, with the newest moment on record as it came. */
  readonly sent: { turn: CallTurn; recorded: number }[] = [];

  recorded = () => Math.max(0, ...this.read.map((one) => one.at));

  private step(event: CallTurnEvent): void {
    for (const turn of this.core.step(event)) {
      this.sent.push({ turn, recorded: this.recorded() });
      this.live = turnTaken(this.live, turn, { recorded: this.recorded(), at: this.at });
    }
  }

  private ask(replaces?: string): void {
    const id = `r${++this.count}`;
    const text = `[${id}]`;
    this.step({ at: this.at, kind: "request", id, text, ...(replaces ? { replaces } : {}) });
    if (replaces) {
      // The record leaves out a message a call's finished request replaced (`shownAsk`).
      this.saved.splice(0, this.saved.length, ...this.saved.filter((one) => one.id !== replaces));
      this.read = this.read.filter((one) => one.id !== replaces);
    }
    const turn = this.core.turnOf(id);
    this.saved.push({ id: `a-${id}`, at: this.at, text, ...(turn ? { turn } : {}) });
    this.step({ at: this.at, kind: "asked", id, ask: `a-${id}` });
    this.lastAsk = `a-${id}`;
  }

  /** Takes a step, or answers false where the app never does. */
  take(step: Step): boolean {
    this.at += step === "quiet" ? 5_100 : 200;
    const at = this.at;
    switch (step) {
      case "speaks":
      case "stops":
        this.step({ at, kind: "speech", on: step === "speaks" });
        return true;
      case "words": {
        const item = `w${++this.count}`;
        this.step({ at, kind: "heard", text: `[${item}]`, item });
        return true;
      }
      case "asks":
        this.ask();
        return true;
      case "finishes":
        if (!this.lastAsk) return false;
        this.ask(this.lastAsk);
        return true;
      case "answers":
        if (!this.lastAsk) return false;
        this.step({ at, kind: "answer", ask: this.lastAsk, text: "Done.", also: [], spoken: true });
        this.lastAsk = undefined;
        return true;
      case "voice": {
        const reply = `v${++this.count}`;
        this.step({ at, kind: "reply-start", reply });
        this.step({ at, kind: "said", text: "All calm." });
        return true;
      }
      case "types":
        this.saved.push({ id: `t${++this.count}`, at, text: "typed" });
        this.step({ at, kind: "typed" });
        return true;
      case "presses": {
        const id = `p${++this.count}`;
        this.step({ at, kind: "press", id, move: "card.press" });
        this.saved.push({ id, at, text: "pressed" });
        return true;
      }
      case "recorded": {
        const next = this.saved.find((one) => !this.read.includes(one));
        if (!next) return false;
        this.read = [...this.read, next];
        this.live = turnsAfterRecord(this.live, this.recorded());
        return true;
      }
      case "quiet":
        this.step({ at, kind: "tick" });
        return true;
    }
  }

  drawn() {
    return placeTurns(this.read, this.live, (one) => ({ at: one.at, turn: one.turn, ask: one.id }));
  }
}
