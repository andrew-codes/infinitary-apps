import { CREWMATE_WORDS } from "@shared/crewTranscript";
import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { CREWMATE_FILES_TASK as TASK_ID } from "../fixtures/crewmateTabFiles";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * A crewmate's replies on the Crewmate tab read as formatted words, not Markdown marks
 * (issue #652: "`**text**` renders as bold ... and the asterisks are hidden", in a bulleted
 * reply whose labels read `**What I tried:**`; issue #243, which it duplicates: bold, inline
 * code, lists and headings, anything else left as text). The words it is still writing read
 * the same way, with the working caret at their end, and Find in this card still finds words
 * that run out of a bold label.
 */

const BRIEF = "Goal: the Theme toggle shows the saved theme.";
const SAID = [
  "I looked into why the toggle missed the dark theme.",
  "",
  "- **What I tried:** reading the theme from `usePreferences()` on first draw.",
  "- **What I found:** the row drew before the saved theme arrived.",
  "- **What I changed:** the row now waits for the theme.",
].join("\n");
const LIVE = ["### Next", "", "- **Pictures:** both themes", "- **Then:** the pull **request"];

const said = () => document.querySelector<HTMLElement>('[data-crew-line="said"] .fm-crew-said');
const live = () => document.querySelector<HTMLElement>("[data-crew-live]");
const texts = (root: HTMLElement | null, selector: string) =>
  [...(root?.querySelectorAll(selector) ?? [])].map((node) => node.textContent);

test("a crewmate's reply and the words it is still writing read as bold, code, lists and a heading, and Find reads across them", async () => {
  const bridge = fakeBridge(subscribed(await seededHome()));
  const at = Date.UTC(2026, 11, 10, 17, 2);
  bridge.answer("inf:tasks:crewmate", () => ({
    taskId: TASK_ID,
    earlier: 0,
    revision: "1",
    lines: [
      { kind: "brief", id: "u0", at: at - 60_000, text: BRIEF },
      { kind: "said", id: "u1", at, text: SAID },
    ],
  }));
  let streamed = "";
  bridge.answer("inf:tasks:crewmate:live", () => ({
    taskId: TASK_ID,
    text: streamed,
    since: streamed ? at + 60_000 : null,
  }));
  await openSize();
  await openWindow(bridge);
  const { useShellStore } = await import("../../src/renderer/src/app/store");
  useShellStore.getState().openCrewmateView(TASK_ID);
  await expect.element(page.getByRole("textbox", { name: CREWMATE_WORDS.field })).toBeVisible();
  await stageAtRest();
  await expect.poll(said).not.toBeNull();

  // The reply: its labels bold and its code in code, with none of their marks left.
  const reply = said();
  expect(texts(reply, "strong")).toEqual(["What I tried:", "What I found:", "What I changed:"]);
  expect(texts(reply, "code")).toEqual(["usePreferences()"]);
  expect(texts(reply, "ul > li")).toEqual([
    "What I tried: reading the theme from usePreferences() on first draw.",
    "What I found: the row drew before the saved theme arrived.",
    "What I changed: the row now waits for the theme.",
  ]);
  expect(texts(reply, ":scope > p")).toEqual([
    "I looked into why the toggle missed the dark theme.",
  ]);
  expect(reply?.textContent).not.toMatch(/[*`]/);

  // Words still streaming read the same way; a pair not closed yet stays as typed,
  // and the caret sits at the end of the last words, inside the last item.
  for (const word of LIVE.join("\n").split(/(?<= )/)) {
    streamed += word;
    bridge.push("inf:event", { type: "assistant_delta", taskId: TASK_ID, text: word });
  }
  const lastItem = () => live()?.querySelector("li:last-child > p");
  await expect.poll(() => lastItem()?.textContent).toBe("Then: the pull **request");
  const writing = live();
  expect(texts(writing, "[data-said-heading]")).toEqual(["Next"]);
  expect(texts(writing, "strong")).toEqual(["Pictures:", "Then:"]);
  expect(texts(writing, "li")).toEqual(["Pictures: both themes", "Then: the pull **request"]);
  expect(lastItem()?.lastElementChild?.className).toBe("fm-crew-caret");

  // Find in this card counts words that start in a bold label and run on past it.
  const find = await import("../../src/renderer/src/cards/cardFind");
  find.openCardFind(false);
  find.setCardFindWords("What I found: the row");
  await expect.poll(() => find.useCardFind.getState().total).toBe(1);
  find.closeCardFind();
});
