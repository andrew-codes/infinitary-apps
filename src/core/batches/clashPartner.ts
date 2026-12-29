import type { BatchMember } from "@shared/batches";
import { versionsClash } from "./combine";
import { halved } from "./halved";
import { type OwnEdits, ownVersion } from "./ownEdits";

/**
 * The change of `chain`, the open batch's and then the tip's in commit order, that a change left
 * out for a clash clashes with, found by halving over the chain's commits (docs/forge.md, "The
 * waiting batch's tip"). Undefined when it clashes with none of them, as one that clashes only
 * with the branch work goes into.
 */
export async function clashPartner(input: {
  repoDir: string;
  head: string;
  /** The version its own difference is carried from, as the combine carried it. */
  from: string | undefined;
  /** The version carrying other changes' work it was built on. */
  carried: string | undefined;
  /** The changes that version holds: the clash is never with one of them, whose lines it edited. */
  holds: readonly { taskId: string; head: string }[];
  chain: readonly BatchMember[];
  /** What the chain's first commit stands on, and the branch work goes into. */
  root: string;
  main: string;
  regenerates: boolean;
  edits: OwnEdits;
}): Promise<BatchMember | undefined> {
  const { repoDir, head, from, chain, root, regenerates } = input;
  const whole = (ours: string) => versionsClash(repoDir, ours, head, from, regenerates);
  const last = chain.at(-1);
  if (!last) return undefined;
  if (input.carried === undefined || input.carried === from)
    if (!(await whole(root)))
      return (await whole(last.commit)) ? halved(chain, ({ commit }) => whole(commit)) : undefined;
  // It clashes with what the chain stands on too, or holds some of the chain's changes, so
  // whole versions say nothing of which change it clashes with: its own edits do, read against
  // those of each run of changes its version does not hold.
  const own = await ownVersion(repoDir, input.main, head, input.carried);
  let start = root;
  let run: BatchMember[] = [];
  const clashing = async () => {
    const shared = start;
    const clashes = ({ commit }: BatchMember) => input.edits.clash({ head: commit, shared }, own);
    const end = run.at(-1);
    return end && (await clashes(end)) ? halved(run, clashes) : undefined;
  };
  for (const member of chain) {
    if (!input.holds.some((held) => held.taskId === member.taskId && held.head === member.head)) {
      run.push(member);
      continue;
    }
    const found = await clashing();
    if (found) return found;
    start = member.commit;
    run = [];
  }
  return clashing();
}
