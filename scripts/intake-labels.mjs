/**
 * The labels that sort outside issues and pull requests (docs/public-ci.md,
 * "Intake"), the one rule the two required checks share for "waiting on
 * author": a pull request waits on its author while either check fails, and
 * goes back to triage once both pass, and the reading of the maintainer's
 * crew's updates that the Careful review check and the failed-check note
 * share.
 *
 * The workflows that run this (contributor-agreement.yml,
 * careful-review-check.yml, failed-checks.yml) check out only this project's
 * own copy of this file, never the pull request's code.
 */

export const NEEDS_TRIAGE = "needs triage";
export const WAITING = "waiting on author";
export const ACCEPTED = "accepted";
/** On an issue whose work a release holds, once its reporter was thanked; its mark closes the issue if still open. */
export const RELEASED = "released";
/** On a bug the maintainer's crew does not take or an issue it will not plan, whose change a pull request from anyone is welcome to make. */
export const PR_WELCOME = "pr-welcome";
/** On a high priority bug from GitHub's side of intake, with or without its first reply; the local round sends the reply it lacks and files its reproduce step. */
export const NEEDS_REPRODUCE = "needs reproduce";
/** On an issue GitHub's side of intake left to the local round, for a decision or a reply it will not send. */
export const NEEDS_MAINTAINER = "needs maintainer";
/** On an issue the maintainer's crew filed for a post on Discord, whose hidden mark names the post (docs/discord-feedback.md). */
export const FROM_DISCORD = "from-discord";
/** The labels that hand an issue to the local round: GitHub's side posts nothing on an issue that carries one. */
export const HANDOFF_LABELS = Object.freeze([NEEDS_REPRODUCE, NEEDS_MAINTAINER]);

/**
 * A listing pull request targets this branch and carries REGISTRY_LISTING, and a report of a listing
 * carries LISTING_REPORT: the registry's own workflows answer both (docs/public-ci.md, "The
 * registry"), so the other pull request checks and outside intake leave them alone.
 */
export const REGISTRY_BRANCH = "registry";
export const REGISTRY_LISTING = "registry listing";
export const LISTING_REPORT = "listing report";
/** Whether an item with these label names is the registry's, which can carry NEEDS_MAINTAINER too. */
export const isRegistryItem = (labels) => labels.some((name) => name === REGISTRY_LISTING || name === LISTING_REPORT);

/** The commit statuses main's branch rule requires of an outside pull request. */
export const REQUIRED = Object.freeze([
  "Contributor License Agreement",
  "PR raised with Infinitary's Careful review",
]);

/**
 * The mark the maintainer's crew ends its comment with before it pushes an
 * update to the author's own branch (docs/outside-intake.md, "Carrying it
 * to the merge"): the version the update starts from and the version it pushes.
 */
const UPDATE_MARK = /<!-- infinitary-crew-update v1 from=([0-9a-f]{40}) to=([0-9a-f]{40}) -->/g;
/** GitHub's collaborator permissions that can write to the project. */
export const WRITERS = new Set(["admin", "write"]);
/** At most this many updates in a row, so a cycle of marks ends. */
const MOST_UPDATES = 20;

/** Every update a comment's marks name, as `{from, to}` pairs. */
export function readUpdates(body) {
  return [...String(body ?? "").matchAll(UPDATE_MARK)].map((match) => ({
    from: match[1],
    to: match[2],
  }));
}

/**
 * The versions the maintainer's crew brought up to date to `head`, nearest
 * first: each update a comment from an account that can write marks leads
 * from its `from` to its `to`, and the updates are followed back from `head`
 * at most MOST_UPDATES deep. Commit authorship is never read: a contributor
 * can write any name on a commit, but cannot write a comment as an account
 * that can write.
 */
