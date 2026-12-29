/**
 * The checks of an alpha cut that passed only on a second look (docs/alpha.md,
 * "Failed alpha checks"). A test file that fails once in a cut runs three more
 * rounds in the job that failed, and the job passes when every round does. That
 * file no longer stops the cut, but its first failure still has a cause to
 * repair, so the release's record names it, and release.yml starts
 * cut-second-look.yml, also when another job stopped the cut. That run names
 * the cut, the file, the job and the first failure's log.
 *
 * A Linux package check, the signed Mac test copies and the published-alpha
 * update check run once more on a new machine instead (batch-stop.mjs,
 * `SECOND_TRIES`). One that passed there is named the same way, with the log of
 * the job that failed first.
 *
 * Which checks those are is read from the cut's own jobs, never from what the
 * run was told: a job names one by the step it confirmed its files in, and its
 * log names each file and holds that file's first failure; a second try is a
 * job of its own, named after the first.
 */
import { JOB_CONFIRM_STEPS, SECOND_TRY } from "./batch-stop.mjs";
import { waitOutGitHub } from "./github-patience.mjs";

/** The workflow a cut with a second look starts. */
export const SECOND_LOOK_WORKFLOW = "cut-second-look.yml";

/**
 * The step windows.yml's Windows-only tests end with once a file passed its
 * confirm. That job runs its files and their confirms in one step, so this
 * second step is what the run's jobs list says of it.
 */
export const WINDOWS_CONFIRM_STEP = "Name the Windows-only tests that passed on their confirm";

const CONFIRM_STEPS = [...JOB_CONFIRM_STEPS, WINDOWS_CONFIRM_STEP];

