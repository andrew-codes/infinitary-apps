import { describe, expect, it, vi } from "vitest";
import { heldTools } from "../../../tests/helpers/fakeSession";
import { fakeClockEachTest, setup, tick, toolsOf } from "../../../tests/helpers/firstmateHarness";
import { turnTimeoutErrorMessage } from "../session/bounds";
import { COMMAND_WAIT_MS } from "../session/stillRunning";
import { inboxBackoffMs } from "../storage/inboxStore";
import { ANSWER_MISSING_OPENING } from "./captainWakes";
import { FIRSTMATE_FAILURE_CARD_ID } from "./hostCards";
import { FIRSTMATE_TURN_TIMEOUT_MS } from "./seat";

fakeClockEachTest();

// The captain's report: a first mate that "never finished its turn", held by
// a batch start that did not answer until the 20-minute limit cut it. Fix C
// of its investigation: a command with no answer after about two minutes
// answers that it is still running, and its result arrives later as a wake;
// it is never run twice because its first answer was late; and a turn the
// limit cut while it waited on the app names the command, and does not count
// toward the failures after which the first mate refuses turns.

const ASKED = "start the next batch now";
const START = {
  action: "project-batch-control",
  value: { repoId: "infinitary", control: "start-now" },
  evidence: ASKED,
};

/** The app with a batch start that answers only when the test says. */
function withSlowStart(options: Parameters<typeof setup>[0] = {}) {
  const f = setup({ silent: true, ...options });
  const starts: { answer: () => void; refuse: (message: string) => void }[] = [];
  f.agent.bindAppDispatch(async (channel) => {
    if (channel !== "inf:repos:batch-control") return [] as never;
    const started = await new Promise<never>((resolve, reject) => {
      starts.push({
        answer: () => resolve({ outcome: "started" } as never),
        refuse: (message) => reject(new Error(message)),
      });
    });
    // The app records a change the first mate made once it took effect.
    f.agent.appActionRecorded(`op-${starts.length}`, "project-batch-control", START.value);
    return started;
  });
  const run = (params: Record<string, unknown> = START, signal?: AbortSignal) => {
    const tool = heldTools(f.specs[0]).find(({ name }) => name === "app_change");
    if (!tool) throw new Error("Missing app_change");
    return tool.run(params, signal);
  };
  const finish = async (text = "Noted.") => {
    f.session.emitTurnEnd(text);
    f.session.resolveNextPrompt();
    await tick();
    await tick();
  };
  /** Runs the start and waits out the time one command may keep its turn. */
  const leave = async () => {
    const running = run();
    await vi.advanceTimersByTimeAsync(COMMAND_WAIT_MS);
    return (await running).text;
  };
  return { ...f, starts, run, finish, leave };
}

describe("a command that does not answer", () => {
  it("keeps its turn for two minutes, then says it is still running", async () => {
    const f = withSlowStart();
    await f.agent.converse(ASKED);
    let text: string | undefined;
    void f.run().then((output) => {
      text = output.text;
    });
    await vi.advanceTimersByTimeAsync(COMMAND_WAIT_MS - 1_000);
    expect(text).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(text).toContain("Still running after 120 seconds");
    expect(text).toContain("Do not run it again");
    f.agent.dispose();
  });

  it("delivers its answer once, as a message of its own", async () => {
    const f = withSlowStart();
    await f.agent.converse(ASKED);
    await f.leave();
    await f.finish();
    expect(f.session.prompts).toHaveLength(1);

    f.starts[0]?.answer();
    await tick();
    expect(f.session.prompts).toHaveLength(2);
    expect(f.session.prompts[1]).toContain("The answer you were told to wait for");
    expect(f.session.prompts[1]).toContain('{"action":"project-batch-control"');
    await f.finish();
    expect(f.session.prompts.filter((each) => each.includes("told to wait for"))).toHaveLength(1);
    expect(f.settings.getFirstmateLeftCommands()).toEqual([]);
    f.agent.dispose();
  });

  it("delivers a late refusal in its own words", async () => {
    const f = withSlowStart();
    await f.agent.converse(ASKED);
    await f.leave();
    await f.finish();
    f.starts[0]?.refuse("The line is empty.");
    await tick();
    expect(f.session.prompts[1]).toContain("The line is empty.");
    f.agent.dispose();
  });

  it("is not run a second time while it runs, though its evidence is worded another way", async () => {
    const f = withSlowStart();
    await f.agent.converse(ASKED);
    await f.leave();
    const again = await f.run({ ...START, evidence: "start the next batch" });
    expect(again.text).toContain("Nothing was run");
    expect(f.starts).toHaveLength(1);
    f.agent.dispose();
  });

  it("gives a repeat its waiting answer in place of the message", async () => {
    const f = withSlowStart();
    await f.agent.converse(ASKED);
    await f.leave();
    f.session.holdSteers();
    f.starts[0]?.answer();
    await vi.advanceTimersByTimeAsync(0);
    const again = await f.run();
    expect(again.text).toContain("it was not run again");
    expect(f.starts).toHaveLength(1);
    await f.finish();
    expect(f.session.prompts.filter((each) => each.includes("told to wait for"))).toEqual([]);
    f.agent.dispose();
  });

  it("is said to be lost after the app closed on it, once", async () => {
    const f = withSlowStart();
    await f.agent.converse(ASKED);
    await f.leave();
    f.agent.dispose();

    const next = setup({ db: f.db, silent: true });
    next.agent.startDeliveryAtBoot();
    await tick();
    const lost = () => next.session.prompts.filter((each) => each.includes("its answer is lost"));
    expect(lost()).toHaveLength(1);
    // The captain's message is not taken for missed before the loss is told.
    expect(next.session.prompts).toHaveLength(1);
    expect(next.settings.getFirstmateLeftCommands()).toEqual([]);
    next.agent.dispose();
  });
});

