import { formatNumber } from "@shared/i18n/format";
import { isPseudoLanguage } from "@shared/i18n/languages";
import * as m from "@shared/i18n/messages.generated";
import { modelNames } from "@shared/modelDisplayName";
import { SLOTS, type Slot } from "@shared/modelSlots";
import { taskFactsOf } from "@shared/taskFacts";
import type { TaskDetail } from "@shared/tasks";
import type { CSSProperties } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import { CREW_HOVER } from "../../src/renderer/src/character/crew/hoverMeasures";
import { TaskFactRows } from "../../src/renderer/src/design/core/TaskFacts";
import "../../src/renderer/src/design/styles.css";
import "../../src/renderer/src/character/crew/summary.css";
import { speak } from "./languageSweep";
import { intersects, within } from "./layout";

/**
 * The hover preview's footer is one row that never wraps (INF-2528, the
 * captain's direction B): the model's name gives way first, down to its
 * label's width. The captain's report: a task's branch, longer than the
 * preview has room for, ran past the preview's right edge, and the Model
 * label drew over Difficulty; the branch now ends in an ellipsis. INF-17251:
 * in every language a pull request's number shows whole beside its checks'
 * state and time, and nothing in the row runs past the preview.
 */

/** The branch in the captain's picture. */
const BRANCH = "inf/continue-key-reminder-for-controls-inside-a-030e";

/** Two catalog rows as OpenRouter serves them: a short name and the bundled catalog's longest. */
const SHORT = {
  provider: "openrouter",
  id: "~anthropic/claude-opus-latest",
  label: "Anthropic: Claude Opus Latest",
};
const LONG = {
  provider: "openrouter",
  id: "google/gemini-3-pro-image",
  label: "Google: Nano Banana Pro (Gemini 3 Pro Image)",
};
const modelName = modelNames([SHORT, LONG]);

const HEAD = "0123456789abcdef0123456789abcdef01234567";
const PULL = {
  mode: "direct-pr",
  prNumber: 612,
  changeLabel: "#612",
  prUrl: "https://github.com/example/crew/pull/612",
};

/** The captain's task as the preview read it: its checks running for 3h 02m and a passed review. */
function taskWith(
  model: typeof SHORT,
  delivery: Record<string, unknown>,
  tier: Slot = "high",
): TaskDetail {
  const now = Date.now();
  return {
    id: "t1",
    key: "INF-4608",
    title: "Continue: Key reminder for controls inside a panel's page",
    status: "active",
    activity: "idle",
    workPosture: { state: "idle", reason: "checks" },
    flags: { blocked: false, held: false, needsYou: false, ready: false },
    blockedBy: [],
    model: `${model.provider}/${model.id}`,
    tier,
    delivery: {
      ci: "pending",
      ciAt: now - 60_000,
      ciStartedAt: now - (3 * 60 + 2) * 60_000,
      ...delivery,
      reviewVerdict: "pass",
      reviewSha: "052e34a9b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6",
      reviewRisk: "low",
    },
    activityLog: [],
  } as unknown as TaskDetail;
}

const unmounts: (() => void)[] = [];
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
  speak("en");
});

/** The preview at its widest, the task's facts in it as the summary draws them; its footer row. */
async function footerOf(task: TaskDetail): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  unmounts.push(() => {
    root.unmount();
    host.remove();
  });
  flushSync(() =>
    root.render(
      <div
        className="fm-crew-summary"
        style={{ "--crew-summary-max": `${CREW_HOVER.maxWidthPx}px` } as CSSProperties}
      >
        <TaskFactRows facts={taskFactsOf(task, modelName)} withTask strip="summary" />
      </div>,
    ),
  );
  await document.fonts.ready;
  const row = host.querySelector<HTMLElement>('[data-task-fact-strip="summary"]');
  if (!row) throw new Error("The preview drew no footer row");
  return row;
}

/** Every character shows: nothing inside it is cut or drawn past its box, or its inner text's. */
const readsWhole = (el: Element): boolean =>
  el.scrollWidth <= el.clientWidth + 1 && [...el.children].every(readsWhole);

/**
 * Whether the checks' state ends in an ellipsis. One draws at the first
 * fraction of a pixel lost, which `scrollWidth` rounds away.
 */
function stateIsCut(row: HTMLElement): boolean {
  const state =
    row.querySelector<HTMLElement>("[data-task-fact-checks] > .word") ??
    row.querySelector<HTMLElement>("[data-task-fact-checks]");
  if (!state) throw new Error("The footer row has no checks state");
  const shown = state.getBoundingClientRect().width;
  state.style.flex = "none";
  const whole = state.getBoundingClientRect().width;
  state.style.flex = "";
  return shown < whole;
}

