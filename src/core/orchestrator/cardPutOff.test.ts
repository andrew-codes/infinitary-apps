import type { Card } from "@shared/cards";
import { ENDED_CLOSE_LABEL } from "@shared/endedCard";
import { FIRST_CREWMATE_NOTE } from "@shared/firstCrewmateNote";
import { describe, expect, it, vi } from "vitest";
import { setup } from "../../../tests/helpers/cardServiceHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { CardNotifier } from "../notifications";
import type { TaskDelivery } from "../storage/taskRecords";
import { seedTask } from "../tasks/seedTask";
import type { CardService } from "./cardService";

/**
 * A card the captain's reply asks to see later is put off until then (#1318:
 * the captain replied under a crewmate's decision asking for it to come back
 * in a couple of hours, and the card stayed in Waiting on you; INF-13176's
 * plan, part put-off-by-reply). The fixture is INF-13116's lab: a real task
 * record, card store and message ending with one clock, a crewmate's
 * decision offering Run it and Not now, and the captain's see-it-later words
 * typed in its thread.
 */

const HOUR = 60 * 60 * 1000;
const START = Date.parse("2026-12-20T14:30:00Z");
const CAPTAIN_LINE = "bring this back in a couple of hours";
const ANSWER = "I put it off; it comes back in two hours.";
const MERGE = {
  id: "merge",
  label: "Merge",
  default: true,
  effect: { kind: "merge", after: "close" },
} as const;

function fixture(
  options: {
    actions?: Parameters<CardService["emitCrewmateCard"]>[1]["actions"];
    seen?: boolean;
    delivery?: Partial<TaskDelivery>;
    /** The host's own card carrying the task, as its sign-in card does. */
    hostCard?: boolean;
  } = {},
) {
  const clock = { t: START };
  const f = setup(undefined, () => clock.t);
  const later = () => {
    clock.t += 1_000;
  };
  const cards: CardService = f.make();
  seedTask(f.tasks, {
    id: "check",
    title: "Run the Windows check",
    status: "running",
  });
  seedTask(f.tasks, { id: "other", title: "Another task", status: "running" });
  later();
  const id = cards.emitCrewmateCard(
    "check",
    {
      title: "Run the Windows check on your runner?",
      body: "<p>The check runs on your Windows runner.</p>",
      actions: options.actions ?? [
        { id: "run", label: "Run it", default: true },
        { id: "not-now", label: "Not now", declines: true },
      ],
      asking: true,
      continues: true,
    },
    "Run the Windows check",
    "model",
  );
  if (options.delivery) seedDelivery(f.tasks, "check", options.delivery);
  if (options.hostCard) cards.put({ ...(cards.get(id) as Card), author: "host" }, { revise: true });
  cards.closeOut({ kind: "crewmate", taskId: "check" }, "idle");
  later();
  const card = cards.get(id) as Card;
  const shown = cards.snapshot().find((entry) => entry.id === id);
  if (options.seen !== false && shown?.lifecycleId && shown.currentUpdateId) {
    cards.seenUpdate(id, shown.lifecycleId, shown.currentUpdateId);
  }
  later();
  const asked = cards.addMessage(id, "captain", CAPTAIN_LINE).id;
  later();
  const pushed = () => {
    cards.flushBroadcast();
    return f.pushes.at(-1) ?? [];
  };
  const drawn = () => pushed().find((entry) => entry.id === id);
  const inTwoHours = () => ({ kind: "date" as const, at: clock.t + 2 * HOUR });
  /** Waiting on you: the card is up with its choices, not ended and not put off. */
  const waiting = () => {
    const up = drawn();
    return up !== undefined && up.ended === undefined && up.actions.length > 0;
  };
  const keyOf = (task: string) => f.tasks.get(task)?.key as string;
  return { ...f, cards, card, asked, drawn, clock, inTwoHours, waiting, keyOf };
}

