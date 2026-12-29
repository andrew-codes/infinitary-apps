import { taskFactsOf } from "@shared/taskFacts";
import type { PlanItem } from "@shared/taskPlan";
import type { TaskDetail } from "@shared/tasks";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, onTestFinished, test } from "vitest";
import { CREW_HOVER } from "../../src/renderer/src/character/crew/hoverMeasures";
import { TaskFactRows } from "../../src/renderer/src/design/core/TaskFacts";
import { speak } from "./languageSweep";
import "../../src/renderer/src/design/styles.css";
import "../../src/renderer/src/character/crew/summary.css";

/**
 * INF-17889: "On the desktop, the line of a crewmate summary's plan stops at
 * each dot's edge and never shows inside a dot, as on Android and the iPhone."
 * Each segment ran from the previous dot's center, and only the mark painted
 * after it covered its own end, so a stub showed inside every open ring and
 * the current dot, and a darker bar inside a finished one.
 *
 * Data: plans of four and of ten dots, which stagger their labels, with every
 * state beside every other.
 * Layer: the summary's own rows in one page with the window's stylesheets, at
 * the width the summary takes, in both themes and both reading directions.
 * Platform prerequisites: Chromium's anchor positioning, which reads where a
 * ::before paints.
 * Shared resources: none beyond the page this file draws in.
 */

const ROUNDING = 0.5;
const STATES = ["done", "skipped", "done", "current", "next"] as const;

function plan(count: number): PlanItem[] {
  return Array.from({ length: count }, (_, at) => {
    const state = at < STATES.length - 1 ? STATES[at] : "next";
    return { label: `Step ${at + 1}`, short: `S${at + 1}`, state } as PlanItem;
  });
}

type Box = { left: number; right: number; top: number; bottom: number };

/** Where an element's ::before paints, read through an anchored probe. */
function beforeBox(el: Element): Box | null {
  const generated = getComputedStyle(el, "::before");
  if (generated.content === "none" || generated.display === "none") return null;
  const mark = "data-line-probe";
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`[${mark}]::before { anchor-name: --line-probe; }`);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  el.setAttribute(mark, "");
  const probe = document.createElement("div");
  probe.style.cssText =
    "position: fixed; visibility: hidden; margin: 0; position-anchor: --line-probe;" +
    " left: anchor(left); top: anchor(top); width: anchor-size(width); height: anchor-size(height);";
  document.documentElement.append(probe);
  const { left, right, top, bottom } = probe.getBoundingClientRect();
  probe.remove();
  el.removeAttribute(mark);
  document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
  return { left, right, top, bottom };
}

/** Each segment's faults: where it enters a dot's mark or falls short of one. */
function lineFaults(items: PlanItem[]): string[] {
  const at = Date.now();
  const task = {
    title: "Prepare the next release",
    status: "active",
    activity: "running",
    workPosture: { state: "active", reason: "turn" },
    flags: { blocked: false, held: false, needsYou: false, ready: false },
    blockedBy: [],
    activityLog: [],
    plan: { at, items: items.map((item) => ({ ...item, since: at })) },
  } as unknown as TaskDetail;
  const host = document.createElement("div");
  host.className = "fm-crew-summary";
  host.style.setProperty("--crew-summary-max", `${CREW_HOVER.maxWidthPx}px`);
  document.body.append(host);
  const root = createRoot(host);
  try {
    flushSync(() =>
      root.render(
        <TaskFactRows facts={taskFactsOf(task, (model) => model)} withTask planView="dots" />,
      ),
    );
    const dots = [...host.querySelectorAll(".plan-dots .dot")];
    expect(dots.length, "the line's dots").toBe(items.length);
    const marks = dots.map((dot) => dot.querySelector(".mark")?.getBoundingClientRect());
    const faults: string[] = [];
    if (beforeBox(dots[0] as Element)) faults.push("dot 1 has a segment before it");
    for (let index = 1; index < dots.length; index++) {
      const segment = beforeBox(dots[index] as Element);
      const [a, b] = [marks[index - 1], marks[index]];
      if (!segment || !a || !b) {
        faults.push(`dot ${index + 1}: no segment`);
        continue;
      }
      const [first, second] = a.left < b.left ? [a, b] : [b, a];
      const name = `segment ${index}-${index + 1}`;
      if (segment.left < first.right - ROUNDING || segment.right > second.left + ROUNDING)
        faults.push(`${name} enters a dot`);
      if (segment.left > first.right + ROUNDING || segment.right < second.left - ROUNDING)
        faults.push(`${name} stops short of a dot`);
      const middle = (b.top + b.bottom) / 2;
      if (segment.top > middle || segment.bottom < middle)
        faults.push(`${name} is off the dots' middle`);
    }
    return faults;
  } finally {
    root.unmount();
    host.remove();
  }
}

test("a plan's line runs from each dot's edge to the next and never inside a dot", () => {
  onTestFinished(() => {
    speak("en");
    delete document.documentElement.dataset.theme;
  });
  const faults: string[] = [];
  for (const theme of ["dark", "light"])
    for (const tag of ["en", "ar"])
      for (const count of [4, 10]) {
        document.documentElement.dataset.theme = theme;
        speak(tag);
        faults.push(
          ...lineFaults(plan(count)).map((fault) => `${theme}, ${tag}, ${count} dots: ${fault}`),
        );
      }
  expect(faults).toEqual([]);
});
