/**
 * Work started in turns: the app's own gits (INF-15658: a pass that starts
 * many at once, such as the tag look's first look, must not hold the main
 * thread past the freeze recorder's 50 ms) and the crew's conversations
 * opening again, one a turn (INF-17249). The real `TurnStarts`, with the
 * test playing the event loop's turns and the clock, which moves only while
 * a start runs, by what that start costs.
 *
 * Its rules, checked over every case up to a bound:
 * - every start asked for starts exactly once, in the order asked;
 * - no turn starts one a slice or more after that turn's first start, so
 *   with no slice a turn starts one;
 * - with no slice, steps that name their owner share a turn only with that
 *   owner's own, and one asked alone goes through in the turn that asked.
 */
import { describe, expect, it } from "vitest";
import { TurnStarts } from "../turnStarts";
import { GIT_START_SLICE_MS } from "./gitStarts";

/**
 * One turn that asks for `count` starts, each holding the main thread
 * `costMs`; with `more`, each asks for one more as it starts. With `steps`,
 * each is the first of that many steps of an owner of its own, and asks for
 * the next as it starts, or `apart`, in a later turn that takes all the
 * answers that came, as a program that opens a conversation answers.
 */
type Ask = { count: number; costMs: number; more?: boolean; steps?: number; apart?: boolean };
type Start = Omit<Ask, "count"> & { owner?: string };

/**
 * Plays rounds of the event loop: in each, a turn asks for its starts (a
 * pass, or a git's end that asks for the next), then each turn `TurnStarts`
 * asked for before that round runs, as Node runs a round's immediates.
 */
function play(asks: readonly Ask[], sliceMs = GIT_START_SLICE_MS) {
  let clock = 0;
  let turn = 0;
  const later: (() => void)[] = [];
  const starts = new TurnStarts({
    sliceMs,
    now: () => clock,
    nextTurn: (run) => later.push(run),
  });
  const begun: { id: number; turn: number; at: number; owner: string | undefined }[] = [];
  const answers: Start[] = [];
  let asked = 0;
  const ask = (one: Start) => {
    const id = asked++;
    void starts.start(async () => {
      begun.push({ id, turn, at: clock, owner: one.owner });
      if (one.more) ask({ costMs: one.costMs });
      if (one.steps && one.steps > 1) {
        const next = { ...one, steps: one.steps - 1 };
        if (one.apart) answers.push(next);
        else ask(next);
      }
      clock += one.costMs;
    }, one.owner);
  };
  // Every start costs at least 1 ms, so each later turn starts one or more: a bound, never a livelock.
  for (
    let round = 0;
    round < asks.length + 1_000 && (round < asks.length || later.length || answers.length);
    round++
  ) {
    const { count, ...one }: Ask = asks[round] ?? { count: 0, costMs: 0 };
    const came = answers.splice(0);
    if (count || came.length) turn += 1;
    for (let i = 0; i < count; i++)
      ask(one.steps ? { ...one, owner: `asked in ${round}, number ${i}` } : one);
    for (const next of came) ask(next);
    for (const run of later.splice(0)) {
      turn += 1;
      run();
    }
  }
  return { begun, asked, stillWaiting: later.length };
}

/** Each turn's starts, by how long after that turn's first start each began. */
function startsByTurn(begun: readonly { turn: number; at: number }[]): number[][] {
  const turns = new Map<number, number[]>();
  for (const { turn, at } of begun) turns.set(turn, [...(turns.get(turn) ?? []), at]);
  return [...turns.values()].map((ats) => ats.map((at) => at - (ats[0] ?? 0)));
}

