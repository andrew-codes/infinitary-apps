import { automationRuleSchema } from "@shared/automation";
import type { InvokeResponse } from "@shared/ipc";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { panelRail } from "../../src/renderer/src/plugins/panelRail";
import { inLanguage } from "../../src/shared/i18n/current";
import * as m from "../../src/shared/i18n/messages.generated";
import { fakeBridge } from "./bridge";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * The app's own side panels named themselves in English in every other
 * language: a German window's rails read ACTIVITY, TASKS, KNOWLEDGE,
 * AUTOMATION and BATCHES, and Settings → Panels listed them the same way,
 * while their commands were already translated. Each header, the section's
 * name and the Panels row now read the catalog's words, and a language
 * change re-words them in place.
 *
 * Data: a fresh home whose gates are all open - knowledge kept, one saved
 * automation rule, the Batched pull requests runbook on - so every app panel
 * is registered. A panel whose frame's code says whether it is present never
 * says so here, since a page leaves its frame empty, so the test shows it.
 * Completion: the headers and the Panels rows in German, then Japanese, then
 * English.
 */

const PANELS = ["activity", "now", "knowledge", "automation", "batches-panel"] as const;
type Panel = (typeof PANELS)[number];

const TITLES: Record<"de" | "ja" | "en", Record<Panel, string>> = {
  de: {
    activity: "Aktivität",
    now: "Aufgaben",
    knowledge: "Wissen",
    automation: "Automatisierung",
    "batches-panel": "Bündel",
  },
  ja: {
    activity: "アクティビティ",
    now: "タスク",
    knowledge: "ナレッジ",
    automation: "自動化",
    "batches-panel": "一括プルリクエスト",
  },
  en: {
    activity: "Activity",
    now: "Tasks",
    knowledge: "Knowledge",
    automation: "Automation",
    "batches-panel": "Batches",
  },
};

/** Each panel's header title and its section's name, as the rails draw them. */
function railTitles(): Record<string, { header: string; name: string }> {
  return Object.fromEntries(
    [...document.querySelectorAll<HTMLElement>("[data-rail] [data-side-panel]")].map((section) => [
      section.dataset.sidePanel,
      {
        header: section.querySelector(":scope > header > span")?.textContent ?? "",
        name: section.getAttribute("aria-label") ?? "",
      },
    ]),
  );
}

const SAVED_RULE = automationRuleSchema.parse({
  id: "rule_weekly",
  revision: 1,
  name: "Check for outdated packages",
  state: "paused",
  spec: { kind: "weekly", days: [1], hour: 9, minute: 30, timeZone: "America/Los_Angeles" },
  prompt: "List the packages with a newer version. It is {{scheduled time}}.",
  nextFire: null,
  lastFired: null,
  captainRequested: true,
});

const drawn = (titles: Record<Panel, string>) =>
  Object.fromEntries(PANELS.map((id) => [id, { header: titles[id], name: titles[id] }]));

test("the app's own panels' titles read in the window's language, and follow a language change", async () => {
  await openSize();
  const home = freshHome();
  const prefs = home["inf:shell:preferences"] as InvokeResponse<"inf:shell:preferences">;
  const runbooks = home["inf:settings:runbooks:get"] as InvokeResponse<"inf:settings:runbooks:get">;
  const language = (tag: string) => ({
    ...prefs,
    appearance: { ...prefs.appearance, language: tag },
  });
  const bridge = fakeBridge({
    ...home,
    "inf:shell:preferences": language("de"),
    "inf:knowledge:enabled": { enabled: true, held: true },
    "inf:settings:runbooks:get": runbooks.map((book) =>
      book.id === "batches" ? { ...book, enabled: true } : book,
    ),
    "inf:automation:list": { state: "ready", rules: [SAVED_RULE] },
  });
  // A panel frame's watchdog asks on each one-second tick whether the main
  // process runs, so a frame that outlives a tick asks; here it runs.
  bridge.answer("inf:frames:alive", { ok: true });
  await openWindow(bridge);
  const showAll = async () => {
    for (const id of PANELS) {
      await expect.poll(() => document.querySelector(`[data-side-panel="${id}"]`)).not.toBeNull();
      if (id !== "activity") panelRail.show(id, true, true);
    }
  };
  await showAll();
  await expect.poll(railTitles).toEqual(drawn(TITLES.de));

  bridge.push("inf:shell:preferences", language("ja"));
  await expect.poll(() => document.documentElement.lang).toBe("ja");
  await showAll();
  await expect.poll(railTitles).toEqual(drawn(TITLES.ja));

  // Settings → Panels names each panel by the same title.
  await userEvent.click(
    page.getByRole("button", { name: inLanguage("ja", m.shellTopBarSettings), exact: true }),
  );
  await userEvent.click(
    page.getByRole("tab", { name: inLanguage("ja", m.panelSettingsPanels), exact: true }),
  );
  const panelsTab = page.getByRole("tabpanel");
  for (const id of PANELS) await expect.element(panelsTab).toHaveTextContent(TITLES.ja[id]);
  for (const id of PANELS)
    expect((panelsTab.element() as HTMLElement).innerText).not.toContain(TITLES.en[id]);
  await userEvent.keyboard("{Escape}");

  bridge.push("inf:shell:preferences", language("en"));
  await expect.poll(() => document.documentElement.lang).toBe("en");
  await showAll();
  await expect.poll(railTitles).toEqual(drawn(TITLES.en));
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
