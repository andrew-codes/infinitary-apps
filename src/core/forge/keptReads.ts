import { type BigIntStats, statSync } from "node:fs";

/**
 * A path changed this recently is read again on the next ask: a second
 * change inside one step of the file system's clock, two seconds long on
 * FAT, would leave its stat as it was.
 */
const SETTLED_MS = 3_000;

const STAMP = ["dev", "ino", "mode", "size", "mtimeNs", "ctimeNs"] as const;

/**
 * What reading a path last said, kept while the path's own stat is as it was
 * before that read. Each ask stats the path, so a change by anyone, this app
 * or not, shows on the next ask. The caller keeps no secret in it.
 */
export class KeptReads<T> {
  private readonly kept = new Map<string, { stat: BigIntStats; value: T }>();

  constructor(private readonly settledMs = SETTLED_MS) {}

  /**
   * What `path` says: the kept answer, or `read`'s. A path that is missing or
   * cannot be told, and an answer `keep` refuses, is read on every ask.
   */
  of(path: string, read: () => T, keep: (value: T) => boolean = () => true): T {
    // The stat comes before the read: a change between the two leaves the
    // older stat beside the newer answer, and the next ask reads again.
    const stat = statOf(path);
    const kept = this.kept.get(path);
    if (stat && kept && STAMP.every((field) => stat[field] === kept.stat[field])) return kept.value;
    this.kept.delete(path);
    const value = read();
    if (stat && Date.now() - changedAt(stat) > this.settledMs && keep(value))
      this.kept.set(path, { stat, value });
    return value;
  }
}

/** The later of its two times: a restored file keeps an old `mtime`, and a volume without `ctime` answers one from long ago. */
function changedAt(stat: BigIntStats): number {
  return Math.max(Number(stat.mtimeMs), Number(stat.ctimeMs));
}

function statOf(path: string): BigIntStats | undefined {
  try {
    return statSync(path, { bigint: true, throwIfNoEntry: false });
  } catch {
    return undefined;
  }
}
