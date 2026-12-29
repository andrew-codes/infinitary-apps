/**
 * Which first tries of an alpha cut's checks failed, for the second try each
 * gets on a new machine (docs/alpha.md, "Failed alpha checks").
 * linux-packages.yml, mac-installer.yml and mac-update.yml each run their first
 * tries with their failure tolerated, so GitHub reports those jobs to the ones
 * behind them as passed. This reader, which each runs after them, is what
 * keeps a failure from passing: it reads how each first try ended from the
 * run's own jobs, hands the failed ones to the second tries, and throws,
 * failing the cut, whenever it cannot say that all the others passed.
 */
import { cutFailures, SECOND_TRIES } from "./batch-stop.mjs";

const FAILED = ["failure", "timed_out"];

const lastPart = (name) => name.split(" · ").at(-1);

const attemptJobs = (github, context, attempt) =>
  github.paginate(github.rest.actions.listJobsForWorkflowRunAttempt, {
    ...context.repo,
    run_id: context.runId,
    attempt_number: attempt,
    per_page: 100,
  });

/**
 * Writes one output for each of `calls`, its key in `SECOND_TRIES`: the failed
 * first tries as the second try's matrix rows, `[]` when every one passed. The
 * jobs behind it read anything but `[]` as a second try to run, so an output
 * GitHub lost never passes for `[]`.
 */
export async function readFirstTries({
  github,
  context,
  core,
  attempt,
  calls,
  everyMs = 15_000,
  patienceMs = 5 * 60_000,
}) {
  const wanted = calls.flatMap((call) => SECOND_TRIES[call].map((row) => ({ call, row })));
  const started = Date.now();
  for (;;) {
    const jobs = await attemptJobs(github, context, attempt);
    const tries = wanted.map(({ call, row }) => ({
      call,
      row,
      found: jobs.filter((job) => lastPart(job.name) === row.name),
    }));
    const unended = tries.filter(({ found }) => found.length !== 1 || found[0].status !== "completed");
    if (unended.length) {
      // Every first try ended before this job started, but GitHub can list one as running a little longer.
      if (Date.now() - started >= patienceMs) {
        throw new Error(
          `GitHub lists no single ended job for ${unended.map(({ row }) => row.name).join(", ")}, so this cut cannot pass.`,
        );
      }
      core.info(`GitHub does not list ${unended.length} of the first tries as ended yet; reading again.`);
      await new Promise((resolve) => setTimeout(resolve, everyMs));
      continue;
    }
    const ended = tries.map(({ call, row, found }) => ({ call, row, conclusion: found[0].conclusion }));
    const failed = ended.filter(({ conclusion }) => FAILED.includes(conclusion));
    const unknown = ended.filter(({ conclusion }) => conclusion !== "success" && !FAILED.includes(conclusion));
    if (unknown.length) {
      throw new Error(
        `${unknown.map(({ row, conclusion }) => `${row.name} ended ${conclusion}`).join(", ")}, which no second try answers, so this cut cannot pass.`,
      );
    }
    // A stopped cut's stop jobs may already have passed the second tries' groups, so one started now would run on.
    const stopping = failed.length ? cutFailures(jobs, true) : [];
    if (stopping.length) {
      throw new Error(`This cut stops because ${stopping.join(", ")} failed, so no second try starts.`);
    }
    for (const { row } of failed) core.warning(`${row.name} failed once and runs once more on a new machine.`);
    if (!failed.length) core.info("Every first try passed.");
    for (const call of calls) {
      core.setOutput(call, JSON.stringify(failed.filter((each) => each.call === call).map(({ row }) => row)));
    }
    return;
  }
}
