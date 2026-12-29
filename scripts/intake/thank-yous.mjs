/**
 * Thanks the author of each outside issue and merged outside pull request once their work is out,
 * with no model (docs/outside-intake.md, "Thanked on GitHub"). It finds what a release people can
 * get holds, from the lines main's commits carry (`outside-issue.mjs`), fills the page's template,
 * and posts as this repository's workflow account.
 *
 * Every item is read again just before its write and judged from those facts alone, and main's
 * setting is read just before the first write. A reply is sent once whatever GitHub answers, and a
 * later run knows a reply that landed by its mark, so running this again posts nothing twice.
 */

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { isRegistryItem, PR_WELCOME, RELEASED } from "../intake-labels.mjs";
import { applyDisposition, readMark } from "../triage-mark.mjs";
import { checkDraft, readMethodTemplates, renderThankYouBody, renderWelcomeRelease } from "./draft-check.mjs";
import { isComplete, outsideIssueWork } from "./outside-issue.mjs";
import { isAutomation, isBotCrewReply, loginOf, WRITES } from "./outside.mjs";
import { appOfLine, DESKTOP, publicRelease, readStore } from "./public-release.mjs";
import { GITHUB_THANKS, readThanksSetting, SETTING_FILE } from "./sending.mjs";
import { gitHubReader } from "./shadow/github.mjs";
import { readReleases } from "./shadow/releases.mjs";

const DAY = 86_400_000;
/** An item whose newest work is older than this is left to the rounds, so no run digs up an old one. */
const LOOK_BACK = 90 * DAY;
const PAGE = 100;
/** GitHub lists at most 1,000 releases. */
const RELEASE_PAGES = 10;
/** GitHub asks for at least a second between writes that notify people. */
const PAUSE_MS = 1_000;
/** A post still unanswered then may have landed, so it is never sent again. */
const WRITE_TIMEOUT_MS = 60_000;
const LABEL_TRIES = 3;
/** The maintainers' own reports from the app read as outside ones, as intake's list has them. */
const FROM_APP = "from-app";
const TURNED_DOWN = new Set(["not_planned", "duplicate"]);

/** A reader of what an account may write, asking GitHub once for each account. */
export function permissionReader(gh) {
  const known = new Map();
  return async (login) => {
    if (!known.has(login)) known.set(login, WRITES.has((await gh.read(`/{repo}/collaborators/${encodeURIComponent(login)}/permission`)).permission));
    return known.get(login);
  };
}

/** One item's facts as GitHub has them now; of its comments only who, when and which mark, never words. */
export async function readItem(gh, number, canWrite) {
  const { crewmateLine } = readMethodTemplates();
  const issue = await gh.read(`/{repo}/issues/${number}`);
  const comments = [];
  for (const comment of await gh.readAll(`/{repo}/issues/${number}/comments?per_page=${PAGE}`)) {
    const byWorkflow = isBotCrewReply(comment, crewmateLine);
    // Any other bot's note counts on neither side.
    if (!byWorkflow && isAutomation(comment)) continue;
    const crew = byWorkflow || (await canWrite(loginOf(comment)));
    comments.push({ crew, at: Date.parse(comment.created_at), mark: crew ? readMark(comment.body) : null });
  }
  const labels = (issue.labels ?? []).map((label) => (typeof label === "string" ? label : label.name));
  return {
    number,
    kind: issue.pull_request ? "pull" : "issue",
    author: loginOf(issue),
    outside: !isAutomation(issue) && (labels.includes(FROM_APP) || !(await canWrite(loginOf(issue)))),
    state: issue.state,
    stateReason: issue.state_reason ?? null,
    locked: Boolean(issue.locked),
    merged: Boolean(issue.pull_request?.merged_at),
    createdAt: Date.parse(issue.created_at),
    labels,
    comments,
  };
}

const newest = (comments) => comments.reduce((last, each) => (last === null || each.at >= last.at ? each : last), null);

