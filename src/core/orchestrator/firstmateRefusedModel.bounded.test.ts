import { expect, it, vi } from "vitest";
import { fakeClockEachTest, tick } from "../../../tests/helpers/firstmateHarness";
import { refusedInstall, SOL, TERRA } from "../../../tests/helpers/firstmateRefusal";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeClockEachTest();

/**
 * The rule (docs/inbox.md, "Stuck at its provider"; the captain's pick "Ask
 * first: one press, and the model never changes unseen"): once its account
 * refused the first mate three times in a row in the same words, nothing but
 * the captain starts another try, each act of theirs starts one, and its
 * model changes only on their press.
 *
 * A bounded check on the real agent, its lane and its database: after a
 * message its account refused once, every order of four steps out of the seven
 * below. The expected tries are counted here from the rule's sentence.
 */
type Step = {
  name: string;
  /** What starts a try, if anything may. */
  event: "time" | "wake" | "restart" | "message" | "retry";
  /** How a try this step starts ends. */
  end: "refused" | "outage";
  /** The captain presses Move, when the card offers it, while this step's try runs. */
  moves?: true;
};
const STEPS: readonly Step[] = [
  { name: "time passes", event: "time", end: "refused" },
  { name: "time passes, then an outage", event: "time", end: "outage" },
  { name: "a wake", event: "wake", end: "refused" },
  { name: "a restart", event: "restart", end: "refused" },
  { name: "a message", event: "message", end: "refused" },
  { name: "a message, and Move during its try", event: "message", end: "refused", moves: true },
  { name: "Retry", event: "retry", end: "refused" },
];
const LENGTH = 4;

function* orders(length: number): Generator<Step[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const rest of orders(length - 1)) for (const step of STEPS) yield [...rest, step];
}

it("asks the refused model again only for the captain, and moves only on their press", async () => {
  let checked = 0;
  for (const order of orders(LENGTH)) {
    let t = refusedInstall();
    await t.agent.converse("which tasks are open?");
    await tick();
    await t.refuse();
    let inARow = 1;
    let chosen = SOL;
    const told: string[] = [];
    for (const { name, event, end, moves } of order) {
      told.push(name);
      const said = told.join(" -> ");
      if (event === "restart") {
        t.agent.dispose();
        t = refusedInstall({ db: t.db });
      }
      const before = t.prompts().length;
      if (event === "time" || event === "restart") await t.later();
      else if (event === "wake") await t.wake(`check the build ${told.length}`);
      else if (event === "message") {
        await t.agent.converse("are you there?");
        await tick();
      } else {
        t.press("retry-firstmate");
        await tick();
      }
      const asked = event === "message" || event === "retry" || inARow < 3;
      expect(t.prompts().length - before, said).toBe(asked ? 1 : 0);
      const moved = moves === true && inARow >= 3 && chosen === SOL;
      if (moved) {
        t.press("move-flagship");
        await tick();
      }
      if (asked) {
        if (end === "refused") await t.refuse();
        else await t.fail("upstream 529 overloaded");
        inARow = end === "refused" ? inARow + 1 : 0;
      }
      if (moved) {
        // The kept messages go to the chosen model at once, whose refusal is its first.
        chosen = TERRA;
        expect(t.prompts().length - before, said).toBe(2);
        expect(t.last().prompts.join("\n"), said).toContain("which tasks are open?");
        await t.refuse();
        inARow = 1;
      }
      expect(t.prompts().length - before, said).toBe(moved ? 2 : asked ? 1 : 0);
      expect(t.settings.getFirstmateModel(), said).toEqual(chosen);
      if (asked) expect(t.last().modelRef(), said).toEqual(chosen);
      if (chosen === SOL)
        expect(new Set(t.sessions.map((session) => session.modelRef()?.id)), said).not.toContain(
          TERRA.id,
        );
    }
    if (inARow >= 3) {
      t.press("move-flagship");
      await tick();
      expect(t.settings.getFirstmateModel(), told.join(" -> ")).toEqual(TERRA);
      expect(t.last().modelRef(), told.join(" -> ")).toEqual(TERRA);
      expect(t.last().prompts.join("\n"), told.join(" -> ")).toContain("which tasks are open?");
    }
    // Left open, each run's database and the statements prepared on it stay in memory until the test ends.
    t.db.close();
    t.agent.dispose();
    checked += 1;
  }
  expect(checked).toBe(STEPS.length ** LENGTH);
}, 240_000);
