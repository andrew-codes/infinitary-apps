import type { BatchMember } from "@shared/batches";

/**
 * The first of `chain` found by halving that `clashes` while the entry before it does not, given
 * that the last one clashes and what the chain stands on does not: each entry holds every one
 * before it, so 60 of them take six reads.
 */
export async function halved<T>(
  chain: readonly T[],
  clashes: (entry: T) => Promise<boolean>,
): Promise<T> {
  let [clean, clashing] = [-1, chain.length - 1];
  while (clashing - clean > 1) {
    const middle = (clean + clashing) >> 1;
    if (await clashes(chain[middle] as T)) clashing = middle;
    else clean = middle;
  }
  return chain[clashing] as T;
}

/**
 * The approved change ahead in the batch that a change clashes with, where
 * the change still combines with the default branch alone: a member whose
 * commit it no longer combines with, though it does with the one before.
 * Undefined when it clashes with the default branch itself, so bringing it
 * up to date is what answers it.
 */
export async function clashAhead(
  base: string,
  /** The batch so far, which the change was just found to clash with. */
  head: string,
  members: readonly BatchMember[],
  /** Whether the change no longer combines with a version. */
  clashes: (ours: string) => Promise<boolean>,
): Promise<BatchMember | undefined> {
  const last = members.at(-1);
  if (!last || (await clashes(base))) return undefined;
  // A generated commit on top of the members can be what it clashes with.
  if (last.commit !== head && !(await clashes(last.commit))) return undefined;
  return halved(members, ({ commit }) => clashes(commit));
}
