import { statfsSync } from "node:fs";
import { type SaidPart, saidLine, saidPart } from "@shared/i18n/said";
import type { LANDING_REFUSED_THERE } from "@shared/workCopyOrders";
import type { TaskRecord } from "../storage/taskRecords";
import { commitOf } from "./bundles";
import { isAncestor, resolveCommit } from "./changeReading";
import { git } from "./git";
import { leftoverHoldsMore, taskOfBranch } from "./taskBranches";

/**
 * What a move's rehearsal refuses (docs/helper.md, "A move's rehearsal"):
 * what the computer it moves to reads of its own disk and repositories
 * (`LANDING_REFUSED_THERE`), and what the home reads of it - whether it is
 * in reach and on a build that takes the move, whether an account there
 * serves the task's model and has allowance left, and whether its system,
 * chip, programs and sign-in where the project lives fit the task.
 */
export type LandingRefusalKind =
  | (typeof LANDING_REFUSED_THERE)[number]
  | "reach"
  | "build"
  | "account"
  | "allowance"
  | "placement";

/**
 * A rehearsal's refusal: its kind, and words saying why and what lets the
 * move pass, with the fact they were worded from; a raw error's words and an
 * older computer's have no fact.
 */
export type LandingRefusal = {
  kind: LandingRefusalKind;
  text: string;
  said?: SaidPart | undefined;
};

/** A rehearsal's reading: a refusal, or nothing that refuses. */
export type LandingCheck = { refused?: LandingRefusal };

/**
 * The disk space a moving task's work needs where it lands, in bytes: the
 * project's commits as `repoDir` holds them, which a working copy's bundle
 * and the clone it lands in hold at least. A repository that cannot be
 * read needs nothing counted.
 */
export async function workNeedBytes(repoDir: string | undefined): Promise<number> {
  if (!repoDir) return 0;
  const counted = await git(repoDir, ["count-objects", "-v"]).catch(() => "");
  // count-objects answers sizes in KiB.
  const kib = [...counted.matchAll(/^(?:size|size-pack): (\d+)$/gm)].reduce(
    (sum, match) => sum + Number(match[1]),
    0,
  );
  return kib * 1024;
}

/** The free disk space at `dir`, which must exist, as its disk reads it. */
export function diskFreeBytes(dir: string): number {
  const stats = statfsSync(dir);
  return Number(stats.bavail) * Number(stats.bsize);
}

/** Why a rehearsal refuses for disk space where the work goes. */
export function spaceSaid(free: number, need: number): SaidPart {
  return saidPart("crewmateMoveRefusedSpace", { free: gigabytes(free), need: gigabytes(need) });
}

/** A size as a move writes it: gigabytes of 1024 cubed bytes to one place, whole megabytes or kilobytes below one. */
function gigabytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

/**
 * A branch of the moving task's name on the computer it moves to, whose
 * tip that computer could not read against `head` (`leftoverBranchReading`),
 * read against `repoDir` on the computer that holds `head` and every commit
 * before it: a tip it lacks, or one `head` does not descend from, is a
 * commit the task does not have. Without `head` here, the landing reads it.
 */
export async function unreadTipCheck(
  repoDir: string,
  branch: string,
  tip: string,
  head: string | undefined,
): Promise<LandingCheck> {
  if (!head || !(await resolveCommit(repoDir, head))) return {};
  if ((await resolveCommit(repoDir, tip)) && (await isAncestor(repoDir, tip, head))) return {};
  return { refused: { kind: "branch", ...saidLine(leftoverHoldsMore(branch)) } };
}

/**
 * Whether `own`, the task's branch arriving in `repoDir` on this Mac from
 * the computer it runs on, is taken here: it belongs to another task, or
 * holds a commit with no mark that is not the one this Mac last received of
 * the task, so taking it would replace what someone else made.
 */
export async function arrivingBranchTaken(
  repoDir: string,
  record: Pick<TaskRecord, "id" | "repoId" | "shape" | "delivery">,
  own: string,
): Promise<boolean> {
  const old = await commitOf(repoDir, `refs/heads/${own}`);
  const owner = await taskOfBranch(repoDir, own);
  // A rebuild can return to a formerly owned branch. Its pushed tip is not
  // evidence of what the home received; only the receipt for this repository is.
  const former = record.delivery?.formerBranches?.findLast(
    (entry) => entry.branch === own,
  )?.homeCopy;
  const received =
    record.shape?.home_copy?.sha ?? (former?.repoId === record.repoId ? former.sha : undefined);
  return Boolean((owner && owner !== record.id) || (old && !owner && old !== received));
}