describe("a card the captain's reply asks to see later", () => {
  it("leaves Waiting on you, stays ended with the put-off line, keeps its task open and comes back with its own choices", () => {
    const f = fixture();
    expect(f.waiting()).toBe(true);
    const shownChoices = f.drawn()?.actions.map((action) => action.label);
    expect(shownChoices).toEqual(expect.arrayContaining(["Run it", "Not now"]));
    const until = f.inTwoHours();
    const receipt = f.cards.replyFromCrewmate("check", {
      cardId: f.card.id,
      text: ANSWER,
      answersMessage: f.asked,
      putsOff: until,
    });
    expect(receipt).toContain("puts the card off");
    expect(f.drawn()).toMatchObject({
      actions: [],
      noteDone: { label: ENDED_CLOSE_LABEL },
      ended: { by: "crewmate" },
    });
    // 14:30 UTC plus the fixture's three seconds and two hours, a time of
    // day each view words itself.
    expect(f.drawn()?.ended?.said).toEqual({
      m: "cardEndedPutOffTimeLine",
      a: { time: { time: until.at } },
    });
    expect(f.tasks.get("check")?.status).toBe("active");
    expect(f.waiting()).toBe(false);
    expect(f.cards.putOffs.kept(f.card.id)).toMatchObject({
      action: "put-off-by-reply",
      until,
      task: "check",
    });
    expect(f.cardStore.past(f.card.id)?.ending).toMatchObject({
      how: "chose",
      actionId: "put-off-by-reply",
    });
    expect(f.cards.thread(f.card.id).messages.map((m) => [m.who, m.text])).toEqual([
      ["captain", CAPTAIN_LINE],
      ["crewmate", ANSWER],
    ]);

    // Its moment: the same card comes back with the choices it was shown with.
    expect(f.cards.putOffs.raiseCard(f.card.id)).toBe(true);
    expect(f.drawn()?.actions.map((action) => action.label)).toEqual(shownChoices);
    expect(f.drawn()?.ended).toBeUndefined();
    expect(f.waiting()).toBe(true);
  });

  it("leaves the stack with no ended card when the captain had not seen it", () => {
    const f = fixture({ seen: false });
    f.cards.replyFromCrewmate("check", {
      cardId: f.card.id,
      text: ANSWER,
      answersMessage: f.asked,
      putsOff: f.inTwoHours(),
    });
    expect(f.drawn()).toBeUndefined();
    expect(f.cards.putOffs.kept(f.card.id)).toBeDefined();
  });

  it("words what brings it back: another task's close, an event or the captain's word", () => {
    const close = fixture();
    close.cards.replyFromCrewmate("check", {
      cardId: close.card.id,
      text: ANSWER,
      answersMessage: close.asked,
      putsOff: { kind: "close", task: close.keyOf("other") },
    });
    expect(close.drawn()?.ended?.line).toBe(
      `Put off until ${close.keyOf("other")} closes by your reply. It comes back then.`,
    );
    expect(close.cards.putOffs.kept(close.card.id)?.until).toEqual({
      kind: "close",
      task: "other",
    });
    const word = fixture();
    word.cards.replyFromCrewmate("check", {
      cardId: word.card.id,
      text: ANSWER,
      answersMessage: word.asked,
      putsOff: { kind: "word" },
    });
    expect(word.drawn()?.ended?.line).toBe(
      "Put off until your word, by your reply. Your first mate brings it back when you ask.",
    );
  });

  it("refuses the mark and writes nothing where only the captain's click or another author may move the card", () => {
    const standing = {
      mergeAuthorization: {
        id: "approval-1",
        generation: 1,
        issuer: "captain",
        at: START,
        card: { id: "merge-card", offerId: "offer-1", actionId: "merge" },
        target: {
          repoId: "r1",
          host: "github.com",
          owner: "example",
          name: "meter",
          branch: "inf/windows-check",
          delivery: "direct-pr",
          method: "squash",
        },
        approvedHead: "a1b2c3d",
        proceedWithOpen: false,
        status: "standing",
      },
    } as unknown as Partial<TaskDelivery>;
    // Each case names the refusal it must reach, so none passes on an earlier one.
    const tries = [
      {
        name: "interim line",
        f: fixture(),
        taskId: "check",
        extra: { interim: true },
        words: "never an interim line",
      },
      {
        name: "settles beside it",
        f: fixture(),
        taskId: "check",
        extra: { settles: "later" },
        words: "three endings",
      },
      {
        name: "signs off beside it",
        f: fixture(),
        taskId: "check",
        extra: { signsOff: true },
        words: "three endings",
      },
      {
        name: "another task's card",
        f: fixture(),
        taskId: "other",
        extra: {},
        words: "only on your own card",
      },
      {
        name: "no answers_message",
        f: fixture(),
        taskId: "check",
        extra: { noAnswer: true },
        words: "puts_off needs answers_message",
      },
      {
        name: "a stale message",
        f: fixture(),
        taskId: "check",
        extra: { stale: true },
        words: "answers only the captain's message this card waits on",
      },
      {
        name: "a merge the app is merging",
        f: fixture({ actions: [MERGE], delivery: standing }),
        taskId: "check",
        extra: {},
        words: "the app is merging this change",
      },
      {
        name: "a time passed",
        f: fixture(),
        taskId: "check",
        extra: { past: true },
        words: "has already passed",
      },
      {
        name: "its own task's close",
        f: fixture(),
        taskId: "check",
        extra: { own: true },
        words: "is this card's own task",
      },
      {
        name: "a task that names nothing",
        f: fixture(),
        taskId: "check",
        extra: { none: true },
        words: "names no task",
      },
      {
        name: "a task already closed",
        f: fixture(),
        taskId: "check",
        extra: { closed: true },
        words: "has already closed",
      },
      {
        name: "an event nothing tells",
        f: fixture(),
        taskId: "check",
        extra: { untold: true },
        words: "event cannot be waited for",
      },
      {
        name: "the host's own card",
        f: fixture({ hostCard: true }),
        taskId: "check",
        extra: {},
        words: "the app's own step",
      },
    ];
    for (const { name, f, taskId, extra, words } of tries) {
      if ("closed" in extra)
        f.tasks.close("other", { status: "done", reason: "answered", actor: "host" });
      const before = f.drawn()?.actions.map((action) => action.id);
      const putsOff =
        "past" in extra
          ? { kind: "date" as const, at: f.clock.t - HOUR }
          : "own" in extra
            ? { kind: "close" as const, task: f.keyOf("check") }
            : "none" in extra
              ? { kind: "close" as const, task: "NOPE-99" }
              : "closed" in extra
                ? { kind: "close" as const, task: f.keyOf("other") }
                : "untold" in extra
                  ? { kind: "event" as const, integration: "github", event: "nothing-tells-this" }
                  : f.inTwoHours();
      const receipt = f.cards.replyFromCrewmate(taskId, {
        cardId: f.card.id,
        text: ANSWER,
        ...("noAnswer" in extra
          ? {}
          : { answersMessage: "stale" in extra ? f.asked - 1 : f.asked }),
        putsOff,
        ...("interim" in extra ? { interim: true } : {}),
        ...("settles" in extra ? { settles: extra.settles } : {}),
        ...("signsOff" in extra ? { signsOff: true } : {}),
      });
      expect(receipt, name).toMatch(/^Nothing was written: /);
      expect(receipt, name).toContain(words);
      expect(
        f.cards.thread(f.card.id).messages.map((m) => m.who),
        name,
      ).toEqual(["captain"]);
      expect(
        f.drawn()?.actions.map((action) => action.id),
        name,
      ).toEqual(before);
      expect(f.drawn()?.ended, name).toBeUndefined();
      expect(f.cards.putOffs.kept(f.card.id), name).toBeUndefined();
      expect(f.waiting(), name).toBe(true);
    }
  });

  // A closed task has no one left to answer the card when it comes back.
  it("refuses the mark on a card of a task already closed", () => {
    const f = fixture();
    f.tasks.close("check", { status: "done", reason: "answered", actor: "host" });
    const receipt = f.cards.replyFromCrewmate("check", {
      cardId: f.card.id,
      text: ANSWER,
      answersMessage: f.asked,
      putsOff: f.inTwoHours(),
    });
    expect(receipt).toBe(
      "Nothing was written: puts_off goes only on a card of a task that is still open.",
    );
    expect(f.cards.putOffs.kept(f.card.id)).toBeUndefined();
  });

  it("still comes back at its moment after the captain closes the ended card", () => {
    const f = fixture();
    f.cards.replyFromCrewmate("check", {
      cardId: f.card.id,
      text: ANSWER,
      answersMessage: f.asked,
      putsOff: f.inTwoHours(),
    });
    expect(f.drawn()?.noteDone?.label).toBe(ENDED_CLOSE_LABEL);
    // Close on an ended card (`CrewSupervisor.close`).
    expect(f.cards.ended.close(f.card.id)).toBe(true);
    expect(f.drawn()).toBeUndefined();
    expect(f.cards.putOffs.kept(f.card.id)).toBeDefined();
    expect(f.cards.putOffs.raiseCard(f.card.id)).toBe(true);
    expect(f.waiting()).toBe(true);
  });

  it("refuses emit_card under the card's id while it is put off", () => {
    const f = fixture();
    f.cards.replyFromCrewmate("check", {
      cardId: f.card.id,
      text: ANSWER,
      answersMessage: f.asked,
      putsOff: f.inTwoHours(),
    });
    const suffix = f.card.id.slice("card-check-".length);
    expect(() =>
      f.cards.emitCrewmateCard(
        "check",
        {
          id: suffix,
          title: "Run the Windows check on your runner?",
          body: "<p>Asking again now.</p>",
          actions: [{ id: "run", label: "Run it", default: true }],
          asking: true,
        },
        "Run the Windows check",
        "model",
      ),
    ).toThrow(/is put off, and it comes back by itself at its moment/);
    expect(f.cards.putOffs.kept(f.card.id)).toBeDefined();
  });

  it("puts the first mate's own decision off the same way, from its emit_card reply", () => {
    const f = fixture();
    const id = f.cards.addFirstmateCard({
      title: "Which project should the report live in?",
      body: "<p>Harbor or Lighthouse.</p>",
      actions: [
        { id: "harbor", label: "Harbor", default: true },
        { id: "lighthouse", label: "Lighthouse" },
      ],
      asking: true,
    });
    const asked = f.cards.addMessage(id, "captain", "ask me tomorrow morning").id;
    const until = { kind: "date" as const, at: f.clock.t + 18 * HOUR };
    const put = f.cards.threads.putOffFromFirstmate({
      cardId: id,
      text: "I will bring it back tomorrow morning.",
      answersMessage: asked,
      putsOff: until,
    });
    expect(put.text).toContain("puts the card off");
    expect(f.cards.get(id)).toBeUndefined();
    expect(f.cards.putOffs.kept(id)).toMatchObject({ action: "put-off-by-reply", until });
    // The first mate may not put off a crewmate's card it does not author.
    const refused = f.cards.threads.putOffFromFirstmate({
      cardId: f.card.id,
      text: "Later.",
      answersMessage: f.asked,
      putsOff: f.inTwoHours(),
    });
    expect(refused.text).toMatch(/^Nothing was written: puts_off goes only on your own card/);
  });

  // #656's plan quiets only the arrival of Infinitary's own notes: one the
  // person asked to see again later is their request, so its return notifies.
  it("#656 notifies when Infinitary's own note comes back at the moment the captain asked for", () => {
    const f = fixture();
    const show = vi.fn();
    const notifier = new CardNotifier({ enabled: () => true, focused: () => false, show });
    const observe = () => {
      f.cards.flushBroadcast();
      notifier.observe(f.pushes.at(-1) ?? []);
    };
    observe();
    const id = f.cards.addRecordedFirstmateNote(FIRST_CREWMATE_NOTE, () => {});
    observe();
    const asked = f.cards.addMessage(id, "captain", "show me this tomorrow").id;
    observe();
    f.cards.threads.putOffFromFirstmate({
      cardId: id,
      text: "I will bring it back tomorrow.",
      answersMessage: asked,
      putsOff: { kind: "date", at: f.clock.t + 24 * HOUR },
    });
    observe();
    expect(f.cards.putOffs.kept(id)).toBeDefined();
    expect(show).not.toHaveBeenCalled();
    f.clock.t += 24 * HOUR;
    expect(f.cards.putOffs.raiseCard(id)).toBe(true);
    observe();
    expect(show.mock.calls.map(([notice]) => [notice.cardId, notice.kind])).toEqual([[id, "card"]]);
  });
});
