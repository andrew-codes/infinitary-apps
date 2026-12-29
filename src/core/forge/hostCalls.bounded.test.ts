import { expect, it } from "vitest";
import { HostCalls } from "./hostCalls";

/**
 * Bounded check of the captain's rules for sharing a host's hourly calls
 * (INF-18500's approved plan, part 3; docs/forge.md, "Sharing the calls that
 * are left"):
 *
 * 1. No task is stopped while the hour, projected from the use so far and
 *    the last ten minutes' rate, stays under 90% of the limit.
 * 2. No task's call takes the last tenth, and a check's start or a click
 *    always goes.
 * 3. Past that, a task goes on exactly while what is left under the last
 *    tenth would still let every other task calling catch up with it.
 *
 * Every case: a limit of 20 calls with 0, 9, 13 or 16 already used and 20
 * minutes to the reset, then every order of five events - three calls by one
 * task, a call by either of two others, a call whose answer comes later, a
 * check's start, other apps using two calls, and six minutes passing - run
 * on the real class through its own fetch, up to the reset. The expected
 * answers are worked out from the list of events alone.
 */

const LIMIT = 20;
const NINE_TENTHS = 18;
const MINUTE = 60_000;
const EVENTS = [
  "a, three times",
  "b",
  "c",
  "a, answered later",
  "check",
  "others",
  "6 minutes",
] as const;
type Event = (typeof EVENTS)[number];
const STEPS = 5;
const START = Date.parse("2026-12-25T21:00:00Z");
/** The hour began 40 minutes before the first event, so its rate is read from what was heard. */
const RESET = START + 20 * MINUTE;
const PATH = "/repos/octo/meter/issues";

const ORDERS = EVENTS.length ** STEPS;
const orderOf = (index: number): Event[] =>
  Array.from({ length: STEPS }, (_, step) => {
    const event = EVENTS[Math.floor(index / EVENTS.length ** step) % EVENTS.length];
    return event ?? "check";
  });

/** The hour's end at the last ten minutes' rate, over no less than a minute, by the plan's own words. */
function projected(heard: { at: number; used: number }[], going: number, now: number): number {
  const from = now - 10 * MINUTE;
  const before = heard.filter((reading) => reading.at <= from).at(-1) ?? heard[0];
  const used = heard.at(-1)?.used ?? 0;
  if (!before) return used + going;
  const minutes = Math.min(10, Math.max(1, (now - before.at) / MINUTE));
  return used + going + ((used - before.used) / minutes) * ((RESET - now) / MINUTE);
}

async function run(order: Event[], usedBefore: number): Promise<string | undefined> {
  let now = START;
  let used = usedBefore;
  const headers = () =>
    new Headers({
      "x-ratelimit-limit": String(LIMIT),
      "x-ratelimit-used": String(used),
      "x-ratelimit-reset": String(RESET / 1000),
      "x-ratelimit-resource": "core",
    });
  const calls = new HostCalls({ now: () => now, log: () => {} });
  const signIn = () => "github.com";
  const answer = { headers: headers() } as Response;
  const send = calls.hearing("github", signIn, "", (async () => answer) as typeof fetch);
  const share = calls.share(signIn);

  const heard: { at: number; used: number }[] = [];
  const hear = async () => {
    Object.assign(answer, { headers: headers() });
    await send(PATH);
    heard.push({ at: now, used });
  };
  // The app has heard one answer before the first event, as a running app has.
  await hear();
  const sent = new Map<string, number>();
  const asked = new Map<string, number>();
  const later: (() => void)[] = [];
  let sharing = false;

  for (const [step, event] of order.entries()) {
    const at = `${usedBefore} used, then ${order.slice(0, step + 1).join(" | ")}`;
    if (event === "6 minutes") {
      now += 6 * MINUTE;
      if (now >= RESET) return undefined;
      // Every answer on its way arrives within six minutes.
      for (const ended of later.splice(0)) {
        used += 1;
        await hear();
        ended();
      }
      continue;
    }
    if (event === "others") {
      used += 2;
      // The app hears of it with its own next answer, which a 304 brings at no cost.
      await hear();
      continue;
    }
    const kept = event === "check";
    const caller = event.charAt(0);
    for (let call = 0; call < (event === "a, three times" ? 3 : 1); call++) {
      const headed = projected(heard, later.length, now) >= NINE_TENTHS;
      sharing ||= headed;
      if (!kept) asked.set(caller, now);
      const mine = sent.get(caller) ?? 0;
      const left = NINE_TENTHS - used - later.length;
      // What the other tasks calling would need to have sent as many as this one.
      let behind = 0;
      for (const [other, last] of asked)
        if (now - last < 10 * MINUTE) behind += Math.max(0, mine - (sent.get(other) ?? 0));
      let ended: (() => void) | undefined;
      try {
        ended = share.admit({ caller, method: "GET", path: PATH, place: "GitHub", kept });
      } catch {
        ended = undefined;
      }
      if (kept && !ended) return `a check's start was refused: ${at}`;
      if (!kept && ended && left < 1) return `a call took the last tenth: ${at}`;
      if (!kept && !ended && !headed) return `stopped with room in the hour: ${at}`;
      if (!kept && headed && left >= 1 && Boolean(ended) !== behind < left)
        return `${ended ? "went past" : "stopped before"} its even share: ${at}`;
      if (!ended) continue;
      if (sharing && !kept) sent.set(caller, mine + 1);
      if (event === "a, answered later") later.push(ended);
      else {
        used += 1;
        await hear();
        ended();
      }
    }
  }
  return undefined;
}

it.each([0, 9, 13, 16])(
  "shares the hour by the plan's three rules in every order of five events, from %d calls used",
  async (usedBefore) => {
    for (let index = 0; index < ORDERS; index++) {
      const broken = await run(orderOf(index), usedBefore);
      if (broken) expect.fail(broken);
    }
    expect(ORDERS).toBe(16_807);
  },
);
