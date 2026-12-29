import { git } from "../workspace/git";
import { contains } from "./combine";
import { markedTree, rebased, settledTree } from "./stackReplay";

/**
 * A change as its own edits are read: its version, the newest commit it shares with the branch
 * work goes into, and the version carrying other changes' work it was built on, where it was
 * built on one. Commits all three, so an answer read from them never changes.
 */
export type OwnVersion = { head: string; shared: string; carried?: string };

/** `carried` is dropped when the change's branch no longer holds it, or its work already landed. */
export async function ownVersion(
  repoDir: string,
  main: string,
  head: string,
  carried: string | undefined,
): Promise<OwnVersion> {
  const shared = await git(repoDir, ["merge-base", main, head]);
  return carried &&
    (await contains(repoDir, head, carried)) &&
    !(await contains(repoDir, shared, carried))
    ? { head, shared, carried }
    : { head, shared };
}

/** A change's version as one commit on the version its own edits start from. */
type Placed = { start: string; head: string };

/**
 * Whether two changes edit the same lines themselves (docs/forge.md, "A change rebuilt while it
 * waits"). Their whole versions also differ by what each brought from elsewhere: a newer default
 * branch, or the changes of a version it was rebuilt on.
 *
 * Placing an old change on a newer default branch takes git a second or more in a large project,
 * and waiting changes mostly start from the same few versions, so one instance, made for one
 * practice, places each change on each version once.
 */
export class OwnEdits {
  private readonly placings = new Map<string, Promise<Placed>>();
  private readonly carriedOnto = new Map<string, Promise<string>>();

  constructor(
    private readonly repoDir: string,
    /** As `CombineInput.regenerates`: a clash only in files both sides mark generated is none. */
    private readonly regenerates: boolean,
  ) {}

  /**
   * Read either way round, because a change rebuilt over the other's lines already starts from
   * them and only the other's side shows the overlap.
   */
  async clash(first: OwnVersion, second: OwnVersion): Promise<boolean> {
    const [one, other] = [await this.placed(first), await this.placed(second)];
    return (await this.meets(one, other)) || (await this.meets(other, one));
  }

  /**
   * Whether `onto`'s own edits touch lines `change`'s own edits do: `change`'s edits are merged
   * onto the version `onto` starts from, then `onto`'s own edits onto that. Where `change` clashes
   * with that version itself, git's markers stand in its lines, so only an edit of `onto`'s there
   * clashes again, never one elsewhere in the file.
   */
  private async meets(change: Placed, onto: Placed): Promise<boolean> {
    const ours = await once(this.carriedOnto, `${change.head} ${onto.start}`, async () => {
      const start = await rebased(this.repoDir, onto.start, change.start);
      return rebased(this.repoDir, await markedTree(this.repoDir, start, change.head), onto.start);
    });
    return (await settledTree(this.repoDir, ours, onto.head, this.regenerates)) === null;
  }

  private placed(own: OwnVersion): Promise<Placed> {
    return once(this.placings, `${own.head} ${own.shared} ${own.carried ?? ""}`, async () => {
      const start = await this.startOf(own);
      return { start, head: await rebased(this.repoDir, own.head, start) };
    });
  }

  private async startOf({ shared, carried }: OwnVersion): Promise<string> {
    if (!carried) return shared;
    if (await contains(this.repoDir, carried, shared)) return carried;
    // Brought up to date after it was built on `carried`: neither that version nor the newer
    // default branch is its own work, so it starts from both.
    return rebased(this.repoDir, await markedTree(this.repoDir, carried, shared), shared);
  }
}

function once<T>(kept: Map<string, Promise<T>>, key: string, read: () => Promise<T>): Promise<T> {
  const known = kept.get(key);
  if (known) return known;
  const reading = read();
  kept.set(key, reading);
  return reading;
}
