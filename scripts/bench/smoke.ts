/**
 * The whole-app smoke's tasks (Layer 4 of the tools-or-commands comparison,
 * docs/account-evaluation.md, "Reading a recorded comparison"): eight DeepSWE tasks drawn
 * with a fixed seed across the pool's languages, so every smoke round runs
 * the same tasks and its pairs compare with the last round's.
 *
 * The draw reads the committed empty-patch sweep (`data/empty-patch-sweep.json`),
 * which names every task at the pinned pool commit with its language, so it
 * needs no synced pool. A task whose grade cannot tell work from no work is
 * never drawn: one the sweep could not grade, one that passes on the empty
 * patch, and one whose suite never ran on this runtime.
 */

import { createHash } from "node:crypto";
import type { summarize } from "./sweep.ts";

export type SweepTable = ReturnType<typeof summarize>;
export type SmokeTask = { task: string; language: string };

export const SMOKE_TASK_COUNT = 8;
export const SMOKE_SEED = "layer-4-smoke";

/**
 * `count` gradable tasks: each language's tasks in the seed's order, taken one
 * language at a time, the languages with the most tasks first, until `count`
 * are drawn.
 */
export function drawSmokeTasks(
  table: Pick<SweepTable, "rows" | "infrastructureFailures" | "passingOnEmptyPatch" | "suiteDidNotRun">,
  count: number = SMOKE_TASK_COUNT,
  seed: string = SMOKE_SEED,
): SmokeTask[] {
  const ungradable = new Set([
    ...table.infrastructureFailures.map((failure) => failure.task),
    ...table.passingOnEmptyPatch,
    ...table.suiteDidNotRun,
  ]);
  // A task's place depends only on its own id, so a task added to the pool
  // moves no other task's place.
  const place = (task: string) => createHash("sha256").update(`${seed}:${task}`).digest("hex");
  const byLanguage = new Map<string, SmokeTask[]>();
  for (const row of table.rows) {
    if (ungradable.has(row.task)) continue;
    const tasks = byLanguage.get(row.language) ?? [];
    tasks.push({ task: row.task, language: row.language });
    byLanguage.set(row.language, tasks);
  }
  for (const tasks of byLanguage.values()) {
    tasks.sort((a, b) => place(a.task).localeCompare(place(b.task)));
  }
  const languages = [...byLanguage.entries()]
    .sort(([a, aTasks], [b, bTasks]) => bTasks.length - aTasks.length || a.localeCompare(b))
    .map(([, tasks]) => tasks);
  const drawn: SmokeTask[] = [];
  for (let round = 0; drawn.length < count; round++) {
    const next = languages.flatMap((tasks) => tasks[round] ?? []);
    if (next.length === 0) break;
    drawn.push(...next.slice(0, count - drawn.length));
  }
  return drawn;
}
