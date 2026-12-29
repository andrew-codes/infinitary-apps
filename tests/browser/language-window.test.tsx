import { AUTOMATION_UNREADABLE } from "@shared/automation";
import { inLanguage } from "@shared/i18n/current";
import * as m from "@shared/i18n/messages.generated";
import type { InvokeResponse } from "@shared/ipc";
import { SMALLEST_WINDOW } from "@shared/smallestWindow";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { useShellStore } from "../../src/renderer/src/app/store";
import { fakeBridge } from "./bridge";
import { afterNextFrame, shown } from "./devicesTab";
import { offeredSettingsSections, seededHome, subscribed } from "./freshHome";
import { authored, NAMES, withSettings } from "./languageHome";
import { languages, speak, sweep } from "./languageSweep";
import { within } from "./layout";
import { answerStack, shownEntry } from "./stack";
import { APP_WINDOW, openWindow } from "./window";

const WORDS = {
  title: "خطة الوصول جاهزة",
  body: "لم يبق شيء لتقرره. اكتب في الحقل إن أردت إضافة شيء.",
};

// The eight-computer report also escaped the card in a wide window, not only the smallest.
async function accountActions(panel: HTMLElement, screen: Element) {
  const card = await shown('[data-custom-account="team-gateway"]');
  const uses = NAMES.map((computer) => m.accountsCustomApiUseOn({ on: m.placeOn({ computer }) }));
  await expect
    .poll(() =>
      [...panel.querySelectorAll<HTMLElement>("[data-custom-use-there] button")].map((button) =>
        button.innerText.trim(),
      ),
    )
    .toEqual(uses);
  const actions = [...uses, m.accountsCustomApiEdit(), m.accountsCustomApiDisconnect()];
  const controls: (Element | undefined | null)[] = actions.map((label) =>
    [...card.querySelectorAll("button")].find((button) => button.innerText.trim() === label),
  );
  controls.push(card.querySelector('[data-custom-model="qwen3-coder-480b"] .fm-custom-status'));
  for (const size of [SMALLEST_WINDOW, APP_WINDOW, { width: 1920, height: 1080 }]) {
    await page.viewport(size.width, size.height);
    card.scrollIntoView({ block: "center" });
    await afterNextFrame();
    for (const control of controls) {
      if (!control) throw new Error("Missing Custom API action or model status");
      expect(within(control.getBoundingClientRect(), card.getBoundingClientRect())).toEqual([]);
    }
    expect(screen.scrollWidth).toBe(screen.clientWidth);
  }
  await page.viewport(SMALLEST_WINDOW.width, SMALLEST_WINDOW.height);
}

// The language sweep covers Chat, each Automation state and the eight-computer Custom API wrap.
test("Chat and Settings keep their words and controls in the smallest window", {
  timeout: 90000,
}, async () => {
  const home = withSettings(subscribed(await seededHome(WORDS)));
  const prefs = home["inf:shell:preferences"] as InvokeResponse<"inf:shell:preferences">;
  const bridge = fakeBridge({
    ...home,
    "inf:shell:preferences": { ...prefs, appearance: { ...prefs.appearance, language: "ar" } },
  });
  answerStack(bridge, home);
  await page.viewport(SMALLEST_WINDOW.width, SMALLEST_WINDOW.height);
  document.documentElement.lang = "en-XA";
  await openWindow(bridge);

  await expect.element(page.getByRole("region", { name: WORDS.title, exact: true })).toBeVisible();
  const arabic = inLanguage("ar", () => m.cardChat());
  expect(arabic).not.toBe(inLanguage("en", () => m.cardChat()));
  await expect.element(page.getByRole("button", { name: arabic, exact: true })).toBeVisible();
  // Follow the pseudo-language preload again before Appearance reads the saved choice.
  useShellStore.setState({ language: null });
  await expect.poll(() => document.documentElement.lang).toBe("en-XA");
  const check = sweep();
  for (const tag of languages) {
    speak(tag);
    await afterNextFrame();
    const card = await shown('[data-stage-entry="shown"] [data-card-chat]');
    await expect.element(page.elementLocator(card)).toHaveAccessibleName(m.cardChat());
    expect(shownEntry()).not.toBeNull();
    await check.read("home", document.body, authored);
  }
  check.verify();
  for (const tag of [...languages, "ar", "en", "zh-Hans"]) {
    const check = sweep();
    if (!document.querySelector("[data-settings-tabs]"))
      await userEvent.click(
        page.getByRole("button", { name: m.shellTopBarSettings(), exact: true }),
      );
    speak(tag);
    await afterNextFrame();
    // The rule sheet owns Escape along with Settings. Visit it after the other sections.
    const sections = offeredSettingsSections(home).toSorted(
      (a, b) => Number(a.id === "automation") - Number(b.id === "automation"),
    );
    for (const section of sections) {
      if (tag === "ar" && section.id !== "automation") continue;
      if ((tag === "en" || tag === "zh-Hans") && section.id !== "subscriptions") continue;
      expect(document.documentElement.lang).toBe(tag);
      const tab = await shown(`[data-settings-tab="${section.id}"]`);
      tab.click();
      const panel = await shown(`[data-settings-section="${section.id}"]`);
      if (section.id === "subscriptions")
        await expect
          .poll(() => panel.querySelectorAll("[data-custom-use-there] button").length)
          .toBe(8);
      if (section.id === "automation")
        await expect.poll(() => panel.querySelectorAll("[data-automation-row]").length).toBe(4);
      const screen = panel.closest("[data-screen-label]");
      if (!screen) throw new Error("Missing Settings screen");
      if (tag === "en" || tag === "zh-Hans") {
        await accountActions(panel, screen);
        continue;
      }
      if (tag !== "ar") await check.read(`settings/${section.id}`, screen, authored);
      if (section.id === "automation") {
        expect(panel.innerText).toContain(m.settingsAutomationUnreadable());
        for (const [id, state] of [
          ["weekly", m.automationStatePaused()],
          ["draft", m.automationStateDraft()],
          ["once", m.automationStateCompleted()],
        ] as const) {
          expect(
            panel.querySelector<HTMLElement>(`[data-automation-row="rule_${id}"]`)?.innerText,
          ).toContain(state);
        }
        await userEvent.click(page.getByText("Morning summary", { exact: true }));
        const state = await shown("[data-automation-state]");
        expect(state.innerText).toContain(m.automationStateEnabled());
        if (tag === "ar") {
          for (const english of [AUTOMATION_UNREADABLE, "Running", "Paused", "Draft", "Done"])
            expect(panel.innerText).not.toMatch(new RegExp(`\\b${english}\\b`));
        } else await check.read("rule", panel, authored);
      }
    }
    expect([...new Set(bridge.unanswered)]).toEqual([]);
    check.verify();
  }
});
