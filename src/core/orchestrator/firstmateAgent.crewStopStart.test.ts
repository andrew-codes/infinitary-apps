import { describe, expect, it } from "vitest";
import {
  drained,
  fakeClockEachTest,
  notifyProse,
  setup,
  toolsOf,
} from "../../../tests/helpers/firstmateHarness";
import { seedTask } from "../tasks/seedTask";

fakeClockEachTest();

/**
 * The outside request #357 asked for a record of who resumed a change its
 * crew stopped. On who may start it, the captain answered "You, or the first
 * mate citing your words or a cleared reason" (INF-10347's plan, part
 * crew-stop): the first mate's start_now rests on the captain's words or the
 * reason that cleared, and its start line names that basis.
 */
describe("the first mate's start of a change its crew stopped", () => {
  const why = "CONTRIBUTING.md says a release workflow change waits for a maintainer";
  const until = "a maintainer replies on the change";

  function stopped(owner?: "outside" | "captain" | "firstmate") {
    const f = setup({ silent: true });
    seedTask(f.tasks, {
      id: "change",
      title: "Pin the release workflow's runner",
      status: "idle",
      startPolicy: "on-request",
    });
    const moved = f.tasks.starts.setQueued("change", "unqueue-task", {
      actor: "crewmate",
      reason: why,
      stop: { by: "crewmate", why, until, ...(owner ? { owner } : {}) },
    });
    if (!moved.ok || !moved.changed) throw new Error("the stop did not move it");
    const startNow = async (extra: Record<string, string> = {}) =>
      (
        await toolsOf(f.specs)
          .get("update_task")
          ?.execute("start", { task: "change", start_now: true, ...extra })
      )?.content[0]?.text ?? "";
    const lines = () => f.tasks.timeline("change").map((event) => event.text);
    return { ...f, startNow, lines };
  }

  /** A turn on the app's own wake, which carries none of the captain's words. */
  const wakeTurn = async (f: ReturnType<typeof stopped>) => {
    notifyProse(f.db, f.agent, "[fm-op] task change stands still.", "agent", "change");
    await drained(f.session, 1);
  };

  it("refuses a start from a wake with neither the captain's words nor a cleared reason", async () => {
    const f = stopped();
    await wakeTurn(f);
    const text = await f.startNow();
    expect(text).toContain("Not started:");
    expect(text).toContain(why);
    expect(text).toContain(until);
    expect(f.tasks.get("change")?.backlogSince).not.toBeNull();
  });

  // INF-15889's plan, part wait-owner: a wait the captain does not own reaches no card.
  it("refuses with a wait to keep, not a card, when the stop said someone else ends the wait", async () => {
    const f = stopped("outside");
    await wakeTurn(f);
    const text = await f.startNow();
    expect(text).toContain(
      "if neither holds, leave it waiting, since its stop said someone outside the captain and crew ends the wait; when another task's close ends it, link it with infinitary-task-axi link blocks from that task.",
    );
    expect(text).not.toContain("ask the captain");
  });

  // INF-15889's plan, part wait-owner: no one else ends a wait the first mate owns, so its refusal names the first mate's own move.
  it("refuses with the first mate's own move when the stop said the first mate ends the wait", async () => {
    const f = stopped("firstmate");
    await wakeTurn(f);
    const text = await f.startNow();
    expect(text).toContain(
      "if neither holds, its stop said you end the wait: do what it waits until, then start it with reason naming what you did.",
    );
    expect(text).not.toContain("leave it waiting");
    expect(text).not.toContain("ask the captain");
  });

  it("refuses with the captain's card when the stop said the captain ends the wait", async () => {
    const f = stopped("captain");
    await wakeTurn(f);
    expect(await f.startNow()).toContain("if neither holds, ask the captain on one card.");
  });

  it("starts it on the reason that cleared and names that reason on its line", async () => {
    const f = stopped();
    await wakeTurn(f);
    const reason = "The maintainer replied that the runner pin can go ahead";
    await f.startNow({ reason });
    expect(f.tasks.get("change")?.backlogSince ?? null).toBeNull();
    expect(f.lines()).toContain(
      "Your first mate started this task again from the backlog: The maintainer replied that the runner pin can go ahead. Its crewmate carries on in the same conversation.",
    );
  });

  it("starts it on the captain's words in this turn and quotes them on its line", async () => {
    const f = stopped();
    const words = "the maintainer said yes, start the runner change again";
    await f.agent.converse(words);
    await f.startNow();
    expect(f.tasks.get("change")?.backlogSince ?? null).toBeNull();
    expect(f.lines()).toContain(
      "Your first mate started this task again from the backlog on your words: “the maintainer said yes, start the runner change again”. Its crewmate carries on in the same conversation.",
    );
  });
});
