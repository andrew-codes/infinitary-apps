import { CREWMATE_WORDS, type CrewLine } from "@shared/crewTranscript";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { CREWMATE_FILES_TASK as TASK_ID } from "../fixtures/crewmateTabFiles";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * The Crewmate tab's transcript leaves the reader where their own scroll
 * put them, however small each step of it is (docs/renderer.md, "Long
 * lists": an owner reading its end with some slack still lets the reader's
 * own move up leave it). A trackpad's stroke reaches the transcript as a
 * stream of small steps, one a frame, each well inside the 24 px within
 * which the tab reads its end; none is undone, and a new line then leaves
 * the reader's line where it stood. Back at the end, a new line keeps the
 * reader at the end.
 */

const LINES = 400;
/** A trackpad's stroke: steps of 10 px, one a frame, each inside the tab's 24 px follow slack. */
const STEP_PX = 10;
const STEPS = 30;
const STROKE_PX = STEP_PX * STEPS;

/** A line of one to four sentences, so lines stand at many heights, as a crewmate's words do. */
const saidOf = (n: number): CrewLine => ({
  kind: "said",
  id: `l${n}`,
  at: Date.UTC(2026, 11, 1, 8) + n * 15_000,
  text: Array.from(
    { length: 1 + (n % 4) },
    (_, i) => `Reading ${n}.${i} of the tide gauge is ${(1 + ((n + i) % 9) * 0.4).toFixed(1)} m.`,
  ).join(" "),
});

const frame = () => new Promise((done) => requestAnimationFrame(() => done(undefined)));
async function frames(count: number) {
  for (let i = 0; i < count; i += 1) await frame();
}
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

test("a reader's small upward scroll steps in the Crewmate tab stay, and a new line follows only at the end", async () => {
  const bridge = fakeBridge(subscribed(await seededHome()));
  let lines = Array.from({ length: LINES }, (_, i) => saidOf(i + 1));
  bridge.answer("inf:tasks:crewmate", () => ({
    taskId: TASK_ID,
    earlier: 0,
    revision: `${lines.length}`,
    lines,
  }));
  await openSize();
  await openWindow(bridge);
  const { useShellStore } = await import("../../src/renderer/src/app/store");
  useShellStore.getState().openCrewmateView(TASK_ID);
  await expect.element(page.getByRole("textbox", { name: CREWMATE_WORDS.field })).toBeVisible();
  await stageAtRest();

  const log = () => {
    const box = document.querySelector<HTMLElement>("[data-task-crewmate] [data-crew-log]");
    if (!box) throw new Error("No transcript box");
    return box;
  };
  const linesRead = () =>
    Number(log().querySelector("[data-crew-rows]")?.getAttribute("data-crew-rows") ?? 0);
  const fromEnd = () => log().scrollHeight - log().scrollTop - log().clientHeight;
  /** The first drawn line whose top is in the box, and where it stands in the box. */
  const anchor = () => {
    const box = log().getBoundingClientRect();
    const line = [...log().querySelectorAll<HTMLElement>("[data-crew-id]")].find(
      (drawn) => drawn.getBoundingClientRect().top >= box.top,
    );
    if (!line) throw new Error("No line in the box");
    return { id: line.dataset.crewId ?? "", top: line.getBoundingClientRect().top - box.top };
  };
  /** A new line at the end, as the crewmate's session gains one: the tab reads it on its next read. */
  const newLine = async () => {
    lines = [...lines, saidOf(lines.length + 1)];
    await expect.poll(linesRead).toBe(lines.length);
    await frames(6);
  };

  await expect.poll(() => log().querySelector(`[data-crew-id="l${LINES}"]`) !== null).toBe(true);
  await frames(6);
  expect(fromEnd(), "the transcript opens at its end").toBeLessThanOrEqual(1);

  // The stroke: every step leaves the reader a little further from the end.
  for (let step = 0; step < STEPS; step += 1) {
    await userEvent.wheel(log(), { delta: { y: -STEP_PX } });
    await frame();
  }
  await frames(6);
  expect(fromEnd(), `${STEPS} steps of ${STEP_PX} px up`).toBeGreaterThan(STROKE_PX - 2);
  expect(fromEnd()).toBeLessThan(STROKE_PX + 2);

  // The place holds past a second of the tab's own reads.
  const read = anchor();
  await wait(1_500);
  await frames(2);
  expect(anchor(), "the reader's place after a second and a half").toEqual(read);

  // A new line arrives below the reader, who stays where they read.
  await newLine();
  const after = anchor();
  expect(after.id).toBe(read.id);
  expect(Math.abs(after.top - read.top), "the reader's line moved").toBeLessThan(2);
  expect(fromEnd()).toBeGreaterThan(STROKE_PX);

  // Back at the end, the next new line keeps the reader at the end.
  await userEvent.wheel(log(), { delta: { y: fromEnd() + 200 } });
  await frames(6);
  expect(fromEnd(), "scrolled back to the end").toBeLessThanOrEqual(1);
  await newLine();
  expect(fromEnd(), "a new line at the end").toBeLessThanOrEqual(1);
  const box = log().getBoundingClientRect();
  const arrived = log().querySelector(`[data-crew-id="l${lines.length}"]`)?.getBoundingClientRect();
  expect(arrived && arrived.bottom <= box.bottom + 1, "the new line is in view").toBe(true);
});
