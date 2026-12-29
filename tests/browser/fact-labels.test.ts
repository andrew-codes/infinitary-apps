import * as m from "@shared/i18n/messages.generated";
import { choosableLanguages } from "@shared/i18n/start";
import { expect, onTestFinished, test } from "vitest";
import { commands, userEvent } from "vitest/browser";
import { useShellStore } from "../../src/renderer/src/app/store";
import { fakeBridge, NoAnswer } from "./bridge";
import { afterNextFrame, shown } from "./devicesTab";
import { seededHome, subscribed } from "./freshHome";
import { speak } from "./languageSweep";
import { intersects, within } from "./layout";
import { answerStack, SHOWN_ENTRY, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * INF-17260: "In every language, the desktop crew summary's and task
 * record's row labels show whole and never run into the value beside them."
 * A column sized for the English PROGRESS draws the German FORTSCHRITT and
 * the French AVANCEMENT over the value's first letters. A column wide enough
 * for them leaves the values less room, where a summary's value that stays on
 * one line, such as the Portuguese parts counts, runs past the panel's edge.
 *
 * Data: one program and its finished part, seeded through the core's own task
 * writers, whose records and summary draw nearly every labelled row between them.
 * Completion: the record's goal and the summary's plan are drawn, both of
 * which only the task record's own read fills, and so is the record's Part of
 * row, which waits on a second read, of the parent, that can answer later.
 * Platform prerequisites: a Chinese, Japanese and Korean font for those
 * languages' real widths. GitHub's Linux machine has none and draws each
 * character as a box narrower than any of them, so a Mac run proves those.
 * Shared resources: none beyond the page this file draws its one window in.
 */

const RECORD_LABELS = [
  m.cardRecordPartOf,
  m.cardRecordWaitsOn,
  m.cardRecordHoldsUp,
  m.cardRecordParts,
  m.cardRecordGoal,
  m.uiTaskFactsProject,
  m.recordFactTags,
  m.uiTaskFactsNow,
  m.uiTaskFactsProgress,
];
const SUMMARY_LABELS = [
  m.crewSummaryParts,
  m.crewSummaryRunning,
  m.uiTaskFactsTask,
  m.uiTaskFactsProject,
  m.recordFactTags,
  m.uiTaskFactsNow,
  m.uiTaskFactsProgress,
];

/** What is wrong with `root`'s labelled rows: nothing, when each label is whole in its column beside its value. */
function labelFaults(root: Element): string[] {
  const starts = new Set<number>();
  const faults = [...root.querySelectorAll(".row > [data-task-fact-label]")].flatMap((label) => {
    const words = label.firstChild;
    const value = label.nextElementSibling?.getBoundingClientRect();
    if (!(words instanceof Text) || !value)
      throw new Error("A labelled row lacks words or a value");
    const drawn = document.createRange();
    const linesOf = (start: number, end: number) => {
      drawn.setStart(words, start);
      drawn.setEnd(words, end);
      return new Set([...drawn.getClientRects()].map((line) => Math.round(line.top))).size;
    };
    const broken = [...words.data.matchAll(/[^\s-]+/g)]
      .filter((word) => linesOf(word.index, word.index + word[0].length) > 1)
      .map((word) => `breaks inside ${word[0]}`);
    drawn.selectNodeContents(label);
    const box = drawn.getBoundingClientRect();
    const column = label.getBoundingClientRect();
    starts.add(Math.round(document.documentElement.dir === "rtl" ? value.right : value.left));
    return [
      ...broken,
      ...within(box, { ...column.toJSON(), y: box.y, height: box.height }).map(
        (edge) => `runs past its column's ${edge}`,
      ),
      ...(intersects(box, value) ? ["is drawn over its value"] : []),
    ].map((fault) => `${words.data} ${fault}`);
  });
  if (starts.size > 1) faults.push(`values start at ${[...starts].join(", ")}`);
  return faults;
}

const labelsOf = (root: Element) =>
  [...root.querySelectorAll(".row > [data-task-fact-label]")].map((label) => label.textContent);

test("every row label shows whole beside its value, in the record and the summary, in every language", {
  timeout: 90_000,
}, async () => {
  const home = subscribed(await seededHome());
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  // A wait's time ends in the computer's zone, which outside English can have a key's shape, such as GMT-8, and names no task.
  bridge.answer("inf:tasks:keys", (keys) => {
    if (keys.some((key) => !key.startsWith("GMT-"))) throw new NoAnswer();
    return [];
  });
  // Each language opens two records, and a layout at rest is the same without their animations.
  await commands.emulateReducedMotion("reduce");
  // The home's first screen is swept after the test, and its known findings are those with motion on.
  onTestFinished(() => commands.emulateReducedMotion("no-preference"));
  await openSize();
  await openWindow(bridge);
  await shown("[data-stage]");
  const faults: string[] = [];
  const read = (where: string, root: Element | null) => {
    if (!root) throw new Error(`No ${where}`);
    faults.push(...labelFaults(root).map((fault) => `${where}: ${fault}`));
  };

  for (const tag of choosableLanguages()) {
    speak(tag);
    useShellStore.getState().openRecord("chart", undefined, "info");
    const goal = await shown(`${SHOWN_ENTRY} [data-task-record="chart"] [data-record-goal]`);
    await shown(`${SHOWN_ENTRY} [data-task-record="chart"] [data-record-fact="parent"]`);
    await stageAtRest();
    const facts = goal.closest("[data-task-facts]");
    expect(facts && labelsOf(facts)).toEqual(RECORD_LABELS.map((label) => label()));
    read(`${tag} record`, facts);

    // The finished part's record has the two rows the program's has no use for.
    useShellStore.getState().openRecord("north", undefined, "info");
    const pulls = await shown(
      `${SHOWN_ENTRY} [data-task-record="north"] [data-task-fact="pull-requests"]`,
    );
    const key = await shown(
      `${SHOWN_ENTRY} [data-task-record="north"] [data-record-fact="parent"] [data-task-key-part="number"]`,
    );
    await stageAtRest();
    const finished = pulls.closest("[data-task-facts]");
    expect(finished?.querySelector('[data-record-row="delivered"]')).not.toBeNull();
    read(`${tag} finished record`, finished);

    // The part's record names its program, and resting on that key opens the program's summary.
    await userEvent.hover(key);
    const plan = await shown(
      '[data-key-summary]:not([aria-hidden]) [data-crew-summary="chart"] [data-task-fact="plan"]',
    );
    await afterNextFrame();
    const summary = plan.closest("[data-crew-summary]");
    expect(summary && labelsOf(summary)).toEqual(SUMMARY_LABELS.map((label) => label()));
    read(`${tag} summary`, summary);
    // The summary alone: the record's values wrap, and its part rows reach past its edge for their hover tint.
    const panel = plan.closest("[data-task-facts]");
    if (!panel) throw new Error("The summary's rows are in no panel");
    const past = panel.scrollWidth - panel.clientWidth;
    if (past > 0) faults.push(`${tag} summary: a value runs ${past}px past the panel's edge`);
    await userEvent.unhover(key);
  }

  expect(faults).toEqual([]);
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
