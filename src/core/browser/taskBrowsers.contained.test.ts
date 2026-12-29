import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type FakePage, harness } from "../../../tests/helpers/taskBrowserStandIn";
import { WebSignIns } from "./webSignIns";

/**
 * The browser of a task whose commands run in a container (INF-18976's goal:
 * "its browser opens a page inside"), against the stand-in host. A page the
 * crewmate serves is on the container's loopback, and this computer may serve
 * another program at the same port, so no way to that port may lead here. The
 * real guard and engine are driven by tests/containers/task-container.spec.ts.
 */

const PAGE = "http://localhost:5173/account";

function world() {
  const dialed: number[] = [];
  const h = harness({
    signIns: new WebSignIns(scratchDir("infinitary-contained-sign-ins-"), () => 1_000),
    now: () => 1_000,
    inside: async (taskId) =>
      taskId === "t-contained"
        ? {
            probe: async () => "refused",
            connect: (port) => {
              dialed.push(port);
              return new PassThrough();
            },
          }
        : undefined,
  });
  return { ...h, dialed };
}

describe("a contained task's browser", () => {
  it("sends its loopback through its guard and into its own container, and no other task's does", async () => {
    const h = world();
    await h.browsers.forTask("t-contained").navigate({ url: PAGE });
    await h.browsers.forTask("t-worktree").navigate({ url: PAGE });
    const [contained, worktree] = h.pages as [FakePage, FakePage];
    expect(contained.opened.guardsLoopback).toBe(true);
    expect(worktree.opened.guardsLoopback).toBeUndefined();
    expect(h.guards[0]?.inside?.(5173)).toBeInstanceOf(PassThrough);
    expect(h.guards[1]?.inside?.(5173)).toBeUndefined();
    expect(h.dialed).toEqual([5173]);
  });

  it("never opens the container's address in the kept profile, whose pages reach this computer", async () => {
    for (const [taskId, opens] of [
      ["t-worktree", true],
      ["t-contained", false],
    ] as const) {
      const h = world();
      await h.browsers.forTask(taskId).navigate({ url: PAGE });
      const asked = await h.browsers.requestHelp(taskId, {
        site: "localhost:5173",
        reason: "The account page needs your sign-in",
        after: "read the account page",
        signIn: true,
      });
      if (asked.ok) await h.browsers.takeControl(taskId, asked.handle);
      const kept = h.pages.filter((page) => page.opened.kept);
      const allowed = kept.filter((page) => page.opened.allow({ url: PAGE, topLevel: true }));
      expect(allowed.length > 0, taskId).toBe(opens);
      expect(
        kept.some((page) => page.effects.includes(`load ${PAGE}`)),
        `${taskId} loaded`,
      ).toBe(opens);
    }
  });
});
