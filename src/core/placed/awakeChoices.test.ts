import type { AwakeReading, AwakeRule } from "@shared/awake";
import type { DecisionAnswer, DecisionQuestion } from "@shared/decisions";
import { describe, expect, it } from "vitest";
import { type AwakeChoiceInput, askAwake, readAwakeAnswer } from "./awakeChoice";
import { AWAKE_QUARTER_MS, AwakeChoices, followWorkingComputers } from "./awakeChoices";
import { AwakeHold, type AwakePort } from "./stayAwake";

/**
 * INF-14680 (from INF-14670's approved plan): standing directions decide
 * whether a computer stays awake while it works, read when work starts and
 * again each local quarter hour only while the answer depends on the time;
 * none, unsure or a failure keeps the default of staying awake plugged in.
 */
const NIGHTS = "Let my MacBook sleep after 10 PM, even when the crew is still working.";
const MERGES = "Always squash pull requests when merging.";

const input = (directions: readonly string[]): AwakeChoiceInput => ({
  computer: { name: "Kun's MacBook Pro", here: true },
  power: "plugged",
  localTime: "Wednesday, December 16, 2026 at 10:20 PM (America/Los_Angeles)",
  directions,
});
const answered = (value: string): DecisionAnswer => ({
  value,
  outcome: "answered",
  source: "xai/grok-4.6",
  version: "aw1-000000000000",
});

describe("reading the awake answer", () => {
  it("follows a direction that lets it sleep plugged in, names it, and asks again each quarter when timed", () => {
    expect(
      readAwakeAnswer(input([MERGES, NIGHTS]), {
        plugged: answered("sleep"),
        battery: answered("usual"),
        clock: answered("yes"),
        which: answered("db"),
      }),
    ).toEqual({
      rule: { plugged: "sleep", battery: "usual", direction: NIGHTS },
      timed: true,
      source: "xai/grok-4.6",
    });
  });

  it("asks again at the next quarter for a direction whose hours have not come yet", () => {
    const answer = readAwakeAnswer(
      {
        ...input([NIGHTS]),
        localTime: "Wednesday, December 16, 2026 at 2:10 PM (America/Los_Angeles)",
      },
      {
        plugged: answered("usual"),
        battery: answered("usual"),
        clock: answered("yes"),
        which: answered("none"),
      },
    );
    expect(answer).toEqual({
      rule: { plugged: "usual", battery: "usual" },
      timed: true,
      source: "xai/grok-4.6",
    });
  });

  it("keeps the default for unsure, a failure or a word the question never offered", () => {
    const answer = readAwakeAnswer(input([NIGHTS]), {
      plugged: answered("unsure"),
      battery: { value: "unsure", outcome: "failed", reason: "timeout", version: "aw1-0" },
      clock: answered("no"),
      which: answered("da"),
    });
    expect(answer.rule).toEqual({ plugged: "usual", battery: "usual" });
    expect(answer.timed).toBe(false);
    expect(
      readAwakeAnswer(input([NIGHTS]), { plugged: answered("always"), battery: answered("keep") })
        .rule,
    ).toEqual({ plugged: "usual", battery: "keep" });
  });

  it("asks no model when there are no directions or the person turned the use off", async () => {
    let asked = 0;
    const models = {
      decide: async () => {
        asked += 1;
        return {};
      },
      allowsUse: () => false,
    };
    const signal = new AbortController().signal;
    expect((await askAwake(models, input([NIGHTS]), signal)).rule).toEqual({
      plugged: "usual",
      battery: "usual",
    });
    expect(
      (await askAwake({ ...models, allowsUse: () => true }, input([]), signal)).rule.plugged,
    ).toBe("usual");
    expect(asked).toBe(0);
  });
});

class Port implements AwakePort {
  holds = 0;
  can = () => true;
  start = () => {
    this.holds += 1;
    return true;
  };
  stop = () => {
    this.holds -= 1;
  };
  power = () => "plugged" as const;
  onPower = () => () => {};
}

