/**
 * The posting job of GitHub's side of intake, with no model (docs/outside-intake.md, "On GitHub"):
 * it posts each bug reply the gate passed as this repository's workflow account, applies the reply's
 * mark, since a workflow's own comment starts no workflow, and labels what the local round takes
 * over. It holds the only token here that can write to an issue, and never the plan's token.
 *
 * It trusts nothing it was handed beyond the gate's word: each item is read again just before its
 * writes, a reply goes out only when its text still has the hash the gate recorded and is one
 * GitHub's side may send, and main's setting is read just before the first write, so a run from
 * before the setting changed, started again, does only what main allows now.
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HANDOFF_LABELS, isRegistryItem, NEEDS_MAINTAINER, NEEDS_REPRODUCE, PR_WELCOME, removeLabel, WAITING } from "../../intake-labels.mjs";
import { applyDisposition, readMark } from "../../triage-mark.mjs";
import { mayWelcomeBug } from "../draft-check.mjs";
import { GITHUB_HANDS_OVER, GITHUB_REPLIES, postsUntil, readSetting, SETTING_FILE } from "../sending.mjs";
import { hashOf, hasCrewReply, mayReply, newestOutsideAct, owesReply, readMetas } from "./gate.mjs";
import { gitHubReader } from "./github.mjs";

/** GitHub asks for at least a second between writes that notify people. */
const PAUSE_MS = 1_000;
/** A post still unanswered then may have landed, so it is never sent again. */
const WRITE_TIMEOUT_MS = 60_000;
const LABEL_TRIES = 3;

/**
 * What to do with one decided item from its facts read just now: `skip` with why, `label`, or
 * `post` with the label that goes on first. The agents and the gate saw earlier facts, so
 * anything that moved since the read leaves the item alone: a new outside act starts a run of its own, and a crew reply or
 * a hand-off label means someone else has the item. With `replies` off, or on an issue older than
 * `postsUntil`, a bug it would answer is labeled for the local round, which then gives that first reply.
 */
export function settle({ decision, meta, now, replies }) {
  const { action } = decision;
  if (!action || (!action.post && !action.label)) return { do: "skip", why: "nothing to do" };
  if (!meta) return { do: "skip", why: "its facts could not be read" };
  if (meta.kind !== "issue" || meta.state !== "open") return { do: "skip", why: "not an open issue" };
  if (isRegistryItem(meta.labels ?? [])) return { do: "skip", why: "the registry answers it" };
  if ((meta.labels ?? []).some((name) => name === WAITING || HANDOFF_LABELS.includes(name))) return { do: "skip", why: "already labeled" };
  // Listed by hand, or labeled since: a hand-off label would stay on it, as `githubTakes` says.
  if ((meta.labels ?? []).includes(PR_WELCOME)) return { do: "skip", why: "welcomed, so a local round answers it" };
  if (!owesReply(meta)) return { do: "skip", why: "a crew reply came first" };
  if (Date.parse(newestOutsideAct(meta)) !== Date.parse(decision.actAt)) return { do: "skip", why: "someone wrote since it was read" };
  if (!action.post) return { do: "label", label: action.label };
  if (hasCrewReply(meta)) return { do: "skip", why: "the crew already replied" };
  if (readMark(decision.body) === PR_WELCOME && !mayWelcomeBug(meta.labels ?? [])) return { do: "skip", why: "already taken on" };
  if (meta.openPulls?.length) return { do: "label", label: NEEDS_MAINTAINER };
  if (decision.decision !== "would-send" || typeof decision.body !== "string" || decision.passed !== hashOf(decision.body))
    return { do: "label", label: NEEDS_MAINTAINER, why: "its text is not the one the gate passed" };
  if (!mayReply({ reading: decision.reading, disposition: readMark(decision.body) })) return { do: "label", label: NEEDS_MAINTAINER, why: "GitHub's side never sends such a reply" };
  // Past its time a reply could meet a local round's own, so the draft is handed over instead.
  if (!replies || !(now < postsUntil(meta.createdAt))) return { do: "label", label: action.label ?? NEEDS_MAINTAINER };
  return { do: "post", label: action.label, body: decision.body };
}

const REFUSED = "GitHub refused or limited an earlier write";
const limited = (error) => error?.status === 403 || error?.status === 429;

/**
 * Settles every decision in turn. `github` is actions/github-script's client, used for writes
 * alone, `gh` a `gitHubReader`, and `mainSetting` reads the settings main holds now, asked once,
 * just before the first item is settled. Returns one outcome for each item and whether anything now
 * waits for the local round. A comment is sent once, whatever GitHub answers; only label calls,
 * which end the same however often they run, are tried again.
 */
