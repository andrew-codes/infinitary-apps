import { expect, it } from "vitest";
import { turnDrawn, turnWords, wordsPlayed } from "../src/renderer/src/call/callTurns";
import { STEPS, type Step, World } from "./helpers/callTurnWorld";

/**
 * Formal verification, bounded check (INF-15922's approved plan, rules 1, 5
 * and 8): the first mate's computer's own turn rule and the window's own
 * placing, over every order of up to five of the steps below, from a call's
 * start and after a sound no words came of, the record reaching the window
 * after any of them.
 *
 * - A turn is one round with one key for its whole life, and drawn rounds
 *   never change places.
 * - A recorded request joining its turn adds and removes no round.
 * - Every recorded message draws in exactly one round.
 * - Every heard word no request took, and every standing request, shows
 *   exactly once.
 */

const LONGEST = 5;
/** Where a call stands before the steps: just begun, or after a sound no words came of. */
const STARTS: readonly (readonly Step[])[] = [[], ["speaks", "stops", "quiet"]];

const keyOf = (entry: ReturnType<World["drawn"]>[number]) =>
  "round" in entry ? entry.round.id : entry.turn;

function check(steps: readonly Step[]): boolean {
  const world = new World();
  let before: string[] = [];
  for (const [index, step] of steps.entries()) {
    if (!world.take(step)) return false;
    if (index < steps.length - 1) {
      before = world.drawn().map(keyOf);
      continue;
    }
    const said = steps.join(" > ");
    const entries = world.drawn();
    const keys = entries.map(keyOf);
    expect(new Set(keys).size, `${said}: each key once`).toBe(keys.length);
    const kept = before.filter((key) => keys.includes(key));
    expect(
      keys.filter((key) => before.includes(key)),
      `${said}: places kept`,
    ).toEqual(kept);
    const newest = world.read.at(-1);
    if (step === "recorded" && newest?.turn)
      expect(keys, `${said}: a recorded request moves no row`).toEqual(before);
    const messages = entries.flatMap((entry) =>
      "round" in entry ? [entry.round.id] : entry.parts.map((part) => part.id),
    );
    expect(messages.sort(), `${said}: each message once`).toEqual(
      world.read.map((one) => one.id).sort(),
    );
    const words = entries
      .map((entry) => ("round" in entry || !entry.live ? "" : turnWords(entry.live.turn).text))
      .join(" ");
    const owed = world.core.all.flatMap((turn) => [
      ...turn.words.filter((word) => !word.sent).map((word) => word.text),
      // Beside a press a turn shows its words as heard, a request's among them.
      ...(turn.presses.length > 0 && turn.words.some((word) => word.sent)
        ? turn.words.filter((word) => word.sent).map((word) => word.text)
        : turn.requests.map((request) => request.text)),
    ]);
    for (const text of owed)
      expect(words.split(text).length - 1, `${said}: ${text} shows once`).toBe(1);
    for (const one of world.live)
      expect(keys.includes(one.turn.key), `${said}: ${one.turn.key}`).toBe(turnDrawn(one));
  }
  return true;
}

it(`draws each turn as one round that keeps its key and its place, in every order of up to ${LONGEST} steps`, () => {
  let checked = 0;
  const walk = (steps: readonly Step[], left: number) => {
    for (const step of STEPS) {
      const next = [...steps, step];
      if (!check(next)) continue;
      checked += 1;
      if (left > 1) walk(next, left - 1);
    }
  };
  for (const start of STARTS) walk(start, LONGEST);
  expect(checked).toBeGreaterThan(100_000);
});

it("shows the voice's words as whole words that only grow, over every split of a reply's sound and every moment of it", () => {
  const text = "All calm here. Three tasks are running, and two wait on you.";
  const words = text.split(" ");
  const starts = new Set(words.map((_, count) => words.slice(0, count).join(" ")).concat(text));
  // The sound comes in up to three pieces, half a second to four seconds each, and plays in order.
  const lengths = [0.5, 1, 2, 4];
  const splits = [
    ...lengths.map((a) => [a]),
    ...lengths.flatMap((a) => lengths.map((b) => [a, b])),
    ...lengths.flatMap((a) => lengths.flatMap((b) => lengths.map((c) => [a, b, c]))),
  ];
  for (const split of splits) {
    const total = split.reduce((sum, one) => sum + one, 0);
    // Each piece may come at any quarter second before the one before it ran out.
    for (let ahead = 0; ahead <= 2; ahead += 0.25) {
      let shown = "";
      for (let now = 0; now <= total; now += 0.25) {
        let queued = 0;
        for (const piece of split) {
          if (queued > 0 && queued - ahead > now) break;
          queued += piece;
        }
        const last = shown;
        shown = wordsPlayed(
          { reply: "v", text },
          { seconds: Math.min(now, queued), queued },
          shown,
        );
        const said = `${split} ahead ${ahead} at ${now}`;
        expect(starts.has(shown), `${said}: whole words, "${shown}"`).toBe(true);
        expect(shown.startsWith(last), `${said}: "${last}" then "${shown}"`).toBe(true);
        if (now === 0) expect(shown, `${said}: nothing before a sound`).toBe("");
      }
      const done = { reply: "v", text, ended: "done" as const };
      expect(wordsPlayed(done, { seconds: total, queued: total }, shown)).toBe(text);
    }
  }
});
