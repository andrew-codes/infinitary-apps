import type { RunbookView } from "@shared/runbooks";
import { describe, expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { shareMarker, startShare, TAKE_BACK_MARKER } from "./shareFromApp";

/**
 * Share on a row in Settings (the approved registry plan, part
 * share-from-app: "a person shares by asking the first mate or pressing
 * Share on its row"). A press starts the task that prepares the share, one
 * for an item however often it is pressed.
 */

const OWN = {
  kind: "panel" as const,
  id: "tokyo-clock",
  name: "Tokyo",
  folder: "/home/octo/panels/tokyo-clock",
};
const GUIDE = { id: "share", name: "Share", description: "", enabled: true } as RunbookView;

function world(enabled = true) {
  const tasks = new TaskService({ db: freshDatabase() });
  const commission = vi.fn(async ({ title }: { title: string }) => {
    const taskId = `task-${commission.mock.calls.length}`;
    seedTask(tasks, { id: taskId, title, status: "running" });
    return { taskId, crewmate: "starting" };
  });
  const press = (item = { kind: OWN.kind, id: OWN.id } as Parameters<typeof startShare>[0]) =>
    startShare(item, {
      items: async () => [OWN],
      runbooks: { list: () => [{ ...GUIDE, enabled }] },
      tasks,
      intake: { commission: commission as never },
    });
  return { tasks, commission, press };
}

describe("Share on a row in Settings", () => {
  it("starts one task that names the item and its folder", async () => {
    const { commission, press } = world();
    expect(await press()).toEqual({
      started: true,
      taskId: "task-1",
      title: "Share Tokyo",
      already: false,
    });
    const brief = JSON.stringify(commission.mock.calls[0]?.[0]);
    expect(brief).toContain(OWN.folder);
    expect(brief).toContain("share-item skill");
  });

  it("answers a second press with the task still open, and starts another once it closed", async () => {
    const { tasks, commission, press } = world();
    await press();
    expect(await press()).toMatchObject({ taskId: "task-1", already: true });
    expect(commission).toHaveBeenCalledTimes(1);
    tasks.close("task-1", { status: "dropped", reason: "discarded", actor: "captain" });
    expect(await press()).toMatchObject({ taskId: "task-2", already: false });
  });

  // The approved plan for Community's tabs: Take back is "a second ask on the same share task".
  it("starts a take back that asks first, and is the item's one share task until it closes", async () => {
    const { tasks, commission, press } = world();
    const item = { kind: OWN.kind, id: OWN.id };
    expect(await press({ ...item, ask: "take-back" })).toEqual({
      started: true,
      taskId: "task-1",
      title: "Take back Tokyo",
      already: false,
    });
    const brief = JSON.stringify(commission.mock.calls[0]?.[0]);
    expect(brief).toContain("ask on your card before anything changes");
    expect(brief).toContain(`infinitary-share-axi withdraw ${OWN.id}`);
    expect(tasks.markersOf("task-1")).toEqual(
      expect.arrayContaining([shareMarker(item), TAKE_BACK_MARKER]),
    );
    expect(await press({ ...item, ask: "share" })).toMatchObject({
      taskId: "task-1",
      already: true,
    });
    tasks.close("task-1", { status: "dropped", reason: "discarded", actor: "captain" });
    expect(await press({ ...item, ask: "share" })).toMatchObject({ taskId: "task-2" });
    expect(tasks.markersOf("task-2")).not.toContain(TAKE_BACK_MARKER);
  });

  it("starts one task for two presses at once", async () => {
    const { commission, press } = world();
    const [first, second] = await Promise.all([press(), press()]);
    expect(first).toMatchObject({ taskId: "task-1", already: false });
    expect(second).toMatchObject({ taskId: "task-1", already: true });
    expect(commission).toHaveBeenCalledTimes(1);
  });

  it("starts nothing for an item that is not theirs, or with the Share runbook off", async () => {
    const { commission, press } = world();
    expect(await press({ kind: "panel", id: "someone-elses" })).toEqual({
      started: false,
      why: "not-yours",
    });
    const off = world(false);
    expect(await off.press()).toEqual({ started: false, why: "runbook-off" });
    expect(commission).not.toHaveBeenCalled();
    expect(off.commission).not.toHaveBeenCalled();
  });

  it("finds an item whose id is too long to be a marker, apart from a longer twin", () => {
    const long = "a".repeat(64);
    expect(shareMarker({ kind: "panel", id: long }).length).toBeLessThanOrEqual(64);
    expect(shareMarker({ kind: "panel", id: long })).not.toBe(
      shareMarker({ kind: "panel", id: `${long.slice(1)}b` }),
    );
  });
});
