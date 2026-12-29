import { expect, it } from "vitest";
import type { AskAttachedVia } from "../storage/askStore";
import { openInMemoryDatabase } from "../storage/db";
import { seedProject } from "../workspace/seedProject";
import { exportTaskRecords, parseTaskExport } from "./taskExport";
import { TaskService } from "./taskService";

/**
 * The bug this fixes: erasing a task (a spawn that never ran, a withdrawn
 * operation) left the captain's messages naming it as their first task, so
 * the record's export then refused to import. Two rules, over every sequence
 * of up to four steps on three tasks and two messages, where a step attaches
 * a message to a task still in the record or erases one:
 *
 * 1. Each message's first task is the earliest task it still attaches to,
 *    with that attachment's tool and time, or none.
 * 2. The record left by every sequence exports, imports into an empty
 *    record, and exports again to the same lines.
 */

type Step = { kind: "attach"; ask: number; task: number } | { kind: "erase"; task: number };

const TASKS = 3;
const ASKS = 2;
const STEPS = 4;
/** One tool per task, so a message's first attachment names which one it came from. */
const VIA: AskAttachedVia[] = ["tool:spawn_crewmate", "tool:create_task", "tool:steer_crewmate"];
/** The last task is an operation, erased the way a settled run that came back is. */
const OPERATION = TASKS - 1;

function choices(sequence: readonly Step[]): Step[] {
  const erased = new Set(sequence.flatMap((step) => (step.kind === "erase" ? [step.task] : [])));
  const attached = new Set(
    sequence.flatMap((step) => (step.kind === "attach" ? [`${step.ask}:${step.task}`] : [])),
  );
  // The messages are alike, so the second only appears after the first has.
  const asks = sequence.some((step) => step.kind === "attach") ? ASKS : 1;
  const next: Step[] = [];
  for (let task = 0; task < TASKS; task += 1) {
    if (erased.has(task)) continue;
    for (let ask = 0; ask < asks; ask += 1)
      if (!attached.has(`${ask}:${task}`)) next.push({ kind: "attach", ask, task });
    next.push({ kind: "erase", task });
  }
  return next;
}

function sequences(): Step[][] {
  const all: Step[][] = [[]];
  for (let at = 0; at < all.length; at += 1) {
    const sequence = all[at] as Step[];
    if (sequence.length < STEPS)
      for (const step of choices(sequence)) all.push([...sequence, step]);
  }
  return all;
}

/**
 * One test per task the first step names, each over its own record, so
 * each stays well inside a unit test's time; together they cover every
 * sequence, the empty one with the first.
 */
const GROUPS = new Map<string, Step[][]>();
for (const sequence of sequences()) {
  const first = `task ${sequence[0]?.task ?? 0}`;
  GROUPS.set(first, [...(GROUPS.get(first) ?? []), sequence]);
}

it.each([...GROUPS])(
  "sequences whose first step names %s: no message names an erased task, and the record imports",
  (_, cases) => {
    const db = openInMemoryDatabase();
    seedProject(db, {
      id: "r1",
      name: "nimbus-api",
      path: "/fleet/nimbus-api",
      delivery: "direct-pr",
      autonomy: true,
      addedAt: 1,
    });
    let now = 1_000;
    const tasks = new TaskService({
      db,
      repos: { get: (id) => (id === "r1" ? { delivery: "direct-pr" as const } : undefined) },
      now: () => now,
      strict: true,
    });
    const failures: string[] = [];
    for (const [index, sequence] of cases.entries()) {
      const task = (n: number) => `c${index}-t${n}`;
      const ask = (n: number) => `c${index}-m${n}`;
      for (let n = 0; n < TASKS; n += 1) {
        if (n === OPERATION)
          tasks.capture.fileOperation({ id: task(n), title: `Run ${n}`, outcome: "ok", tool: "x" });
        else tasks.create({ id: task(n), title: `Task ${n}`, prompt: "p", repoId: "r1" });
      }
      for (let n = 0; n < ASKS; n += 1) tasks.capture.openAsk({ id: ask(n), text: `message ${n}` });
      // Each message's attachments in the order they were made, as the steps say.
      const made: { task: number; at: number }[][] = Array.from({ length: ASKS }, () => []);
      const erased = new Set<number>();
      for (const step of sequence) {
        now += 7;
        if (step.kind === "attach") {
          tasks.capture.attachAsk(ask(step.ask), task(step.task), VIA[step.task] as AskAttachedVia);
          made[step.ask]?.push({ task: step.task, at: now });
        } else {
          if (step.task === OPERATION) tasks.archive.withdrawOperation(task(step.task));
          else tasks.archive.discardFailedSpawn(task(step.task));
          erased.add(step.task);
        }
      }
      for (let n = 0; n < ASKS; n += 1) {
        const first = made[n]?.find((attachment) => !erased.has(attachment.task));
        const expected = first
          ? { taskId: task(first.task), attachedVia: VIA[first.task], attachedAt: first.at }
          : { taskId: null, attachedVia: null, attachedAt: null };
        const record = tasks.capture.getAsk(ask(n));
        const actual = {
          taskId: record?.taskId,
          attachedVia: record?.attachedVia,
          attachedAt: record?.attachedAt,
        };
        if (JSON.stringify(actual) !== JSON.stringify(expected))
          failures.push(
            `${JSON.stringify(sequence)} message ${n}: ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`,
          );
      }
    }
    // Soft, so a break of the first rule still shows whether the record imports.
    expect.soft(failures.slice(0, 5)).toEqual([]);

    const exported = exportTaskRecords(tasks, 5_000);
    const target = new TaskService({ db: openInMemoryDatabase(), strict: true });
    target.archive.importRecords(parseTaskExport(exported.join("\n")));
    expect(exportTaskRecords(target, 5_000)).toEqual(exported);
  },
);
