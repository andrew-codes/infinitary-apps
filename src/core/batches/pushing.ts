import type { BatchChange, BatchPushing, BatchRecord } from "@shared/batches";
import type { RepoView } from "@shared/repos";
import type { Forge } from "../forge";
import { fetchFailureKind } from "../workspace/fetchFailure";
import type { BatchesOptions } from "./batches";
import { type Combined, pushBatch } from "./combine";
import { retitled, sameCommitWords } from "./commitWords";
import type { SentAhead } from "./sentAhead";
import { stackReady } from "./stackPractice";

/**
 * A combined batch whose push is under way (docs/forge.md, "A push that is cut"): kept on the
 * project's record from before the push until its answer is known, so a push cut at its time
 * limit, or by the app closing, is read back and carried on instead of combined again.
 */

/** Whether a line entry or member is still the change the push carries, commit words included. */
function same(entry: BatchChange, carried: BatchChange): boolean {
  return (
    entry.taskId === carried.taskId &&
    entry.head === carried.head &&
    sameCommitWords(entry, carried)
  );
}

/**
 * The combine a kept push still stands for, or undefined once it stands for nothing: a change it
 * carries left or moved on, the project moved, or the batch it was combined for ended. A change
 * it left out that has a newer version since is not left out again. Each change it names takes
 * the title it has now, which a story may have given it since the push was sent.
 */
export function standingPush(
  record: BatchRecord,
  origin: string | null | undefined,
): Combined | undefined {
  const { pushing, open } = record;
  if (!pushing || pushing.origin !== (origin ?? null)) return undefined;
  if (open ? open.branch !== pushing.branch : pushing.again) return undefined;
  const places: BatchChange[] = [...record.line, ...(open?.members ?? [])];
  const stands = (change: BatchChange) => places.some((entry) => same(entry, change));
  if (!pushing.members.every(stands)) return undefined;
  const named = <Entry extends BatchChange>(change: Entry): Entry => {
    const now = places.find((entry) => same(entry, change));
    return now ? retitled(change, now) : change;
  };
  return {
    base: pushing.base,
    head: pushing.head,
    members: pushing.members.map(named),
    leftOut: pushing.leftOut
      .filter((left) => stands(left.change))
      .map((left) => ({ ...left, change: named(left.change) })),
    ...(pushing.waiting ? { waiting: pushing.waiting.filter(stands).map(named) } : {}),
  };
}

/** The record with no push under way. */
export function withoutPushing(record: BatchRecord): BatchRecord {
  if (!record.pushing) return record;
  const { pushing: _pushing, ...rest } = record;
  return rest;
}

/** The push a combine is about to send, as the record keeps it. */
export function pushingOf(
  result: Combined,
  push: Pick<BatchPushing, "branch" | "expected" | "at" | "origin" | "again">,
): BatchPushing {
  return {
    ...push,
    head: result.head,
    base: result.base,
    members: result.members,
    leftOut: result.leftOut,
    ...(result.waiting ? { waiting: result.waiting } : {}),
  };
}

/** What a kept push reaches of `Batches`, the record's owner. */
export type PushOwner = {
  options: BatchesOptions;
  /** What the host holds of the waiting changes already. */
  ahead: Pick<SentAhead, "heldFor" | "beside" | "arrived">;
  record: (repoId: string) => BatchRecord;
  save: (repoId: string, record: BatchRecord) => BatchRecord;
  withCurrentApprovals: (repo: RepoView, record: BatchRecord) => BatchRecord;
  pushedHead: (forge: Forge, branch: string) => Promise<string | undefined>;
  stillAt: (repo: RepoView) => boolean;
  /** What follows a push that arrived, as after any combine. */
  pushedBatch: (
    repo: RepoView,
    record: BatchRecord,
    result: Combined,
    push: Pick<BatchPushing, "branch" | "at">,
    forge: Forge,
  ) => Promise<BatchRecord>;
};

/**
 * Push a combined batch the record already keeps (`BatchRecord.pushing`). A push whose answer
 * never came can still have landed, so a failed one is read back first: at this version, it
 * counts as sent. Cut at its time limit and not there, it goes again up to `tries` times, and
 * past them it stays kept for the next pass. Refused by the host, it is forgotten, and the
 * next pass combines again over what the host holds. Only the first try takes the commit kept
 * beside the branch along (`SentAhead.beside`): cut or refused, the branch goes again alone.
 */
export async function sendPush(
  owner: PushOwner,
  repo: RepoView,
  forge: Forge,
  pushing: BatchPushing,
  tries: number,
): Promise<void> {
  const held = owner.ahead.heldFor(repo);
  let beside = held && (await owner.ahead.beside(repo, held, pushing.head).catch(() => undefined));
  for (let left = tries; ; left--)
    try {
      await (owner.options.push ?? pushBatch)({
        repoDir: repo.path,
        branch: pushing.branch,
        ...(repo.origin ? { remote: repo.origin } : {}),
        head: pushing.head,
        expected: pushing.expected,
        ...(beside ? { beside } : {}),
      });
      if (beside) await owner.ahead.arrived(repo, beside).catch(() => {});
      return;
    } catch (caught) {
      if ((await owner.pushedHead(forge, pushing.branch)) === pushing.head) return;
      const accompanied = beside !== undefined;
      beside = undefined;
      if (fetchFailureKind(caught) !== "timeout") {
        // A host may refuse a whole push over the ref beside the branch, so the branch goes alone.
        if (accompanied) {
          left += 1;
          continue;
        }
        owner.save(repo.id, withoutPushing(owner.record(repo.id)));
        throw caught;
      }
      if (left <= 1) throw caught;
    }
}

/**
 * Carry on a push the record keeps, cut at its limit or by the app closing: a branch at its
 * version opens its pull request, and any other is sent that version again, so nothing is
 * combined twice. One that no longer stands for the line and batch is forgotten. While new
 * batches are paused a new batch's push waits, as the line does.
 */
export async function resumePush(
  owner: PushOwner,
  repo: RepoView,
  kept: BatchRecord,
): Promise<BatchRecord> {
  if (!kept.pushing) return kept;
  // Saved before the read below, where a pass can start over: each approval's end is told once.
  let record = owner.withCurrentApprovals(repo, kept);
  if (record !== kept) record = owner.save(repo.id, record);
  const { pushing } = record;
  const result = standingPush(record, repo.origin);
  if (!pushing || !result || !(await stackReady(owner.options, repo, result.members)))
    return owner.save(repo.id, withoutPushing(record));
  if (record.paused && !record.open) return record;
  const forge = owner.options.forgeFor(repo);
  if ((await owner.pushedHead(forge, pushing.branch)) !== pushing.head)
    await sendPush(owner, repo, forge, pushing, 1);
  if (!owner.stillAt(repo)) return owner.record(repo.id);
  return owner.pushedBatch(repo, record, result, pushing, forge);
}
