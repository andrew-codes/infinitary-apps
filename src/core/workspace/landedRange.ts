import { git } from "./git";

/**
 * The rewritten commits ending at `end`, one per member in order, matched
 * by subject: each member whose commit's words name it. A batch that
 * carried a generated commit on top (`generated`, its subject) is read one
 * commit deeper, and that commit is passed over where it was kept as it
 * was, never where a squash folded it into a member's.
 */
export async function matchRewritten(
  repoDir: string,
  end: string,
  members: readonly { taskId: string; title: string; squashSubject?: string }[],
  generated?: string,
): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const read = members.length + (generated === undefined ? 0 : 1);
  const listed = (await git(repoDir, ["rev-list", "--first-parent", "-n", String(read), end]))
    .split("\n")
    .filter(Boolean);
  if (listed.length !== read) return found;
  if (generated !== undefined) {
    const newest = await git(repoDir, ["log", "-1", "--format=%s", listed[0] as string]);
    if (newest === generated) listed.shift();
    else listed.pop();
  }
  const rewritten = listed.reverse();
  for (const [index, member] of members.entries()) {
    const sha = rewritten[index] as string;
    const subject = await git(repoDir, ["log", "-1", "--format=%s", sha]);
    if (subject === (member.squashSubject ?? member.title)) found.set(member.taskId, sha);
  }
  return found;
}

/** The repository activity entry names two endpoints, not the request. Match
 * the rewritten suffix against the sent branch, including the actual file
 * changes: a duplicate subject alone is not authority to run project files. */
export async function rewrittenRange(
  repo: string,
  from: string,
  end: string,
  head: string,
): Promise<string[]> {
  const source = (await git(repo, ["rev-list", "--reverse", "--no-merges", `${from}..${head}`]))
    .split("\n")
    .filter(Boolean);
  const members = [];
  const changes = (sha: string) =>
    git(repo, ["diff-tree", "--no-commit-id", "--no-renames", "--full-index", "--raw", "-r", sha]);
  for (const taskId of source) {
    const diff = await changes(taskId);
    if (!diff) continue;
    members.push({ taskId, title: await git(repo, ["log", "-1", "--format=%s", taskId]), diff });
  }
  if (!members.length) return [];
  const matches = await matchRewritten(repo, end, members);
  const landed: string[] = [];
  for (const member of members) {
    const sha = matches.get(member.taskId);
    if (!sha || (await changes(sha)) !== member.diff) return [];
    landed.push(sha);
  }
  return landed;
}
