import { PassSteps, type StepRunner } from "../freeze/passSteps";
import { printSlowPass, Ticker, tickPeriodFor } from "./ticker";

/**
 * The host's one clock and one interval (P5, docs/architecture.md §17):
 * the watchdog, the idle ladder, the sweeps and the schedules register
 * on it, and the stores they compare against read its clock. Dev/e2e may
 * shorten its period, so a journey waiting on a pass need not wait out
 * the minute; a packaged build always ticks at the design's.
 */
export function openHomeTicker({
  packaged,
  holdUpdates,
}: {
  packaged: boolean;
  /** Holds the presentation pass while a pass sweeps; the answer lets it go. */
  holdUpdates: () => () => void;
}): { ticker: Ticker; passSteps: PassSteps; step: StepRunner } {
  // The freeze recorder times each pass and the work it sets off as steps
  // (docs/freeze-recorder.md, "The minute pass's steps").
  const passSteps = new PassSteps();
  const step: StepRunner = (name, run, options) => passSteps.run(name, run, options);
  const ticker = new Ticker({
    periodMs: tickPeriodFor(packaged, process.env),
    betweenPasses: () => new Promise((resolve) => setImmediate(resolve)),
    sweep: holdUpdates,
    measured: printSlowPass,
    steps: passSteps,
  });
  return { ticker, passSteps, step };
}