describe("work started in turns", () => {
  it("starts a lone git in the turn that asks for it", () => {
    const starts = new TurnStarts({
      sliceMs: GIT_START_SLICE_MS,
      now: () => 0,
      nextTurn: () => {},
    });
    let started = false;
    void starts.start(async () => {
      started = true;
    });
    expect(started).toBe(true);
  });

  // INF-17249: a merge's outcome and the words telling its crewmate stay in one turn.
  it("runs every step of a conversation that opens alone in the turn that asks for it", () => {
    const { begun } = play([{ count: 1, costMs: 9, steps: 3 }], 0);
    expect(begun.map(({ turn }) => turn)).toEqual([1, 1, 1]);
  });

  // INF-15076's burst: 156 starts asked in one turn, about 1 ms each on a Mac.
  it("spreads the tag look's 156 starts at 1 ms each over 20 turns of 8", () => {
    const { begun, stillWaiting } = play([{ count: 156, costMs: 1 }]);
    expect(startsByTurn(begun).map((turn) => turn.length)).toEqual([
      ...Array.from({ length: 19 }, () => 8),
      4,
    ]);
    expect(stillWaiting).toBe(0);
  });

  // Bound: up to three turns that ask, each for 0 to 10 starts at one cost
  // (a Mac's start, about 1 ms; one a few times slower; one slower than a
  // whole slice), each start asking for one more as it starts or not;
  // 61^3 = 226,981 cases.
  it.each([
    ["none later than a slice into its turn", GIT_START_SLICE_MS],
    ["one a turn with no slice", 0],
  ])("starts everything once, in the order asked, %s", async (_rule, sliceMs) => {
    const perTurn: Ask[] = [{ count: 0, costMs: 1 }];
    for (let count = 1; count <= 10; count++)
      for (const costMs of [1, 3, 9])
        for (const more of [false, true]) perTurn.push({ count, costMs, more });
    let cases = 0;
    for (const first of perTurn)
      for (const second of perTurn) {
        // Lets the finished starts' promises go; held until the end, they took several GB.
        await Promise.resolve();
        for (const third of perTurn) {
          const asks = [first, second, third];
          const { begun, asked, stillWaiting } = play(asks, sliceMs);
          const order = begun.map(({ id }) => id);
          const late = startsByTurn(begun)
            .flatMap(([, ...later]) => later)
            .filter((after) => after >= sliceMs);
          if (
            stillWaiting ||
            order.length !== asked ||
            order.some((id, at) => id !== at) ||
            late.length
          )
            expect({ asks, order, stillWaiting, late }).toEqual({
              asks,
              order: Array.from({ length: asked }, (_, at) => at),
              stillWaiting: 0,
              late: [],
            });
          cases += 1;
        }
      }
    expect(cases).toBe(61 ** 3);
  });

  // Bound: up to three turns that ask, each for 0 to 10 conversations of one
  // to three steps, the next step asked at once or in a later turn;
  // 61^3 = 226,981 cases.
  it("gives each turn to one conversation, every step once and in the order asked", async () => {
    const perTurn: Ask[] = [{ count: 0, costMs: 1 }];
    for (let count = 1; count <= 10; count++)
      for (const steps of [1, 2, 3])
        for (const apart of [false, true]) perTurn.push({ count, costMs: 1, steps, apart });
    let cases = 0;
    for (const first of perTurn)
      for (const second of perTurn) {
        // Lets the finished starts' promises go; held until the end, they took several GB.
        await Promise.resolve();
        for (const third of perTurn) {
          const asks = [first, second, third];
          const { begun, asked, stillWaiting } = play(asks, 0);
          const wanted = asks.reduce((sum, { count, steps = 1 }) => sum + count * steps, 0);
          const turnOf = new Map<number, string | undefined>();
          const shared = begun.filter(({ turn, owner }) => {
            if (!turnOf.has(turn)) turnOf.set(turn, owner);
            return turnOf.get(turn) !== owner;
          });
          if (
            stillWaiting ||
            asked !== wanted ||
            begun.length !== wanted ||
            begun.some(({ id }, at) => id !== at) ||
            shared.length
          )
            expect({ asks, begun, asked, stillWaiting, shared }).toEqual({
              asks,
              begun: Array.from({ length: wanted }, (_, id) => expect.objectContaining({ id })),
              asked: wanted,
              stillWaiting: 0,
              shared: [],
            });
          cases += 1;
        }
      }
    expect(cases).toBe(61 ** 3);
  });
});