function harness(answers: Record<string, string>, use = { on: true }, hears = { on: true }) {
  const clock = { now: Date.parse("2026-12-17T06:05:00Z") };
  const timers: { at: number; run: () => void }[] = [];
  const asked: { name: string; facts: Record<string, string> }[] = [];
  const told: { computerId: string; rule: AwakeRule }[] = [];
  const port = new Port();
  const here = new AwakeHold(port);
  let changed = 0;
  const choices = new AwakeChoices({
    models: {
      decide: async (_caller, state, questions: Record<string, DecisionQuestion>) => {
        asked.push({ name: String(state.facts?.computer), facts: state.facts as never });
        return Object.fromEntries(
          Object.keys(questions).map((id) => [id, answered(answers[id] ?? "unsure")]),
        );
      },
      allowsUse: () => use.on,
    },
    directions: () => [NIGHTS],
    here,
    nameOf: (id) => (id === null ? "Kun's MacBook Pro" : "Kun's Mac mini"),
    tell: async (computerId, rule): Promise<AwakeReading | undefined> => {
      told.push({ computerId, rule });
      return hears.on ? { power: "battery", can: true } : undefined;
    },
    now: () => clock.now,
    localTime: () => "10:05 PM",
    later: (ms, run) => {
      const timer = { at: clock.now + ms, run };
      timers.push(timer);
      return () => timers.splice(timers.indexOf(timer), 1);
    },
    changed: () => {
      changed += 1;
    },
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const tick = async () => {
    const next = timers.shift();
    if (!next) throw new Error("no timer");
    clock.now = next.at;
    next.run();
    await settle();
  };
  return { choices, port, asked, told, timers, settle, tick, changes: () => changed, clock };
}

describe("asking for each working computer", () => {
  it("lets this computer sleep when a timed direction says so, asking again only at the next quarter", async () => {
    const run = harness({ plugged: "sleep", battery: "usual", clock: "yes", which: "da" });
    run.choices.setWorking(null, true);
    // Work holds at once on the default; the answer lets it go.
    expect(run.port.holds).toBe(1);
    await run.settle();
    expect(run.port.holds).toBe(0);
    expect(run.choices.line(null)).toEqual({
      keeps: false,
      power: "plugged",
      can: true,
      direction: NIGHTS,
    });
    expect(run.asked).toHaveLength(1);
    expect(run.timers.map((t) => t.at)).toEqual([Date.parse("2026-12-17T06:15:00Z")]);
    await run.tick();
    expect(run.asked).toHaveLength(2);
    run.choices.setWorking(null, false);
    await run.tick();
    expect(run.timers).toHaveLength(0);
  });

  it("keeps an answer that does not depend on the time until the directions change", async () => {
    const run = harness({ plugged: "keep", battery: "keep", clock: "no", which: "da" });
    run.choices.setWorking(null, true);
    await run.settle();
    await run.tick();
    await run.tick();
    expect(run.asked).toHaveLength(1);
    expect(run.port.holds).toBe(1);
    run.clock.now += 3 * AWAKE_QUARTER_MS;
    run.choices.setWorking(null, false);
    run.choices.setWorking(null, true);
    await run.settle();
    expect(run.asked).toHaveLength(1);
  });

  // Review finding unnamed-decision-kept: unrelated directions were once read
  // as "let it sleep" with no direction named, which must not last.
  it("asks again at the next quarter hour when an answer decides but names no direction", async () => {
    const answers = { plugged: "sleep", battery: "usual", clock: "no", which: "none" };
    const run = harness(answers);
    run.choices.setWorking(null, true);
    await run.settle();
    expect(run.port.holds).toBe(0);
    answers.plugged = "usual";
    await run.tick();
    expect(run.asked).toHaveLength(2);
    expect(run.port.holds).toBe(1);
    // Nothing decided and nothing timed: this one is kept.
    await run.tick();
    expect(run.asked).toHaveLength(2);
  });

  // Review finding awake-use-off-kept: docs/decision-models.md says that with
  // the use off nothing is asked and a computer stays awake plugged in only.
  it("drops a kept answer when the person turns the use off, and asks again once it is back on", async () => {
    const use = { on: true };
    const run = harness({ plugged: "sleep", battery: "usual", clock: "no", which: "da" }, use);
    run.choices.setWorking(null, true);
    await run.settle();
    expect(run.port.holds).toBe(0);
    run.choices.setWorking(null, false);
    use.on = false;
    run.choices.setWorking(null, true);
    await run.settle();
    expect(run.port.holds).toBe(1);
    expect(run.choices.line(null)).toEqual({ keeps: true, power: "plugged", can: true });
    run.choices.setWorking(null, false);
    use.on = true;
    run.choices.setWorking(null, true);
    await run.settle();
    expect(run.asked).toHaveLength(2);
    expect(run.port.holds).toBe(0);
  });

  it("tells a computer that runs work its rule and shows the power it read back", async () => {
    const run = harness({ plugged: "usual", battery: "keep", clock: "no", which: "da" });
    const mini = "875ece86-3e09-4c54-a108-15fafad9b31b";
    expect(run.choices.line(mini)).toBeUndefined();
    run.choices.setWorking(mini, true);
    await run.settle();
    expect(run.told).toEqual([
      { computerId: mini, rule: { plugged: "usual", battery: "keep", direction: NIGHTS } },
    ]);
    expect(run.asked[0]?.name).toContain("Kun's Mac mini");
    expect(run.choices.line(mini)).toEqual({
      keeps: true,
      power: "battery",
      can: true,
      direction: NIGHTS,
    });
    expect(run.changes()).toBe(1);
    expect(run.port.holds).toBe(0);
  });

  // INF-17219: the devices list no longer reads this line again on the next
  // task write, so a line that moved is told even when the computer is silent.
  it("tells a line a new answer moved when that computer gives no reading back", async () => {
    const hears = { on: true };
    const answers = { plugged: "usual", battery: "keep", clock: "yes", which: "da" };
    const run = harness(answers, { on: true }, hears);
    const mini = "875ece86-3e09-4c54-a108-15fafad9b31b";
    run.choices.setWorking(mini, true);
    await run.settle();
    expect(run.choices.line(mini)).toMatchObject({ keeps: true, power: "battery" });
    expect(run.changes()).toBe(1);
    answers.battery = "sleep";
    hears.on = false;
    await run.tick();
    expect(run.choices.line(mini)).toMatchObject({ keeps: false, power: "battery" });
    expect(run.changes()).toBe(2);
  });

  it("lets this computer's hold go when the home stops", async () => {
    const run = harness({});
    run.choices.setWorking(null, true);
    await run.settle();
    expect(run.port.holds).toBe(1);
    run.choices.dispose();
    expect(run.port.holds).toBe(0);
  });
});

describe("following where crewmates work", () => {
  it("names each computer whose work started or ended, once", () => {
    let working: (string | null)[] = [];
    let listener = () => {};
    const said: string[] = [];
    const { stop } = followWorkingComputers(
      {
        devices: () => working,
        onChange: (heard) => {
          listener = heard;
          return () => {};
        },
      },
      (id, on) => said.push(`${id ?? "here"} ${on}`),
    );
    working = [null, "mini", null];
    listener();
    listener();
    working = ["mini"];
    listener();
    working = [];
    listener();
    expect(said).toEqual(["here true", "mini true", "here false", "mini false"]);
    stop();
  });
});