/**
 * What to do with one item: `thank`, `part` for the unmarked reply that says part of it shipped,
 * `mark` for a thank-you that landed without its label, `wait` for a later run, `round` for the
 * day's first round, or `skip`; each but the first two with why. `work` is the item's
 * `{ lines, broken }` and `out` where it is public (`publicRelease`).
 */
export function judge({ item, work, out }) {
  const say = (what, why) => ({ do: what, why });
  if (isRegistryItem(item.labels)) return say("skip", "the registry answers it");
  if (!item.outside) return say("skip", "its author is not from outside");
  if (item.locked) return say("skip", "its conversation is locked");
  if (item.kind === "pull" && !item.merged) return say("skip", "it did not merge");
  if (item.labels.includes(RELEASED)) return say("skip", "it was already thanked");
  if (item.labels.includes("declined")) return say("skip", "it was declined");
  if (item.state === "closed" && TURNED_DOWN.has(item.stateReason)) return say("skip", "it is closed as not planned");
  const crew = newest(item.comments.filter((each) => each.crew));
  const outside = newest(item.comments.filter((each) => !each.crew));
  if (crew?.mark === "declined") return say("skip", "it was declined");
  if (outside && !(crew && crew.at > outside.at)) return say("skip", "someone wrote on it after the last reply, so a round reads it");
  if (item.comments.some((each) => each.mark === RELEASED)) return say("mark", "its thank-you landed without its label");
  if (work.broken) return say("round", "a commit's Outside-issue line does not read as one");
  if (work.lines.length === 0) return say("round", "no commit names it");
  if (item.kind === "issue" && work.lines.every((line) => Date.parse(line.committedAt) < item.createdAt)) return say("round", "all of its work is older than it");
  const whole = isComplete(work.lines);
  const welcomes = item.kind === "issue" && item.state === "open" && item.labels.includes(PR_WELCOME);
  if (!whole && !welcomes) return say("wait", "a part of its work has not merged");
  if (!out.release) return say("wait", out.waits);
  const releasedAt = Date.parse(out.release.publishedAt);
  if (crew?.mark === "answered" && crew.at >= releasedAt) return say("skip", "a reply after that release already answered it");
  if (whole) return { do: "thank", release: out.release };
  // The welcome is the last reply only until this one goes out, so a later part sends no second one.
  if (crew?.mark !== PR_WELCOME || crew.at >= releasedAt) return say("wait", "it already heard of this part");
  return { do: "part", release: out.release };
}

/** The reply for a judged item, checked as the send task checks it; throws rather than hand back one that fails. */
export function draftFor({ item, step, repository }) {
  const { release } = step;
  const facts = { author: item.author, release: release.name, releaseUrl: release.url, prerelease: release.prerelease };
  const templates = readMethodTemplates();
  const part = step.do === "part";
  const draft = part
    ? renderWelcomeRelease(facts)
    : [templates.crewmateLine, renderThankYouBody({ templates, itemKind: item.kind, ...facts }), templates.releasedMark].join("\n\n");
  const check = checkDraft({ draft: draft ?? "", itemKind: item.kind, repo: repository, ...facts, ...(part ? { noMark: true, welcomeRelease: true } : { thankYou: true }) });
  if (!check.ok) throw new Error(`Its reply fails draft-check: ${check.problems.map((problem) => problem.message).join(" ")}`);
  return draft;
}

/** The merged outside pull requests to look at: into main, updated since `since`, and not thanked yet. */
export async function mergedPulls(gh, { since, canWrite }) {
  const found = [];
  for (let page = 1; ; page++) {
    const pulls = await gh.read(`/{repo}/pulls?state=closed&base=main&sort=updated&direction=desc&per_page=${PAGE}&page=${page}`);
    for (const pull of pulls) {
      if (!pull.merged_at || !pull.merge_commit_sha || Date.parse(pull.merged_at) < since || isAutomation(pull)) continue;
      if (pull.labels.some((label) => label.name === RELEASED) || (await canWrite(loginOf(pull)))) continue;
      found.push({ number: pull.number, commit: pull.merge_commit_sha, mergedAt: pull.merged_at });
    }
    if (pulls.length < PAGE || Date.parse(pulls.at(-1).updated_at) < since) return found;
  }
}

