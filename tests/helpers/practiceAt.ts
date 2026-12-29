import { type CombineInput, combine, PRACTICE_REF_PREFIX } from "../../src/core/batches/combine";
import { enqueue } from "../../src/core/batches/line";
import { BatchPractice, type PracticeOwner } from "../../src/core/batches/practice";
import { BatchRebuilds, type RebuildOwner } from "../../src/core/batches/rebuild";
import type { Forge } from "../../src/core/forge/forge";
import {
  type BatchChange,
  type BatchRebuild,
  type BatchRecord,
  EMPTY_BATCH_RECORD,
} from "../../src/shared/batches";
import type { Said } from "../../src/shared/i18n/said";
import type { RepoView } from "../../src/shared/repos";
import { AT, change, type Host, run } from "./combineHost";

/**
 * One home's practice of its waiting line on the combine tests' project (`combineHost.ts`):
 * the record it reads and writes, and what it told whom (src/core/batches/practice.test.ts and
 * practice.waits.test.ts).
 */

export const SHARED = "src/report.ts";

/** An approved change that writes the shared report file its own way. */
export const report = (at: Host, taskId: string, rows: string, approvedAt: number, from?: string) =>
  change(at, {
    taskId,
    title: `feat(report): ${taskId}`,
    files: { [SHARED]: `export const rows = [${rows}];\n` },
    approvedAt,
    ...(from ? { from } : {}),
  });

export type Told = {
  taskId: string;
  reason: string;
  told: BatchRebuild;
  carries: string[];
  /** Told while the change's own checks still ran. */
  early?: true;
};

export function practiceAt(
  at: Host,
  start: Partial<BatchRecord> = {},
  combined: CombineInput[] = [],
  /** The approved version each task's work merged at, where it merged. */
  merged?: (taskId: string) => string | undefined,
  approved?: (taskId: string, head: string) => boolean,
  /** The open task whose own branch each branch is, where one is. */
  branchTask?: (branch: string) => string | undefined,
  /** Called once each combine is made and before its answer is read, which waits for this. */
  meanwhile?: () => unknown,
  /** Every version of the task a change was built on (`BatchesOptions.parentVersions`). */
  parentVersions?: CombineInput["parentVersions"],
  /** What landed the task a change was built on (`BatchesOptions.mergedBase`). */
  mergedBase?: CombineInput["mergedBase"],
  /** Whether a change's own checks still run at a version (`BatchesOptions.checksRunning`). */
  checksRunning?: (taskId: string, head: string) => boolean,
) {
  let record: BatchRecord = { ...EMPTY_BATCH_RECORD, ...start };
  const told: Told[] = [];
  const notes: { taskId: string; text: string | Said }[] = [];
  const toldOpen: string[] = [];
  const forge = { defaultBranch: async () => "main" } as unknown as Forge;
  const repo = { id: "repo-meter", path: at.home, origin: null } as unknown as RepoView;
  const options: PracticeOwner["options"] = {
    combine: async (input) => {
      combined.push(input);
      const made = await combine(input);
      await meanwhile?.();
      return made;
    },
    forgeFor: () => forge,
    // A task closes once its work merged.
    live: (taskId) => merged?.(taskId) === undefined,
    ...(merged ? { merged } : {}),
    ...(parentVersions ? { parentVersions } : {}),
    ...(mergedBase ? { mergedBase } : {}),
    ...(branchTask ? { branchTask: (_repo, branch) => branchTask(branch) } : {}),
    ...(checksRunning ? { checksRunning } : {}),
    now: () => AT,
    rebuild: ({ change: c, reason, told: t, carries, early }) =>
      told.push({
        taskId: c.taskId,
        reason,
        told: t,
        carries: carries.map((x) => x.title),
        ...(early ? { early } : {}),
      }),
    taskNote: (taskId, text) => notes.push({ taskId, text }),
  };
  const save = (_id: string, next: BatchRecord) => {
    record = next;
    return next;
  };
  const rebuilds = new BatchRebuilds({
    options: { ...options, settle: () => {} } as RebuildOwner["options"],
    record: () => record,
    save,
    stillAt: () => true,
  });
  const practice = new BatchPractice({
    options,
    ...(approved ? { approved: (taskId, head) => approved(taskId, head) } : {}),
    record: () => record,
    save,
    stillAt: () => true,
    tellOpen: (...tell) => {
      toldOpen.push(tell[1].taskId);
      rebuilds.tellRebuild(...tell);
    },
  });
  return {
    told,
    notes,
    toldOpen,
    run: () => practice.run(repo),
    tryEarly: (early: BatchChange) => practice.tryEarly(repo, early),
    /** Its checks passed: it goes in line, as `Batches.enqueue` takes it. */
    joins(passed: BatchChange) {
      record = enqueue(record, passed);
      practice.endEarly(repo.id, passed);
      return practice.run(repo);
    },
    /** The next batch, as a due time or Start now forms it. */
    form: () =>
      practice.form(
        repo,
        {
          repoDir: at.home,
          defaultBranch: "main",
          ...(record.ways ? { mergeCommits: record.ways.merge } : {}),
        },
        record.line,
        AT + 60_000,
      ),
    snapshot: () => practice.snapshot(repo.id, record),
    record: () => record,
    set: (next: Partial<BatchRecord>) => {
      record = { ...record, ...next };
    },
    /** The refs where the project lives that a practice published. */
    published: () =>
      run(at.bare, "for-each-ref", "--format=%(refname)", PRACTICE_REF_PREFIX)
        .split("\n")
        .filter(Boolean),
    /** The project's branches where it lives. */
    branches: () =>
      run(at.bare, "for-each-ref", "--format=%(refname:short)", "refs/heads/")
        .split("\n")
        .filter(Boolean),
  };
}
