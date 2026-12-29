import type { LoadDemand, LoadOverAsk } from "@shared/load";
import type { ComputerResourcesView } from "@shared/resources";
import type { TypedWake } from "../orchestrator/wakes";
import { OVER_ASK_TIMES } from "./overAsk";

const ONCE_PREFIX = "heavy-run-over-ask:";

/** What a run is over, one resource to a wake. */
export type OverAskUse =
  | ({ resource: "memory" } & NonNullable<LoadOverAsk["memory"]>)
  | ({ resource: "processors" } & NonNullable<LoadOverAsk["processors"]>);

export type OverAskFacts = {
  kind: "heavy-run-over-ask";
  /** The computer whose line holds the run, as the captain names it. */
  label: string;
  hold: string;
  demand: LoadDemand;
  use: OverAskUse;
  /** The app moved the command its crewmate waited on to the background to deliver this. */
  moved?: true;
};

/**
 * Tells a task's crewmate that its running heavy run is far over its ask, once
 * for each level of each resource (`overAsk`). A run that passed several levels
 * hears only the highest, and the lower ones never after it. It needs no
 * waiting run, no memory pressure and no scheduler, and only informs: nothing
 * here stops, pauses or re-queues a run (INF-1621).
 */
export class OverAskNotice {
  /** The highest level told of each run and resource, by the once-name less its level. */
  private readonly told = new Map<string, number>();

  constructor(
    private readonly options: {
      /** Whether the task is open or active, so a crewmate can hear it. */
      open: (taskId: string) => boolean;
      /** Whether the task's lane already took this once-name, across restarts. */
      woken: (taskId: string, once: string) => boolean;
      steer: (taskId: string, wake: TypedWake & { facts: OverAskFacts }) => unknown;
    },
  ) {}

  observe(view: ComputerResourcesView): void {
    for (const { computerId, label, load } of view.computers) {
      if (load?.status !== "fresh") continue;
      for (const run of load.runs) {
        if (run.state !== "running" || !run.overAsk) continue;
        const { memory, processors } = run.overAsk;
        const uses: OverAskUse[] = [
          ...(memory ? [{ resource: "memory" as const, ...memory }] : []),
          ...(processors ? [{ resource: "processors" as const, ...processors }] : []),
        ];
        for (const use of uses) {
          const name = `${ONCE_PREFIX}${computerId ?? "home"}:${run.id}:${use.resource}:`;
          if ((this.told.get(name) ?? 0) >= use.times || !this.options.open(run.taskId)) continue;
          this.told.set(name, use.times);
          const heard = OVER_ASK_TIMES.some(
            (times) => times >= use.times && this.options.woken(run.taskId, `${name}${times}`),
          );
          if (heard) continue;
          const facts: OverAskFacts = {
            kind: "heavy-run-over-ask",
            label,
            hold: run.id,
            demand: run.demand,
            use,
          };
          this.options.steer(run.taskId, { facts, once: `${name}${use.times}` });
        }
      }
    }
  }
}
