import { git } from "../workspace/git";
import type { BatchBranchVersion } from "./branchVersions";

/** One change's branch read against the batch and practice versions the record can name. */
export type VersionReading = {
  repoDir: string;
  taskId: string;
  head: string;
  versions: readonly BatchBranchVersion[];
  /** What the batch holds whole, whatever the change is read from, such as the default branch. */
  without: readonly (string | undefined)[];
  /** The version of the task the change was built on that its branch holds, if any. */
  parent?: BatchBranchVersion["members"][number];
  /** Whether a change stands at that version: ahead in the batch, or merged at it. */
  stands: (carried: BatchBranchVersion["members"][number]) => boolean;
};

/** The recorded versions the branch holds and neither `without` nor `start` does, nearest first. */
async function versionsBeyond(
  { repoDir, head, versions, without }: VersionReading,
  start?: string,
): Promise<BatchBranchVersion[]> {
  if (versions.length === 0) return [];
  const named = new Map(versions.map((version) => [version.head, version]));
  // Every descendant comes before what it holds, so the first match holds the others on its line.
  const commits = await git(repoDir, [
    "rev-list",
    "--topo-order",
    head,
    ...[...without, start].flatMap((version) => (version ? [`^${version}`] : [])),
  ]);
  return commits.split("\n").flatMap((commit) => named.get(commit) ?? []);
}

/**
 * Where a change no mark covers is read from. `on`: the nearest version its
 * branch holds that carried another change, or whose changes the record
 * cannot say; carried whole, the change would bring back the work of every
 * change that left since. Without one, its parent stays the start where there
 * is one, and `own` is the version under it that carried this change's own
 * earlier version, whose files the parent holds and a difference read from it
 * leaves out (`ownWork`). A parent since replaced by a newer version
 * (`replaced`) is always the start: only a difference read from it leaves
 * that version's work out.
 */
export async function readFrom(
  reading: VersionReading,
  replaced = false,
): Promise<{ on?: BatchBranchVersion; own?: BatchBranchVersion }> {
  const { taskId, parent } = reading;
  const beyond = await versionsBeyond(reading, parent?.head);
  const on = beyond.find(
    ({ members }) => members.length === 0 || members.some((member) => member.taskId !== taskId),
  );
  if (on && !replaced) return { on };
  if (!parent) return {};
  const own = (await versionsBeyond(reading)).find(
    (version) =>
      !beyond.includes(version) && version.members.some((member) => member.taskId === taskId),
  );
  return own ? { own } : {};
}

/**
 * The recorded version whose work a difference read from `start` would bring
 * back, as where a crewmate merged one batch version into a branch built on
 * another: one the branch holds and `start` does not, that carried another
 * change which neither stands nor is among `members`, those `start` holds, at
 * that version, or whose changes the record cannot say. An earlier version of
 * the task the change was built on is no such change on a version its parent
 * was built on: the parent was approved with that work.
 */
export async function departedBeyond(
  reading: VersionReading,
  start: string,
  members: BatchBranchVersion["members"] = [],
): Promise<BatchBranchVersion | undefined> {
  const { parent } = reading;
  const at = new Set(members.map((member) => `${member.taskId} ${member.head}`));
  const beyond = await versionsBeyond(reading, start);
  const besideParent = parent && beyond.length ? await versionsBeyond(reading, parent.head) : [];
  return beyond.find(
    (version) =>
      version.members.length === 0 ||
      version.members.some(
        (carried) =>
          carried.taskId !== reading.taskId &&
          (carried.taskId !== parent?.taskId || besideParent.includes(version)) &&
          !reading.stands(carried) &&
          !at.has(`${carried.taskId} ${carried.head}`),
      ),
  );
}
