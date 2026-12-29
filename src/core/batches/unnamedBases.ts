import type { BatchChange, BatchRecord } from "@shared/batches";
import type { RepoView } from "@shared/repos";
import type { BatchesOptions } from "./batches";
import { declarationsOf } from "./line";

/** The task a change goes right behind and that task's branch, as `BatchChange` names them. */
export type UnnamedBase = Required<Pick<BatchChange, "after" | "base">>;

const keyOf = (change: BatchChange) => `${change.taskId} ${change.head}`;

/**
 * The changes in line whose crewmate moved their branch onto another task's
 * version, which no record names (docs/forge.md, "Batches of your own"): each
 * is marked as built on that task, so the line and the combine treat it as one
 * whose record does. A mark stays with its version: a task that closes unmerged
 * after it is then the base that closed, whose work never goes in with the change.
 */
export class UnnamedBases {
  /**
   * The versions in line last found to sit on nothing, for one set of changes
   * in the line and the open batch, so a pass asks git nothing it asked before.
   * No combine goes by them: another task's approval makes its version count,
   * and it is given before that task's checks pass and its change joins the line.
   */
  private readonly alone = new Map<string, { at: string; versions: Set<string> }>();

  constructor(
    private readonly host: {
      options: Pick<BatchesOptions, "unnamedBase">;
      save: (repoId: string, record: BatchRecord) => BatchRecord;
      stillAt: (repo: RepoView) => boolean;
    },
  ) {}

  /**
   * The changes in line to read: each that names no base and is not a declared
   * fix, an outside pull request or one stacked on a branch; for a pass, those
   * not found to sit on nothing.
   */
  private toRead(repo: RepoView, record: BatchRecord, by: "pass" | "combine"): BatchChange[] {
    if (!this.host.options.unnamedBase) return [];
    const unnamed = record.line.filter(
      (change) =>
        change.after === undefined &&
        change.base === undefined &&
        change.fork === undefined &&
        change.heldBase === undefined &&
        declarationsOf(record, change).length === 0,
    );
    if (by === "combine" || unnamed.length === 0) return unnamed;
    const alone = this.aloneAt(repo, record);
    return unnamed.filter((change) => !alone.has(keyOf(change)));
  }

  /** Whether `mark` has something to read, so a caller with nothing to read waits on nothing. */
  asks(repo: RepoView, record: BatchRecord, by: "pass" | "combine"): boolean {
    return this.toRead(repo, record, by).length > 0;
  }

  private aloneAt(repo: RepoView, record: BatchRecord): Set<string> {
    const at = JSON.stringify([...(record.open?.members ?? []), ...record.line].map(keyOf));
    const known = this.alone.get(repo.id);
    if (known?.at === at) return known.versions;
    const versions = new Set<string>();
    this.alone.set(repo.id, { at, versions });
    return versions;
  }

  /**
   * The record with each such change marked. A read that fails ends a combine,
   * as its own reads do, so no batch forms without the answer; a pass goes on
   * without it, since one waiting change's branch must not hold up the open
   * batch. A branch read as gone or elsewhere is the combine's to judge, and
   * is read again next time. Each mark is saved as it is found, so a pass that
   * starts over goes on from there.
   */
  async mark(repo: RepoView, record: BatchRecord, by: "pass" | "combine"): Promise<BatchRecord> {
    const read = this.host.options.unnamedBase;
    if (!read) return record;
    const alone = this.aloneAt(repo, record);
    let next = record;
    for (const change of this.toRead(repo, record, by)) {
      const base = await read(change, repo).catch((caught: unknown) => {
        if (by === "combine") throw caught;
        return null;
      });
      if (base === undefined) alone.add(keyOf(change));
      if (!base || !this.host.stillAt(repo)) continue;
      next = this.host.save(repo.id, {
        ...next,
        line: next.line.map((entry) =>
          entry.taskId === change.taskId && entry.head === change.head
            ? { ...entry, ...base }
            : entry,
        ),
      });
    }
    return next;
  }
}
