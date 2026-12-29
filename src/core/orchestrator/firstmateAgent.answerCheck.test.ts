import { describe, expect, it, vi } from "vitest";
import { finish, states } from "../../../tests/helpers/firstmateDeliveryHarness";
import {
  drained,
  fakeClockEachTest,
  setup,
  tick,
  toolsOf,
} from "../../../tests/helpers/firstmateHarness";
import { runOnOwnTurn } from "../ownTurns";
import { ANSWER_MISSING_ENDED_OPENING } from "./captainWakes";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeClockEachTest();

/**
 * The first mate's answer check after a change (INF-17250): how each of the
 * captain's messages stands is read soon after a task's close, not inside
 * it, so the close does not hold the main thread for every open message too.
 */
describe("the answer check after a task's close", () => {
  const TITLE = "Build personal panels in isolation";
  const WORDS = "build the personal panels in isolation";

  /** A message whose work runs on, its first mate's turn over. */
  async function atWork() {
    const f = setup({ silent: true, ownTurn: runOnOwnTurn });
    await f.agent.converse(WORDS);
    await toolsOf(f.specs).get("spawn_crewmate")?.execute("spawn", {
      title: TITLE,
      goal: "Build the panels in isolation",
      user_words: WORDS,
    });
    await vi.waitFor(() => expect(f.crewSpecs).toHaveLength(1));
    await finish(f, "Started the panels.");
    expect(states(f)).toEqual(["covered"]);
    const task = f.tasks.list().find((row) => row.title === TITLE);
    if (!task) throw new Error("no task for the message");
    const close = async () => {
      await f.supervisor.settling.closing.closeTask(task.id, {
        status: "done",
        reason: "answered",
        actor: "host",
      });
      expect(f.tasks.get(task.id)?.status).toBe("done");
    };
    const standing = () => f.tasks.capture.listAsks().find((ask) => ask.text === WORDS)?.delivery;
    return { f, close, standing };
  }

  it("leaves the messages as they stand while the close runs, and reads them soon after", async () => {
    const { f, close, standing } = await atWork();
    await close();
    expect(standing()).toBe("covered");
    // The retry's turn starts from the check itself: no tick or poke runs here.
    await drained(f.session, 2);
    expect(standing()).toBe("retrying");
    expect(f.session.prompts[1]).toContain(ANSWER_MISSING_ENDED_OPENING);
  });

  it("leaves them to the running turn's own end", async () => {
    const { f, close, standing } = await atWork();
    await f.agent.converse("and what is two plus two?");
    await close();
    await tick();
    await tick();
    await tick();
    expect(standing()).toBe("covered");
    await finish(f);
    expect(standing()).toBe("retrying");
  });

  it("reads nothing once the app is quitting", async () => {
    const { f, close, standing } = await atWork();
    await close();
    await f.agent.dispose();
    await tick();
    await tick();
    expect(standing()).toBe("covered");
  });
});
