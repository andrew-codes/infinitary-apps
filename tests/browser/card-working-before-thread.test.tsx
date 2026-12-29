import type { TaskBoard, TaskDetail } from "@shared/tasks";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { shownEntry as shownStackEntry } from "../../src/renderer/src/app/stack";
import { useShellStore } from "../../src/renderer/src/app/store";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { answerStack, inShown, stageAtRest } from "./stack";
import { openWindow } from "./window";

/**
 * INF-16612, the captain: "the card shows nothing, uh, that tells me the
 * crewmate is working. Um, because I haven't replied to the card, so there's
 * no thread where we show that spinner." A crewmate's card nobody replied
 * under shows a working row at its foot while the crewmate's turn runs, with
 * what it does in that turn; the row opens the task's Crewmate tab. When the turn
 * ends the row's room goes with it, the captain's reply on the change:
 * "yeah i think we should close the gap".
 */

/** The seeded crewmate task (tests/helpers/browserHomes/card-working-before-thread.ts). */
const WORKING_TASK = "working-before-thread";
const TITLE = "Plan: a bigger preview";
const DOING = "Rendering the preview at 1280 px";
const ROW = "Crewmate working, show its conversation";

test("a crewmate's card with no thread shows its running turn at its foot and opens its Crewmate tab", async () => {
  const home = subscribed(
    await seededHome({ title: TITLE, firstmateTitle: "Ship the login fix", doing: DOING }),
  );
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  // The home under test runs no crewmate, so its record has no crew turn: the
  // read gives the turn the span a running turn has, from before its Now
  // line to the read's end, as the home does while a turn runs.
  const detailOf = home["inf:tasks:detail"] as (...request: unknown[]) => Promise<TaskDetail>;
  bridge.answer("inf:tasks:detail", async (...request: unknown[]) => {
    const detail = await detailOf(...request);
    const time = detail.time;
    if (!time) throw new Error("The seeded record has no time read");
    const from = Math.min(...detail.activityLog.map((row) => row.at)) - 1000;
    return {
      ...detail,
      time: {
        ...time,
        lanes: time.lanes.map((lane) =>
          lane.lane === "working" ? { ...lane, spans: [{ from, to: time.to }] } : lane,
        ),
      },
    };
  });
  let board = home["inf:tasks:board"] as TaskBoard;
  const moveTask = (activity: "running" | "idle") => {
    board = {
      ...board,
      seq: board.seq + 1,
      tasks: board.tasks.map((task) => (task.id === WORKING_TASK ? { ...task, activity } : task)),
    };
    bridge.push("inf:tasks", board);
    const row = board.tasks.find((task) => task.id === WORKING_TASK);
    bridge.push("inf:event", {
      type: "task_changed",
      taskId: WORKING_TASK,
      key: row?.key ?? "",
      kind: "work",
      status: "active",
      from: "active",
      activity,
      ...(row?.workPosture ? { workPosture: row.workPosture } : {}),
      closedReason: null,
      seq: board.seq,
    });
  };
  await page.viewport(1280, 800);
  await openWindow(bridge);
  await expect.element(page.getByRole("region", { name: TITLE, exact: true })).toBeVisible();
  await stageAtRest();
  // The field's row, from the hairline to the field's foot: the room the card gives the row.
  const footRow = () => inShown("[data-card-reply]");
  const idleHeight = footRow().offsetHeight;
  expect(document.querySelector("[data-working-cue]")).toBeNull();

  moveTask("running");
  const row = page.getByRole("button", { name: ROW, exact: true });
  await expect.element(row).toBeVisible();
  await expect.element(row).toHaveTextContent(`working${DOING}`);
  const workingHeight = footRow().offsetHeight;
  expect(workingHeight).toBeGreaterThan(idleHeight);

  // The turn ends: the row goes and the field's row closes back to its idle height.
  moveTask("idle");
  await expect.element(row).not.toBeInTheDocument();
  expect(footRow().offsetHeight).toBe(idleHeight);

  moveTask("running");
  await expect.element(row).toBeVisible();
  await userEvent.click(row);
  const front = shownStackEntry(useShellStore.getState());
  expect(front && "crewmateTaskId" in front ? front.crewmateTaskId : undefined).toBe(WORKING_TASK);
});
