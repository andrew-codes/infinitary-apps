import { FRAME_BRIDGE_VERSION } from "@shared/plugins/bridge";
import { frameMountUrl } from "@shared/plugins/frameDocument";
import { expect, test } from "vitest";
import { commands, page, userEvent } from "vitest/browser";
import { notesWindow } from "./notesPanel";
import { messageBox, messageBoxLocator } from "./prompt";
import { SHOWN_ENTRY } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * A panel's card a command puts up takes the keyboard once it is drawn
 * (docs/ui-plugins.md, "A panel's cards"), however late its page starts: the
 * window once stopped trying after 120 frames, so on a slow computer the
 * card came up with the keyboard still elsewhere (INF-17759, first seen as
 * knowledge-references.spec.ts losing the inspector's focus on hosted
 * Linux). A press begun meanwhile keeps the keyboard where it put it, as for
 * a card the person pointed at (docs/keyboard.md, "Cards and frames").
 */

const CARD = "Notes board";
/** Past the 120 frames in which a card takes focus whatever was pressed since. */
const LATE_FRAMES = 150;

const cardPage = () =>
  document.querySelector<HTMLIFrameElement>(
    `${SHOWN_ENTRY} [data-panel-card="notes/board"] iframe`,
  );
const cardShows = () =>
  cardPage() !== null && document.querySelector("[data-card-revealed]") !== null;

async function frames(count: number): Promise<void> {
  for (let drawn = 0; drawn < count; drawn += 1)
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

/** What a page's bridge tells the window as it is born and has drawn; the shell's scheme serves none here. */
async function drawCardPage(document: string): Promise<void> {
  const said = [
    { type: "ready", document },
    { type: "resize", document, initialized: true, width: 640, height: 320 },
  ].map((message) => ({ fm: FRAME_BRIDGE_VERSION, ...message }));
  await commands.evaluateInFrame(
    { title: CARD },
    `(said) => { for (const message of said) parent.postMessage(message, "*"); }`,
    said,
  );
}

test("a panel card whose page starts late takes the keyboard once drawn, and leaves it with a person who began writing", async () => {
  // Each mount of the card's page waits here, as on a computer slow to start it.
  let waiting: (() => void)[] = [];
  let mounts = 0;
  const bridge = notesWindow(
    (request) => {
      mounts += 1;
      const mountId = `notes-${mounts}`;
      const answer = { mountId, url: frameMountUrl(mountId) };
      if (request.kind !== "panel" || request.config.card === undefined) return answer;
      return new Promise((resolve) => waiting.push(() => resolve(answer)));
    },
    {
      cardViews: ["board"],
      cards: { board: { view: "board", title: CARD } },
      commands: [{ id: "open", label: "Open the notes board", emits: "board" }],
    },
  );
  // No page here boots to answer the frame watchdog, so its question stays
  // open, which counts no tick against a frame (frameController's `tick`).
  bridge.answer("inf:frames:alive", () => new Promise(() => {}));
  /** The card shown with its page's frame there and not yet drawn, long after the command. */
  const openLate = async (meanwhile: () => Promise<void>) => {
    await userEvent.click(messageBoxLocator());
    bridge.push("inf:keyboard:command", { command: "panel:notes/open" });
    await expect.poll(() => waiting.length).toBeGreaterThan(0);
    await frames(LATE_FRAMES);
    expect(cardPage()).toBeNull();
    await meanwhile();
    for (const start of waiting) start();
    waiting = [];
    await expect.poll(cardShows, { timeout: 15_000 }).toBe(true);
    await frames(10);
  };
  await openSize();
  await openWindow(bridge);
  await expect.poll(() => document.querySelector('[data-side-panel="notes"]')).not.toBeNull();

  await openLate(async () => {});
  // A frame still loading would keep the keys out of its page.
  expect(document.activeElement).toBe(messageBox());
  await drawCardPage("first");
  await expect.poll(() => document.activeElement === cardPage()).toBe(true);

  await userEvent.click(page.getByRole("button", { name: "Hide", exact: true }));
  await expect.poll(cardPage).toBeNull();

  await openLate(() => userEvent.keyboard("Check the tide table"));
  await drawCardPage("second");
  await expect.poll(() => cardPage()?.hasAttribute("data-frame-drawn")).toBe(true);
  await frames(10);
  expect(document.activeElement).toBe(messageBox());
  expect(messageBox()?.value).toBe("Check the tide table");
}, 60_000);
