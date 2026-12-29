import type { LoadFillsGraphics } from "@shared/load";
import type { ComputerResourcesView } from "@shared/resources";
import type { TypedWake } from "../orchestrator/wakes";
import type { OverAskFacts } from "./overAskNotice";

const ONCE_PREFIX = "heavy-run-graphics:";

export type GraphicsRunFacts = LoadFillsGraphics & {
  kind: "heavy-run-graphics";
  /** The computer whose line holds the run, as the captain names it. */
  label: string;
  hold: string;
  /** The app moved the command its crewmate waited on to the background to deliver this. */
  moved?: true;
};

/** The wakes that reach a crewmate waiting on its own run, while the run still goes. */
export type LiveRunFacts = OverAskFacts | GraphicsRunFacts;

/**
 * Tells a task's crewmate, once per run, that its running heavy run has filled
 * the graphics chip of a computer someone uses (`fillsGraphics`). It only
 * informs: the crewmate alone knows whether the work can wait, and nothing here
 * stops, pauses or slows a run (INF-1621).
 */
export class GraphicsRunNotice {
  private readonly told = new Set<string>();

  constructor(
    private readonly options: {
      /** Whether the task is open or active, so a crewmate can hear it. */
      open: (taskId: string) => boolean;
      /** Whether the task's lane already took this once-name, across restarts. */
      woken: (taskId: string, once: string) => boolean;
      steer: (taskId: string, wake: TypedWake & { facts: GraphicsRunFacts }) => unknown;
    },
  ) {}

  observe(view: ComputerResourcesView): void {
    for (const { computerId, label, load } of view.computers) {
      if (load?.status !== "fresh") continue;
      for (const run of load.runs) {
        if (run.state !== "running" || !run.fillsGraphics) continue;
        const once = `${ONCE_PREFIX}${computerId ?? "home"}:${run.id}`;
        if (this.told.has(once) || !this.options.open(run.taskId)) continue;
        this.told.add(once);
        if (this.options.woken(run.taskId, once)) continue;
        this.options.steer(run.taskId, {
          facts: { kind: "heavy-run-graphics", label, hold: run.id, ...run.fillsGraphics },
          once,
        });
      }
    }
  }
}
