import { AsyncLocalStorage } from "node:async_hooks";
import type { ChangeRequestKind } from "@shared/forgeKinds";
import { servedNumber } from "@shared/i18n/format";
import { ForgeError } from "./forge";
import { isReplayed } from "./providers/github/conditionalGets";

/**
 * How many calls each sign-in has left where projects live, as the host's
 * own answers count them, and how the tasks calling share them (INF-18529,
 * `docs/forge.md`, "Sharing the calls that are left"). The one owner of
 * that count: every request a home forge sends is heard here (`hearing`),
 * and the gateway asks here before a call (`HostCallShare.admit`). The
 * watches' rounds are paced by it too (`WatchGate.joinsRound`, INF-18530):
 * what a round reads runs in `forRound`, so its calls are told apart from
 * everything else on the account.
 *
 * A count is kept by sign-in, resource and reset time. GitHub keeps two REST
 * counts and names both `core`, so only their reset times tell them apart,
 * and only an answer says which one a path is on: each path's shape
 * remembers the count its last answer named. A path not answered yet in the
 * current window goes, and its answer places it.
 *
 * It forgets everything when the app quits; the first answer says how much
 * of the window the whole account has used, other apps included.
 */

/** The share of a host's limit that ordinary calls may reach; the rest is kept for starting checks, merges and clicks. */
export const CALLS_CEILING = 0.9;
/** How far back the rate reaches, and how long a task counts as calling after its last call. */
const RATE_MS = 10 * 60 * 1000;
/** The shortest time a rate is read over, so a first burst is not taken for the whole window's pace. */
const RATE_LEAST_MS = 60 * 1000;
/** Counts heard closer together than this are one reading. */
const READING_MS = 5000;
const HOUR_MS = 60 * 60 * 1000;
/** The most of a GitHub limit a watch round counts on: `gh` on the same account stops at 5,000 where the app may go on. */
const ROUND_LIMIT = 5000;
/** Path shapes remembered per sign-in; the oldest goes first, and a forgotten one is learned again. */
const SHAPES_KEPT = 500;

/** What one answer's headers say of the limit it was counted on. */
type Said = {
  resource: string;
  limit: number;
  /** Absent where the host names only its limit: the app then counts the answers it hears. */
  used?: number;
  /** Absent where the host names no reset: the window is then the hour from its first answer. */
  resetAt?: number;
  /** The host says under a fifth is left. */
  near?: boolean;
  /** The host's windows are an hour long, so each is logged as its own hour. */
  hourly: boolean;
  /** The most of the limit a watch round counts on; absent, all of it. */
  most?: number;
};

