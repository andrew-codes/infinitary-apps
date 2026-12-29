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
 * INF-17855: "On the desktop in Arabic, a crew summary's English line or plan
 * label that is too long keeps its beginning and ends in an ellipsis, as on
 * Android and the iPhone." The words took the page's right-to-left direction,
 * so the browser cut them at their left, where English begins: a Now line
 * read "…phed the first of the changed views" and the label Photograph read
 * "…otograph". Where English words wrap, the summary's title and the record's
 * Now, each row still begins at the side the app's language reads from, and
 * the last ends in its full stop.
 *
 * Data: a crewmate's English Now line, current step and step names, each
 * longer than its room on the summary, and a title and a record's Now of several rows.
 * Layer: the facts' own rows in one page with the window's stylesheets, at
 * the summary's widest and at a record's width.
 * Platform prerequisites: none.
 * Shared resources: none beyond the page this file draws in.
 */

const NOW = "Photographed the first of the changed views and moving on to the next one.";
const STEP = "Photograph every changed view in both themes";
const SHORT = "Photograph";
const RECORD_NOW = "Photographed the first of the changed views. Now the second.";
const ROUNDING = 1;

function detail(items: PlanItem[], now: string): TaskDetail {
  const at = Date.now();
  return {
    title: "Keep the start of a crewmate's English words in an Arabic summary.",
    status: "active",
    activity: "running",
    workPosture: { state: "active", reason: "turn" },
    flags: { blocked: false, held: false, needsYou: false, ready: false },
    blockedBy: [],
    activityLog: [{ kind: "progress", text: now, at }],
    plan: { at, items: items.map((item) => ({ ...item, since: at })) },
  } as unknown as TaskDetail;
}

const PLAN: PlanItem[] = [
  { label: "Read the filing", short: "Read", state: "done" },
  { label: STEP, short: SHORT, state: "current" },
  { label: "Port the fix", short: "Port", state: "next" },
  { label: "Test the fix", short: "Test", state: "next" },
  { label: "Push the branch", short: "Push", state: "next" },
  { label: "Check the runs", short: "Check", state: "next" },
];

/** Draws the facts in a host of `className` and `width`, then hands it to `read`. */
function drawn<T>(className: string, width: number, read: (host: HTMLElement) => T): T {
  const host = document.createElement("div");
  host.className = className;
  host.style.width = `${width}px`;
  document.body.append(host);
  const root = createRoot(host);
  try {
    flushSync(() =>
      root.render(
        <TaskFactRows
          facts={taskFactsOf(
            detail(PLAN, className === "fm-crew-summary" ? NOW : RECORD_NOW),
            (model) => model,
          )}
          withTask
          planView="dots"
        />,
      ),
    );
    return read(host);
  } finally {
    root.unmount();
    host.remove();
  }
}

/** Where each of `el`'s characters but spaces is drawn, in the order the words hold them. */
function characters(el: Element): DOMRect[] {
  const words = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const boxes: DOMRect[] = [];
  const range = document.createRange();
  for (let node = words.nextNode(); node; node = words.nextNode()) {
    const text = node as Text;
    for (let at = 0; at < text.length; at++) {
      if (/\s/.test(text.data[at] ?? "")) continue;
      range.setStart(text, at);
      range.setEnd(text, at + 1);
      boxes.push(range.getBoundingClientRect());
    }
  }
  return boxes;
}

/** What is wrong with a cut line of English: nothing, when its first letter shows at its left and its words run on past its right. */
function cutFaults(name: string, el: HTMLElement | null): string[] {
  if (!el) return [`${name} is not drawn`];
  const box = el.getBoundingClientRect();
  const letters = characters(el);
  const first = letters[0];
  const last = letters.at(-1);
  if (!first || !last) return [`${name} has no words`];
  const faults: string[] = [];
  if (el.scrollWidth <= el.clientWidth) faults.push(`${name} fits, so nothing is cut`);
  if (first.left < box.left - ROUNDING || first.right > box.right + ROUNDING)
    faults.push(`${name} cuts its first letter`);
  if (Math.abs(first.left - box.left) > ROUNDING)
    faults.push(`${name} begins ${(first.left - box.left).toFixed(1)}px from its left`);
  if (last.right <= box.right) faults.push(`${name} shows its last letter, cut elsewhere`);
  return faults;
}

test("in Arabic and English, a cut English line on the summary keeps its start", () => {
  onTestFinished(() => speak("en"));
  const faults: string[] = [];
  for (const tag of ["ar", "en"]) {
    speak(tag);
    drawn("fm-crew-summary", CREW_HOVER.maxWidthPx, (host) => {
      const at = (selector: string) => host.querySelector<HTMLElement>(selector);
      const own = [
        ...cutFaults("Now", at('[data-task-fact="now"]')),
        ...cutFaults("the current step", at("[data-task-plan-current]")),
        ...cutFaults(SHORT, at('.plan-dots .dot[data-plan-item="current"] .short')),
      ];
      faults.push(...own.map((fault) => `${tag}: ${fault}`));
      // The dot between the count and the step stays between their words in either direction.
      const words = (el: HTMLElement | null) => {
        if (!el) throw new Error("The Progress line is not drawn");
        const range = document.createRange();
        range.selectNodeContents(el);
        const drawn = range.getBoundingClientRect();
        const box = el.getBoundingClientRect();
        // Words cut by their box show only up to its edge.
        return { left: Math.max(drawn.left, box.left), right: Math.min(drawn.right, box.right) };
      };
      const count = words(at("[data-task-fact-count]"));
      const current = words(at("[data-task-plan-current]"));
      const room = tag === "ar" ? count.left - current.right : current.left - count.right;
      // Each side's 8px gap around the dot, and the dot.
      if (room <= 16)
        faults.push(`${tag}: ${room.toFixed(1)}px for the dot between the count and the step`);
    });
  }
  expect(faults).toEqual([]);
});

/** What is wrong with English words of several rows on an Arabic page: nothing, when each row begins at the right and the last ends in its full stop. */
function rowFaults(name: string, el: HTMLElement | null): string[] {
  if (!el) return [`${name} is not drawn`];
  const box = el.getBoundingClientRect();
  const lines = new Map<number, DOMRect[]>();
  for (const letter of characters(el)) {
    const line = lines.get(Math.round(letter.top)) ?? [];
    lines.set(Math.round(letter.top), line);
    line.push(letter);
  }
  const rows = [...lines.values()];
  if (rows.length < 2) return [`${name} has ${rows.length} row, not two or more`];
  const faults = rows.flatMap((row, at) => {
    const room = box.right - Math.max(...row.map((letter) => letter.right));
    return Math.abs(room) > ROUNDING
      ? [`${name}'s row ${at + 1} ends ${room.toFixed(1)}px from the right`]
      : [];
  });
  const last = rows.at(-1) as DOMRect[];
  if ((last.at(-1) as DOMRect).right < Math.max(...last.map((letter) => letter.right)))
    faults.push(`${name}'s full stop is not at its end`);
  return faults;
}

test("in Arabic, an English title and Now line of several rows begin at the right and end in their full stop", () => {
  onTestFinished(() => speak("en"));
  speak("ar");
  const faults = [
    ...drawn("fm-crew-summary", CREW_HOVER.maxWidthPx, (host) =>
      rowFaults("the summary's title", host.querySelector<HTMLElement>('[data-task-fact="task"]')),
    ),
    ...drawn("fm-record-facts", 280, (host) =>
      rowFaults("the record's Now", host.querySelector<HTMLElement>('[data-task-fact="now"]')),
    ),
  ];
  expect(faults).toEqual([]);
});
