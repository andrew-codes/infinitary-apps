import { DECLINE_ACTION_ID, NOTE_DONE_ACTION_ID } from "@shared/cardLeave";
import { cardVersionOf } from "@shared/cardVersion";
import { describe, expect, it, vi } from "vitest";
import {
  decodeContext,
  fakeClockEachTest,
  setup,
  tick,
  toolsOf,
} from "../../../tests/helpers/firstmateHarness";
import { noSurfaceProof } from "../../../tests/helpers/liveValidation";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { asTheVoice } from "../askedFromTheCommand";
import { CardDrafts } from "../orchestrator/cardDrafts";
import { CARD_ACT_REFUSALS } from "../prompts/liveVoiceCall";
import { CardStore } from "../storage/cardStore";
import { readConversation } from "../storage/conversationRead";
import type { TaskDelivery } from "../storage/taskRecords";
import { seedTask } from "../tasks/seedTask";
import { homeVoiceCardHost } from "./homeCardActs";
import { voiceCardAct } from "./voiceCardActs";

/**
 * INF-15545, part voice-picks-buttons of INF-15533's approved plan: on a
 * desktop call the voice answers the card in front the way the captain's
 * hand would - picks, typed words, the reply field, a press of an ordinary
 * button, Got it, Done and Decline, and a reply in the thread - through the
 * core path `infinitary-axi card act` takes, marked as spoken on a call. A
 * button held for the captain's click only gets ready here: the call presses
 * it after the voice's read-back and the captain's yes (INF-15546,
 * voiceHeldPress.test.ts). Each test runs the real first mate, card service, drafts and
 * task record (tests/helpers/firstmateHarness.ts); the call's own part, what
 * the voice is offered and told, is in calls.test.ts.
 */

fakeClockEachTest();

const RELEASE_BODY = [
  "<p>The release is ready; pick the day it goes out.</p>",
  "<fieldset><legend>Release day</legend>",
  '<label><input type="radio" name="day" value="tue" required data-inf-recommended> Tuesday</label>',
  '<label><input type="radio" name="day" value="thu" required> Thursday</label>',
  '<label><input type="radio" name="day" value="other" data-inf-write-in> Something else</label>',
  "</fieldset>",
  '<label for="release-name">Release name</label><input id="release-name" name="release_name">',
].join("");

function voiceOn(harness: ReturnType<typeof setup>) {
  const drafts = new CardDrafts(harness.db, () => {});
  const host = homeVoiceCardHost({ supervisor: harness.supervisor, drafts, tasks: harness.tasks });
  return {
    drafts,
    act: (front: string | undefined, ...rest: [Parameters<typeof voiceCardAct>[2], object]) =>
      asTheVoice(() => voiceCardAct(host, front, rest[0], rest[1])),
    version: (cardId: string) => {
      const shown = harness.supervisor.cards.shown(cardId);
      return shown ? (cardVersionOf(shown) ?? "") : "";
    },
  };
}

