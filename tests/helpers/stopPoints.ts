import { deferred } from "./deferred";

/** Each case leaves a real prefix of the operation on disk for its restart owner. */
export function stopPoints<const Step>(steps: readonly Step[]) {
  return steps.map((step, index) => ({
    step,
    index,
    /** A synchronous write-ahead journal calls this hook before recording the next write. */
    async cut(run: (before: (at: number) => void) => Promise<unknown>) {
      const cut = new Error(`Stopped before step ${index}`);
      let reached = false;
      try {
        await run((at) => {
          if (at === index) {
            reached = true;
            throw cut;
          }
        });
      } catch (caught) {
        if (caught !== cut) throw caught;
      }
      if (!reached) throw new Error(`Operation missed step ${index}`);
    },
    /** Throwing into a Git operation would run failure cleanup that never runs on a quit. */
    async interrupt(run: (before: (at: number) => Promise<void>) => Promise<unknown>) {
      const stopped = deferred<void>();
      await Promise.race([
        stopped.promise,
        run(async (at) => {
          if (at !== index) return;
          stopped.resolve();
          await new Promise<never>(() => {});
        }).then(() => {
          throw new Error(`Operation finished without reaching stop ${index}`);
        }),
      ]);
    },
  }));
}
