import type { HostCalls, RoundLimit } from "../forge/hostCalls";
import type { HostReading } from "../integrations/answerWatch";

/**
 * What every watch on one sign-in keeps beside the connection's rate-limit
 * hold (`LookHolds`, docs/automation.md, "Watches"): no look before the
 * time a host's `x-poll-interval` named, at most `WATCH_LOOKS_AT_ONCE`
 * looks at once, and, with under a fifth of its calls left, one look per
 * watch in `WATCH_SLOW_MS` until the host's reset. The Scheduler asks it
 * before each watch's look and tells it what each answered look's host
 * said.
 *
 * It also paces the rounds the run watch and the check watch read together
 * (docs/forge.md, "The pace of the watches"): each round waits as long as
 * needed for the hour to end at `ROUND_AIM` of its limit, by the host's own
 * count and what the last rounds cost (`HostCalls`). The Scheduler and the
 * watches' round ask the home's one gate. It forgets everything when the
 * app quits.
 */

/** The most looks that go through one sign-in at once, far under GitHub's 100. */
export const WATCH_LOOKS_AT_ONCE = 5;
/** How often a watch looks while its sign-in has under a fifth of its calls left. */
export const WATCH_SLOW_MS = 15 * 60 * 1000;

/** The share of a limit an hour of rounds aims to end at, everything else on the account included. */
const ROUND_AIM = 0.8;
/** The time between two rounds with room, and where the host names no limit. */
export const ROUND_FAST_MS = 30_000;
/** The longest a round waits while its last cost still fits under the limit. */
export const ROUND_SLOW_MS = 5 * 60_000;
/** How early a round may go, so a look a timer brings a moment soon does not skip it. */
const ROUND_EARLY_MS = 1000;
/** The rest a watch takes after a read: it is ready for the soonest next round. */
export const ROUND_REST_MS = ROUND_FAST_MS - ROUND_EARLY_MS;

/** A window with no reset named is taken as the hour a host counts its calls in. */
const WINDOW_MS = 60 * 60 * 1000;

type SignInLooks = {
  /** No look before this time, which the host's poll interval named. */
  until: number;
  /** Until this time each watch looks once in `WATCH_SLOW_MS`. */
  slowUntil: number;
  /** Looks going now. */
  going: number;
  /** When the newest round of run and check watches began. */
  round?: number;
  /**
   * Watches turned away for room, since when: the next free places are
   * theirs, so the same watches, first in the list each tick, never take
   * every place.
   */
  owed: Map<string, number>;
};

/** A watch turned away that has not asked again in this long gives up its claim, as a rule gone or paused does. */
const OWED_MS = 5 * 60 * 1000;

/** Why a watch may not look now. */
export type WatchHeld = "waiting" | "slowed" | "busy";

export class WatchGate {
  private readonly signIns = new Map<string, SignInLooks>();
  /** When each watch last started a look, by its rule. */
  private readonly lastLook = new Map<string, number>();

  /** Without `calls` no limit is known, and every round goes at the fast pace. */
  constructor(private readonly calls?: Pick<HostCalls, "roundStarted" | "roundLimits">) {}

  /**
   * Whether a watch on `signIn` reads at `now`: with the round that began at
   * this moment, or by beginning the next one once its time has come. The
   * pace is worked out afresh at each ask, so a burst elsewhere on the
   * account slows the next round and a reset lets it go.
   */
  joinsRound(signIn: string, now: number): boolean {
    const state = this.of(signIn);
    if (state.round === now) return true;
    if (state.round !== undefined && now >= state.round) {
      const limits = this.calls?.roundLimits(signIn) ?? [];
      if (now < roundAfter(state.round, limits, now) - ROUND_EARLY_MS) return false;
      // The count drops a window that is over by its own clock; `now` is the look's.
      if (limits.some((limit) => spentAt(limit) && now < limit.resetAt)) return false;
    }
    state.round = now;
    this.calls?.roundStarted(signIn);
    return true;
  }

  private of(signIn: string): SignInLooks {
    let state = this.signIns.get(signIn);
    if (!state) {
      state = { until: 0, slowUntil: 0, going: 0, owed: new Map() };
      this.signIns.set(signIn, state);
    }
    return state;
  }

  /** Why the watch `rule` on `signIn` may not look at `now`; undefined when it may. */
  held(signIn: string, rule: string, now: number): WatchHeld | undefined {
    const state = this.signIns.get(signIn);
    if (!state) return undefined;
    if (now < state.until) return "waiting";
    const last = this.lastLook.get(rule);
    if (now < state.slowUntil && last !== undefined && now - last < WATCH_SLOW_MS) return "slowed";
    for (const [owed, since] of state.owed) if (now - since > OWED_MS) state.owed.delete(owed);
    const claimed = state.owed.has(rule) ? 0 : state.owed.size;
    if (state.going + claimed >= WATCH_LOOKS_AT_ONCE) {
      if (!state.owed.has(rule)) state.owed.set(rule, now);
      return "busy";
    }
    return undefined;
  }

  /** A look starts; call only when `held` answered undefined. */
  started(signIn: string, rule: string, now: number): void {
    const state = this.of(signIn);
    state.going += 1;
    state.owed.delete(rule);
    this.lastLook.set(rule, now);
  }

  /** A look ended, however it ended. */
  ended(signIn: string): void {
    const state = this.of(signIn);
    state.going = Math.max(0, state.going - 1);
  }

  /** A look answered, with what the host said of its limits beside the answer. */
  answered(signIn: string, reading: HostReading | undefined, now: number): void {
    const state = this.of(signIn);
    if (reading?.waitUntil !== undefined) state.until = Math.max(state.until, reading.waitUntil);
    const { remaining, limit } = reading ?? {};
    if (reading?.low || (remaining !== undefined && limit !== undefined && remaining * 5 < limit))
      state.slowUntil = Math.max(state.slowUntil, reading?.resetAt ?? now + WINDOW_MS);
  }

  /** Forget a rule that is gone. */
  forget(rule: string): void {
    this.lastLook.delete(rule);
    for (const state of this.signIns.values()) state.owed.delete(rule);
  }
}

/** A round at the last one's cost no longer fits: its sign-in waits for the reset. */
function spentAt({ used, cost, limit }: RoundLimit): boolean {
  return used + cost > limit;
}

/** When the round after the one at `last` is due, by the limit that has the least room. */
function roundAfter(last: number, limits: readonly RoundLimit[], now: number): number {
  const gaps = limits.map(({ most, used, cost, othersRate, resetAt }) => {
    const left = resetAt - now;
    const room = ROUND_AIM * most - used - othersRate * left;
    return room >= cost ? Math.min(ROUND_SLOW_MS, (cost * left) / room) : ROUND_SLOW_MS;
  });
  return last + Math.max(ROUND_FAST_MS, ...gaps);
}
