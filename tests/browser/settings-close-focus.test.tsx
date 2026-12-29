import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { command } from "./cardVisual";
import { seededHome, subscribed } from "./freshHome";
import { messageBox } from "./prompt";
import { answerStack, bodyDrawn, shownEntry, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * INF-3924 (docs/keyboard.md, "Where focus lands"): leaving Settings lands
 * by whether the person was typing before it opened. The main message is
 * drawn anew then, and it answered the last request to focus it a second
 * time, so a person on the shown card came back in the message box.
 */

const TITLE = "Survey the north basin";

const onMessage = () => document.activeElement === messageBox();
const onCard = () => shownEntry() !== null && document.activeElement === shownEntry();
const settingsOpen = () => document.querySelector("[data-settings-column]") !== null;

test("closing Settings gives focus back to the card or the main message, whichever had it", async () => {
  const home = subscribed(await seededHome({ title: TITLE }));
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  let refuseSend = () => {};
  bridge.answer(
    "inf:converse",
    () =>
      new Promise((_resolve, reject) => {
        refuseSend = () => reject(new Error("the core refused it"));
      }),
  );
  await openSize();
  await openWindow(bridge);
  await bodyDrawn(TITLE);
  await stageAtRest();

  const goToMessage = async () => {
    command(bridge, "focus.main-message");
    await expect.poll(onMessage, { message: "focus in the main message" }).toBe(true);
  };
  const goToCard = async () => {
    command(bridge, "regions.up");
    await expect.poll(onCard, { message: "focus on the shown card" }).toBe(true);
  };
  const openSettings = async () => {
    command(bridge, "settings.open");
    await expect.poll(settingsOpen).toBe(true);
    await expect.poll(() => document.activeElement?.getAttribute("aria-label")).toBe("Back");
  };
  // Focus is read once it has left the page itself and the stage has settled,
  // so a landing a later step would undo is not taken for the end.
  const closeSettings = async () => {
    await userEvent.keyboard("{Escape}");
    await expect.poll(settingsOpen).toBe(false);
    await bodyDrawn(TITLE);
    await stageAtRest();
    await expect.poll(() => onMessage() || onCard()).toBe(true);
  };

  // Section: on the card, after an earlier request for the main message.
  await goToMessage();
  await goToCard();
  await openSettings();
  await closeSettings();
  expect(onCard(), "back on the card").toBe(true);

  // Section: in the main message.
  await goToMessage();
  await openSettings();
  await closeSettings();
  expect(onMessage(), "back in the main message").toBe(true);

  // Section: from the card, a request that itself leaves Settings still lands.
  await goToCard();
  await openSettings();
  await goToMessage();
  expect(settingsOpen()).toBe(false);

  // Section: a message refused while Settings is open puts its words back
  // and asks for focus there; that request does not wait for Settings to close.
  await userEvent.keyboard("Start with the tide table{Enter}");
  await expect.poll(() => messageBox()?.value).toBe("");
  await goToCard();
  await openSettings();
  refuseSend();
  await closeSettings();
  expect(messageBox()?.value).toBe("Start with the tide table");
  expect(onCard(), "back on the card after the refused message").toBe(true);
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
