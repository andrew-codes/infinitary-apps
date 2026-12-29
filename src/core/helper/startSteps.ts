/**
 * Names each step of a work run's start in its log before the step runs
 * (docs/helper/a-start-that-goes-no-further.md). From the folder's lock to
 * the crew job the start is one stretch on the main thread, so a system call
 * that never answers there stops every timer and guard that could say so:
 * the step has to be on disk before it begins.
 */
export function startSteps(log: (line: string) => void): (step: string) => void {
  const began = performance.now();
  // i18n-exempt: a line in this computer's own log, never shown
  return (step) => log(`[start] ${step} (${Math.round(performance.now() - began)} ms)`);
}