function numberIn(headers: Headers, name: string): number | undefined {
  const text = headers.get(name)?.trim();
  const value = text ? Number(text) : Number.NaN;
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

function countIn(headers: Headers, names: { limit: string; used: string; left: string }) {
  const limit = numberIn(headers, names.limit);
  if (!limit) return undefined;
  const left = numberIn(headers, names.left);
  const used = numberIn(headers, names.used) ?? (left === undefined ? undefined : limit - left);
  return { limit, ...(used === undefined ? {} : { used }) };
}

function resetIn(headers: Headers, name: string): { resetAt?: number } {
  const seconds = numberIn(headers, name);
  return seconds ? { resetAt: seconds * 1000 } : {};
}

/**
 * GitLab's limit over the period it counts. Its `RateLimit-Limit` is scaled
 * to a minute while the calls observed and remaining are the whole period's
 * (a server's default 7,200 an hour names a limit of 120), so the limit is
 * what those two add up to. Undefined where an answer names no limit.
 */
export function gitlabLimitIn(headers: Headers): number | undefined {
  const observed = numberIn(headers, "ratelimit-observed");
  const remaining = numberIn(headers, "ratelimit-remaining");
  if (observed === undefined || remaining === undefined) return undefined;
  return observed + remaining || undefined;
}

/**
 * GitHub's counts that last a minute, as its rate limit page answers them;
 * every other one lasts an hour.
 */
const GITHUB_MINUTES = new Set([
  "code_scanning_autofix",
  "code_search",
  "dependency_sbom",
  "dependency_snapshots",
  "search",
  "source_import",
]);

/** Each kind's limit headers; undefined where an answer names no limit. */
const SAID: Record<ChangeRequestKind, (headers: Headers) => Said | undefined> = {
  github: (headers) => {
    const count = countIn(headers, {
      limit: "x-ratelimit-limit",
      used: "x-ratelimit-used",
      left: "x-ratelimit-remaining",
    });
    const resource = headers.get("x-ratelimit-resource") ?? "core";
    return (
      count && {
        ...count,
        ...resetIn(headers, "x-ratelimit-reset"),
        resource,
        hourly: !GITHUB_MINUTES.has(resource),
        most: Math.min(count.limit, ROUND_LIMIT),
      }
    );
  },
  // GitLab counts by the minute, or by the period a server's administrator set.
  gitlab: (headers) => {
    const limit = gitlabLimitIn(headers);
    if (limit === undefined) return undefined;
    const used = numberIn(headers, "ratelimit-observed");
    return {
      limit,
      ...(used === undefined ? {} : { used }),
      ...resetIn(headers, "ratelimit-reset"),
      resource: headers.get("ratelimit-name") ?? "api",
      hourly: false,
    };
  },
  // Bitbucket names the hour's limit and whether under a fifth is left, and neither a count nor a reset.
  bitbucket: (headers) => {
    const count = countIn(headers, {
      limit: "x-ratelimit-limit",
      used: "x-ratelimit-used",
      left: "x-ratelimit-remaining",
    });
    return (
      count && {
        ...count,
        resource: headers.get("x-ratelimit-resource") ?? "api",
        near: headers.get("x-ratelimit-nearlimit")?.trim().toLowerCase() === "true",
        hourly: true,
      }
    );
  },
};

/** One caller in a window: when it last asked, and what it sent since the sharing began. */
type Caller = { last: number; sent: number };

type Reading = { at: number; used: number; rounds: number };

type Window = {
  resource: string;
  limit: number;
  most: number;
  resetAt: number;
  hourly: boolean;
  /** The highest count heard: GitHub's servers answer up to about 50 apart, so a later answer may name fewer. */
  used: number;
  /** What the watches' rounds spent of it. */
  rounds: number;
  /** `rounds` when the newest round began, and what the round before it cost. */
  round: { from: number; before: number };
  /** The count over time, oldest first, from the last reading before `RATE_MS` ago. */
  readings: Reading[];
  /** Calls let go and not answered yet, which no count holds. */
  going: number;
  callers: Map<string, Caller>;
  /** The projection passed the ceiling once in this window, so `sent` counts from then. */
  sharing: boolean;
};

type SignInCalls = {
  windows: Map<string, Window>;
  /** Which window each path shape's last answer was counted on, by its key in `windows`. */
  shapes: Map<string, string>;
  /** The highest count of windows shorter than an hour, until their hour ends. */
  hours: Map<string, { endsAt: number; used: number; limit: number }>;
};

/** One limit the watches' rounds spend, as `WatchGate` paces them by it. */
export type RoundLimit = {
  limit: number;
  /** The most of the limit a round counts on, which the pace aims under. */
  most: number;
  /** The host's count, with the calls not answered yet. */
  used: number;
  /** The dearer of the two newest rounds: the newest may still be reading. */
  cost: number;
  /** What everything else on the account spends a millisecond, over the last ten minutes. */
  othersRate: number;
  resetAt: number;
};

/** The calls of one read a watch round makes; closed once the read settles. */
type RoundCalls = { open: boolean; points?: Window };
const roundCalls = new AsyncLocalStorage<RoundCalls>();

/** Runs one of a watch round's reads: each call it makes until it settles is the round's. */
export async function forRound<T>(read: () => Promise<T>): Promise<T> {
  const calls: RoundCalls = { open: true };
  try {
    return await roundCalls.run(calls, read);
  } finally {
    calls.open = false;
  }
}

/** Runs what a round's read sets off, such as a woken crewmate's turn, whose calls are its own. */
export function besideRound<T>(run: () => T): T {
  return roundCalls.exit(run);
}

/** The points the round's GraphQL answer cost, as the query's own `rateLimit` names them. */
export function roundPoints(cost: number): void {
  const window = roundCalls.getStore()?.points;
  // The answer itself was counted as one when it was heard.
  if (window) spentByRound(window, cost - 1);
}

function spentByRound(window: Window, calls: number): void {
  window.rounds += calls;
  const latest = window.readings.at(-1);
  if (latest) latest.rounds = window.rounds;
}

/** One sign-in's calls, as the gateway asks for them. */
export type HostCallShare = {
  /**
   * Let one call go, or throw the refusal that says when calls return. The
   * answer is called once the call has ended, however it ended. A `kept`
   * call - a check's start, a click - always goes and spends no share.
   */
  admit(call: {
    caller: string;
    method: string;
    path: string;
    place: string;
    kept?: boolean;
  }): () => void;
  /** Calls left on the window this path is counted on; undefined while no answer named one. */
  left(method: string, path: string): number | undefined;
};

export class HostCalls {
  private readonly signIns = new Map<string, SignInCalls>();
  private readonly now: () => number;
  private readonly log: (line: string) => void;

  constructor(options: { now?: () => number; log: (line: string) => void }) {
    this.now = options.now ?? Date.now;
    this.log = options.log;
  }

  /**
   * The fetch a forge sends through, with every answer's headers heard: a
   * 304 and a GraphQL answer like any other. Wrap it outside the store of
   * conditional reads, which replays a kept answer with the 304's own headers.
   */
  hearing(
    kind: ChangeRequestKind,
    signIn: () => string | undefined,
    base: string,
    fetcher: typeof fetch = fetch,
  ): typeof fetch {
    const heard = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const response = await fetcher(input, init);
      const said = SAID[kind](response.headers);
      const key = said && signIn();
      if (said && key) {
        const address = input instanceof Request ? input.url : String(input);
        const path = address.startsWith(base) ? address.slice(base.length) : pathOf(address);
        const window = this.note(key, shapeOf(init?.method ?? "GET", path), said);
        const round = roundCalls.getStore();
        // GitHub names its count on a 304 and spends nothing for it.
        if (window && round?.open && response.status !== 304 && !isReplayed(response)) {
          spentByRound(window, 1);
          if (window.resource === "graphql") round.points = window;
        }
      }
      return response;
    };
    return heard as typeof fetch;
  }

  /** One sign-in's calls for the gateway; the sign-in is asked at each call, as the request asks it. */
  share(signIn: () => string | undefined): HostCallShare {
    return {
      admit: (call) => this.admit(signIn(), call),
      left: (method, path) => {
        const window = this.windowFor(signIn(), shapeOf(method, path));
        return window && Math.max(0, window.limit - window.used - window.going);
      },
    };
  }

  /** A round of watches begins on this sign-in; what its reads spend from here is its cost. */
  roundStarted(signIn: string): void {
    for (const window of this.current(signIn, this.now()).windows.values())
      window.round = { from: window.rounds, before: window.rounds - window.round.from };
  }

  /** The limits the newest rounds spent something of; none where the host names no limit. */
  roundLimits(signIn: string): RoundLimit[] {
    const now = this.now();
    return [...this.current(signIn, now).windows.values()].flatMap((window) => {
      const cost = Math.max(window.round.before, window.rounds - window.round.from);
      if (cost === 0) return [];
      const { base, over } = rateBase(window, now);
      const others = window.used - base.used - (window.rounds - base.rounds);
      return [
        {
          limit: window.limit,
          most: window.most,
          used: window.used + window.going,
          cost,
          othersRate: Math.max(0, others) / over,
          resetAt: window.resetAt,
        },
      ];
    });
  }

  private note(signIn: string, shape: string, said: Said): Window | undefined {
    const now = this.now();
    const calls = this.current(signIn, now);
    // An answer that names a window already over says nothing of the one now.
    if (said.resetAt !== undefined && said.resetAt <= now) return undefined;
    const key = said.resetAt === undefined ? said.resource : `${said.resource} ${said.resetAt}`;
    let window = calls.windows.get(key);
    if (!window) {
      window = {
        resource: said.resource,
        limit: said.limit,
        most: said.most ?? said.limit,
        resetAt: said.resetAt ?? now + HOUR_MS,
        hourly: said.hourly,
        used: 0,
        rounds: 0,
        round: { from: 0, before: 0 },
        readings: [],
        going: 0,
        callers: new Map(),
        sharing: false,
      };
      calls.windows.set(key, window);
    }
    window.limit = said.limit;
    window.most = said.most ?? said.limit;
    const counted = said.used ?? window.used + 1;
    const near = said.near ? Math.ceil(said.limit * 0.8) : 0;
    window.used = Math.max(window.used, counted, near);
    const latest = window.readings.at(-1);
    if (latest && window.readings.length > 1 && now - latest.at < READING_MS)
      latest.used = window.used;
    else window.readings.push({ at: now, used: window.used, rounds: window.rounds });
    // The last reading before the rate's reach stays: the count the rate starts from.
    while ((window.readings[1]?.at ?? now) <= now - RATE_MS) window.readings.shift();
    calls.shapes.delete(shape);
    calls.shapes.set(shape, key);
    if (calls.shapes.size > SHAPES_KEPT)
      for (const oldest of calls.shapes.keys()) {
        calls.shapes.delete(oldest);
        break;
      }
    return window;
  }

  private admit(
    signIn: string | undefined,
    call: Parameters<HostCallShare["admit"]>[0],
  ): () => void {
    const shape = shapeOf(call.method, call.path);
    const now = this.now();
    const window = this.windowFor(signIn, shape);
    if (window) {
      const headed = headedPast(window, now);
      window.sharing ||= headed;
      if (!call.kept) {
        const caller = callerIn(window, call.caller, now);
        if (headed && caller.sent >= shareOf(window, now))
          throw new ForgeError("refused", refusal(window, call.place));
        if (window.sharing) caller.sent += 1;
      }
      window.going += 1;
    }
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      if (window) window.going -= 1;
      else if (!call.kept) {
        // A path's first call is placed by its own answer.
        const placed = this.windowFor(signIn, shape);
        if (!placed) return;
        const caller = callerIn(placed, call.caller, this.now());
        if (placed.sharing) caller.sent += 1;
      }
    };
  }

  private windowFor(signIn: string | undefined, shape: string): Window | undefined {
    if (!signIn) return undefined;
    const calls = this.current(signIn, this.now());
    return calls.windows.get(calls.shapes.get(shape) ?? "");
  }

  /** The sign-in's counts with every window that is over closed and logged. */
  private current(signIn: string, now: number): SignInCalls {
    let calls = this.signIns.get(signIn);
    if (!calls) {
      calls = { windows: new Map(), shapes: new Map(), hours: new Map() };
      this.signIns.set(signIn, calls);
    }
    for (const [key, window] of calls.windows) {
      if (now < window.resetAt) continue;
      calls.windows.delete(key);
      if (window.hourly) this.logHour(signIn, window.resource, window.resetAt, window);
      else {
        const hour = calls.hours.get(window.resource);
        if (!hour || window.resetAt > hour.endsAt) {
          if (hour) this.logHour(signIn, window.resource, hour.endsAt, hour);
          const endsAt = Math.ceil(window.resetAt / HOUR_MS) * HOUR_MS;
          calls.hours.set(window.resource, { endsAt, used: window.used, limit: window.limit });
        } else if (window.used / window.limit > hour.used / hour.limit)
          Object.assign(hour, { used: window.used, limit: window.limit });
      }
    }
    for (const [resource, hour] of calls.hours) {
      if (now < hour.endsAt) continue;
      calls.hours.delete(resource);
      this.logHour(signIn, resource, hour.endsAt, hour);
    }
    return calls;
  }

  private logHour(
    signIn: string,
    resource: string,
    endedAt: number,
    { used, limit }: { used: number; limit: number },
  ): void {
    this.log(
      // i18n-exempt: a line of the calls log, read by no person
      `${new Date(endedAt).toISOString()} ${signIn} ${resource}: highest ${used} of ${limit} in the hour`,
    );
  }
}

