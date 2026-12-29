import { expect, it } from "vitest";
import { nextSilence, type SilenceCheck, type SilenceTimes, silenceBegins } from "./rule";

/**
 * INF-17278's approved plan, builder's spec 2: "Restart it by itself only
 * when all of these hold for 5 minutes of awake time: its total processor
 * time has not moved at any check, three wakes changed nothing, its state is
 * not stopped by a signal, and the guard's own checks ran on time and could
 * read and write the data folder", under the captain's "this should only
 * happen when we're 100% sure the app is indeed bricked". The expected answer
 * is read back from the looks themselves, never from the rule's own state.
 */

/** Every look as the guard may find it: all well, or one thing wrong. */
const LOOKS = {
  still: {},
  moved: { used: "moved" },
  unread: { used: null },
  stoppedByAPerson: { held: true },
  stateUnread: { held: null },
  late: { gapMs: 5 },
  folderSilent: { folder: false },
  notAllowed: { mayEnd: false },
} as const satisfies Record<string, Partial<SilenceCheck>>;
type Look = keyof typeof LOOKS;

/** One unit is one look, so every order of looks fits in a few of them. */
const timesOf = (endAfter: number): SilenceTimes => ({
  beat: 1,
  look: 1,
  every: 1,
  wakeAfter: 2,
  stillBeforeWake: 1,
  wakeEvery: 1,
  endAfter,
});
const MOST_LOOKS = 7;

/** The time passes first in one and the third wake in the other, so each has to wait for what is missing. */
const ENDS = {
  "its time passes before a third wake": 3,
  "a third wake comes before its time has passed": 5,
};
it.each(Object.entries(ENDS))(
  "ends a server only after an unbroken stretch in which nothing in it ran, in every order of up to 7 looks, where %s",
  (_where, endAfter) => {
    const times = timesOf(endAfter);
    let orders = 0;
    let ends = 0;
    const looks: { look: Look; used: string | null }[] = [];
    const acts: string[] = [];
    const wrong: string[] = [];

    /** The looks at the end of this order that each found the same processor time as the one before, and nothing wrong. */
    const unbroken = () => {
      let from = looks.length;
      while (from > 1) {
        const [now, before] = [looks[from - 1], looks[from - 2]];
        if (now?.look !== "still" || now.used !== before?.used) break;
        from -= 1;
      }
      return from;
    };
    const visit = (state: ReturnType<typeof silenceBegins>, moves: number) => {
      if (looks.length === MOST_LOOKS) return;
      for (const look of Object.keys(LOOKS) as Look[]) {
        const moved = moves + (look === "moved" ? 1 : 0);
        const used = look === "unread" ? null : `${moved}`;
        const next = nextSilence(
          state,
          {
            gapMs: looks.length === 0 ? 0 : 1,
            held: false,
            folder: true,
            mayEnd: true,
            ...LOOKS[look],
            used,
          },
          times,
        );
        looks.push({ look, used });
        orders += 1;
        const from = unbroken();
        const wakesInIt = acts.slice(from).filter((act) => act === "wake").length;
        const due = looks.length - from >= times.endAfter && wakesInIt >= 3;
        if ((next.act === "end") !== due)
          wrong.push(`${next.act}: ${looks.map((entry) => entry.look).join(", ")}`);
        // A server a person stopped, or one that ran since the last look, is not even woken.
        const quiet =
          looks.length > 1 &&
          used !== null &&
          used === looks.at(-2)?.used &&
          !("held" in LOOKS[look]);
        if (next.act !== "nothing" && !quiet)
          wrong.push(`${next.act} unasked: ${looks.map((entry) => entry.look).join(", ")}`);
        acts.push(next.act);
        if (next.act === "end") ends += 1;
        else if (wrong.length < 5) visit(next.state, moved);
        acts.pop();
        looks.pop();
      }
    };
    visit(silenceBegins(times.look), 0);

    expect(wrong).toEqual([]);
    expect(orders).toBeGreaterThan(2_000_000);
    expect(ends).toBeGreaterThan(0);
  },
);

/** The goal's own numbers: woken "after 60 seconds", ended after "no processor time for 5 minutes despite three wakes". */
it("wakes a silent server after 60 seconds and ends it only past 5 minutes, and counts no time the computer slept", () => {
  const still = { used: "7", held: false, folder: true, mayEnd: true };
  const actsAt = ({ sleepAt, waitEndsAt = 0 }: { sleepAt?: number; waitEndsAt?: number } = {}) => {
    let step = nextSilence(silenceBegins(10_000), { ...still, gapMs: 0 });
    const acts: [string, number][] = [];
    for (let at = 15; at <= 900 && step.act !== "end"; at += 5) {
      step = nextSilence(step.state, {
        ...still,
        used: waitEndsAt && at >= waitEndsAt ? "8" : "7",
        gapMs: at === sleepAt ? 8 * 3_600_000 : 5_000,
      });
      if (step.act !== "nothing") acts.push([step.act, at]);
    }
    return acts;
  };
  expect(actsAt()).toEqual([
    ["wake", 60],
    ["wake", 120],
    ["wake", 180],
    ["wake", 240],
    ["wake", 300],
    ["end", 310],
  ]);
  // Asleep for eight hours in the look at 40 s: the five minutes start again after it.
  expect(actsAt({ sleepAt: 40 })).toEqual([
    ["wake", 55],
    ["wake", 115],
    ["wake", 175],
    ["wake", 235],
    ["wake", 295],
    ["end", 340],
  ]);
  // One of a paused Mac server's own waits falls due at 55 s, as on a real one: the wake is
  // hardly later, and the five minutes start again.
  expect(actsAt({ waitEndsAt: 55 })).toEqual([
    ["wake", 65],
    ["wake", 125],
    ["wake", 185],
    ["wake", 245],
    ["wake", 305],
    ["end", 355],
  ]);
});