export async function crewUpdatedFrom({ github, owner, repo, comments, head }) {
  const marked = comments
    .map((comment) => ({ login: comment.user?.login, updates: readUpdates(comment.body) }))
    .filter((each) => each.login && each.updates.length > 0);
  // Most pull requests carry no update; asking GitHub who can write waits for one that does.
  if (!marked.some((each) => each.updates.some((update) => update.to === head))) return [];
  const writes = new Map();
  const canWrite = async (login) => {
    if (!writes.has(login)) {
      const { data } = await github.rest.repos.getCollaboratorPermissionLevel({
        owner,
        repo,
        username: login,
      });
      writes.set(login, WRITERS.has(data.permission));
    }
    return writes.get(login);
  };
  const into = new Map();
  for (const each of marked) {
    if (!(await canWrite(each.login))) continue;
    for (const update of each.updates) into.set(update.to, [...(into.get(update.to) ?? []), update.from]);
  }
  const found = [];
  const seen = new Set([head]);
  let reached = [head];
  for (let step = 0; step < MOST_UPDATES && reached.length > 0; step += 1) {
    const next = [];
    for (const at of reached)
      for (const from of into.get(at) ?? [])
        if (!seen.has(from)) {
          seen.add(from);
          found.push(from);
          next.push(from);
        }
    reached = next;
  }
  return found;
}

/**
 * Takes a label off an item. The other required check may run at the same
 * time and take it off first, which GitHub answers with 404; the label is
 * off either way.
 */
export async function removeLabel({ github, owner, repo, number, name }) {
  try {
    await github.rest.issues.removeLabel({ owner, repo, issue_number: number, name });
  } catch (error) {
    if (error?.status !== 404) throw error;
  }
}

/** The state of each REQUIRED status on one commit, in REQUIRED's order; undefined until it writes one. */
export async function requiredStates({ github, owner, repo, sha }) {
  const statuses = await github.paginate(github.rest.repos.listCommitStatusesForRef, {
    owner,
    repo,
    ref: sha,
    per_page: 100,
  });
  // GitHub lists a commit's statuses newest first; the first of each name is its state.
  return REQUIRED.map((name) => statuses.find((each) => each.context === name)?.state);
}

/**
 * Sets "waiting on author" on an outside pull request from the required
 * statuses on its newest version, after a check wrote its own:
 *
 * - either failed: the label is added;
 * - both passed, the label is on and the event is the author's own (a push,
 *   an edit, a reopening or an acceptance): it comes off, and "needs
 *   triage" goes on, so the new version is read again;
 * - otherwise nothing changes: the other check has not written yet, or a
 *   maintainer's event left the label on.
 *
 * Only the author's own event takes the label off here, so a maintainer's
 * reply asking for changes keeps it although both checks pass. The crew's
 * push of an update is a maintainer's event too: the failed-check note takes
 * its own label off once every check of that version passes
 * (scripts/failed-checks.mjs).
 *
 * Each check writes its status before calling this, so of two checks running
 * at once the later reader always sees both.
 */
export async function syncWaiting({ github, context, pullNumber }) {
  const { owner, repo } = context.repo;
  const number = Number(
    context.payload.pull_request?.number ?? context.payload.issue?.number ?? pullNumber,
  );
  if (!Number.isInteger(number) || number <= 0) return "no pull request";
  const pull = (await github.rest.pulls.get({ owner, repo, pull_number: number })).data;
  if (pull.head.repo?.full_name === `${owner}/${repo}`) return "own branch";
  if (pull.base?.ref === REGISTRY_BRANCH) return "registry listing";
  if (pull.state !== "open") return "closed";

  const states = await requiredStates({ github, owner, repo, sha: pull.head.sha });
  const labels = new Set((pull.labels ?? []).map((label) => label.name));

  if (states.some((each) => each === "failure" || each === "error")) {
    if (labels.has(WAITING)) return "still waiting";
    await github.rest.issues.addLabels({ owner, repo, issue_number: number, labels: [WAITING] });
    return "waiting";
  }
  const byAuthor = context.payload.sender?.id === pull.user?.id;
  if (states.every((each) => each === "success") && labels.has(WAITING) && byAuthor) {
    await removeLabel({ github, owner, repo, number, name: WAITING });
    if (!labels.has(NEEDS_TRIAGE))
      await github.rest.issues.addLabels({
        owner,
        repo,
        issue_number: number,
        labels: [NEEDS_TRIAGE],
      });
    return "back to triage";
  }
  return "unchanged";
}