/** The numbers of the items already labeled `released` that changed since `since`, which need no read of their own. */
async function thanked(gh, since) {
  const rows = await gh.readAll(`/{repo}/issues?labels=${RELEASED}&state=all&since=${new Date(since).toISOString()}&per_page=${PAGE}`);
  return new Set(rows.map((row) => row.number));
}

/**
 * Every item with work to answer for, each `{ number, work, out }`, issues first. A commit whose
 * line names no app goes by its files, as a pull request's merge does.
 */
export async function candidates({ gh, repository, cwd, ref = "HEAD", now = Date.now(), canWrite, store = readStore }) {
  const since = now - LOOK_BACK;
  const done = await thanked(gh, since);
  const releases = await readReleases(gh, { maxPages: RELEASE_PAGES });
  const byNumber = new Map();
  for (const [number, work] of outsideIssueWork({ cwd, ref })) {
    const recent = work.broken || work.lines.some((line) => Date.parse(line.committedAt) >= since);
    if (recent && !done.has(number)) byNumber.set(number, work);
  }
  for (const { number, commit, mergedAt } of await mergedPulls(gh, { since, canWrite }))
    byNumber.set(number, { lines: [{ part: null, of: null, app: null, commit, committedAt: mergedAt }], broken: false });

  let offered;
  const items = [];
  for (const [number, work] of byNumber) {
    let out;
    if (work.lines.length === 0) out = { waits: "a commit that names it" };
    else {
      try {
        const lines = work.lines.map((line) => ({ commit: line.commit, app: appOfLine(line, cwd) }));
        // Asked once, and only for work that needs it: an App Store that does not answer holds no desktop reply.
        if (lines.some(({ app }) => app !== DESKTOP)) offered ??= await store();
        out = publicRelease({ work: lines, releases, store: offered ?? null, repository, cwd });
      } catch (error) {
        out = { waits: `an answer: ${error.message}`, failed: true };
      }
    }
    items.push({ number, work, out });
  }
  return items;
}

const limited = (error) => error?.status === 403 || error?.status === 429;

/**
 * Settles every candidate in turn and returns one outcome for each. `github` is
 * actions/github-script's client, used for writes alone, `gh` a `gitHubReader`, and `mainSetting`
 * says whether main allows it now, asked once, just before the first write. With `preview` it
 * writes nothing and says what it would do.
 */