/** The caller's place in the window, marked as calling now. */
function callerIn(window: Window, name: string, now: number): Caller {
  const caller = window.callers.get(name) ?? { last: now, sent: 0 };
  caller.last = now;
  window.callers.set(name, caller);
  return caller;
}

const ceilingOf = (window: Window) => Math.floor(window.limit * CALLS_CEILING);

/** The reading the last ten minutes' rate counts from, and the time it is read over. */
function rateBase(window: Window, now: number): { base: Reading; over: number } {
  const from = now - RATE_MS;
  const startedAt = window.resetAt - HOUR_MS;
  const first = window.readings.findLast((reading) => reading.at <= from) ??
    window.readings[0] ?? { at: now, used: window.used, rounds: window.rounds };
  // An hour that began within the reach began at no calls, whenever the app first heard of it.
  const base =
    window.hourly && first.at > from && startedAt >= from && startedAt < first.at
      ? { at: startedAt, used: 0, rounds: 0 }
      : first;
  return { base, over: Math.min(RATE_MS, Math.max(RATE_LEAST_MS, now - base.at)) };
}

/** Whether the window is headed to its ceiling: the use so far, and the last ten minutes' rate until the reset. */
function headedPast(window: Window, now: number): boolean {
  const { base, over } = rateBase(window, now);
  const rate = (window.used - base.used) / over;
  const projected = window.used + window.going + rate * (window.resetAt - now);
  return projected >= ceilingOf(window);
}

