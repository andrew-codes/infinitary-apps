import { SMALLEST_WINDOW } from "@shared/smallestWindow";
import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { useShellStore } from "../../src/renderer/src/app/store";
import { fakeBridge } from "./bridge";
import { afterNextFrame, shown } from "./devicesTab";
import { seededHome, subscribed } from "./freshHome";
import { languages, speak, sweep } from "./languageSweep";
import { drawRecord } from "./recordFrame";
import { answerStack, SHOWN_ENTRY, stageAtRest } from "./stack";
import { openWindow } from "./window";

// A record has five views; the shell paints Timeline and Files, and the task frame paints the other three.
const id = "record-card-kinds";
test("the record keeps its words and controls in all five tabs", { timeout: 45000 }, async () => {
  await page.viewport(SMALLEST_WINDOW.width, SMALLEST_WINDOW.height);
  const home = subscribed(await seededHome());
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  await openWindow(bridge);
  const detail = await bridge.api.tasks.detail(id);
  expect(detail.cards.map((card) => card.title)).toContain("Harbour chart");
  for (const tag of languages) {
    await shown("[data-stage]");
    const check = sweep();
    const frameHost = document.createElement("div");
    document.body.append(frameHost);
    const authored = new Set([
      detail.title,
      "Harbour chart",
      "soundings.csv",
      "How to chart the harbour",
      "Soundings are in",
      "The harbour chart is current.",
      "chart the harbour",
    ]);

    speak(tag);
    await afterNextFrame();
    // A browser home cannot open the shell scheme. Reveal the record on a native tab
    // before reading the three frame tabs with their own template and bridge.
    for (const tab of ["timeline", "info", "cards", "files", "activity"] as const) {
      useShellStore.getState().openRecord(id, undefined, tab);
      const selected = await shown(`${SHOWN_ENTRY} [data-task-tab="${tab}"][aria-selected="true"]`);
      const record = selected.closest("[data-task-record]");
      if (!record) throw new Error("Missing record");
      await stageAtRest();
      await expect.element(page.elementLocator(selected)).toBeVisible();
      await check.read(tab, record, authored);
      if (tab === "timeline" || tab === "files") {
        expect(record.querySelector(`[data-task-${tab}]`)).not.toBeNull();
      } else {
        const doc = await drawRecord(tag, detail, tab, frameHost);
        expect(doc.querySelector(`[data-record-view="${tab}"]:not([hidden])`)).not.toBeNull();
        await check.read(`${tab} frame`, doc.body, authored);
      }
    }
    frameHost.remove();
    check.verify();
  }
});
