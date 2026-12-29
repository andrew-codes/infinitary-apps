import type { DraftListing } from "@shared/listingShare";
import type { ForgeWriteAsk } from "@shared/writeAsk";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  syncCardId,
  tick,
} from "../../../tests/helpers/crewHarness";
import { CardChoiceUnavailableError } from "./cardActions";
import type { WriteAskSent } from "./githubGateway";

/**
 * The click on a share's card (the approved registry plan, part
 * share-from-app: "only the captain's click publishes", "the share card shows
 * the Contributor License Agreement with one tick").
 */
fakeCrewTimersEachTest();

const LISTING: DraftListing = {
  id: "tokyo-clock",
  kind: "panel",
  name: "Tokyo clock",
  description: "The time in Tokyo.",
  author: "octocat",
  repository: "https://github.com/octocat/tokyo-clock",
  repositoryId: 1001,
  license: "MIT",
  versions: [{ version: "1.0.0", commit: "a".repeat(40), listedOn: "2026-12-20" }],
  withdrawn: { reason: "author" },
};

const ASK: ForgeWriteAsk = {
  id: "ask-share",
  kind: "github",
  host: "github.com",
  place: "GitHub",
  via: "account",
  method: "POST",
  path: "/repos/infinitary-labs/infinitary-apps/pulls",
  share: {
    change: "withdraw",
    login: "octocat",
    dir: "/staged",
    registry: "infinitary-labs/infinitary-apps",
    listing: LISTING,
    before: "b".repeat(40),
    agreement: { version: 1, text: "Version 1\n" },
  },
  at: 1,
};

const SENT: WriteAskSent = {
  ok: true,
  ask: ASK,
  call: "take-back tokyo-clock 1.0.0",
  place: "GitHub",
  outcome: { kind: "answered", status: 201, requestId: null },
};

/** The window's own words on which draft of the card a press was made on. */
const pressOn = (offerId: string | undefined) => ({ id: "press-0001", offerId });
const TICKED = {
  answers: [{ name: "inf-share-agreement", values: ["accept"], changed: true }],
};

async function shown() {
  const send = vi.fn(async () => SENT);
  const crewmate = fakeCrewmate();
  const h = setup(crewmate, { sendWriteAsk: send });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Take Tokyo clock back",
    intent: intentOf("take the listing back"),
  });
  await tick();
  h.tasks.delivery.keepWriteAsk(taskId, ASK);
  const cardId = syncCardId(
    await h.specs[0]?.onCard?.({
      id: "share-review",
      title: "Take Tokyo clock back?",
      body: "<p>Nobody new can add it after this.</p>",
      actions: [
        { id: "", label: "", effect: { kind: "request_write", ask: ASK.id }, default: true },
        { id: "not-now", label: "Not now" },
      ],
    }),
  );
  h.specs[0]?.onReport?.("Intent: the card waits for the captain.");
  crewmate.finishPrompt();
  await tick();
  const card = h.supervisor.cards.get(cardId ?? "");
  if (!card) throw new Error("the card is not up");
  return { h, taskId, card, send, crewmate };
}

describe("the click on a share's card", () => {
  it("names the button itself and asks for the agreement with one required tick", async () => {
    const { card } = await shown();
    expect(card.actions.map((action) => action.label)).toEqual(["Not now", "Take it back"]);
    expect(card.body).toContain(
      'type="checkbox" name="inf-share-agreement" value="accept" required',
    );
  });

  it("sends nothing without the tick, keeps the card up, and sends once with it", async () => {
    const { h, taskId, card, send } = await shown();
    const button = card.actions.find((action) => action.effect)?.id ?? "";
    const press = pressOn(card.offerId);
    expect(() => h.supervisor.cardActions.act(card.id, button, "chrome", undefined, press)).toThrow(
      CardChoiceUnavailableError,
    );
    expect(send).not.toHaveBeenCalled();
    expect(h.supervisor.cards.get(card.id)).toBeDefined();
    h.supervisor.cardActions.act(card.id, button, "chrome", TICKED, press);
    await tick();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(taskId, ASK.id);
  });

  it("sends nothing for a press on an older draft than the card now shows", async () => {
    const { h, taskId, card, send } = await shown();
    const button = card.actions.find((action) => action.effect)?.id ?? "";
    const later = { ...ASK, id: "ask-share-later", at: 2 };
    h.tasks.delivery.keepWriteAsk(taskId, later);
    await h.specs[0]?.onCard?.({
      id: "share-review",
      title: "Take Tokyo clock back?",
      body: "<p>Reworded after your note.</p>",
      actions: [
        { id: "", label: "", effect: { kind: "request_write", ask: later.id }, default: true },
        { id: "not-now", label: "Not now" },
      ],
    });
    await tick();
    const now = h.supervisor.cards.get(card.id);
    expect(now?.actions.find((action) => action.effect)?.id).toBe(button);
    for (const press of [undefined, pressOn(undefined), pressOn(card.offerId)])
      expect(() => h.supervisor.cardActions.act(card.id, button, "chrome", TICKED, press)).toThrow(
        CardChoiceUnavailableError,
      );
    expect(send).not.toHaveBeenCalled();
    h.supervisor.cardActions.act(card.id, button, "chrome", TICKED, pressOn(now?.offerId));
    await tick();
    expect(send).toHaveBeenCalledWith(taskId, later.id);
  });

  it("lets Not now through without the tick", async () => {
    const { h, card, send } = await shown();
    h.supervisor.cardActions.act(card.id, "not-now");
    await tick();
    expect(send).not.toHaveBeenCalled();
  });
});

describe("a share the app quit in the middle of", () => {
  it("tells its crewmate once to finish it, under the click already made", async () => {
    const { h, taskId, crewmate } = await shown();
    h.tasks.delivery.takeWriteAsk(taskId, ASK.id);
    const { writeAsks } = h.supervisor.cardActions;
    writeAsks.tellCutShares(taskId);
    writeAsks.tellCutShares(taskId);
    await tick();
    const told = JSON.stringify([crewmate.promptCalls, crewmate.steer.mock.calls]);
    expect(told.split("Run infinitary-share-axi finish")).toHaveLength(2);
    expect(told).toContain("needs no new click");
  });
});
