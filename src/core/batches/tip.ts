import {
  type BatchChange,
  type BatchMember,
  type BatchRecord,
  batchMemberSchema,
} from "@shared/batches";
import { z } from "zod";
import { git } from "../workspace/git";
import { type Combined, contains, readable } from "./combine";
import { sameCommitWords } from "./commitWords";
import {
  carriedTrees,
  editedWhereMoved,
  recommitted,
  sameFiles,
  wholeVersions,
} from "./recommitted";

/**
 * The waiting batch's tip (docs/forge.md, "The waiting batch's tip"): `onto`, the open batch's
 * version or the default branch's, and the approved waiting changes combined on it so far, each
 * at its own commit. It is never written to: each step makes a new one, so a reader holding one
 * across a wait tells by identity whether the tip moved.
 */
export type WaitingTip = { readonly onto: string; readonly members: readonly TipMember[] };

/** A change on the tip, with what it was tried as (`triedKey`), so one that moved is seen. */
export type TipMember = { readonly key: string; readonly member: BatchMember };

/** Why a waiting change is not on the tip, as the try that said so read it. */
export type Verdict = {
  /** The change as it was tried (`triedKey`). */
  key: string;
  /** What the answer rests on beside the change; any other reading tries it again. */
  on: string;
  /** Absent for a change waiting for the one it is built on. */
  left?: Combined["leftOut"][number];
  /** The change ahead of it that it clashes with, where the combine named none. */
  partner?: string;
  /** It clashes with the branch work goes into and with no change ahead of it. */
  clashesBranch?: true;
  /** Its crewmate was told, or cannot be: nothing more is owed until it is tried again. */
  answered?: "told" | "unpublished";
};

/** Where this clone keeps a project's tip, for the next start of the app. */
const TIP_REF = "refs/infinitary/practice/tip";
/** Keeps the tip's commits from git's cleanup. */
export const TIP_HEAD_REF = "refs/infinitary/practice/head";

const keptTipSchema = z.object({
  onto: z.string(),
  members: z.array(z.object({ key: z.string(), member: batchMemberSchema })),
});

export const membersOf = (tip: WaitingTip): BatchMember[] => tip.members.map((on) => on.member);
export const tipHead = (tip: WaitingTip): string => tip.members.at(-1)?.member.commit ?? tip.onto;

/**
 * What a try of `change` reads of it, so a change that moved is tried again: its version, where
 * it goes and what it builds on. The change it is built on counts by version, whether that one is
 * in line, in the open batch or merged, so a batch merging moves none of those behind it. Its
 * `onBatch` is left out: a pass may mark it after the try read the same from the branch.
 */
export function triedKey(
  record: BatchRecord,
  change: BatchChange,
  merged: (taskId: string) => string | undefined,
): string {
  const { taskId, head, branch, base, after, heldBase, fork, number, admission } = change;
  const parent = after
    ? ([...(record.open?.members ?? []), ...record.line].find((entry) => entry.taskId === after)
        ?.head ?? merged(after))
    : undefined;
  const ways = fork === undefined ? undefined : record.ways?.merge;
  return JSON.stringify([
    ...[taskId, head, branch, base, after, parent, heldBase],
    ...[fork, number, ways, admission],
  ]);
}

/** A change on the tip as the line names it now, with what its combine wrote. */
function refreshed({ member }: TipMember, entry: BatchChange): BatchMember {
  const { onBatch: _marked, fix: _fix, ...now } = entry;
  const { commit, credit, generatedKept, appliedParent, onBatch } = member;
  return {
    ...now,
    commit,
    ...(onBatch ? { onBatch } : {}),
    ...(credit ? { credit } : {}),
    ...(generatedKept ? { generatedKept } : {}),
    ...(appliedParent ? { appliedParent } : {}),
  };
}

/**
 * `tip` without each change that left, moved or lost its approval. Those behind one are carried
 * over the place it had, as over a branch that moved (`carriedOver`). The same object where all of
 * it stands.
 */
export async function standingTip(
  repoDir: string,
  tip: WaitingTip,
  /** The approved waiting changes, each with its key now. */
  waiting: ReadonlyMap<string, { change: BatchChange; key: string }>,
  /** Whether a stacked change on the tip still goes behind the ones before it. */
  stackStands: (members: readonly BatchMember[]) => boolean,
  at: number,
): Promise<WaitingTip> {
  const stands = ({ key, member }: TipMember, before: readonly TipMember[]) => {
    const now = waiting.get(member.taskId);
    if (now?.key !== key) return false;
    const mark = now.change.onBatch;
    if (mark && member.onBatch && mark.head !== member.onBatch.head) return false;
    return (
      member.appliedParent === undefined || stackStands([...before.map((on) => on.member), member])
    );
  };
  let members: TipMember[] = [];
  /** The commit of the last change that left, and those behind it up to the next that did. */
  let left: string | undefined;
  let behind: TipMember[] = [];
  /** Whether each of `behind` was carried on behind `members`. */
  const carry = async () => {
    if (left === undefined || !behind.length) return true;
    const onto = members.at(-1)?.member.commit ?? tip.onto;
    const carried = await carriedOver(repoDir, left, onto, behind, at);
    members = [...members, ...carried];
    return carried.length === behind.length;
  };
  for (const on of tip.members) {
    if (stands(on, [...members, ...behind])) {
      if (left === undefined) members.push(on);
      else behind.push(on);
      continue;
    }
    if (!(await carry())) return { onto: tip.onto, members };
    left = on.member.commit;
    behind = [];
  }
  await carry();
  return left === undefined ? tip : { onto: tip.onto, members };
}

/**
 * `members`, which stand on `from` one on the other, written again on `onto` with none tried again, up
 * to the first that no longer goes along: one that clashes there, adds nothing or loses a part.
 */
