import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { type Answer, fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { pickFromCardMenu, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * The ask: the Share panel lists a value that follows a sensitive name before a card's link is created. Such words may
 * be ordinary ones, so the panel says what they may be and its author can show them again.
 */

const TITLE = "The label printer needs a new sign-in";
const VALUE = "plum-harbor-4471";

test("the Share panel lists a value found by its name, and its switch asks for a page that shows it", async () => {
  const home = subscribed(
    await seededHome({ title: TITLE, command: `PRINTER_API_KEY=${VALUE} print-server` }),
  );
  const bridge = fakeBridge(home);
  bridge.answer("inf:card-links:card", { shareable: true, closed: false });
  bridge.answer("inf:cards:seen-update", { ok: true });
  // The seed's core built the page before any choice, under its own look.
  const built = home["inf:card-links:preview"] as Extract<
    Answer<"inf:card-links:preview">,
    (...args: never[]) => unknown
  >;
  bridge.answer("inf:card-links:preview", (cardId, _choices, look) =>
    built(cardId, null, { ...look, style: "" }),
  );
  // This home has no share service to ask, so it offers no preview for posts.
  bridge.answer("inf:card-links:post", { offered: false });
  await openSize();
  await openWindow(bridge);
  await expect.element(page.getByRole("region", { name: TITLE, exact: true })).toBeVisible();
  await stageAtRest();

  await pickFromCardMenu(m.cardShareOpen());
  const dialog = page.getByRole("dialog", { name: m.cardShareTitle(), exact: true });
  await expect.element(dialog.getByText(m.cardShareKindNamed())).toBeVisible();
  await expect.element(dialog.getByText(VALUE, { exact: true })).toBeVisible();

  const shows = () =>
    bridge.requests("inf:card-links:preview").map(([, choices]) => choices?.show.length ?? 0);
  expect(shows().at(-1)).toBe(0);
  const show = dialog.getByRole("switch", { name: m.cardShareDetailShow({ text: VALUE }) });
  await expect.element(show).not.toBeChecked();
  await show.click();
  await expect.poll(() => shows().at(-1)).toBe(1);
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
