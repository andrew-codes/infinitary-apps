import type { BatchRecord, OpenBatch } from "@shared/batches";
import type { RepoView } from "@shared/repos";
import { type Forge, ForgeBranchMissing } from "../forge";
import type { BatchesOptions } from "./batches";
import { generatedOnTop, pushBatch } from "./combine";

/**
 * The open batch's branch where the project lives: the version it holds there, and the commit
 * of generated files the project's own checks put on it (docs/forge.md, "A generated commit").
 */
export class BatchBranch {
  constructor(
    private readonly host: {
      options: Pick<BatchesOptions, "generated" | "now" | "push">;
      save: (repoId: string, record: BatchRecord) => BatchRecord;
      stillAt: (repo: RepoView) => boolean;
    },
  ) {}

  /**
   * The batch branch's version where the project lives when a push whose
   * record was lost moved it from the recorded one, so a combine pushes over
   * what the host holds instead of failing its lease on every pass; undefined
   * when it is where the record says.
   */
  async moved(forge: Forge, open: OpenBatch): Promise<string | undefined> {
    const pushed = await this.pushedHead(forge, open.branch);
    return pushed === open.head ? undefined : pushed;
  }

  /**
   * The project's own checks pushed one commit on top of the batch that
   * changes only files the project marks generated (`generatedOnTop`): the
   * app writes it again on the batch's version and pushes it over theirs,
   * so the host starts every check on it, as a push by the checks cannot,
   * and it stands as the batch's version. Taken once per combine, and never
   * on a held batch; undefined when `pushed` is no such commit.
   */
  async takeGenerated(
    repo: RepoView,
    record: BatchRecord,
    pushed: string,
  ): Promise<BatchRecord | undefined> {
    const open = record.open as OpenBatch;
    if (open.generated !== undefined || open.hold) return undefined;
    const written = await this.writeGenerated(repo, open.branch, open.head, pushed);
    if (written === null) return record;
    if (!written) return undefined;
    const rs = record.repairSet;
    const nextRs = rs ? (({ passed: _passed, ...rest }) => rest)(rs) : undefined;
    return this.host.save(repo.id, {
      ...record,
      ...(nextRs ? { repairSet: nextRs } : {}),
      open: { ...open, head: written, generated: written, pushed: this.host.options.now() },
      regenerated: this.host.options.now(),
    });
  }

  /**
   * The generated commit `pushed` written again on `head` and pushed over it to `branch`
   * (`takeGenerated`, and the early run's in `followTrial`); undefined when `pushed` is no
   * such commit, null when the project moved meanwhile, so nothing goes to a former address.
   */
  async writeGenerated(
    repo: RepoView,
    branch: string,
    head: string,
    pushed: string,
  ): Promise<string | null | undefined> {
    const written = await (this.host.options.generated ?? generatedOnTop)({
      repoDir: repo.path,
      branch,
      head,
      pushed,
      at: this.host.options.now(),
      ...(repo.origin ? { remote: repo.origin } : {}),
    });
    if (!written) return undefined;
    if (!this.host.stillAt(repo)) return null;
    await (this.host.options.push ?? pushBatch)({
      repoDir: repo.path,
      branch,
      ...(repo.origin ? { remote: repo.origin } : {}),
      head: written,
      expected: pushed,
    });
    return this.host.stillAt(repo) ? written : null;
  }

  /** The batch branch's version where the project lives; undefined when it is not there. */
  async pushedHead(forge: Forge, branch: string): Promise<string | undefined> {
    if (!forge.branchHead) return undefined;
    try {
      return await forge.branchHead(branch);
    } catch (caught) {
      if (caught instanceof ForgeBranchMissing) return undefined;
      throw caught;
    }
  }
}
