import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { answerStack, bodyDrawn, SHOWN_ENTRY } from "./stack";
import { openWindow } from "./window";

/**
 * Issue #1623: a middle click on a web address in a card opens it in the
 * default browser, as a click does. A middle press fires auxclick, never
 * click, so before the fix the card body's frame posted nothing (and its
 * sandbox blocks the browser's own new tab), and a thread link left it to
 * the window, which opens only github.com addresses. The test reads the
 * app's opener request: Playwright's Chromium opens popups Electron blocks,
 * so a missing tab here would prove nothing.
 */

const TITLE = "Where a middle click goes";
const LINK = {
  name: "The auxclick event",
  href: "https://developer.mozilla.org/en-US/docs/Web/API/Element/auxclick_event",
};
const THREAD = "https://www.electronjs.org/docs/latest/api/shell";
const ANSWER = `It is at ${THREAD} for now.`;

const threadLinks = () => [
  ...document.querySelectorAll<HTMLElement>(
    `${SHOWN_ENTRY} [data-thread-message="firstmate"] a[href]`,
  ),
];

test("a middle click on a card body's link or a thread's address asks the opener once, as a click does", async () => {
  const home = subscribed(await seededHome({ title: TITLE, link: LINK, answer: ANSWER }));
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  bridge.answer("inf:app:open-external", { ok: true });
  await page.viewport(1280, 820);
  await openWindow(bridge);
  await expect.element(page.getByRole("region", { name: TITLE, exact: true })).toBeVisible();
  const bodyFrame = await bodyDrawn(TITLE);
  const frame = page.frameLocator(page.elementLocator(bodyFrame));

  // Section: a middle click on the body's link asks the opener for its address once.
  await frame.getByRole("link", { name: LINK.name }).click({ button: "middle" });
  await expect.poll(() => bridge.requests("inf:app:open-external")).toEqual([[LINK.href]]);

  // Section: a script's middle click on the thread's address opens nothing; the captain's own asks once.
  await expect.poll(() => threadLinks().map((link) => link.getAttribute("href"))).toEqual([THREAD]);
  const [link] = threadLinks();
  if (!link) throw new Error("The answer drew no link");
  link.dispatchEvent(new MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true }));
  await userEvent.click(link, { button: "middle" });
  await expect
    .poll(() => bridge.requests("inf:app:open-external"))
    .toEqual([[LINK.href], [THREAD]]);
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
