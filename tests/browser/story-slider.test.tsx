import { expect, test } from "vitest";
import { commands, page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { BODY, picturesDecoded, STAGE, STORY, showDrawnCard, TABLE } from "./comparePairs";
import { seededHome } from "./freshHome";
import { inCardBody } from "./stack";
import { openWindow } from "./window";

/**
 * INF-16998's approved plan: a still press or Enter on a pair opens the
 * window's picture viewer on After, with Before one arrow away, and the
 * line's own keys stay in the card. How the line follows a pointer, the keys
 * and a finger is owned by card-compare-pair.test.ts, which needs no window;
 * the story's layout and each pair's switch by story-layout.test.tsx.
 */

test("a still press or Enter on a pair opens the viewer on After, and the line's keys stay in the card", async () => {
  const bridge = fakeBridge(await seededHome(STORY));
  bridge.answer("inf:cards:seen-update", { ok: true });
  bridge.answer("inf:keyboard:offer", { ok: true });
  await page.viewport(1280, 1800);
  await openWindow(bridge);
  await showDrawnCard(TABLE);
  expect(await picturesDecoded(TABLE)).toBe(6);
  const viewerCount = () =>
    document.querySelector("[data-picture-viewer] [data-picture-count]")?.textContent ?? null;

  await commands.clickInFrame(BODY, STAGE(0), { x: 0.5, y: 0.5 });
  await expect.poll(viewerCount).toBe("2 / 6 · After");
  await userEvent.keyboard("{ArrowLeft}");
  await expect.poll(viewerCount).toBe("1 / 6 · Before");
  await userEvent.keyboard("{Escape}");
  await expect.poll(viewerCount).toBeNull();

  await inCardBody(TABLE, () =>
    document.querySelectorAll<HTMLElement>(".inf-compare-stage")[1]?.focus(),
  );
  await userEvent.keyboard("{Home}{ArrowRight}{Shift>}{ArrowRight}{/Shift}{Enter}");
  await expect.poll(viewerCount).toBe("4 / 6 · After");
  // Only the lone Shift reached the window's keys.
  expect(bridge.requests("inf:keyboard:offer").map((request) => request[0].key)).toEqual(["Shift"]);
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