const factIn = (row: HTMLElement, fact: string) => {
  const el = row.querySelector(`[data-task-fact="${fact}"]`);
  if (!el) throw new Error(`The footer row has no ${fact}`);
  return el;
};

function expectRowHolds(row: HTMLElement) {
  const box = row.getBoundingClientRect();
  const cells = [...row.children];
  expect(cells.length).toBe(3);
  for (const cell of cells) expect(within(cell.getBoundingClientRect(), box)).toEqual([]);
  expect(within(factIn(row, "checks").getBoundingClientRect(), box)).toEqual([]);
  expect(readsWhole(factIn(row, "checks"))).toBe(true);
  const labels = cells.map((cell) => cell.querySelector("[data-task-fact-label]"));
  for (const [index, label] of labels.entries()) {
    if (!label) throw new Error("A footer cell has no label");
    expect(readsWhole(label), `${label.textContent} reads whole`).toBe(true);
    for (const other of labels.slice(index + 1))
      if (other)
        expect(
          intersects(label.getBoundingClientRect(), other.getBoundingClientRect()),
          `${label.textContent} is clear of ${other.textContent}`,
        ).toBe(false);
  }
}

test("a branch longer than the preview ends in an ellipsis inside it, every label clear of the next", async () => {
  const row = await footerOf(taskWith(SHORT, { mode: "queue-pr", changeLabel: BRANCH }));
  expectRowHolds(row);
  const branch = factIn(row, "change");
  expect(branch.textContent).toBe(BRANCH);
  expect(readsWhole(branch), "the branch gives way").toBe(false);
  expect(stateIsCut(row), "the checks' state gives way before the branch").toBe(false);
});

test("beside a long model name a pull request's number stays whole while the model gives way", async () => {
  const row = await footerOf(taskWith(LONG, PULL));
  expectRowHolds(row);
  expect(readsWhole(factIn(row, "change")), "#612 reads whole").toBe(true);
  expect(readsWhole(factIn(row, "model")), "the model's name gives way").toBe(false);
});

test("in every language, at every level, #612 and its checks' time read whole inside the row", async () => {
  // Read before the first footer mounts: the footers share a minute clock that
  // starts then, and it reads a start taken any later as a minute short.
  const now = Date.now();
  /** The desktop's longest checks words, which it translates. */
  const queued = {
    ...PULL,
    headSha: HEAD,
    ciStartedAt: undefined,
    checks: {
      headSha: HEAD,
      items: [{ name: "unit", state: "pending", queued: true, queuedAt: now - 40 * 60_000 }],
      complete: true,
      absenceDeclared: false,
    },
  };
  const running = { ...PULL, ciStartedAt: now - (3 * 60 + 2) * 60_000 };
  const faults: string[] = [];
  for (const language of m.CATALOG_LANGUAGES.filter((tag) => !isPseudoLanguage(tag))) {
    speak(language);
    const forty = m.recordAgeShortMinutes({ minutes: formatNumber(40) });
    const threeHours = m.recordLengthHoursMinutes({
      hours: formatNumber(3),
      minutes: formatNumber(2, { minimumIntegerDigits: 2 }),
    });
    for (const level of SLOTS)
      for (const [delivery, time] of [
        [queued, forty],
        [running, threeHours],
      ] as const) {
        const row = await footerOf(taskWith(LONG, delivery, level));
        const fault = (words: string) => faults.push(`${language}, ${level}, ${time}: ${words}`);
        const number = factIn(row, "change");
        if (number.textContent !== "#612" || !readsWhole(number)) fault("#612 is cut");
        const spans = [...row.querySelectorAll("[data-task-fact-checks] > .time")];
        const said = spans.map((span) => span.textContent).join("");
        if (!said.includes(time) || !spans.every(readsWhole)) fault("the time is cut");
        const badge = row.querySelector(".fm-slot-word")?.getBoundingClientRect().width;
        if (stateIsCut(row) && badge !== 0) fault("the state is cut before Difficulty's word");
        for (const part of row.querySelectorAll("*")) {
          const past = within(part.getBoundingClientRect(), row.getBoundingClientRect());
          if (past.length) fault(`${part.textContent} runs past the row: ${past.join(", ")}`);
        }
        const labels = [...row.querySelectorAll("[data-task-fact-label]")];
        if (!labels[0] || !readsWhole(labels[0])) fault("the Model label is cut");
        for (const [index, label] of labels.entries())
          for (const next of labels.slice(index + 1))
            if (intersects(label.getBoundingClientRect(), next.getBoundingClientRect()))
              fault(`${label.textContent} runs into ${next.textContent}`);
      }
  }
  expect(faults).toEqual([]);
});
