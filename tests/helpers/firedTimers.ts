/**
 * Timers a test fires itself, standing in for `setTimeout` where an owner takes a `schedule`
 * option, such as the batches' turn waits and the home's limit on a request.
 */
export function firedTimers() {
  let clock = 0;
  const armed: { due: number; run: () => void }[] = [];
  return {
    schedule: (ms: number, run: () => void) => {
      const timer = { due: clock + ms, run };
      armed.push(timer);
      return () => {
        armed.splice(armed.indexOf(timer), 1);
      };
    },
    /** Moves this clock on and fires each timer that came due, in the order they come due. */
    advance(ms: number) {
      clock += ms;
      for (const timer of armed.filter((each) => each.due <= clock).sort((a, b) => a.due - b.due))
        if (armed.includes(timer)) {
          armed.splice(armed.indexOf(timer), 1);
          timer.run();
        }
    },
    now: () => clock,
  };
}
