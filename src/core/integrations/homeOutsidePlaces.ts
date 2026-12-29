import type { JobManager } from "../jobs/jobManager";
import type { AppPaths } from "../paths";
import type { PanelOutsideData } from "../personal/panelOutsideData";
import type { InboxStore } from "../storage/inboxStore";
import type { ScheduleStore } from "../storage/scheduleStore";
import type { TaskService } from "../tasks/taskService";
import { type OutsidePlaces, ROWS_READ_EVERY_MS, rowPlace } from "./outsidePlaces";
import { FIRSTMATE_READER, type OutsideReads } from "./outsideReads";
import { OverflowWords } from "./overflowWords";
import type { OutsideDue } from "./savedOutsideData";

export type HomePlaces = {
  paths: Pick<AppPaths, "overflowDir">;
  outsideReads: Pick<OutsideReads, "overflow" | "keepOverflow">;
  panelOutside: Pick<PanelOutsideData, "sweep" | "deleteAll">;
  tasks: Pick<TaskService, "rewriteOutsideEvents"> & {
    delivery: Pick<TaskService["delivery"], "rewriteOutsideAsks">;
  };
  scheduleStore: Pick<ScheduleStore, "rewriteRuns">;
  inbox: Pick<InboxStore, "rewritePending">;
  jobs: Pick<JobManager, "runningOutputs">;
  /** A kept ask's words changed, which its card draws a place's question from (`placeQuestion.ts`). */
  asksChanged: () => void;
  now: () => number;
  log: (line: string) => void;
};

/** The pass of each place on the first mate's computer that no conversation keeps. */
export function homeOutsidePlaces(home: HomePlaces): OutsidePlaces {
  const { now, log } = home;
  const overflow = new OverflowWords({
    dir: home.paths.overflowDir,
    reads: home.outsideReads,
    running: () => home.jobs.runningOutputs(),
    now,
    log,
  });
  const cutoffs = (due: OutsideDue) => new Map(due.kinds.map((kind) => [kind.label, kind.until]));
  return {
    overflow: {
      sweep: (due) => overflow.sweep(due),
      delete: async (due) => {
        await overflow.delete(due);
        return new Set();
      },
    },
    panels: {
      sweep: (due) => home.panelOutside.sweep(cutoffs(due)),
      delete: async (due, every) => {
        await (every ? home.panelOutside.deleteAll() : home.panelOutside.sweep(cutoffs(due)));
        return new Set();
      },
    },
    "waiting-messages": rowPlace({ now, rewrite: (scrub) => home.inbox.rewritePending(scrub) }),
    // A rule's events reach the first mate, so its runs count as that conversation's.
    "rule-runs": rowPlace({
      now,
      everyMs: ROWS_READ_EVERY_MS,
      rewrite: (scrub) =>
        new Set(home.scheduleStore.rewriteRuns(scrub) > 0 ? [FIRSTMATE_READER] : []),
    }),
    timeline: rowPlace({
      now,
      everyMs: ROWS_READ_EVERY_MS,
      rewrite: (scrub) => home.tasks.rewriteOutsideEvents(scrub),
    }),
    "kept-asks": rowPlace({
      now,
      everyMs: ROWS_READ_EVERY_MS,
      rewrite: (scrub) => {
        const changed = home.tasks.delivery.rewriteOutsideAsks(scrub);
        if (changed?.size) home.asksChanged();
        return changed;
      },
    }),
  };
}
