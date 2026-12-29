import * as m from "@shared/i18n/messages.generated";
import { CAPTAIN_CAPTION, RETURN_CONTROL_LABEL, type TaskBrowserFact } from "@shared/taskBrowser";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { CREWMATE_FILES_TASK as TASK_ID } from "../fixtures/crewmateTabFiles";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * The tick that hides the page from the crewmate at Return control
 * (docs/task-browser.md, "Hiding the page"). Intent: piece 2 of INF-4121's
 * approved plan - a second line under the return question, unticked each
 * time, which clears when the shown page changes, is reached by Tab, and is
 * offered only where the computer the browser runs on can do it.
 */

const TOKENS = "https://keys.example/tokens/new";
const handle = { session: "run-1", generation: 1 };
type Open = Extract<TaskBrowserFact, { state: "open" }>;

test("the tick starts empty, is ticked and sent by keys, and clears on another page and on the next hold", async () => {
  const home = subscribed(await seededHome());
  const bridge = fakeBridge(home);
  const detailOf = home["inf:tasks:detail"];
  if (typeof detailOf !== "function") throw new Error("The seeded home reads no task detail");
  const held: Open = {
    state: "open",
    site: "keys.example",
    url: TOKENS,
    title: "New access token",
    control: "captain",
    ...handle,
  };
  let browser: Open = held;
  bridge.answer("inf:tasks:detail", async (id) => ({ ...(await detailOf(id)), browser }));
  bridge.answer("inf:browser:return", { ok: true });
  const becomes = (fact: Open) => {
    browser = fact;
    bridge.push("inf:event", { type: "task_browser", taskId: TASK_ID });
  };
  await openSize();
  await openWindow(bridge);
  const { useShellStore } = await import("../../src/renderer/src/app/store");
  useShellStore.getState().openBrowserView(TASK_ID);
  const tick = page.getByRole("checkbox", { name: m.cardBrowserHidePage() });
  const giveBack = page.getByRole("button", { name: RETURN_CONTROL_LABEL });
  await expect.element(giveBack).toBeVisible();
  await stageAtRest();

  // A computer that cannot hide the page says nothing of it, and none is offered.
  expect(tick.elements()).toHaveLength(0);
  becomes({ ...held, canHide: true });
  await expect.element(tick).not.toBeChecked();

  const byKeys = async () => {
    (giveBack.element() as HTMLElement).focus();
    for (let tabs = 0; tabs < 12 && document.activeElement !== tick.element(); tabs++)
      await userEvent.tab();
    expect(document.activeElement).toBe(tick.element());
    await userEvent.keyboard(" ");
    await expect.element(tick).toBeChecked();
  };
  const foot = () => document.querySelector("[data-browser-sign-ins]")?.textContent ?? "";
  expect(foot()).toContain(CAPTAIN_CAPTION);
  await byKeys();
  // The foot line stops saying the page is shared, which the tick now denies.
  expect(foot().trim()).toBe("· temporary");
  // The page's own move to a fragment is the same page; another address is not.
  becomes({ ...held, canHide: true, url: `${TOKENS}#created` });
  await expect
    .element(page.getByRole("textbox", { name: m.cardBrowserAddress() }))
    .toHaveValue(`${TOKENS}#created`);
  await expect.element(tick).toBeChecked();
  becomes({ ...held, canHide: true, url: "https://keys.example/tokens" });
  await expect.element(tick).not.toBeChecked();

  await byKeys();
  (giveBack.element() as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");
  await expect
    .poll(() => bridge.requests("inf:browser:return"))
    .toEqual([[TASK_ID, handle, { hidePage: true }]]);

  // Handed back and taken again on the same page: the choice was for that return alone.
  const { control: _control, ...driven } = { ...held, url: "https://keys.example/tokens" };
  becomes({ ...driven, returned: true });
  await expect.poll(() => tick.elements()).toHaveLength(0);
  becomes({ ...held, canHide: true, returned: true, url: "https://keys.example/tokens" });
  await expect.element(tick).not.toBeChecked();
});
