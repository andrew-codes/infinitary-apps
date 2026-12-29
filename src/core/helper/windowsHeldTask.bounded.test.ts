import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { lockFolder } from "./lock";
import { runWorkTask, workTaskState } from "./windowsHeldTask";
import type { Schtasks } from "./windowsTask";

/**
 * Formal verification, bounded check (#2404;
 * docs/helper/a-start-windows-holds-back.md): the app says a Windows PC's work
 * runs exactly when a run holds the work folder, whatever Task Scheduler
 * answers, and has the work started beside the task only while the task reads
 * held back and no run is there. Every combination of what Task Scheduler
 * takes, what its state reads and who starts a run is tried, at a start and at
 * the later reading of the state. A restart is not: it answers once the live
 * run is asked to end, before the next one holds the folder.
 */

const BOTH = [false, true];
const READS = ["held", "clear", "unknown", "none"] as const;
const CASES = BOTH.flatMap((takes) =>
  READS.flatMap((read) =>
    BOTH.flatMap((before) =>
      BOTH.flatMap((taskRuns) =>
        BOTH.map((keeperRuns) => ({ takes, read, before, taskRuns, keeperRuns })),
      ),
    ),
  ),
);

let release: (() => void) | null = null;
afterEach(() => {
  release?.();
  release = null;
});

describe("what the app says of a Windows PC's work", () => {
  it(`is that it runs exactly when a run holds the folder, in all ${CASES.length} cases`, async () => {
    for (const at of CASES) {
      const dataDir = scratchDir("held-cases-");
      let keeps = 0;
      const run = () => {
        release ??= lockFolder(dataDir);
      };
      if (at.before) run();
      const schtasks: Schtasks = Object.assign(
        async (args: readonly string[]) => {
          if (args[0] === "/Run" && at.takes && at.taskRuns) run();
          return { ok: at.takes, output: "" };
        },
        {
          startWaitMs: 0,
          ...(at.read === "none"
            ? {}
            : {
                held: {
                  read: async () => at.read as "held" | "clear" | "unknown",
                  keep: async () => {
                    keeps += 1;
                    if (at.keeperRuns) run();
                    return true;
                  },
                  letGo: async () => {},
                },
              }),
        },
      );
      const task = { label: "work", dataDir };
      const said = await runWorkTask(schtasks, task);
      const heldBack = at.takes && at.read === "held" && !at.before && !at.taskRuns;
      const runs = at.before || (at.takes && at.taskRuns) || (heldBack && at.keeperRuns);
      const wanted = runs ? "running" : !at.takes ? "failed" : heldBack ? "held" : "starting";
      expect({ at, said, keeps }).toEqual({ at, said: wanted, keeps: heldBack ? 1 : 0 });
      const later = await workTaskState(schtasks, task);
      expect({ at, later }).toEqual({ at, later: wanted });
      release?.();
      release = null;
    }
  });
});
