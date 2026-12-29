/** The signing job's checked zip, found while that job still builds the disk
 * image (release.yml's `zip` job; docs/alpha.md, "The update check").
 *
 * The signing job uploads its checked zip as an artifact of its own,
 * `release-handoff-<attempt>-zip`, minutes before it finishes the disk image
 * (INF-3193). A job's outputs reach later jobs only once it ends, so the
 * update check, which reads only the zip, would wait for the disk image too.
 * This reads the run instead: the artifact appears once its upload finished,
 * and one made since the signing job's latest execution started is its own, so
 * a zip an earlier execution left is never taken for this one. The names'
 * attempts cannot tell: GitHub lists a job it did not run again under the new
 * attempt's number, keeping its start time, while its artifacts keep the old
 * number (run 51522692388).
 */
import { splitLevel } from "./ci-job-names.mjs";

/** The signing job's purpose, after its trigger (release.yml's `release` job). */
export const SIGNING_JOB = "Build, sign and notarize (Mac)";

/** The checked zip's artifact name, which ends in the attempt that made it. */
export const ZIP_ARTIFACT = /^release-handoff-\d+-zip$/;

/**
 * Reads run `runId` every `pauseMs` until the signing job's checked zip is
 * listed, and answers its artifact id. It fails once the signing job ended
 * with no zip made since it started, as when it ended skipped or cancelled.
 */
export async function findSignedZip({
  github,
  repo,
  runId,
  pauseMs = 30_000,
  pause = (ms) => new Promise((done) => setTimeout(done, ms)),
  log = (line) => console.log(line),
}) {
  for (;;) {
    const jobs = await github.paginate(github.rest.actions.listJobsForWorkflowRun, {
      ...repo,
      run_id: runId,
      filter: "latest",
      per_page: 100,
    });
    const signing = jobs.find((job) => splitLevel(job.name)?.purpose === SIGNING_JOB);
    if (signing) {
      const artifacts = await github.paginate(github.rest.actions.listWorkflowRunArtifacts, {
        ...repo,
        run_id: runId,
        per_page: 100,
      });
      // A job not started yet has no start time, so nothing counts as its own.
      const started = Date.parse(signing.started_at);
      const [zip] = artifacts
        .filter((each) => ZIP_ARTIFACT.test(each.name) && !each.expired && Date.parse(each.created_at) >= started)
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
      if (zip) {
        log(`The signing job's checked zip is artifact ${zip.id}, ${zip.name}.`);
        return zip.id;
      }
      if (signing.status === "completed")
        throw new Error(`The signing job ended ${signing.conclusion} with no checked zip listed since it started at ${signing.started_at}.`);
      log(`The signing job has not listed its checked zip yet; reading again in ${pauseMs / 1000}s.`);
    } else log(`This run lists no signing job yet; reading again in ${pauseMs / 1000}s.`);
    await pause(pauseMs);
  }
}
