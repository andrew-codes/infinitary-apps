import { describe, expect, it, vi } from "vitest";
import { finish } from "../../../tests/helpers/firstmateDeliveryHarness";
import {
  drained,
  fakeClockEachTest,
  setup,
  toolsOf,
} from "../../../tests/helpers/firstmateHarness";
import { FIRSTMATE_SIGN_OFF_BODY_REFUSAL } from "../pi/cardTool";
import { seedTask } from "../tasks/seedTask";
import { requiredActionCard } from "./requiredActionCard";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeClockEachTest();

const HOUR = 60 * 60 * 1000;

/**
 * The first mate puts its own decision off through its emit_card reply alone
 * when the captain's words under it ask to see it later (#1318; INF-13176's
 * plan, part put-off-by-reply, item 1: "the first mate's emit_card reply
 * alone take puts_off").
 */
describe("the first mate puts its own card off on the captain's see-it-later words", () => {
  type Fixture = ReturnType<typeof setup>;
  const decision = {
    title: "Which project should the report live in?",
    body: "<p>Harbor or Lighthouse.</p>",
    asking: true,
    actions: [
      { id: "harbor", label: "Harbor", default: true },
      { id: "lighthouse", label: "Lighthouse" },
    ],
  };
  const replyUnderDecision = async (f: Fixture) => {
    await f.agent.converse("where should the report live?");
    const shown = await toolsOf(f.specs).get("emit_card")?.execute("c0", decision);
    const cardId = shown?.content[0]?.text?.match(/\((card-fm-[^)]+)\)/)?.[1] ?? "";
    await finish(f, "Shown on a card.");
    vi.advanceTimersByTime(60_000);
    f.supervisor.cardActions.replyToCard(cardId, "ask me tomorrow morning");
    await drained(f.session, 2);
    const asked = f.supervisor.cards.thread(cardId).messages.at(-1)?.id ?? 0;
    return { cardId, asked };
  };

  it("is told how, and its emit_card reply alone with puts_off keeps the put-off", async () => {
    const f = setup({ silent: true });
    const { cardId, asked } = await replyUnderDecision(f);
    expect(f.session.prompts.at(-1)).toContain(
      "when their words ask to see this card later, however put, pass puts_off with that reply naming the moment",
    );
    const at = new Date(Date.now() + 18 * HOUR).toISOString();
    const put = await toolsOf(f.specs)
      .get("emit_card")
      ?.execute("c1", {
        id: cardId,
        reply: "I will bring it back tomorrow morning.",
        answers_message: asked,
        puts_off: { kind: "date", at },
      });
    expect(put?.content[0]?.text).toContain("puts the card off");
    expect(f.supervisor.cards.get(cardId)).toBeUndefined();
    expect(f.supervisor.cards.putOffs.kept(cardId)).toMatchObject({
      action: "put-off-by-reply",
      until: { kind: "date", at: Date.parse(at) },
    });
  });

  it("refuses puts_off beside a body, showing and keeping nothing", async () => {
    const f = setup({ silent: true });
    const { cardId, asked } = await replyUnderDecision(f);
    await expect(
      toolsOf(f.specs)
        .get("emit_card")
        ?.execute("c1", {
          ...decision,
          id: cardId,
          reply: "Later.",
          answers_message: asked,
          puts_off: { kind: "word" },
        }),
    ).rejects.toThrow(FIRSTMATE_SIGN_OFF_BODY_REFUSAL);
    expect(f.supervisor.cards.get(cardId)).toBeDefined();
    expect(f.supervisor.cards.putOffs.kept(cardId)).toBeUndefined();
  });

  // A required action keeps its own Not now (the plan's refusals list).
  it("is not told the mark on a required action's card, and the mark is refused there", async () => {
    const f = setup({ silent: true });
    seedTask(f.tasks, { id: "retire", title: "Retire the job host", status: "completed" });
    f.tasks.delivery.declareRequiredActions(
      "retire",
      {
        cardId: "card-retire-1",
        offerId: "offer-1",
        actions: [
          {
            id: "remove-job-host",
            target: "the shell PC",
            title: "Remove the job host from the shell PC",
            consequence: "Until then the old job host keeps taking fleet checks on that PC.",
            instructions: ["Run the job host remover as an administrator."],
            criterion: "The PC no longer lists the job host service.",
            prerequisites: [],
            completion: { kind: "manual", label: "I removed it" },
          },
        ],
      },
      true,
    );
    const row = f.tasks.listOpen().find((task) => task.delivery?.captainAction);
    const action = row && f.tasks.delivery.presentCaptainAction(row.id);
    if (!row || !action) throw new Error("no required action");
    f.supervisor.cards.put(requiredActionCard(row.id, action, Date.now()));
    f.supervisor.cardActions.replyToCard(action.cardId, "remind me tomorrow");
    await drained(f.session, 1);
    expect(f.session.prompts.at(-1)).toContain("remind me tomorrow");
    expect(f.session.prompts.at(-1)).not.toContain("puts_off");
    const asked = f.supervisor.cards.thread(action.cardId).messages.at(-1)?.id ?? 0;
    const refused = await toolsOf(f.specs)
      .get("emit_card")
      ?.execute("c1", {
        id: action.cardId,
        reply: "I will bring it back tomorrow.",
        answers_message: asked,
        puts_off: { kind: "word" },
      });
    expect(refused?.content[0]?.text).toMatch(/^Nothing was written: /);
    expect(f.supervisor.cards.get(action.cardId)).toBeDefined();
    expect(f.supervisor.cards.putOffs.kept(action.cardId)).toBeUndefined();
  });
});
