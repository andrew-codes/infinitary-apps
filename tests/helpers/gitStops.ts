import { vi } from "vitest";
import * as commands from "../../src/core/workspace/git";
import * as branches from "../../src/core/workspace/taskBranches";
import { stopPoints } from "./stopPoints";

/** Pause before a real Git write, never inside the OS process or after its failure handler. */
export function gitStops(steps: Record<string, ((args: string[]) => boolean) | "mark">) {
  const entries = Object.entries(steps);
  return stopPoints(Object.keys(steps)).map(({ step, interrupt }) => ({
    step,
    async stop(run: () => Promise<unknown>) {
      const real = commands.git;
      const spy = vi.spyOn(commands, "git");
      // Stop outside the per-repository queue. A new process has no previous writer to wait for.
      const mark = branches.markTaskBranch;
      const marking = vi.spyOn(branches, "markTaskBranch");
      try {
        await interrupt((before) => {
          marking.mockImplementation(async (...args) => {
            await before(entries.findIndex(([, matches]) => matches === "mark"));
            return mark(...args);
          });
          spy.mockImplementation(async (dir, args, options) => {
            const at = entries.findIndex(([, matches]) => matches !== "mark" && matches(args));
            if (at >= 0) await before(at);
            return real(dir, args, options);
          });
          return run();
        });
      } finally {
        spy.mockRestore();
        marking.mockRestore();
      }
    },
  }));
}
