import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { fakeBridge } from "./bridge";
import { seededHome } from "./freshHome";
import { answerStack, SHOWN_ENTRY } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * A card takes the stage from the first-launch gate, so the held message box
 * stays and its line says why nobody can type (docs/first-launch.md); with no
 * card up the gate's own words say it and the box waits hidden (INF-17677).
 */

test("a card up at first launch keeps the held message box and its line in view", async () => {
  const home = await seededHome({ title: "The meter test reads after the write", merge: "Merge" });
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  await openSize();
  await openWindow(bridge);
  await expect.poll(() => document.querySelector(SHOWN_ENTRY)).not.toBeNull();
  expect(document.querySelector("[data-first-run-gate]")).toBeNull();
  const box = document.querySelector<HTMLTextAreaElement>("[data-prompt-dock] textarea");
  expect(box?.checkVisibility({ visibilityProperty: true })).toBe(true);
  expect(box?.disabled).toBe(true);
  expect(box?.placeholder).toBe(m.shellPromptConnectFirst());
});
