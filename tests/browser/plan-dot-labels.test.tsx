import * as m from "@shared/i18n/messages.generated";
import { choosableLanguages } from "@shared/i18n/start";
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
 * INF-17316: "In a crewmate summary's plan of more than eight dots, the first
 * and last labels never touch or cover the label beside them in their row."
 * They begin and end with the line, half a slot off their dots, and had a
 * middle label's two slots of room, so words that filled it ran half a slot
 * into the label beside them. The design skill's NowPanel says how much room
 * they have instead: up to 6px before that label's words, so one that fits its
 * two slots beside a short label still shows whole.
 *
 * Data: the short names a release's crewmate gave its steps, on lines of nine
 * to twelve dots, and the counted labels both folds draw in every language.
 * Layer: the summary's own rows in one page with the window's stylesheets, at
 * the width the summary takes.
 * Platform prerequisites: a Chinese, Japanese and Korean font for those
 * languages' real widths, as in fact-labels.test.ts.
 * Shared resources: none beyond the page this file draws in.
 */

const APART = 6;
const ROUNDING = 0.5;
const STEPS = ["Read", "Port", "Draw", "Test", "Note", "Push", "Check", "Card", "Merge", "Watch"];
const LONG = ["Photograph", "Release notes", "Confirm access"];

/** `count` steps with the first and last ones' names, the names beside them in their rows, and where the work stands. */
function plan(count: number, end: string, beside: string, current = 0): PlanItem[] {
  return Array.from({ length: count }, (_, at) => {
    const short =
      at === 0 || at === count - 1
        ? end
        : at === 2 || at === count - 3
          ? beside
          : (STEPS[at % STEPS.length] as string);
    const state = at < current ? "done" : at === current ? "current" : "next";
    return { label: `${short} (step ${at + 1})`, short, state };
  });
}

/** Nine finished steps fold into the first dot and the last five into the twelfth, with `beside` next to both in their rows. */
function foldedAtBothEnds(beside: string): PlanItem[] {
  const items = plan(24, "Tell", "Read", 10);
  // The first dot's fold holds the finished steps before the newest one, which keeps its own dot beside the current one.
  for (const at of [10, 17]) items[at] = { ...(items[at] as PlanItem), short: beside };
  return items;
}

/** `cut`: cut although its words fit two slots. */
type Label = { words: string; start: number; end: number; cut: boolean };

/** The labels of one summary's plan line, row by row, each row in reading order. */
function rowsOf(items: PlanItem[]): Label[][] {
  const at = Date.now();
  const task = {
    title: "Prepare the next release and tell everyone who asked for it",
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
    expect(host.clientWidth, "the summary at its widest").toBe(CREW_HOVER.maxWidthPx - 2);
    const rtl = document.documentElement.dir === "rtl";
    const slot = host.querySelector(".plan-dots .dot")?.getBoundingClientRect().width ?? 0;
    const rows = new Map<number, Label[]>();
    for (const label of host.querySelectorAll(".plan-dots .short")) {
      const { left, right, top } = label.getBoundingClientRect();
      const row = rows.get(Math.round(top)) ?? [];
      rows.set(Math.round(top), row);
      row.push({
        words: label.textContent ?? "",
        start: rtl ? -right : left,
        end: rtl ? -left : right,
        cut: label.scrollWidth > label.clientWidth && label.scrollWidth <= 2 * slot - APART,
      });
    }
    return [...rows.values()];
  } finally {
    root.unmount();
    host.remove();
  }
}

/** Each pair of labels side by side in a row with less than the row's room between them. */
const tooClose = (rows: Label[][]) =>
  rows.flatMap((row) =>
    row.slice(1).flatMap((label, before) => {
      const beside = row[before] as Label;
      const room = label.start - beside.end;
      return room < APART - ROUNDING
        ? [`${beside.words} and ${label.words}: ${room.toFixed(1)}px`]
        : [];
    }),
  );

test("a long plan's first and last labels stay clear of the labels beside them", async () => {
  onTestFinished(() => speak("en"));
  await Promise.all(
    ["400", "500"].map((weight) => document.fonts.load(`${weight} 11px "Space Grotesk"`)),
  );
  const faults: string[] = [];
  const read = (where: string, items: PlanItem[], dots: number) => {
    const rows = rowsOf(items);
    expect(rows.flat().length, `${where}: the line's dots`).toBe(dots);
    expect(rows.length, `${where}: the rows of labels`).toBe(2);
    faults.push(...tooClose(rows).map((fault) => `${where}: ${fault}`));
    return rows;
  };

  for (const tag of ["en", "ar"]) {
    speak(tag);
    for (const dots of [9, 10, 11, 12])
      for (const end of LONG)
        for (const beside of LONG)
          read(`${tag}, ${dots} dots, ${end} beside ${beside}`, plan(dots, end, beside), dots);
  }

  const cut: string[] = [];
  for (const tag of choosableLanguages()) {
    speak(tag);
    for (const beside of ["Photograph", "Port"]) {
      const rows = read(`${tag}, both folds beside ${beside}`, foldedAtBothEnds(beside), 12);
      const ends = [rows[0]?.[0], rows[1]?.at(-1)];
      expect(ends.map((label) => label?.words)).toEqual([
        m.uiTaskFactsFoldedDone({ count: 9 }),
        m.uiTaskFactsFoldedMore({ count: 5 }),
      ]);
      if (beside === "Port")
        cut.push(...ends.flatMap((label) => (label?.cut ? [`${tag}: ${label.words}`] : [])));
    }
  }

  expect(faults).toEqual([]);
  expect(cut, "counted labels cut beside a short one").toEqual([]);
});