export async function thankAll({ github, gh, owner, repo, items, canWrite, mainSetting, preview = false, pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  const outcomes = [];
  let allowed = null;
  /** Why every later item is left alone, once something failed that would fail for them too. */
  let stopped = null;
  const again = async (call) => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await call();
      } catch (error) {
        if (limited(error) || attempt === LABEL_TRIES) throw error;
        await pause(PAUSE_MS * attempt);
      }
    }
  };
  /**
   * What people did since a thank-you landed: `labeled` when its label was once on, so someone took
   * it off, and `reopened` when someone opened the item again. Neither is undone.
   */
  const sinceThanked = async (item) => {
    const events = await gh.readAll(`/{repo}/issues/${item.number}/events?per_page=${PAGE}`);
    const thankedAt = Math.min(...item.comments.filter((each) => each.mark === RELEASED).map((each) => each.at));
    return {
      labeled: events.some((event) => event.event === "labeled" && event.label?.name === RELEASED),
      reopened: events.some((event) => event.event === "reopened" && Date.parse(event.created_at) >= thankedAt),
    };
  };
  const mark = (item) =>
    again(() =>
      applyDisposition({
        github,
        owner,
        repo,
        issue: { number: item.number, state: item.state, labels: item.labels.map((name) => ({ name })), ...(item.kind === "pull" ? { pull_request: {} } : {}) },
        disposition: RELEASED,
      }),
    );

  for (const { number, work, out } of items) {
    const add = (outcome, facts = {}) => outcomes.push({ number, outcome, failed: false, ...facts });
    if (stopped) {
      add("left", { failed: true, why: stopped });
      continue;
    }
    let item;
    let step;
    let draft;
    try {
      item = await readItem(gh, number, canWrite);
      step = judge({ item, work, out });
      if (step.do === "mark") {
        const { labeled, reopened } = await sinceThanked(item);
        if (labeled) step = { do: "skip", why: "someone took its label off" };
        // Labeled as it stands, so the item is not closed on whoever opened it.
        else if (reopened) item = { ...item, state: "closed" };
      }
      if (step.release) draft = draftFor({ item, step, repository: `${owner}/${repo}` });
    } catch (error) {
      add("left", { failed: true, why: error.message });
      continue;
    }
    if (["skip", "wait", "round"].includes(step.do)) {
      add(step.do, { why: step.why, ...(step.do === "wait" && out.failed ? { failed: true } : {}) });
      continue;
    }
    const told = step.release ? { release: step.release.name } : {};
    if (preview) {
      add(`would ${step.do}`, told);
      continue;
    }
    try {
      allowed ??= await mainSetting();
    } catch {
      stopped = "main's setting could not be read";
      add("left", { failed: true, why: stopped });
      continue;
    }
    if (!allowed) {
      add("skip", { why: "main's setting is off now" });
      continue;
    }
    if (draft) {
      try {
        await github.rest.issues.createComment({ owner, repo, issue_number: number, body: draft, request: { retries: 0, signal: AbortSignal.timeout(WRITE_TIMEOUT_MS) } });
      } catch (error) {
        if (limited(error)) stopped = "GitHub refused or limited an earlier write";
        add("post failed", { failed: true, why: `GitHub answered ${error?.status ?? "nothing in time"}`, ...told });
        continue;
      }
    }
    try {
      if (step.do !== "part") await mark(item);
      add({ thank: "thanked", part: "told part shipped", mark: "marked" }[step.do], told);
    } catch (error) {
      if (limited(error)) stopped = "GitHub refused or limited an earlier write";
      add("its mark not applied", { failed: true, ...told });
    }
    await pause(PAUSE_MS);
  }
  return outcomes;
}

/** Whether main allows the thank-yous now, whatever version this run checked out. */
export async function thanksOnMain(gh) {
  const file = await gh.read(`/{repo}/contents/${SETTING_FILE}?ref=main`);
  return readThanksSetting(Buffer.from(file.content, "base64").toString("utf8"));
}

/**
 * The workflow step. It writes each outcome to `thanked.json` and fails the job after the last item
 * when any went wrong; the next run takes those up again.
 */
export async function thankRun({ github, context, core, temp, preview = false, on = GITHUB_THANKS, cwd = process.cwd() }) {
  if (!on && !preview) {
    core.info("GitHub does not send thank-yous: nothing was written.");
    return;
  }
  const { owner, repo } = context.repo;
  const repository = `${owner}/${repo}`;
  const gh = gitHubReader({ repository, token: process.env.GITHUB_TOKEN });
  const canWrite = permissionReader(gh);
  const items = await candidates({ gh, repository, cwd, canWrite });
  const outcomes = await thankAll({ github, gh, owner, repo, items, canWrite, preview, mainSetting: () => thanksOnMain(gh) });
  writeFileSync(join(temp, "thanked.json"), `${JSON.stringify({ preview, outcomes }, null, 2)}\n`);
  core.info(`${outcomes.length} items to answer for${preview ? "; a preview, so nothing is written" : ""}.`);
  for (const { number, outcome, release, why } of outcomes) core.info(`#${number}: ${outcome}${release ? `, ${release}` : ""}${why ? ` (${why})` : ""}`);
  const failed = outcomes.filter((each) => each.failed).length;
  if (failed) core.setFailed(`${failed} of ${outcomes.length} items went wrong; each is named above.`);
}