async function carriedOver(
  repoDir: string,
  from: string,
  onto: string,
  members: readonly TipMember[],
  at: number,
): Promise<TipMember[]> {
  // One built on another change's version is carried only onto a version that moved forward: one
  // that lost a change may have lost what it holds, which only its own try reads. Nor can a merge
  // of an outside pull request, or a change without its generated files, be read as whole there.
  const ahead = await contains(repoDir, onto, from);
  const own = ({ member }: TipMember) =>
    !member.onBatch && !member.after && !member.base && !member.heldBase;
  const read = (on: TipMember) =>
    own(on) && on.member.fork === undefined && !on.member.generatedKept;
  const stop = ahead ? -1 : members.findIndex((on) => !read(on));
  const going = stop < 0 ? members : members.slice(0, stop);
  if (!going.length) return [];
  const trees = await carriedTrees(
    repoDir,
    from,
    onto,
    going.map(({ member }) => member.commit),
  );
  if (!trees.length) return [];
  const { members: written } = await again(
    repoDir,
    { onto, members: going.slice(0, trees.length) },
    0,
    at,
    trees,
  );
  const heads = written.filter(read).map(({ member }) => member.head);
  const edited = await editedWhereMoved(repoDir, from, onto, heads);
  const checked = written.flatMap((on, index) =>
    read(on) && edited.has(on.member.head)
      ? [{ index, commit: on.member.commit, tree: trees[index] as string, head: on.member.head }]
      : [],
  );
  const short = checked[await wholeVersions(repoDir, checked)];
  return short ? written.slice(0, short.index) : [...written];
}

/**
 * `tip` standing on `onto`, and whether what lies beneath its changes reads otherwise now, so one
 * that clashed may fit. A batch that formed from the tip holds its first changes, so the rest stand
 * on it as they are, and one that merged alone left the default branch with the same files. Any
 * other move carries the changes over in one git process, up to the first that no longer goes
 * along: that one and those behind it are tried again. Undefined where git misses the old version.
 */
export async function movedOnto(
  repoDir: string,
  tip: WaitingTip,
  onto: string,
  at: number,
): Promise<{ tip: WaitingTip; changed: boolean } | undefined> {
  if (tip.onto === onto) return { tip, changed: false };
  const formed = tip.members.findIndex(({ member }) => member.commit === onto);
  if (formed >= 0) return { tip: { onto, members: tip.members.slice(formed + 1) }, changed: false };
  if (!(await readable(repoDir, tip.onto))) return undefined;
  const same = await sameFiles(repoDir, tip.onto, onto);
  if (!tip.members.length) return { tip: { onto, members: [] }, changed: !same };
  if (same) return { tip: await again(repoDir, { ...tip, onto }, 0, at), changed: false };
  const members = await carriedOver(repoDir, tip.onto, onto, tip.members, at);
  return { tip: { onto, members }, changed: true };
}

/**
 * `tip` with each change named as the line names it now, written again from the first whose
 * commit would read differently; the same object where neither moved.
 */
export async function reworded(
  repoDir: string,
  tip: WaitingTip,
  waiting: ReadonlyMap<string, { change: BatchChange }>,
  at: number,
): Promise<WaitingTip> {
  let first = -1;
  let titled = false;
  const members = tip.members.map((on, index) => {
    const change = waiting.get(on.member.taskId)?.change;
    if (!change) return on;
    if (first < 0 && !sameCommitWords(change, on.member)) first = index;
    if (change.title !== on.member.title) titled = true;
    return { key: on.key, member: refreshed(on, change) };
  });
  if (first < 0) return titled ? { onto: tip.onto, members } : tip;
  return again(repoDir, { onto: tip.onto, members }, first, at);
}

/** `tip`'s members as the line names them now, for a batch to carry. */
export function named(
  tip: WaitingTip,
  waiting: ReadonlyMap<string, { change: BatchChange }>,
): BatchMember[] {
  return tip.members.map((on) => {
    const change = waiting.get(on.member.taskId)?.change;
    return change ? refreshed(on, change) : on.member;
  });
}

async function again(
  repoDir: string,
  tip: WaitingTip,
  from: number,
  at: number,
  trees?: readonly string[],
): Promise<WaitingTip> {
  const before = tip.members.slice(0, from);
  const written = await recommitted({
    repoDir,
    onto: before.at(-1)?.member.commit ?? tip.onto,
    members: membersOf(tip).slice(from),
    ...(trees ? { trees } : {}),
    at,
    keep: TIP_HEAD_REF,
  });
  const after = written.map((member, index) => ({
    key: (tip.members[from + index] as TipMember).key,
    member,
  }));
  return { onto: tip.onto, members: [...before, ...after] };
}

/** Keeps `tip` in the project's clone, so a restart tries none of its changes again. */
export async function keepTip(repoDir: string, tip: WaitingTip): Promise<void> {
  const written = await git(repoDir, ["hash-object", "-w", "--stdin"], {
    input: JSON.stringify(tip),
  });
  await git(repoDir, ["update-ref", TIP_REF, written]);
  await git(repoDir, ["update-ref", TIP_HEAD_REF, tipHead(tip)]);
}

/** The tip this clone kept; undefined with none, or one this build or git cannot read. */
export async function keptTip(repoDir: string): Promise<WaitingTip | undefined> {
  const text = await git(repoDir, ["cat-file", "blob", TIP_REF]).catch(() => undefined);
  if (text === undefined) return undefined;
  let kept: unknown;
  try {
    kept = JSON.parse(text);
  } catch {
    return undefined;
  }
  const tip = keptTipSchema.safeParse(kept);
  if (!tip.success || !(await readable(repoDir, tipHead(tip.data)))) return undefined;
  return tip.data;
}
