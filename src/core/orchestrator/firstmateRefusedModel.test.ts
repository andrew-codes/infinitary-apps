/**
 * An account that refuses the first mate's model (outside report: one Codex
 * account whose plan does not serve the model the app picked, retried
 * without end). The captain's picks: "Ask first: one press, and the model
 * never changes unseen" and, for the retry, the crew's third identical
 * refusal (docs/inbox.md, "Stuck at its provider").
 */
import { describe, expect, it, vi } from "vitest";
import { setupWithFlagship } from "../../../tests/helpers/firstmateFlagship";
import {
  fakeClockEachTest,
  type HarnessDatabase,
  tick,
} from "../../../tests/helpers/firstmateHarness";
import {
  LUNA,
  notServed,
  refusedInstall,
  SOL,
  TERRA,
} from "../../../tests/helpers/firstmateRefusal";
import { FIRSTMATE_RECIPIENT, STUCK_REFUSAL_LIMIT } from "../storage/inboxStore";
import { FIRSTMATE_FAILURE_CARD_ID } from "./hostCards";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeClockEachTest();

describe("the first mate on a model its account refuses", () => {
  it("stops after the third identical refusal whatever wakes come, keeps the message and offers another model", async () => {
    const t = refusedInstall();
    await t.agent.converse("which tasks are open?");
    await tick();
    await t.refuse();
    expect(t.card()?.actions.map((action) => action.id)).toEqual(["retry-firstmate"]);
    await t.later();
    await t.refuse();
    // A wake of its own turn, between two tries of the captain's message.
    await t.wake("check the build");
    await t.refuse();
    expect(t.prompts()).toHaveLength(3);

    for (let round = 0; round < 3; round += 1) {
      await t.wake(`check the build ${round}`);
      await t.later();
    }
    expect(t.prompts()).toHaveLength(3);
    expect(t.waitingWords()).toContain("which tasks are open?");
    expect(t.settings.getFirstmateModel()).toEqual(SOL);

    const card = t.card();
    expect(card?.title).toBe("Your first mate hit a problem");
    expect(card?.body).toContain("Codex refused your first mate on GPT-6.1 Sol");
    expect(card?.body).toContain("Your messages are kept");
    expect(card?.body).toContain("is not supported when using Codex with a ChatGPT account.");
    expect(card?.actions.map((action) => [action.label, action.default, action.effect])).toEqual([
      [
        "Move to GPT-6.1 Terra",
        true,
        { kind: "host", op: "move-flagship", arg: "openai-codex/gpt-6.1-terra" },
      ],
      ["Retry", undefined, { kind: "host", op: "retry-firstmate" }],
    ]);
  });

  it("answers the kept message on the other model once the captain presses Move", async () => {
    const t = refusedInstall();
    await t.stuckOn("which tasks are open?");
    expect(t.settings.getFirstmateModel()).toEqual(SOL);

    t.press("move-flagship");
    await tick();

    expect(t.settings.getFirstmateModel()).toEqual(TERRA);
    expect(t.last().modelRef()).toEqual(TERRA);
    expect(t.last().prompts).toHaveLength(1);
    expect(t.last().prompts[0]).toContain("which tasks are open?");
    expect(t.card()).toBeUndefined();
    await t.answer("Two tasks are open.");
    expect(t.rows()).toEqual([]);
  });

  it("never offers a model the account refused, and points to Settings when none is left", async () => {
    const t = refusedInstall({ available: [SOL, TERRA, LUNA] });
    await t.stuckOn("which tasks are open?");
    t.press("move-flagship");
    await tick();
    await t.refuseUntilStuck(TERRA);
    expect(t.card()?.actions[0]?.label).toBe("Move to GPT-6.1 Luna");

    t.press("move-flagship");
    await tick();
    await t.refuseUntilStuck(LUNA);
    expect(t.card()?.body).toContain("No other model of this account can run your first mate now.");
    expect(t.card()?.actions.map((action) => [action.label, action.effect])).toEqual([
      ["Open settings", { kind: "open", target: "subscriptions" }],
      ["Retry", { kind: "host", op: "retry-firstmate" }],
    ]);
  });

  it("moves at the end of a try that runs while Move is pressed, and never asks the refused model again", async () => {
    const t = refusedInstall();
    await t.stuckOn("which tasks are open?");
    await t.agent.converse("are you there?");
    await tick();
    expect(t.prompts()).toHaveLength(4);

    t.press("move-flagship");
    await tick();
    expect(t.last().modelRef()).toEqual(SOL);
    await t.refuse();

    expect(t.last().modelRef()).toEqual(TERRA);
    expect(t.prompts()).toHaveLength(5);
    expect(t.last().prompts[0]).toContain("which tasks are open?");
    expect(t.last().prompts[0]).toContain("are you there?");
    await t.answer("Two tasks are open.");
    expect(t.card()).toBeUndefined();
    expect(t.rows()).toEqual([]);
  });

  it("still offers a model that declined one conversation, since its account runs it", async () => {
    const t = refusedInstall();
    await t.agent.converse("which tasks are open?");
    await tick();
    await t.refuseConversation();
    for (const _again of [2, 3]) {
      await t.later();
      await t.refuseConversation();
    }
    expect(t.card()?.actions[0]?.label).toBe("Move to GPT-6.1 Terra");
    t.press("move-flagship");
    await tick();
    await t.refuseUntilStuck(TERRA);
    expect(t.card()?.actions[0]?.label).toBe("Move to GPT-6.1 Sol");
  });

  it("gives Retry and a new message one try each, and stops again at the same refusal", async () => {
    const t = refusedInstall();
    await t.stuckOn("which tasks are open?");

    t.press("retry-firstmate");
    await tick();
    expect(t.prompts()).toHaveLength(4);
    expect(t.prompts().at(-1)).toContain("which tasks are open?");
    await t.refuse();
    await t.later();
    expect(t.prompts()).toHaveLength(4);

    await t.agent.converse("are you there?");
    await tick();
    expect(t.prompts()).toHaveLength(5);
    expect(t.prompts().at(-1)).toContain("which tasks are open?");
    expect(t.prompts().at(-1)).toContain("are you there?");
    await t.refuse();
    await t.later();
    expect(t.prompts()).toHaveLength(5);
    expect(t.card()?.actions[0]?.label).toBe("Move to GPT-6.1 Terra");
  });

  it("keeps the count and the stop across a restart", async () => {
    const before = refusedInstall();
    await before.agent.converse("which tasks are open?");
    await tick();
    await before.refuse();
    await before.later();
    await before.refuse();
    before.agent.dispose();

    const again = refusedInstall({ db: before.db });
    await again.later();
    expect(again.prompts()).toHaveLength(1);
    await again.refuse();
    again.agent.dispose();

    const after = refusedInstall({ db: before.db });
    await after.wake("check the build");
    await after.later();
    expect(after.prompts()).toEqual([]);
    expect(after.supervisor.cards.snapshot().map((card) => card.id)).toContain(
      FIRSTMATE_FAILURE_CARD_ID,
    );
  });

  it("keeps retrying an outage, and counts only refusals in the same words", async () => {
    const t = refusedInstall();
    await t.agent.converse("which tasks are open?");
    await tick();
    const failures = [
      notServed(SOL),
      notServed(SOL),
      "upstream 529 overloaded",
      notServed(SOL),
      '400 {"detail":"Bad Request"}',
      notServed(SOL),
      "upstream 529 overloaded",
      "upstream 529 overloaded",
      "upstream 529 overloaded",
      "upstream 529 overloaded",
    ];
    for (const [at, words] of failures.entries()) {
      expect(t.prompts()).toHaveLength(at + 1);
      await t.fail(words);
      expect(t.card()?.actions.map((action) => action.id)).toEqual(["retry-firstmate"]);
      await t.later();
    }
    expect(t.prompts()).toHaveLength(failures.length + 1);
  });

  it("goes on with a count of its own on a model the captain picks in Settings", async () => {
    const t = refusedInstall({ available: [SOL, TERRA, LUNA] });
    await t.stuckOn("which tasks are open?");
    await t.agent.applyModelSetting(LUNA);
    await tick();
    expect(t.last().modelRef()).toEqual(LUNA);
    expect(t.last().prompts[0]).toContain("which tasks are open?");
    expect(t.card()).toBeUndefined();
    await t.refuse();
    expect(t.card()?.actions.map((action) => action.id)).toEqual(["retry-firstmate"]);
  });

  const codex = (id: string) => ({
    id,
    providerId: "openai-codex",
    label: id,
    enabled: true,
    connected: true,
  });

  /** Stuck on SOL on the first of two Codex accounts, the other with more allowance left. */
  async function stuckOnPersonal(options: { restarted: boolean }) {
    const accounts = [codex("acct_personal"), codex("acct_work")];
    const install = (db?: HarnessDatabase) => {
      const t = setupWithFlagship({
        accounts,
        availableModels: [SOL, TERRA],
        seatsNameTheirModel: true,
        ...(db ? { db } : {}),
      });
      t.setHeadroom("acct_personal", 20);
      t.setHeadroom("acct_work", 95);
      return t;
    };
    const t = install();
    t.settings.setFirstmateBinding(SOL, "acct_personal");
    await t.agent.converse("which tasks are open?");
    await tick();
    for (let refusal = 1; refusal <= STUCK_REFUSAL_LIMIT; refusal += 1) {
      if (refusal > 1) {
        vi.setSystemTime(Date.now() + 20 * 60_000);
        t.agent.pokeInbox();
        await tick();
      }
      t.sessions[0]?.emitTurnFailed(notServed(SOL));
      t.sessions[0]?.resolveNextPrompt();
      await tick();
    }
    expect(t.sessions[0]?.prompts).toHaveLength(STUCK_REFUSAL_LIMIT);
    let now = t;
    if (options.restarted) {
      t.agent.dispose();
      now = install(t.db);
    }
    expect(now.inbox.stuck(FIRSTMATE_RECIPIENT)).toBeDefined();
    const before = now.sessions.length;
    return {
      ...now,
      failureCard: () => now.supervisor.cards.get(FIRSTMATE_FAILURE_CARD_ID),
      /** What the sessions opened since were asked. */
      askedSince: () => now.sessions.slice(before).flatMap((session) => session.prompts),
    };
  }

  it("moves to another model on the same account after a restart, though another has more left", async () => {
    const t = await stuckOnPersonal({ restarted: true });
    t.supervisor.cardActions.act(FIRSTMATE_FAILURE_CARD_ID, "move-flagship");
    await tick();
    expect(t.settings.getFirstmateModel()).toEqual(TERRA);
    expect(t.agent.boundAccount()).toBe("acct_personal");
    expect(t.askedSince().join()).toContain("which tasks are open?");
  });

  it.each([{ restarted: false }, { restarted: true }])(
    "answers the kept message at once on another account chosen in Settings, %o",
    async ({ restarted }) => {
      const t = await stuckOnPersonal({ restarted });
      t.settings.setFirstmateAccount("acct_work");
      await t.agent.applyAccountSetting("acct_personal");
      await tick();
      expect(t.failureCard()).toBeUndefined();
      expect(t.agent.boundAccount()).toBe("acct_work");
      expect(t.askedSince().join()).toContain("which tasks are open?");
    },
  );

  it("stays stopped after a restart when Settings names the same account again", async () => {
    const t = await stuckOnPersonal({ restarted: true });
    t.settings.setFirstmateAccount("acct_personal");
    await t.agent.applyAccountSetting("acct_personal");
    await tick();
    expect(t.failureCard()).toBeDefined();
    expect(t.askedSince()).toEqual([]);
  });

  it("answers the kept message at once on a model chosen in Settings after a restart", async () => {
    const t = await stuckOnPersonal({ restarted: true });
    await t.agent.applyModelSetting(TERRA);
    await tick();
    expect(t.failureCard()).toBeUndefined();
    expect(t.askedSince().join()).toContain("which tasks are open?");
  });

  it("moves to another model on the same account, never on another one of its provider", async () => {
    const t = setupWithFlagship({
      accounts: [codex("acct_personal"), codex("acct_work")],
      availableModels: [SOL, TERRA],
    });
    t.settings.setFirstmateBinding(SOL, "acct_personal");
    t.setHeadroom("acct_personal", 20);
    t.setHeadroom("acct_work", 95);
    await t.agent.converse("which tasks are open?");
    await tick();
    t.sessions[0]?.emitTurnEnd("Two.");
    t.sessions[0]?.resolveNextPrompt();
    await tick();

    t.supervisor.hostOps.runHostOp({
      kind: "host",
      op: "move-flagship",
      arg: "openai-codex/gpt-6.1-terra",
    });
    await tick();
    expect(t.settings.getFirstmateModel()).toEqual(TERRA);
    expect(t.settings.getFirstmateAccount()).toBe("acct_personal");
  });
});