describe("a call's voice answering the card in front", () => {
  it("picks, types and presses an ordinary button with the draft's answers, and the first mate hears it was spoken on a call", async () => {
    const harness = setup();
    const { supervisor, session, db } = harness;
    await harness.agent.converse("hello");
    session.emitTurnEnd("Hello.");
    session.resolveNextPrompt();
    await tick();
    const cardId = supervisor.addFirstmateCard({
      title: "Pick the release day",
      body: RELEASE_BODY,
      actions: [
        { id: "ship", label: "Ship it", default: true },
        { id: "hold", label: "Hold the release" },
      ],
    });
    const voice = voiceOn(harness);

    expect(
      voice.act(cardId, "card.type", { question: "day", words: "Friday after lunch" }),
    ).toEqual({ changed: 'wrote the words in the Something else row of "Release day"' });
    expect(voice.act(cardId, "card.type", { question: "release_name", words: "Blue" })).toEqual({
      changed: 'typed the words into "Release name"',
    });
    expect(voice.act(cardId, "card.type", { words: "Tell support first" })).toEqual({
      changed: "typed the words into the card's reply field",
    });
    // Every window reads the same draft, which is how the picks show on every Mac and phone.
    expect(voice.drafts.of(cardId)).toMatchObject({
      answers: [
        { name: "day", values: [], changed: true, written: "Friday after lunch" },
        { name: "release_name", values: ["Blue"], changed: true },
      ],
      words: "Tell support first",
    });

    const before = harness.tasks.capture.latestAskId();
    const prompted = session.prompts.length;
    expect(
      voice.act(cardId, "card.press", { button: "ship", version: voice.version(cardId) }),
    ).toEqual({ pressed: "Ship it" });
    // The card is answered before any first mate turn runs.
    expect(new CardStore(db).resolutionOf(cardId)).toMatchObject({ through: "voice" });
    expect(session.prompts).toHaveLength(prompted);
    await tick();
    // A press is a card choice, not a message: it opens no ask of its own.
    expect(harness.tasks.capture.latestAskId()).toBe(before);

    const choice = new CardStore(db).resolutionOf(cardId);
    expect(choice).toMatchObject({ action: "ship", through: "voice" });
    // The conversation's line for the choice draws the voice mark.
    expect(
      readConversation(db).rounds.find(
        (round) => round.kind === "choice" && round.card.id === cardId,
      ),
    ).toMatchObject({ label: "Ship it", spoken: true });
    const served = session.prompts.at(-1) as string;
    expect(served).toContain(
      `Choice on card "Pick the release day" (${cardId}), spoken on a call.`,
    );
    expect(served).toContain("Friday after lunch");
    expect(served).toContain("Blue");
    expect(served).toContain("Tell support first");
    const resolutions = decodeContext(served).captain_resolutions as string[];
    expect(resolutions).toContainEqual(
      expect.stringContaining(
        `- card ${cardId} (decision) "Pick the release day" no task: chose "Ship it", spoken on a call,`,
      ),
    );
  });

  it("picks one option of a radio, and refuses an option, a question or a second option the card does not offer", () => {
    const harness = setup();
    const cardId = harness.supervisor.addFirstmateCard({
      title: "Pick the release day",
      body: RELEASE_BODY,
      actions: [{ id: "ship", label: "Ship it", default: true }],
    });
    const voice = voiceOn(harness);
    expect(voice.act(cardId, "card.pick", { question: "day", value: "thu" })).toEqual({
      changed: 'picked "Thursday" for "Release day"',
    });
    expect(voice.drafts.of(cardId).answers).toEqual([
      { name: "day", values: ["thu"], labels: ["Thursday"], changed: true },
    ]);
    expect(voice.act(cardId, "card.pick", { question: "day", value: "fri" })).toEqual({
      refused: CARD_ACT_REFUSALS.noOption("day", "fri"),
    });
    expect(voice.act(cardId, "card.pick", { question: "day", value: "tue|thu" })).toEqual({
      refused: CARD_ACT_REFUSALS.oneOption("day"),
    });
    expect(voice.act(cardId, "card.pick", { question: "speed", value: "fast" })).toEqual({
      refused: CARD_ACT_REFUSALS.noQuestion("speed"),
    });
    expect(voice.drafts.of(cardId).answers).toEqual([
      { name: "day", values: ["thu"], labels: ["Thursday"], changed: true },
    ]);
  });

  it("presses only at the version it read, and a button held for the captain's click only gets ready without the call's confirm", () => {
    const harness = setup();
    const { supervisor, tasks } = harness;
    for (const [id, title] of [
      ["footer", "Fix the footer overlap"],
      ["step", "Turn on two-factor sign-in for the release account"],
      ["check", "Run the export check"],
    ] as const)
      seedTask(tasks, { id, title, status: "idle" });
    // Buttons held by their own fields, and a yes the crewmate marked with allows.
    const footer = supervisor.addFirstmateCard({
      taskId: "footer",
      title: "Merge the footer fix?",
      body: "<p>The footer no longer overlaps the last card.</p>",
      actions: [
        { id: "merge", label: "Merge", effect: { kind: "merge", after: "close" } },
        { id: "careful", label: "Review carefully", care: "reviewed" },
        { id: "allow", label: "Allow for this task" },
        {
          id: "later",
          label: "Ask me tomorrow",
          until: { kind: "date", at: Date.UTC(2027, 0, 4, 17) },
        },
        { id: "wait", label: "Not now", default: true },
      ],
    });
    tasks.delivery.offerAllowance("footer", footer, {
      offer: supervisor.cards.shown(footer)?.offerId as string,
      action: "allow",
      covers: "Write to the project's issues",
    });
    // A step only the captain can do: its Decline drops the step.
    const step = supervisor.addFirstmateCard({
      taskId: "step",
      title: "Turn on two-factor sign-in",
      body: "<p>Turn on two-factor sign-in for the release account, then say it is done.</p>",
      actions: [{ id: "later-step", label: "Not yet", default: true }],
    });
    tasks.delivery.recordPermissionRecords("step", {
      captainAction: {
        requirements: [],
        generation: 1,
        state: "ready",
        cardId: step,
        presentedGeneration: 1,
        activatedAt: 1000,
      },
    });
    // A live validation question waits on the whole card: every button answers it.
    const check = supervisor.addFirstmateCard({
      taskId: "check",
      title: "Run the export check?",
      body: "<p>The export check reads the test account's data once.</p>",
      actions: [
        { id: "approve-check", label: "Approve the check", default: true },
        { id: "keep-held", label: "Keep it held" },
      ],
    });
    seedDelivery(tasks, "check", {
      liveValidation: {
        ...noSurfaceProof("head"),
        permissions: [
          {
            request: { kind: "check", id: "export-check", head: "head" },
            state: "requested",
            at: 1000,
            decision: {
              card: check,
              offer: supervisor.cards.shown(check)?.offerId as string,
              action: "approve-check",
            },
          },
        ],
      } as unknown as TaskDelivery["liveValidation"],
    });
    const voice = voiceOn(harness);
    const version = voice.version(footer);
    expect(voice.act(footer, "card.press", { button: "wait", version: `${version}-old` })).toEqual({
      refused: CARD_ACT_REFUSALS.changed,
    });
    expect(voice.act(footer, "card.press", { button: "ship", version })).toEqual({
      refused: CARD_ACT_REFUSALS.noButton("ship"),
    });
    const held: [string, string, string][] = [
      [footer, "merge", "Merge"],
      [footer, "careful", "Review carefully"],
      [footer, "allow", "Allow for this task"],
      [footer, "later", "Ask me tomorrow"],
      [step, DECLINE_ACTION_ID, "Decline"],
      [check, "approve-check", "Approve the check"],
      [check, "keep-held", "Keep it held"],
    ];
    for (const [cardId, button, label] of held)
      expect(
        voice.act(cardId, "card.press", { button, version: voice.version(cardId) }),
        `${cardId} ${button}`,
      ).toEqual({ armed: { button, label } });
    const store = new CardStore(harness.db);
    for (const cardId of [footer, step, check]) {
      expect(supervisor.cards.shown(cardId)).toBeDefined();
      expect(store.resolutionOf(cardId)).toBeUndefined();
    }
    expect(tasks.get("step")?.status).not.toBe("dropped");
  });

  it("waits on the recommended button while a required question has no answer, counts one the body opens answered, and sends a skippable question's Default", async () => {
    const harness = setup();
    await harness.agent.converse("hello");
    harness.session.emitTurnEnd("Hello.");
    harness.session.resolveNextPrompt();
    await tick();
    const cardId = harness.supervisor.addFirstmateCard({
      title: "Pick the release day",
      body: [
        RELEASE_BODY,
        "<fieldset><legend>Channel</legend>",
        '<label><input type="radio" name="channel" value="stable" data-inf-recommended> Stable</label>',
        '<label><input type="radio" name="channel" value="alpha"> Alpha</label>',
        "</fieldset>",
        // Required, and answered as the body opens: the window counts it answered and sends it.
        '<p><label>Version <input name="version" value="2.4" required></label></p>',
      ].join(""),
      actions: [
        { id: "ship", label: "Ship it", default: true },
        { id: "hold", label: "Hold the release" },
      ],
    });
    const voice = voiceOn(harness);
    expect(
      voice.act(cardId, "card.press", { button: "ship", version: voice.version(cardId) }),
    ).toEqual({ refused: CARD_ACT_REFUSALS.unanswered("Release day") });
    expect(new CardStore(harness.db).resolutionOf(cardId)).toBeUndefined();
    voice.act(cardId, "card.pick", { question: "day", value: "thu" });
    expect(
      voice.act(cardId, "card.press", { button: "ship", version: voice.version(cardId) }),
    ).toEqual({ pressed: "Ship it" });
    expect(new CardStore(harness.db).resolutionOf(cardId)?.answers).toEqual(
      expect.arrayContaining([
        { name: "day", values: ["thu"], labels: ["Thursday"], changed: true },
        { name: "channel", values: ["stable"], labels: ["Stable"], changed: false, skipped: true },
        { name: "version", values: ["2.4"], changed: false },
      ]),
    );
  });

  it("declines a decision with the app's Decline, marked as the voice's", () => {
    const harness = setup();
    const cardId = harness.supervisor.addFirstmateCard({
      title: "Pick the release day",
      body: RELEASE_BODY,
      actions: [
        { id: "ship", label: "Ship it", default: true },
        { id: "hold", label: "Hold the release" },
      ],
    });
    const voice = voiceOn(harness);
    expect(
      voice.act(cardId, "card.press", {
        button: DECLINE_ACTION_ID,
        version: voice.version(cardId),
      }),
    ).toEqual({ pressed: "Decline" });
    expect(new CardStore(harness.db).resolutionOf(cardId)).toMatchObject({
      action: DECLINE_ACTION_ID,
      through: "voice",
    });
  });

  it("replies in the card's thread, marked as the voice's, and the card stays up; with no card in front it replies nowhere", () => {
    const harness = setup();
    const cardId = harness.supervisor.addFirstmateCard({
      title: "Pick the release day",
      body: RELEASE_BODY,
      actions: [{ id: "ship", label: "Ship it", default: true }],
    });
    const voice = voiceOn(harness);
    expect(voice.act(cardId, "card.reply", { words: "Can it wait for the docs?" })).toEqual({
      replied: true,
    });
    const line = harness.supervisor.cards
      .thread(cardId)
      .messages.find((message) => message.text === "Can it wait for the docs?");
    expect(line).toMatchObject({ who: "captain", through: "voice" });
    expect(harness.supervisor.cards.shown(cardId)).toBeDefined();

    // With no card in front, nothing goes into any thread.
    expect(voice.act(undefined, "card.reply", { words: "Ship it Friday" })).toEqual({
      refused: CARD_ACT_REFUSALS.noCard,
    });
    expect(
      harness.supervisor.cards
        .thread(cardId)
        .messages.some((message) => message.text === "Ship it Friday"),
    ).toBe(false);
  });

  // The captain's ask after a call where they said to move "just the two
  // fixes on the line itself" and the voice pressed "Move only this
  // morning's ten": words no button matches go to whoever owns the card, the
  // first mate or a crewmate, who acts on them as written, and nothing is chosen.
  it("sends words no button matches to the card's owner, the first mate or a crewmate, and chooses nothing", async () => {
    const words = "Just move the two fixes to the line itself.";
    const move = {
      title: "Move 25 tasks waiting in the line to your MacBook",
      body: "<p>Ten started this morning, two of them fixes to the line itself, and fifteen have waited longest.</p>",
      actions: [
        { id: "move-all", label: "Move all 25", default: true },
        { id: "move-ten", label: "Move only this morning's ten" },
        { id: "keep", label: "Keep them here", declines: true as const },
      ],
    };
    const harness = setup({});
    const { supervisor, session, db, crewSpecs, crewSessions } = harness;
    await harness.agent.converse("hello");
    session.emitTurnEnd("Hello.");
    session.resolveNextPrompt();
    await tick();
    const voice = voiceOn(harness);

    const own = supervisor.addFirstmateCard(move);
    expect(voice.act(own, "card.reply", { words })).toEqual({ replied: true });
    await vi.waitFor(() => expect(session.prompts.at(-1)).toContain(words));
    expect(session.prompts.at(-1)).toContain(own);
    expect(new CardStore(db).resolutionOf(own)).toBeUndefined();
    expect(supervisor.cards.shown(own)).toBeDefined();

    await supervisor.intake.commission({
      title: "Move waiting tasks to the MacBook",
      intent: {
        goal: "Move the tasks the captain names to the MacBook",
        userWords: "what other queued work can we bring over to the MacBook?",
      },
    });
    await vi.waitFor(() => expect(crewSpecs).toHaveLength(1));
    const crewCard = await crewSpecs[0]?.callbacks?.onCard?.(move);
    if (typeof crewCard !== "string") throw new Error("the crewmate's card is not up");
    expect(voice.act(crewCard, "card.reply", { words })).toEqual({ replied: true });
    await vi.waitFor(() =>
      expect(
        crewSessions
          .flatMap((crew) => [...crew.prompts, ...crew.steers])
          .some((message) => message.text.includes(words)),
      ).toBe(true),
    );
    expect(new CardStore(db).resolutionOf(crewCard)).toBeUndefined();
    expect(supervisor.cards.shown(crewCard)).toBeDefined();
  });

  it("presses Got it on a note and Done on a saved answer, which closes its answer task", async () => {
    const { supervisor, crewSpecs, tasks, db, ...rest } = setup({});
    const harness = { supervisor, crewSpecs, tasks, db, ...rest };
    const { taskId } = await supervisor.intake.commission({
      title: "Check the issue 12 reply against the guide",
      intent: {
        goal: "Say whether the issue 12 reply follows the reply guide",
        userWords: "does the issue 12 reply follow our guide?",
        constraints: [{ kind: "read-only" }],
      },
      shape: { kind: "research" },
    });
    await vi.waitFor(() => expect(crewSpecs).toHaveLength(1));
    const onCard = crewSpecs[0]?.callbacks?.onCard;
    await onCard?.({
      title: "The reply opens with the summary",
      body: "<p>The summary line is first, as the guide asks.</p>",
      actions: [],
    });
    await onCard?.({
      title: "The issue 12 reply lacks the thanks line",
      body: "<p>The guide asks every reply to thank the reporter; this one does not.</p>",
      actions: [],
      answering: true,
    });
    await toolsOf(crewSpecs).get("report")?.execute("r1", {
      text: "The answer is on its card.",
      summary: "The reply lacks the thanks line.",
    });
    const [note, answer] = [
      "The reply opens with the summary",
      "The issue 12 reply lacks the thanks line",
    ].map((title) => supervisor.cards.openCardsFor(taskId).find((card) => card.title === title));
    if (!note || !answer) throw new Error("the crewmate's notes are not up");
    const voice = voiceOn(harness);

    expect(
      voice.act(note.id, "card.press", {
        button: NOTE_DONE_ACTION_ID,
        version: voice.version(note.id),
      }),
    ).toEqual({ pressed: "Got it" });
    expect(
      voice.act(answer.id, "card.press", { button: "Done", version: voice.version(answer.id) }),
    ).toEqual({ pressed: "Done" });
    const store = new CardStore(db);
    expect(store.resolutionOf(note.id)).toMatchObject({ through: "voice" });
    expect(store.resolutionOf(answer.id)).toMatchObject({ through: "voice" });
    await vi.waitFor(() =>
      expect(tasks.get(taskId)).toMatchObject({ status: "done", closedReason: "answered" }),
    );
  });
});