describe("a command that still runs as the captain purges task data", () => {
  // INF-18694: its answer opened a turn of the conversation that started next.
  it("answers no one, and the next conversation is handed its own message only", async () => {
    const f = withSlowStart();
    await f.agent.converse(ASKED);
    await f.leave();
    await f.finish();
    await f.agent.reset();
    const before = f.session.prompts.length;
    f.starts[0]?.answer();
    await tick();
    expect(f.session.prompts.slice(before)).toEqual([]);
    await f.agent.converse("what is the weather like?");
    await tick();
    const [handed, ...more] = f.session.prompts.slice(before);
    expect(handed).toContain("what is the weather like?");
    expect(handed).not.toContain("told to wait for");
    expect(more).toEqual([]);
    f.agent.dispose();
  });
});

describe("the captain's message a command still runs for", () => {
  it("is not taken for missed while it runs, and is judged by the turn that reads the answer", async () => {
    const f = withSlowStart();
    await f.agent.converse(ASKED);
    await f.leave();
    await f.finish();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(f.session.prompts.filter((each) => each.includes(ANSWER_MISSING_OPENING))).toEqual([]);
    expect(f.supervisor.cards.snapshot()).toEqual([]);

    f.starts[0]?.answer();
    await tick();
    await toolsOf(f.specs)
      .get("emit_card")
      ?.execute("c1", { id: "started", title: "Batch started", body: "<p>It started.</p>" });
    await f.finish();
    const [ask] = f.tasks.capture.listAsks();
    expect(ask?.delivery).toBe("covered");
    expect(ask?.deliveryFacts.entries).toContainEqual(
      expect.objectContaining({ outcome: "action", kind: "card" }),
    );
    f.agent.dispose();
  });

  it("keeps its late answer from counting for a later turn's message", async () => {
    const f = withSlowStart();
    await f.agent.converse(ASKED);
    await f.leave();
    await f.finish();
    await f.agent.converse("what is the weather like?");
    f.session.holdSteers();
    f.starts[0]?.answer();
    await vi.advanceTimersByTimeAsync(0);
    const later = f.tasks.capture.listAsks().find(({ text }) => text.includes("weather"));
    expect(later?.deliveryFacts.entries).toEqual([]);
    f.agent.dispose();
  });
});

describe("a turn its time limit cut while it waited on a command", () => {
  /** The captain's newest message, which a turn holding another source beside it must name. */
  const newestAsk = (f: ReturnType<typeof withSlowStart>) => f.tasks.capture.listAsks().at(-1)?.id;
  const cut = async (f: ReturnType<typeof withSlowStart>, repoId = "infinitary") => {
    const stop = new AbortController();
    const value = { repoId, control: "start-now" };
    const running = f.run({ ...START, value, ask_id: newestAsk(f) }, stop.signal);
    await vi.advanceTimersByTimeAsync(1_000);
    const waitedOn = f.specs[0]?.bounds?.watched?.waitingOn?.();
    f.session.emitTurnFailed(turnTimeoutErrorMessage(FIRSTMATE_TURN_TIMEOUT_MS, waitedOn));
    stop.abort();
    f.session.resolveNextPrompt();
    await running;
    await tick();
  };

  it("says which command it waited on, and not that the model ran out of time", async () => {
    const f = withSlowStart();
    await f.agent.converse(ASKED);
    await cut(f);
    expect(f.turns.at(-1)).toMatchObject({ reason: "time_limit" });
    const said = JSON.stringify(f.events);
    expect(said).toContain("did not answer in time");
    expect(said).not.toContain("the model ran out of time");
    await f.agent.converse("are you there?");
    await tick();
    expect(f.session.prompts.at(-1)).toContain("while it waited on your command");
    f.agent.dispose();
  });

  // The captain, on this change: "if the turn was cut short and first mate will
  // automatically get the answer later by itself, why do we even show the user a card?"
  it("shows no card, and is served again by itself", async () => {
    const f = withSlowStart();
    await f.agent.converse(ASKED);
    await cut(f);
    expect(f.supervisor.cards.get(FIRSTMATE_FAILURE_CARD_ID)).toBeUndefined();
    const served = f.session.prompts.length;
    await vi.advanceTimersByTimeAsync(inboxBackoffMs(1));
    f.agent.pokeInbox();
    await tick();
    expect(f.session.prompts.length).toBe(served + 1);
    expect(f.session.prompts.at(-1)).toContain(ASKED);
    f.agent.dispose();
  });

  it("never adds up to the refusal of turns", async () => {
    const f = withSlowStart();
    for (const project of ["infinitary", "website", "docs"]) {
      await f.agent.converse(`${ASKED} for ${project}`);
      await cut(f, project);
    }
    const served = f.session.prompts.length;
    await f.agent.converse("are you there?");
    await tick();
    expect(f.session.prompts.length).toBeGreaterThan(served);
    f.agent.dispose();
  });
});
