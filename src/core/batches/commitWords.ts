import { type BatchChange, type BatchRecord, repairTrialOf } from "@shared/batches";

/** What a change's story gives its commit and its place on the batch's pull request. */
export type ChangeWords = Pick<BatchChange, "title" | "squashSubject" | "body">;
type WordedChange = ChangeWords & Pick<BatchChange, "taskId" | "head">;

/** The subject of a change's commit: its title, unless its story gives the commit one of its own. */
export function commitSubject(change: Pick<ChangeWords, "title" | "squashSubject">): string {
  return change.squashSubject ?? change.title;
}

/**
 * Whether two readings of a change write the same commit message, so a batch that carries one
 * keeps its version and its checks for the other (docs/forge.md, "Batches of your own"). A new
 * title alone can move `squashSubject` from unset to the old title, so the raw fields say nothing.
 */
export function sameCommitWords(one: ChangeWords, other: ChangeWords): boolean {
  return commitSubject(one) === commitSubject(other) && one.body === other.body;
}

const sameVersion = (
  one: Pick<BatchChange, "taskId" | "head">,
  other: Pick<BatchChange, "taskId" | "head">,
) => one.taskId === other.taskId && one.head === other.head;

/** `entry` with the title and commit words `now` gives it; the same object where it has them. */
export function withWords<Entry extends ChangeWords>(entry: Entry, now: ChangeWords): Entry {
  if (
    entry.title === now.title &&
    entry.squashSubject === now.squashSubject &&
    entry.body === now.body
  )
    return entry;
  const { squashSubject: _earlier, ...rest } = entry;
  return {
    ...rest,
    title: now.title,
    ...(now.squashSubject === undefined ? {} : { squashSubject: now.squashSubject }),
    body: now.body,
  } as Entry;
}

/**
 * `carried`, which a commit already holds, under the newest title of that same commit; as it is
 * where `now` is another version or would write another commit, which its reader then sees.
 */
export function retitled<Entry extends WordedChange>(carried: Entry, now: WordedChange): Entry {
  return sameVersion(carried, now) && sameCommitWords(carried, now)
    ? withWords(carried, now)
    : carried;
}

/**
 * The words confirming `change` would replace, starting its batch's checks again only because
 * its commit message is new: those a commit in the open batch, or in the early run on its pull
 * request, holds this same version under. Undefined when nothing would start again.
 */
export function replacedWords(record: BatchRecord, change: WordedChange): ChangeWords | undefined {
  return [...(record.open?.members ?? []), ...(repairTrialOf(record)?.members ?? [])].find(
    (entry) => sameVersion(entry, change) && !sameCommitWords(entry, change),
  );
}
