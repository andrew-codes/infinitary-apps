import { REACH_PARTS_AT_ONCE } from "../../scripts/unit-repeats.ts";

/**
 * The branch check's jobs, in ci.yml's order: the three of INF-5577's review
 * and the browser tests beside them (INF-7808's velocity review, the
 * captain's pick "Run every browser test in its own job, beside the branch
 * check's other jobs").
 */
export const BRANCH_CHECK = ["code-checks", "reached-tests", "browser-tests", "build"];

/**
 * INF-5493: the job that runs the parts past the first of a wide change's
 * tests, a machine per part. INF-8593's velocity review, the captain's pick
 * "Start later test parts together with part 1; each part counts the parts
 * itself and ends at once when the change needs fewer": parts 2 to
 * REACH_PARTS_AT_ONCE start beside the branch check's other jobs.
 */
export const PARTS = "reached-tests-parts";
/** The branch check's own checkout of a pushed branch (ci.yml). */
export const BRANCH_CHECKOUT = "Check out the branch with main, the batches and the release tags";

/** The jobs a change starts on its own, in ci.yml's order: the branch check's and the parts that start at once. */
export const STARTED = ["code-checks", "reached-tests", "browser-tests", PARTS, "build"];

/** The parts PARTS starts, 2 to REACH_PARTS_AT_ONCE. */
export const AT_ONCE = Array.from({ length: REACH_PARTS_AT_ONCE - 1 }, (_, index) => index + 2);

/** INF-5493: the parts past REACH_PARTS_AT_ONCE, once the code checks counted them. */
export const WIDE = "reached-tests-wide-parts";