/**
 * How many calls each caller may have sent since the sharing began: the
 * level at which what the callers may still send adds up to what is left
 * under the ceiling. A caller quiet for ten minutes is not counted, so what
 * it leaves unused goes to the others; nobody may send once nothing is left.
 */
function shareOf(window: Window, now: number): number {
  const room = ceilingOf(window) - window.used - window.going;
  if (room < 1) return 0;
  const sent = [...window.callers.values()]
    .filter((caller) => now - caller.last < RATE_MS)
    .map((caller) => caller.sent)
    .sort((a, b) => a - b);
  let level = 0;
  let total = room;
  for (const [index, count] of sent.entries()) {
    // The next caller has already sent past the level, so it takes nothing of what is left.
    if (index > 0 && count >= level) break;
    total += count;
    level = total / (index + 1);
  }
  return level;
}

/** Why a call was not sent, and when calls return. */
function refusal(window: Window, place: string): string {
  // i18n-exempt: served to the crewmate as a tool answer
  const back = `Calls return at ${new Date(window.resetAt).toISOString()}`;
  // i18n-exempt: served to the crewmate as a tool answer
  const used = `Not sent: ${servedNumber(window.used)} of the ${servedNumber(window.limit)} calls ${place} allows this sign-in are used`;
  return ceilingOf(window) - window.used - window.going < 1
    ? // i18n-exempt: served to the crewmate as a tool answer
      `${used}, and the last tenth is kept for starting the project's checks, merges and what the captain clicks. ${back}.`
    : // i18n-exempt: served to the crewmate as a tool answer
      `${used}, and at this pace they run out. The tasks calling share what is left evenly, and you have had your share. ${back}, or sooner if the others call less. Starting the project's checks still works.`;
}

function pathOf(address: string): string {
  try {
    return new URL(address).pathname;
  } catch {
    return address;
  }
}

/**
 * A path with the parts that name one thing starred, so every run, pull
 * request or project shares one shape: a run's jobs are
 * `GET /repos/{*}/{*}/actions/runs/{*}/jobs` on every run of every project.
 */
function shapeOf(method: string, path: string): string {
  const parts = (path.split(/[?#]/)[0] ?? "").split("/").filter(Boolean);
  // GitHub also names a repository by one number, as its lists' next pages do.
  const numbered = parts[0] === "repositories" && /^\d+$/.test(parts[1] ?? "");
  const named = numbered ? 1 : parts[0] === "repos" || parts[0] === "repositories" ? 2 : 0;
  const shape = parts
    // Past here only a file's or a branch's own path goes on.
    .slice(0, 7)
    .map((part, index) =>
      (index > 0 && index <= named) || !/^[a-z][a-z_-]*$/.test(part) ? "{*}" : part,
    );
  return `${method.toUpperCase()} /${shape.join("/")}`;
}
