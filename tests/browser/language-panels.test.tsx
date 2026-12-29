import type { PanelKnowledgeDirectionRow, PanelProps } from "@infinitary/contracts";
import { AUTOMATION_UNREADABLE } from "@shared/automation";
import { SMALLEST_WINDOW } from "@shared/smallestWindow";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { automationPanelUnreadable } from "../../src/panels/automation/messages.generated";
import AutomationPanel from "../../src/panels/automation/panel";
import automationCss from "../../src/panels/automation/panel.css?raw";
import { knowledgePanelDirectionsEverywhere } from "../../src/panels/knowledge/messages.generated";
import KnowledgePanel from "../../src/panels/knowledge/panel";
import knowledgeCss from "../../src/panels/knowledge/panel.css?raw";
import { panelStylesheet } from "../../src/renderer/src/plugins/frames/frameStylesheet";
import { authored, UNREADABLE } from "./languageHome";
import { languages, speak, sweep } from "./languageSweep";

// The panel's build reads its stylesheet as text (src/panels/stylesheet.d.ts);
// this page lays it out from the same file, read as text below.
vi.mock("../../src/panels/knowledge/panel.css", () => ({ default: "" }));

vi.mock("../../src/panels/automation/panel.css", () => ({ default: "" }));

const ROWS: PanelKnowledgeDirectionRow[] = [
  {
    id: "harbor-release",
    kind: "direction",
    text: "Do not publish a Harbor release until I approve its release card.",
    scope: "repo-harbor",
    scopeName: "harbor",
    origin: "captain-turn",
    authority: "instruction",
    revision: 1,
    updatedAt: Date.parse("2026-12-01T10:00:00Z"),
  },
  {
    id: "plain-words",
    kind: "direction",
    text: "Write every card in plain words, with no technical terms.",
    scope: "captain",
    // What the core names the captain scope for the first mate, in English.
    scopeName: "First mate only",
    origin: "captain-turn",
    authority: "instruction",
    revision: 1,
    updatedAt: Date.parse("2026-12-01T09:00:00Z"),
  },
];

let mounted: { host: HTMLElement; style: HTMLStyleElement; root: Root } | null = null;

afterEach(() => {
  mounted?.root.unmount();
  mounted?.host.remove();
  mounted?.style.remove();
  mounted = null;
  document.documentElement.lang = "en";
});

function mount(lang: string, id: "knowledge" | "automation"): HTMLElement {
  speak(lang);
  const style = document.createElement("style");
  style.textContent = `${panelStylesheet()}\n${id === "automation" ? automationCss : knowledgeCss}`;
  document.head.append(style);
  const host = document.createElement("div");
  host.style.width = "320px";
  document.body.append(host);
  const root = createRoot(host);
  mounted = { host, style, root };
  const props = {
    id,
    reads: {
      subscribe: (name: string, ...rest: unknown[]) => {
        const listener = rest.find((each) => typeof each === "function") as (v: unknown) => void;
        if (name === "automation.list")
          queueMicrotask(() =>
            listener({
              ...UNREADABLE,
              rules: UNREADABLE.rules.filter((rule) => rule.id === "rule_weekly"),
            }),
          );
        if (name === "automation.kept") queueMicrotask(() => listener({ jobs: [] }));
        if (name === "knowledge.directions")
          queueMicrotask(() =>
            listener({ state: "ready", scope: "all", rows: ROWS, total: 2, page: 0 }),
          );
        if (name === "knowledge.collections")
          queueMicrotask(() => listener({ state: "ready", collections: [] }));
        return () => {};
      },
    },
    rail: {
      collapsed: false,
      kept: null,
      keep: async () => {},
      show: () => {},
      summarize: () => {},
    },
    asks: { subscribe: () => () => {}, onFocus: () => () => {} },
    point: { openSettings: async () => true },
    cards: { emit: async () => "" },
  } as unknown as PanelProps;
  const Panel = id === "automation" ? AutomationPanel : KnowledgePanel;
  flushSync(() => root.render(<Panel {...props} />));
  return host;
}

// The frame's own language must reach both the stale list warning and the personal scope tag.
for (const id of ["automation", "knowledge"] as const) {
  test.each([...languages, "en", id === "automation" ? "ar" : "es"])(
    `${id} speaks the frame language %s without overflow`,
    async (tag) => {
      await page.viewport(SMALLEST_WINDOW.width, SMALLEST_WINDOW.height);
      const host = mount(tag, id);
      const check = sweep();
      if (id === "automation") {
        await expect
          .poll(() => host.querySelector("[data-automation-unavailable]")?.textContent)
          .toBe(automationPanelUnreadable());
        if (tag === "ar") expect(automationPanelUnreadable()).not.toBe(AUTOMATION_UNREADABLE);
        if (tag === "en") expect(automationPanelUnreadable()).toBe(AUTOMATION_UNREADABLE);
        expect(host.querySelector('[data-automation-rule="rule_weekly"]')).not.toBeNull();
      } else {
        const tagOf = (key: string) =>
          host.querySelector(`[data-knowledge-direction="${key}"] .fm-knowledge-panel-tag`)
            ?.textContent;
        await expect.poll(() => tagOf("plain-words")).toBe(knowledgePanelDirectionsEverywhere());
        if (tag === "es") expect(tagOf("plain-words")).toBe("Solo el primer oficial");
        if (tag === "en")
          expect(
            host
              .querySelector('[data-knowledge-direction="plain-words"]')
              ?.getAttribute("aria-label"),
          ).toBe(
            "Write every card in plain words, with no technical terms. · First mate only · Open Knowledge",
          );
        expect(tagOf("harbor-release")).toBe("harbor");
      }
      await check.read(
        `rail/${id}`,
        host,
        new Set([...authored, ...ROWS.map((row) => row.text), "harbor"]),
      );
      check.verify();
    },
  );
}