export async function postReplies({ github, gh, owner, repo, decisions, mainSetting, now = Date.now, pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  const outcomes = [];
  let owed = false;
  /** Why every later item is left alone, once something failed that would fail for them too. */
  let stopped = null;
  let setting = null;
  const again = async (call) => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await call();
      } catch (error) {
        if (limited(error)) stopped = REFUSED;
        if (limited(error) || attempt === LABEL_TRIES) throw error;
        await pause(PAUSE_MS * attempt);
      }
    }
  };
  const addLabel = (number, name) => again(() => github.rest.issues.addLabels({ owner, repo, issue_number: number, labels: [name] }));
  /**
   * Hands an item whose reply went wrong to the local round, which reads what really landed. It is
   * tried even after GitHub limited the reply, or a reply that landed would keep no label at all.
   */
  const handBack = async (number, had) => {
    try {
      await addLabel(number, NEEDS_MAINTAINER);
      owed = true;
      if (had === NEEDS_REPRODUCE) await again(() => removeLabel({ github, owner, repo, number, name: NEEDS_REPRODUCE }));
      return true;
    } catch {
      return false;
    }
  };

  for (const decision of decisions) {
    const { number } = decision;
    if (stopped) {
      outcomes.push({ number, outcome: "left", failed: true, why: stopped });
      continue;
    }
    if (!decision.action?.post && !decision.action?.label) continue;
    const meta = (await readMetas(gh, [number], { pulls: true }))[number];
    try {
      setting ??= await mainSetting();
    } catch {
      stopped = "main's setting could not be read";
      outcomes.push({ number, outcome: "left", failed: true, why: stopped });
      continue;
    }
    if (!setting.handsOver) {
      outcomes.push({ number, outcome: "skipped", failed: false, why: "main's setting is off now" });
      continue;
    }
    const step = settle({ decision, meta, now: now(), replies: setting.replies });
    if (step.do === "skip") {
      outcomes.push({ number, outcome: "skipped", failed: !meta, why: step.why });
      continue;
    }
    if (step.label) {
      try {
        // Before the reply: a bug answered with no label would leave its reproduce step to nobody.
        await addLabel(number, step.label);
        owed = true;
      } catch {
        outcomes.push({ number, outcome: "label failed", failed: true });
        continue;
      }
    }
    if (step.do === "label") {
      outcomes.push({ number, outcome: "handed over", label: step.label, failed: Boolean(step.why), ...(step.why ? { why: step.why } : {}) });
      await pause(PAUSE_MS);
      continue;
    }
    try {
      await github.rest.issues.createComment({
        owner,
        repo,
        issue_number: number,
        body: step.body,
        request: { retries: 0, signal: AbortSignal.timeout(WRITE_TIMEOUT_MS) },
      });
    } catch (error) {
      if (limited(error)) stopped = REFUSED;
      const handed = await handBack(number, step.label);
      outcomes.push({ number, outcome: "post failed", failed: true, why: `GitHub answered ${error?.status ?? "nothing in time"}${handed ? "" : "; not labeled either"}` });
      continue;
    }
    const disposition = readMark(step.body);
    try {
      if (disposition) {
        const labels = [...(meta.labels ?? []), ...(step.label ? [step.label] : [])].map((name) => ({ name }));
        await again(() =>
          applyDisposition({ github, owner, repo, issue: { number, state: meta.state, labels }, disposition, keep: step.label ? [step.label] : [] }),
        );
      }
      outcomes.push({ number, outcome: "posted", label: step.label, disposition: disposition ?? "none", failed: false });
    } catch {
      const handed = await handBack(number, step.label);
      outcomes.push({ number, outcome: "posted, its mark not applied", failed: true, ...(handed ? {} : { why: "not labeled either" }) });
    }
    await pause(PAUSE_MS);
  }
  return { outcomes, owed };
}

/** Every gate decision under `dir`, with the list's hand-overs, one for each item. */
export function readDecisions({ dir, listFile }) {
  const byNumber = new Map();
  const add = (decision) => {
    if (!byNumber.has(decision.number)) byNumber.set(decision.number, decision);
  };
  const names = existsSync(dir) ? readdirSync(dir).filter((name) => /^gate-\d+\.json$/.test(name)) : [];
  for (const name of names.sort((a, b) => a.localeCompare(b, "en", { numeric: true })))
    for (const decision of JSON.parse(readFileSync(join(dir, name), "utf8")).decisions) add(decision);
  const list = JSON.parse(readFileSync(listFile, "utf8"));
  for (const { number, actAt } of list.handOver ?? []) add({ number, actAt, decision: "hand-over", action: { post: false, label: NEEDS_MAINTAINER } });
  return [...byNumber.values()];
}

/** The settings as `main` holds them now, whatever version this run checked out; this run's own can only narrow them. */
export async function settingOnMain(gh, { replies = GITHUB_REPLIES } = {}) {
  const file = await gh.read(`/{repo}/contents/${SETTING_FILE}?ref=main`);
  const now = readSetting(Buffer.from(file.content, "base64").toString("utf8"));
  return { ...now, replies: now.replies && replies };
}

/**
 * The workflow step. It writes each outcome to `posted.json`, sets `owed` for the hand-off job, and
 * fails the job after the last item when any went wrong, so `cursor.mjs` keeps
 * the list's window where it was and has this run's items read once more.
 */
export async function postRun({ github, context, core, temp, handsOver = GITHUB_HANDS_OVER }) {
  if (!handsOver) {
    core.info("GitHub's side does not hand over: nothing was written.");
    return;
  }
  const { owner, repo } = context.repo;
  const gh = gitHubReader({ repository: `${owner}/${repo}`, token: process.env.GITHUB_TOKEN });
  const decisions = readDecisions({ dir: join(temp, "gates"), listFile: join(temp, "list", "list.json") });
  const { outcomes, owed } = await postReplies({ github, gh, owner, repo, decisions, mainSetting: () => settingOnMain(gh) });
  writeFileSync(join(temp, "posted.json"), `${JSON.stringify({ outcomes }, null, 2)}\n`);
  core.setOutput("owed", String(owed));
  for (const { number, outcome, label, why } of outcomes) core.info(`#${number}: ${outcome}${label ? `, ${label}` : ""}${why ? ` (${why})` : ""}`);
  const failed = outcomes.filter((each) => each.failed).length;
  if (failed) core.setFailed(`${failed} of ${outcomes.length} items went wrong; each is named above.`);
}
