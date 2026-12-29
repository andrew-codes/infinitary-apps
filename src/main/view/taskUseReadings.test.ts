import { invokeContract } from "@shared/ipc";
import { RESOURCE_TASK_USE_DEMAND } from "@shared/resources";
import { describe, expect, it } from "vitest";
import { TASK_USE_READINGS, taskUseReadArgsFor } from "./taskUseReadings";

/**
 * Intent: INF-16323's approved plan, part idle-info - a task record's Use
 * cell names itself so the home may wait four seconds between rounds while it
 * is all that asks, and a window on an older home, which refuses the
 * argument, still reads the cell at that home's usual cadence.
 */
const USE = [RESOURCE_TASK_USE_DEMAND];

describe("a window names the Use cell's read only to a home that lists it", () => {
  it("keeps the argument for a home with the change, whose request takes it", () => {
    const args = taskUseReadArgsFor("inf:computers:resources", USE, [TASK_USE_READINGS]);
    expect(args).toBe(USE);
    expect(invokeContract["inf:computers:resources"].request.safeParse(args).success).toBe(true);
  });

  it("reads without it from an older home, as a plain full-rate read", () => {
    expect(taskUseReadArgsFor("inf:computers:resources", USE, [])).toEqual([]);
    expect(taskUseReadArgsFor("inf:computers:resources", USE, null)).toEqual([]);
  });

  it("leaves a plain read and every other request as they are", () => {
    const plain: unknown[] = [];
    expect(taskUseReadArgsFor("inf:computers:resources", plain, [])).toBe(plain);
    const steer = ["task-1", "words"];
    expect(taskUseReadArgsFor("inf:task:steer", steer, [])).toBe(steer);
  });

  it("is refused by the home's request shape for anything but the Use cell's name", () => {
    const request = invokeContract["inf:computers:resources"].request;
    expect(request.safeParse([]).success).toBe(true);
    expect(request.safeParse(["panel"]).success).toBe(false);
    expect(request.safeParse([RESOURCE_TASK_USE_DEMAND, "more"]).success).toBe(false);
  });
});
