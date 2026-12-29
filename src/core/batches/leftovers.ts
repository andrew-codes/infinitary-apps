import { BATCH_BRANCH_PREFIX, type BatchRecord } from "@shared/batches";
import type { RepoView } from "@shared/repos";
import { git, REMOTE_TIMEOUT_MS } from "../workspace/git";
import type { BatchesOptions } from "./batches";

/**
 * Batch branches left where the project lives (docs/forge.md, "Leftover batch branches"): a push
 * whose record was lost leaves a branch no batch names. The app removes one only when this home's
 * records do not name it, no pull request is open from it, and its version was combined at least
 * `LEFTOVER_BRANCH_AGE_MS` ago, since another person's home may batch the same project and push a
 * branch moments before it opens its pull request.
 */

export const LEFTOVER_BRANCH_AGE_MS = 24 * 60 * 60_000;
/** How often a project's pass looks for them. */
export const LEFTOVER_LOOK_MS = 60 * 60_000;

const LEFTOVER_REF = "refs/infinitary/batch/leftover";

export type LeftoverInput = {
  repoDir: string;
  remote?: string;
  /** The batch branches this home's records name. */
  named: ReadonlySet<string>;
  /** Whether the host has an open pull request from the branch. */
  offered: (branch: string) => Promise<boolean>;
  now: number;
  /** Bound on each command that reaches the host; a test shortens it. */
  timeoutMs?: number;
};

/** Every batch branch a project's record still reads or pushes. */
export function branchesNamed(record: BatchRecord | undefined): string[] {
  return [
    ...(record?.open ? [record.open.branch] : []),
    ...(record?.pushing ? [record.pushing.branch] : []),
    ...(record?.rebuilds ?? []).map((told) => told.branch),
  ];
}

/** Removes the leftover batch branches and answers their names. */
export async function removeLeftovers(input: LeftoverInput): Promise<string[]> {
  const remote = input.remote ?? "origin";
  const network = {
    env: { GIT_TERMINAL_PROMPT: "0" },
    timeoutMs: input.timeoutMs ?? REMOTE_TIMEOUT_MS,
  };
  const listed = await git(
    input.repoDir,
    ["ls-remote", "--refs", remote, `refs/heads/${BATCH_BRANCH_PREFIX}*`],
    network,
  );
  const removed: string[] = [];
  for (const row of listed.split("\n")) {
    const [head, ref] = row.split("\t");
    if (!head || !ref?.startsWith(`refs/heads/${BATCH_BRANCH_PREFIX}`)) continue;
    const branch = ref.slice("refs/heads/".length);
    if (input.named.has(branch)) continue;
    await git(
      input.repoDir,
      ["fetch", "--quiet", "--no-tags", remote, `+${ref}:${LEFTOVER_REF}`],
      network,
    );
    const at = Number(await git(input.repoDir, ["show", "-s", "--format=%ct", head])) * 1000;
    if (!Number.isFinite(at) || input.now - at < LEFTOVER_BRANCH_AGE_MS) continue;
    if (await input.offered(branch)) continue;
    // The lease keeps a branch that moved since it was listed.
    await git(
      input.repoDir,
      ["push", "--quiet", `--force-with-lease=${ref}:${head}`, remote, `:${ref}`],
      network,
    );
    removed.push(branch);
  }
  return removed;
}

export class LeftoverBranches {
  /** When each project was last looked at: a restart looks again. */
  private readonly looked = new Map<string, number>();

  constructor(
    private readonly options: Pick<BatchesOptions, "repos" | "now" | "forgeFor" | "leftovers">,
    private readonly failed: (repoId: string, caught: unknown) => void,
  ) {}

  /** Remove batch branches no batch names, looking at most once each `LEFTOVER_LOOK_MS`. */
  async look(repo: RepoView): Promise<void> {
    const now = this.options.now();
    const looked = this.looked.get(repo.id);
    if (!repo.origin || (looked !== undefined && now - looked < LEFTOVER_LOOK_MS)) return;
    this.looked.set(repo.id, now);
    const forge = this.options.forgeFor(repo);
    try {
      const removed = await (this.options.leftovers ?? removeLeftovers)({
        repoDir: repo.path,
        remote: repo.origin,
        now,
        // Another project of this home may live at the same address.
        named: new Set(this.options.repos.list().flatMap(({ batch }) => branchesNamed(batch))),
        offered: async (branch) => (await forge.changeFor(branch)) !== null,
      });
      if (removed.length)
        console.info(`[batches] ${repo.id}: removed leftover batch branches ${removed.join(", ")}`);
    } catch (caught) {
      this.failed(repo.id, caught);
    }
  }
}