const LOG_PREFIX = /^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z /;
// biome-ignore lint/suspicious/noControlCharactersInRegex: a terminal's color codes start with ESC
const COLORS = /\u001b\[[0-9;]*m/g;
// The warning a passed confirm leaves (verify.yml, source-journeys.yml and
// windows.yml), as a job's log keeps it. The step's own script, which the log
// prints first, holds the same words with no ##[warning] before them.
const PASSED = /^##\[warning\](.+) failed once and passed three more rounds on the same version\.$/;
// scripts/batch-confirm.ts's `roundLine`.
const FIRST_ROUND = /^Confirm round 1 of \d+: /;

// Vitest closes each failure with a rule counting it, and Playwright with the
// next failure's heading or the closing counts. Playwright's attachments say
// where files were on a machine that is gone.
const VITEST_END = /^⎯+\[\d+\/\d+\]⎯/;
const PLAYWRIGHT_FAILURE = /^\s*\d+\) \[/;
const PLAYWRIGHT_END = /^\s*(?:\d+\) \[|\d+ (?:failed|flaky|skipped|passed|did not run|interrupted)\b|attachment #\d+:|Error Context:)/;

const FAILURE_LINES = 60;
const TAIL_LINES = 40;

const plainLines = (log) =>
  log.split("\n").map((raw) => raw.replace(LOG_PREFIX, "").replace(COLORS, "").trimEnd());

/** The lines from `start` to the first later one `end` matches, that one left out. */
function block(lines, start, end) {
  const length = lines.slice(start + 1).findIndex((line) => end.test(line));
  return lines.slice(start, length < 0 ? undefined : start + 1 + length);
}

/** `file`'s failures in `lines`, the job's log up to its confirm, or the log's last lines when none is set out. */
function firstFailure(lines, file) {
  const name = file.split("/").at(-1);
  const failures = lines.flatMap((line, at) => {
    if (!line.includes(name)) return [];
    if (/^\s*FAIL\s/.test(line)) return [block(lines, at, VITEST_END)];
    return PLAYWRIGHT_FAILURE.test(line) ? [block(lines, at, PLAYWRIGHT_END)] : [];
  });
  const found = failures.length ? failures.flat().slice(0, FAILURE_LINES) : lines.slice(-TAIL_LINES);
  return found.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Each test file a job's log says passed only on its confirm, with its first failure as the log printed it. */
export function confirmedFiles(log) {
  const lines = plainLines(log);
  let round = -1;
  return lines.flatMap((line, at) => {
    if (FIRST_ROUND.test(line)) round = at;
    const files = PASSED.exec(line)?.[1]?.split(/\s+/) ?? [];
    return files.map((file) => ({ file, failure: firstFailure(lines.slice(0, round < 0 ? at : round), file) }));
  });
}

/** A failed job's log up to its first error line, which is where its first failed step ended. */
function failedLog(log) {
  const lines = plainLines(log);
  const error = lines.findIndex((line) => line.startsWith("##[error]"));
  return lines.slice(0, error < 0 ? undefined : error + 1).slice(-TAIL_LINES).join("\n").trim();
}

/** Whether a job ran a confirm that passed, however the job itself ended. */
export const lookedTwice = (job) =>
  job.steps?.some((step) => CONFIRM_STEPS.includes(step.name) && step.conclusion === "success") ?? false;

/** A job's own name, without its callers' or the trigger it leads with. */
const own = (name) => name.split(" / ").at(-1).split(" · ").slice(1).join(" · ") || name;

/**
 * Every second look of `run`: the job's name and page, the test file, and its
 * first failure. A job whose log GitHub cannot give, or names no file, is one
 * second look with neither. A second try that passed is one second look, with
 * the first try's name, page and failure and the second try's page in `again`.
 * With `attempt`, only that attempt's own: a rerun lists the jobs it did not
 * run again under new ids with the times they first ran at, and the attempt
 * that ran them already named them.
 */
export async function readSecondLooks({ github, owner, repo, run, attempt }) {
  const at = { owner, repo, run_id: run };
  let listed;
  let since = Number.NEGATIVE_INFINITY;
  if (attempt) {
    const { data } = await github.rest.actions.getWorkflowRunAttempt({ ...at, attempt_number: attempt });
    listed = await github.paginate(github.rest.actions.listJobsForWorkflowRunAttempt, {
      ...at,
      attempt_number: attempt,
      per_page: 100,
    });
    since = Date.parse(data.run_started_at);
  } else {
    listed = await github.paginate(github.rest.actions.listJobsForWorkflowRun, { ...at, filter: "latest", per_page: 100 });
  }
  const jobs = attempt ? listed.filter((job) => Date.parse(job.started_at) >= since) : listed;
  // Null when GitHub cannot give it: the jobs already say which looked twice, so only its words are unknown.
  const logOf = async (job) => {
    try {
      const { data: log } = await github.rest.actions.downloadJobLogsForWorkflowRun({ owner, repo, job_id: job.id });
      return typeof log === "string" ? log : Buffer.from(log).toString("utf8");
    } catch {
      return null;
    }
  };
  const looks = [];
  for (const job of jobs) {
    const again = own(job.name);
    if (again.startsWith(SECOND_TRY) && job.conclusion === "success") {
      const name = again.slice(SECOND_TRY.length);
      const first = listed.find((each) => own(each.name) === name);
      const log = first ? await logOf(first) : null;
      looks.push({
        job: name,
        url: first?.html_url ?? job.html_url,
        file: null,
        failure: log === null ? null : failedLog(log),
        again: job.html_url,
      });
      continue;
    }
    if (!lookedTwice(job)) continue;
    const look = { job: again, url: job.html_url };
    const log = await logOf(job);
    const files = log === null ? [] : confirmedFiles(log);
    if (files.length) looks.push(...files.map((found) => ({ ...look, ...found })));
    else looks.push({ ...look, file: null, failure: null });
  }
  return looks;
}

const said = (look) =>
  look.again ? `${look.job} on a new machine` : `${look.file ?? "a test file its log could not name"} (${look.job})`;

/** The second looks in one line, for the release's record; empty when there was none. */
export function recordLine(looks) {
  const files = looks.filter((look) => !look.again).map(said);
  const tries = looks.filter((look) => look.again).map((look) => look.job);
  return [
    ...(files.length ? [`Passed only on a second look, three more rounds after one failure: ${files.join("; ")}.`] : []),
    ...(tries.length ? [`Passed only on a second try, on a new machine after one failure: ${tries.join("; ")}.`] : []),
  ].join(" ");
}

/** What the record says when the second looks could not be read. */
export const UNREAD = "Whether a check passed only on a second look could not be read.";

/** The second looks as a run's name carries them: as many as fit, then how many more. */
export function runNameChecks(looks, limit = 180) {
  const names = looks.map(said);
  let shown = names.length;
  const text = () => {
    const left = names.length - shown;
    return `${names.slice(0, shown).join("; ")}${left ? `; and ${left} more` : ""}`;
  };
  while (shown > 1 && text().length > limit) shown -= 1;
  return text();
}

// The two steps inside a cut wait less than GitHub's usual patience: the
// uploads, and main's next check, wait behind them.
const CUT_PATIENCE = { pauseMs: 15_000, patienceMs: 3 * 60_000 };

/** The upload job's step: the output `record`, the release record's line on this run's second looks. */
export async function recordSecondLooks({ github, context, core }) {
  // Written first, so a reading that fails or runs out of the step's time still leaves its own answer.
  core.setOutput("record", UNREAD);
  waitOutGitHub(github, { patience: CUT_PATIENCE, log: core.info });
  const record = recordLine(await readSecondLooks({ github, ...context.repo, run: context.runId }));
  core.info(record || "Every check passed on its first run.");
  core.setOutput("record", record);
}

/** release.yml's second-look job: starts cut-second-look.yml when a check of this attempt passed only on a second look. */
export async function startSecondLook({ github, context, core, cut, attempt }) {
  waitOutGitHub(github, { patience: CUT_PATIENCE, log: core.info });
  const looks = await readSecondLooks({ github, ...context.repo, run: context.runId, attempt });
  if (!looks.length) {
    core.info("No check of this attempt passed on a second look, so nothing starts.");
    return;
  }
  await github.rest.actions.createWorkflowDispatch({
    ...context.repo,
    workflow_id: SECOND_LOOK_WORKFLOW,
    ref: context.ref,
    inputs: { cut, run: String(context.runId), attempt: String(attempt), checks: runNameChecks(looks) },
  });
  core.notice(`${recordLine(looks)} ${SECOND_LOOK_WORKFLOW} names each with its first failure.`);
}

// A fence longer than any run of backticks inside it, so a failure that prints one stays in its block.
function fenced(text) {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map(([ticks]) => ticks.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}text\n${text}\n${fence}`;
}

/** cut-second-look.yml's job: names each second look of a cut's attempt, with its first failure, in the summary and the log. */
export async function nameSecondLooks({ github, context, core, cut, run, attempt }) {
  waitOutGitHub(github, { log: core.info });
  const looks = await readSecondLooks({ github, ...context.repo, run, attempt });
  if (!looks.length) {
    core.setFailed(`Attempt ${attempt} of run ${run} has no check that passed on a second look.`);
    return;
  }
  const page = `${context.serverUrl}/${context.repo.owner}/${context.repo.repo}/actions/runs/${run}/attempts/${attempt}`;
  const parts = looks.map((look) =>
    [
      `### ${look.again ? look.job : (look.file ?? "A test file its log could not name")}`,
      look.again
        ? `[Failed once](${look.url}), then [passed on a second try](${look.again}) on a new machine.`
        : `Failed once, then passed three more rounds in the same job: [${look.job}](${look.url}).`,
      look.failure ? `The first failure's log:\n\n${fenced(look.failure)}` : "Its log could not be read here; the job's page has it.",
    ].join("\n\n"),
  );
  await core.summary.addRaw(`## Second look in ${cut}\n\nThe cut: ${page}\n\n${parts.join("\n\n")}\n`).write();
  core.info(`Cut: ${cut} ${page}`);
  for (const look of looks) {
    const what = look.again
      ? `Check: ${look.job}, which passed on a second try on a new machine ${look.again}\nFirst try: ${look.url}`
      : `Test file: ${look.file ?? "not named by the log"}\nJob: ${look.job} ${look.url}`;
    core.info(`\n${what}\nFirst failure:`);
    // Each line keeps a mark before it, so no line of a test's own output is read as a workflow command.
    for (const line of (look.failure ?? "The log could not be read.").split("\n")) core.info(`| ${line.replaceAll("##[", "[")}`);
  }
}
