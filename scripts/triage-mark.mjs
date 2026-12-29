/**
 * The triage mark (docs/public-ci.md, "Intake"). A maintainer's reply on an
 * issue or pull request may end with a hidden mark,
 * `<!-- infinitary-triage v1 disposition=<one of DISPOSITIONS> -->`, and this
 * applies that disposition: it sets its labels, takes "needs triage" off and
 * closes the item with GitHub's reason where the disposition closes it. One
 * that closes nothing opens an issue closed as not planned again.
 *
 * Anyone can type the mark, so it acts only on a comment whose author can
 * write to the project, judged by GitHub's collaborator permission API. It
 * never reads the comment's author_association, because GitHub tells the
 * Actions token that an organization member whose membership is private is
 * only a contributor.
 *
 * One more rule moves the queue: when an item's own author replies while it
 * is labeled "waiting on author", the label comes off and "needs triage"
 * goes on, so the next round reads the answer.
 *
 * The workflow that runs it (triage-mark.yml) checks out only this project's
 * own copy of this file and intake-labels.mjs, never a pull request's code,
 * and reads the comment only as data. A workflow's own comment starts no
 * workflow, so intake's posting job applies its reply's disposition itself,
 * through `applyDisposition` (scripts/intake/shadow/post.mjs).
 */

import {
  ACCEPTED,
  HANDOFF_LABELS,
  NEEDS_TRIAGE,
  PR_WELCOME,
  RELEASED,
  removeLabel,
  WAITING,
  WRITERS,
} from "./intake-labels.mjs";

const MARK = /<!-- infinitary-triage v1 disposition=([a-z-]+)(?: [^>]*)?-->/;

/**
 * What each disposition does: labels to add, labels to take off beside the
 * labels every one takes, and whether and why it closes. Every one takes
 * "needs triage" and both hand-off labels off, and every one that does not
 * wait on the author takes "waiting on author" off too.
 */
export const DISPOSITIONS = Object.freeze({
  duplicate: { add: ["duplicate"], close: "not_planned" },
  "needs-info": { add: [WAITING] },
  // A bug taken on after new facts no longer waits for someone else's pull request.
  accepted: { add: [ACCEPTED], remove: [PR_WELCOME] },
  // A declined item was turned down, or its accepted work stopped without
  // shipping, so it no longer reads as work the project took on.
  declined: { add: [], remove: [ACCEPTED], close: "not_planned" },
  answered: { add: [], close: "completed" },
  "changes-requested": { add: [WAITING], only: "pull" },
  // The intake round thanks an accepted issue's reporter at its work's first
  // release and closes it then, unless a change already closed it.
  released: { add: [RELEASED], close: "completed" },
  // The crew does not take the bug, or the maintainer chose not to plan the
  // issue, but a pull request for it is welcome, so it stays open and no longer reads as work the project took on.
  "pr-welcome": { add: [PR_WELCOME], remove: [ACCEPTED], only: "issue" },
});

/** The disposition a comment's mark names, or null for none or one not on the list. */
export function readMark(body) {
  const name = MARK.exec(String(body ?? ""))?.[1];
  return name && Object.hasOwn(DISPOSITIONS, name) ? name : null;
}

/** Whether an account can write to the project. */
async function canWrite({ github, owner, repo, login }) {
  if (!login) return false;
  const { data } = await github.rest.repos.getCollaboratorPermissionLevel({
    owner,
    repo,
    username: login,
  });
  return WRITERS.has(data.permission);
}

/** The writes that set labels on one item; each skips a label the item already has or lacks. */
function labeler({ github, owner, repo, issue }) {
  const number = issue.number;
  const labels = new Set((issue.labels ?? []).map((label) => label.name));
  return {
    add: (names) => {
      const missing = names.filter((name) => !labels.has(name));
      return missing.length > 0
        ? github.rest.issues.addLabels({ owner, repo, issue_number: number, labels: missing })
        : undefined;
    },
    remove: async (names) => {
      for (const name of names)
        if (labels.has(name)) await removeLabel({ github, owner, repo, number, name });
    },
  };
}

/**
 * Applies a disposition to an item: old labels off, then whether it is open, then new labels on. The
 * caller has judged that the reply carrying it may set it. `keep` names a hand-off label to leave on, for a reply that also
 * hands the item on. Returns the disposition, or why it does not apply to this kind of item.
 */
export async function applyDisposition({ github, owner, repo, issue, disposition, keep = [] }) {
  const rule = DISPOSITIONS[disposition];
  const isPull = Boolean(issue.pull_request);
  if (rule.only === "pull" && !isPull) return "not a pull request";
  if (rule.only === "issue" && isPull) return "not an issue";
  const { add, remove } = labeler({ github, owner, repo, issue });
  await remove([
    NEEDS_TRIAGE,
    ...HANDOFF_LABELS.filter((name) => !keep.includes(name)),
    ...(rule.add.includes(WAITING) ? [] : [WAITING]),
    ...(rule.remove ?? []),
  ]);
  if (rule.close && issue.state === "open")
    await github.rest.issues.update({
      owner,
      repo,
      issue_number: issue.number,
      state: "closed",
      // A pull request closes with no reason; GitHub keeps reasons for issues.
      ...(isPull ? {} : { state_reason: rule.close }),
    });
  // A turned-down issue judged again after its author said more: the timer and the thank-yous pass
  // over one that stays closed as not planned.
  else if (!rule.close && !isPull && issue.state === "closed" && issue.state_reason === "not_planned")
    await github.rest.issues.update({ owner, repo, issue_number: issue.number, state: "open" });
  // Last, since the thank-yous pass over an item labeled "released": one whose close failed must not carry it.
  await add(rule.add);
  return disposition;
}

/**
 * Runs for one new comment, through actions/github-script's `github` client
 * and `context`.
 */
export async function applyMark({ github, context, core }) {
  const { owner, repo } = context.repo;
  const { issue, comment } = context.payload;
  if (!issue || !comment) return "no comment";

  const disposition = readMark(comment.body);
  if (disposition && (await canWrite({ github, owner, repo, login: comment.user?.login }))) {
    const applied = await applyDisposition({ github, owner, repo, issue, disposition });
    if (applied !== disposition)
      core.info(`"${disposition}" applies only to ${applied.replace("not ", "")}.`);
    return applied;
  }

  const waits = (issue.labels ?? []).some((label) => label.name === WAITING);
  if (issue.user?.id != null && comment.user?.id === issue.user.id && waits) {
    const { add, remove } = labeler({ github, owner, repo, issue });
    await remove([WAITING]);
    await add([NEEDS_TRIAGE]);
    return "author replied";
  }
  return disposition ? "not a maintainer" : "no mark";
}
