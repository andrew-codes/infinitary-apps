/**
 * Outside issue #1350, the first mate's side: on a custom connection whose
 * replies the app refuses by its own text and tool rules, the first mate
 * stops trying where no later try helps, and its card says which rule was
 * met (docs/inbox.md, "The first mate stuck on a refused model"). A
 * conversation that breaks a rule goes on once in a fresh one, as a full one
 * does (docs/firstmate-runaway-hardening.md).
 */
import { describe, expect, it, vi } from "vitest";
import { fakeClockEachTest, tick } from "../../../tests/helpers/firstmateHarness";
import { refusedInstall, SOL } from "../../../tests/helpers/firstmateRefusal";
import { CustomReplyRefusedError } from "../pi/customApiReplyRefused";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeClockEachTest();

type Install = ReturnType<typeof refusedInstall>;
const refuseBy =
  (...met: ConstructorParameters<typeof CustomReplyRefusedError>) =>
  (t: Install) => {
    const { message, rule, conversation } = new CustomReplyRefusedError(...met);
    return t.refuseReply(message, { rule, ...(conversation ? { conversation } : {}) });
  };

describe("the first mate on a custom connection whose replies the app refuses", () => {
  it("stops after the third reply refused by one rule, and its card names the rule, not the provider", async () => {
    const t = refusedInstall();
    await t.agent.converse("which tasks are open?");
    await tick();
    for (let tries = 1; tries <= 3; tries++) {
      if (tries > 1) await t.later();
      await refuseBy("tool-name-characters")(t);
    }
    await t.later();
    expect(t.prompts()).toHaveLength(3);
    expect(t.waitingWords()).toContain("which tasks are open?");
    expect(t.card()?.body).toContain(
      "Infinitary refused what GPT-6.1 Sol sent: the model called a tool by a name Infinitary does not accept",
    );
    expect(t.card()?.body).toContain("Your first mate stopped trying, and your messages are kept.");
    expect(t.card()?.body).not.toContain("refused your first mate");
    expect(t.card()?.actions.map((action) => action.id)).toEqual([
      "move-flagship",
      "retry-firstmate",
    ]);
  });

  it("offers one more try, never a wait for the model, when the account has no other", async () => {
    const t = refusedInstall({ available: [SOL] });
    await t.agent.converse("which tasks are open?");
    await tick();
    await refuseBy("tool-not-offered")(t);
    expect(t.card()?.actions.map((action) => action.id)).toEqual([
      "open-settings",
      "retry-firstmate",
    ]);
    expect(t.card()?.body).toContain(
      "No other model of this account can run your first mate now. Choose another model or account in Settings, or press Retry to ask this one once more.",
    );
  });

  it("answers the kept message in a fresh conversation when the old one cannot be sent", async () => {
    const t = refusedInstall();
    await t.agent.converse("which tasks are open?");
    await tick();
    await refuseBy("call-id-reused", true)(t);
    expect(t.sessions).toHaveLength(2);
    expect(t.last().prompts.join("\n")).toContain("which tasks are open?");
    // The model is told the true cause, not that its context was full.
    expect(t.last().prompts.join("\n")).toContain(
      "custom connection's rules refuse (call-id-reused)",
    );
    expect(t.last().prompts.join("\n")).not.toContain("context limit");
    expect(
      t.events.flatMap((event) => (event.type === "firstmate_note" ? [event.text] : [])),
    ).toContain(
      "Your first mate's conversation can no longer be sent, so it carries on in a new conversation.",
    );
    expect(t.card()).toBeUndefined();
    await t.answer("Two are open.");
    expect(t.rows()).toEqual([]);
  });

  /**
   * The rule over every order of four endings: the first mate stops after
   * three refusals in a row by one rule, or one no later try can pass, and
   * waits for the captain; a refused conversation goes on in one fresh one
   * until a turn there goes through; anything else is tried again.
   */
  const ENDS: Record<string, (t: Install) => Promise<void>> = {
    "a name over the limit": refuseBy("tool-name-long"),
    "a call with no id": refuseBy("call-id-empty"),
    "tools never offered": refuseBy("tool-not-offered"),
    "a refused conversation": refuseBy("call-id-reused", true),
    "an outage": (t) => t.fail("upstream 529 overloaded"),
  };

  it("tries again exactly until then, in every order of four endings", async () => {
    const LENGTH = 4;
    const names = Object.keys(ENDS);
    const wrong: string[] = [];
    /** Orders that stopped early: every longer one that starts so is the same run. */
    const over = new Set<string>();
    let checked = 0;
    for (let n = 0; n < names.length ** LENGTH; n++) {
      const order = Array.from(
        { length: LENGTH },
        (_, at) =>
          names[Math.floor(n / names.length ** (LENGTH - 1 - at)) % names.length] as string,
      );
      if (order.some((_, at) => over.has(order.slice(0, at + 1).join(" > ")))) continue;
      const t = refusedInstall();
      await t.agent.converse("which tasks are open?");
      await tick();
      let last = "";
      let inARow = 0;
      let renewed = false;
      for (const [at, name] of order.entries()) {
        const sessions = t.sessions.length;
        const before = t.prompts().length;
        await ENDS[name]?.(t);
        const renews = name === "a refused conversation" && !renewed;
        if (renews) renewed = true;
        inARow = name === "an outage" || renews ? 0 : name === last ? inARow + 1 : 1;
        last = renews ? "" : name;
        const stopped =
          inARow === 3 ||
          name === "tools never offered" ||
          (name === "a refused conversation" && !renews);
        await t.later();
        const tried = t.prompts().length - before;
        if (tried !== (stopped ? 0 : 1) || t.sessions.length - sessions !== (renews ? 1 : 0))
          wrong.push(`${order.join(" > ")}: ${name} was followed by ${tried} tries`);
        if (!t.waitingWords().includes("which tasks are open?") && stopped)
          wrong.push(`${order.join(" > ")}: the message was not kept`);
        if (stopped) {
          over.add(order.slice(0, at + 1).join(" > "));
          break;
        }
      }
      t.agent.dispose();
      checked++;
    }
    expect(wrong).toEqual([]);
    // Counted by hand from the rule above: every distinct run of up to four endings.
    expect(checked).toBe(289);
  }, 120_000);
});
