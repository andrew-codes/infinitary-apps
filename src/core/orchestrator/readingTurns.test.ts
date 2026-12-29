/**
 * The line a look's check readings take (INF-17159: answers that landed
 * together had 48 readings record in one stretch of about a second, and
 * spread over turns with nothing held they set off a board push every few
 * readings). The real `ReadingTurns`, with the test playing the event loop.
 *
 * Its rule, checked over every case up to a bound: each answer goes on
 * exactly once; no two readings go on in one turn of the event loop; readings
 * take their turns in the order their answers came; a reading with no other
 * behind or before it never waits; and the board's updates are held until the
 * last one's writes are in, then let go.
 */
import { expect, it } from "vitest";
import { ReadingTurns } from "./readingTurns";

/** When a reading's second answer comes: never, at once in the turn it has, or in the next one. */
const SECOND = ["never", "at once", "next turn"] as const;
type Second = (typeof SECOND)[number];
/** The readings whose first answers land together in one turn. */
type Landing = { readings: number; second: Second };

/**
 * Plays turns of the event loop as Node runs them: the host's answers land,
 * then the immediates asked for before that run, one after another.
 */
async function play(landings: readonly Landing[]) {
  let later: (() => void)[] = [];
  let coming: (() => void)[] = [];
  let holds = 0;
  let turn = 0;
  const turns = new ReadingTurns(
    () => {
      holds += 1;
      return () => {
        holds -= 1;
      };
    },
    (run) => later.push(run),
  );
  let answers = 0;
  let readings = 0;
  const wentOn: { reading: number; first: boolean; waited: number; turn: number; holds: number }[] =
    [];
  const answer = async (reading: { id: number }, second: Second, first = true) => {
    answers += 1;
    const landed = turn;
    await turns.next(reading);
    const went = turn;
    if (second === "at once") void answer(reading, "never", false);
    if (second === "next turn") coming.push(() => void answer(reading, "never", false));
    // The watch's own write follows the reading's, a wait or two later in the same turn.
    await Promise.resolve();
    wentOn.push({ reading: reading.id, first, waited: went - landed, turn, holds });
  };
  const settle = () => new Promise<void>((resolve) => process.nextTick(resolve));
  // A line that never empties ends the play at the bound, and `stillAsking` says so.
  for (; turn < landings.length + 60; turn += 1) {
    const landing = landings[turn];
    if (turn >= landings.length && later.length === 0 && coming.length === 0) break;
    const landed = coming;
    coming = [];
    for (const land of landed) land();
    for (let i = 0; i < (landing?.readings ?? 0); i += 1)
      void answer({ id: readings++ }, landing?.second ?? "never");
    await settle();
    const immediates = later;
    later = [];
    for (const run of immediates) {
      run();
      await settle();
    }
  }
  return { answers, wentOn, holds, stillAsking: later.length };
}

// Bound: four turns, each bringing the first answers of 0 to 4 readings, whose second answers
// come never, at once or in the next turn; 13^4 = 28,561 cases, gaps that empty the line among them.
it("hands the turn to one reading at a time, in order, never delays a lone one, and holds the board's updates until the last has written", async () => {
  const perTurn: Landing[] = [{ readings: 0, second: "never" }];
  for (let readings = 1; readings <= 4; readings += 1)
    for (const second of SECOND) perTurn.push({ readings, second });
  let cases = 0;
  for (const a of perTurn)
    for (const b of perTurn)
      for (const c of perTurn)
        for (const d of perTurn) {
          const landings = [a, b, c, d];
          const readings = landings.reduce((sum, landing) => sum + landing.readings, 0);
          const total = landings.reduce(
            (sum, landing) => sum + landing.readings * (landing.second === "never" ? 1 : 2),
            0,
          );
          const { answers, wentOn, holds, stillAsking } = await play(landings);
          const inTurn = new Map<number, number>();
          let shared = 0;
          for (const { turn, reading } of wentOn) {
            if (inTurn.has(turn) && inTurn.get(turn) !== reading) shared += 1;
            inTurn.set(turn, reading);
          }
          const order = wentOn.filter(({ first }) => first).map(({ reading }) => reading);
          const seen = {
            answers,
            wentOn: wentOn.length,
            order: order.every((reading, at) => reading === at) ? readings : order,
            shared,
            loneWaits: readings === 1 ? wentOn.filter(({ waited }) => waited > 0).length : 0,
            unheld: wentOn.filter((went) => went.holds !== 1).length,
            holds,
            stillAsking,
          };
          const rule = {
            answers: total,
            wentOn: total,
            order: readings,
            shared: 0,
            loneWaits: 0,
            unheld: 0,
            holds: 0,
            stillAsking: 0,
          };
          if (
            Object.entries(rule).some(([fact, value]) => seen[fact as keyof typeof seen] !== value)
          )
            expect({ landings, ...seen }).toEqual({ landings, ...rule });
          cases += 1;
        }
  expect(cases).toBe(13 ** 4);
});
