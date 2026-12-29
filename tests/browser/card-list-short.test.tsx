import type { InvokeResponse } from "@shared/ipc";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { answerStack } from "./stack";
import { APP_WINDOW, openWindow } from "./window";

/**
 * The card list on a page too short for its head, its waiting rows and four
 * put-aside rows (INF-19142): with the put-aside cards open, the waiting rows
 * and the put-aside rows share the room, so every row, waiting or put aside,
 * can still be scrolled to whole and pressed. On a roomy page the opened fold
 * still shows four put-aside rows and scrolls the rest.
 */

const WAITING = [
  "Approve the outline for the setup guide",
  "Ship the rate limit fix today?",
  "Pick the release window",
  "Merge the login timeout fix?",
  "Turn on the weekly report?",
];
const ASIDE = [
  "Rename the settings rows?",
  "Drop the beta flag?",
  "Keep the old export format?",
  "Move the nightly backup to 2 AM?",
  "Choose a name for the new panel",
  "Renew the signing certificate this month?",
  "Compare the two launch plans",
  "Publish the search speed measurements?",
];

/**
 * The smallest window, 960 x 640, as a page: at Size 150% it is 640 x 427,
 * and at 100% an eight-line draft in the message box takes the room instead.
 */
const SHORT_PAGES = [
  { name: "the smallest window at Size 150%", width: 640, height: 427, draftLines: 0 },
  { name: "the smallest window with an eight-line draft", width: 960, height: 640, draftLines: 8 },
] as const;

const ROW_HEIGHT = 44;
const ASIDE_ROWS_SHOWN = 4;

const list = () => document.querySelector<HTMLElement>("[data-card-list-resting]");
const asideLine = () =>
  list()?.querySelector<HTMLButtonElement>("[data-card-list-aside] > button") ?? null;
const waitingRows = () => [...(list()?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
const asideRows = () => [...(list()?.querySelectorAll<HTMLElement>("[data-list-aside-row]") ?? [])];
const asideBox = () => list()?.querySelector<HTMLElement>("[data-card-list-aside-rows]");
const messageBox = () => document.querySelector<HTMLTextAreaElement>("[data-prompt-dock] textarea");

/** The list's surface and the message box, rounded, so a test waits until both stop moving. */
const layout = () =>
  JSON.stringify(
    [list(), asideLine(), messageBox()].map((element) => {
      const box = element?.getBoundingClientRect();
      return box && [Math.round(box.top), Math.round(box.bottom), Math.round(box.width)];
    }),
  );

async function settled(): Promise<void> {
  let last = "";
  let same = 0;
  await expect
    .poll(
      () => {
        const now = layout();
        same = now === last ? same + 1 : 0;
        last = now;
        return same;
      },
      { interval: 50, timeout: 5000 },
    )
    .toBeGreaterThanOrEqual(4);
}

/**
 * Scrolls a row into the middle of each box a person's wheel can move, and
 * never an overflow hidden one, which only a script can scroll; then counts
 * how many of nine points across the row land on it, so a press there would
 * reach the row.
 */
function reach(row: HTMLElement): number {
  for (let box = row.parentElement; box; box = box.parentElement) {
    if (!/auto|scroll/.test(getComputedStyle(box).overflowY)) continue;
    if (box.scrollHeight <= box.clientHeight) continue;
    const at = row.getBoundingClientRect();
    const room = box.getBoundingClientRect();
    box.scrollTop += at.top + at.height / 2 - (room.top + room.height / 2);
  }
  const at = row.getBoundingClientRect();
  let landed = 0;
  for (const x of [0.2, 0.5, 0.8])
    for (const y of [0.15, 0.5, 0.85]) {
      const hit = document.elementFromPoint(at.left + at.width * x, at.top + at.height * y);
      if (hit && row.contains(hit)) landed += 1;
    }
  return landed;
}

const unreached = (rows: HTMLElement[]) =>
  rows.flatMap((row, index) => (reach(row) === 9 ? [] : [index + 1]));

test("with the put-aside cards open on a short page, every row can be scrolled to and pressed", async () => {
  const seeded = subscribed(await seededHome({ waiting: WAITING, aside: ASIDE }));
  const prefs = seeded["inf:shell:preferences"] as InvokeResponse<"inf:shell:preferences">;
  const home = {
    ...seeded,
    "inf:shell:preferences": {
      ...prefs,
      appearance: { ...prefs.appearance, cardView: "list" as const },
    },
  };
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  await page.viewport(APP_WINDOW.width, APP_WINDOW.height);
  await openWindow(bridge);
  await expect.poll(() => waitingRows().length).toBe(WAITING.length);
  await expect.poll(() => asideLine()?.textContent).toBe(`${ASIDE.length} put aside`);

  // Section: on a roomy page the opened fold shows four put-aside rows and scrolls the rest.
  await userEvent.click(asideLine() as HTMLButtonElement);
  await expect.poll(() => asideRows().length).toBe(ASIDE.length);
  await settled();
  expect(asideBox()?.clientHeight).toBe(ASIDE_ROWS_SHOWN * ROW_HEIGHT);
  expect(unreached(waitingRows()), "waiting rows out of reach").toEqual([]);
  expect(unreached(asideRows()), "put-aside rows out of reach").toEqual([]);

  for (const short of SHORT_PAGES) {
    // Section: on each short page, every waiting and put-aside row comes whole into view.
    await page.viewport(short.width, short.height);
    const draft = messageBox();
    if (!draft) throw new Error("The window drew no message box");
    await userEvent.fill(
      page.elementLocator(draft),
      Array.from({ length: short.draftLines }, (_, line) => `Line ${line + 1}`).join("\n"),
    );
    await settled();
    expect(asideRows().length, short.name).toBe(ASIDE.length);
    expect(unreached(waitingRows()), `waiting rows out of reach on ${short.name}`).toEqual([]);
    expect(unreached(asideRows()), `put-aside rows out of reach on ${short.name}`).toEqual([]);
  }

  // The language check after the test draws the first screen from the same
  // page's saved draft, which a first screen never holds.
  await userEvent.fill(page.elementLocator(messageBox() as HTMLTextAreaElement), "");
  await expect.poll(() => messageBox()?.value).toBe("");
});
