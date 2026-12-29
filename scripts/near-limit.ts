/**
 * Repo rule (INF-19681, the captain's pick "Build it at 85%"): an edited unit test, or a phone part a branch's check
 * ran, whose slowest passing run used more than 85% of its time limit fails that change's own check. Such a test
 * passes there and later runs out of time in a batch or a release that holds other changes
 * (docs/testing/near-limit-tests.md).
 */

/** Of the changes counted from GitHub, a line at 80% would have stopped about 6 in 100, and one at 85% about 2. */
const NEAR_LIMIT_PERCENT = 85;

export const NEAR_LIMIT_ADVICE =
  "Split the test or make it do less work. A test docs/test-cohorts.md covers takes the limit that page’s rule gives.";

/** What one passing run of a test used of its limit, on the clock that limit reads. */
export type LimitUse = { test: string; usedMs: number; limitMs: number };

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

/**
 * The lines that name each test whose slowest passing run is past the line, nearest its limit first, then the advice;
 * none when every test keeps its room.
 */
export function nearLimitLines(runs: readonly LimitUse[]): string[] {
  const share = ({ usedMs, limitMs }: LimitUse) => usedMs / limitMs;
  const slowest = new Map<string, LimitUse>();
  for (const run of runs) {
    const kept = slowest.get(run.test);
    if (!kept || share(run) > share(kept)) slowest.set(run.test, run);
  }
  const near = [...slowest.values()]
    .filter(({ usedMs, limitMs }) => usedMs * 100 > limitMs * NEAR_LIMIT_PERCENT)
    .toSorted((a, b) => share(b) - share(a));
  if (near.length === 0) return [];
  return [
    `The slowest passing run of these tests used more than ${NEAR_LIMIT_PERCENT}% of its time limit:`,
    ...near.map(
      (run) =>
        `- ${run.test}: ${seconds(run.usedMs)} of ${seconds(run.limitMs)} (${(share(run) * 100).toFixed(1)}%)`,
    ),
    NEAR_LIMIT_ADVICE,
  ];
}
