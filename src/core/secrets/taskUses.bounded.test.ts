import { describe, expect, it } from "vitest";
import { type TaskUse, type TaskUseSecret, TaskUses } from "./taskUses";

// Intent: INF-15946's approved plan, part 2, its formal verification, which
// the captain asked for: "an allowance covers a run exactly when the task,
// the computer and every key's record match" (docs/secrets.md, "Allow for
// this task"). It binds no program, so any program in the task is covered.
// A bounded check: every allowance and every run over the domain below, on
// the real TaskUses.
//
// Bound: 2 tasks, 3 computers (this one and two that run work), and every
// set of 1 or 2 of 2 secrets, each at 2 versions and 2 revisions (24 sets):
// 144 allowances against 144 runs for one allowance; and for two allowances
// granted in turn, every ordered pair over 2 tasks, 2 computers and the 24
// sets (96 each), against each of their 96 runs.

const TASKS = ["task-a", "task-b"];
const COMPUTERS: (string | undefined)[] = [undefined, "work-mac", "work-linux"];

function records(ref: string): TaskUseSecret[] {
  const out: TaskUseSecret[] = [];
  for (const version of [1, 2])
    for (const revision of ["r1", "r2"]) out.push({ ref, version, revision });
  return out;
}

const SETS: TaskUseSecret[][] = [
  ...records("deploy").map((one) => [one]),
  ...records("signing").map((one) => [one]),
  ...records("deploy").flatMap((one) => records("signing").map((two) => [one, two])),
];

type Grant = { task: string; computer?: string; secrets: TaskUseSecret[] };

function grants(computers: (string | undefined)[]): Grant[] {
  const out: Grant[] = [];
  for (const task of TASKS)
    for (const computer of computers)
      for (const secrets of SETS) out.push({ task, ...(computer ? { computer } : {}), secrets });
  return out;
}

const same = (a: TaskUseSecret, b: TaskUseSecret) =>
  a.ref === b.ref && a.version === b.version && a.revision === b.revision;

/**
 * The rule, worked out from the grants alone: on the run's task and
 * computer, every secret the run names was granted at that record, by the
 * newest grant there that names it.
 */
function covers(granted: readonly Grant[], run: Grant): boolean {
  const here = granted.filter((one) => one.task === run.task && one.computer === run.computer);
  return run.secrets.every((secret) => {
    const newest = here.findLast((one) => one.secrets.some((kept) => kept.ref === secret.ref));
    return !!newest?.secrets.some((kept) => same(kept, secret));
  });
}

function grant(uses: TaskUses, allowance: Grant): void {
  uses.grant({
    task: allowance.task,
    ...(allowance.computer
      ? { computer: { id: allowance.computer, label: allowance.computer } }
      : {}),
    program: "sh",
    secrets: allowance.secrets,
  });
}

function found(uses: TaskUses, run: Grant): TaskUse | undefined {
  return uses.find(run.task, run.computer, run.secrets);
}

describe("an allowance covers a run exactly when the task, the computer and every key's record match", () => {
  it("one allowance: covers exactly the runs the rule names, over every case in the bound", () => {
    const all = grants(COMPUTERS);
    let cases = 0;
    for (const allowance of all) {
      const uses = new TaskUses(() => 0);
      grant(uses, allowance);
      for (const run of all) {
        cases += 1;
        const expected = covers([allowance], run);
        if (!!found(uses, run) !== expected)
          expect({ allowance, run, covered: !!found(uses, run) }).toEqual({
            allowance,
            run,
            covered: expected,
          });
      }
    }
    expect(cases).toBe(144 * 144);
  });

  it("two allowances granted in turn: covers exactly the runs the rule names, by the allowance of the run's task and computer", () => {
    const all = grants([undefined, "work-mac"]);
    let cases = 0;
    for (const first of all)
      for (const second of all) {
        const uses = new TaskUses(() => 0);
        grant(uses, first);
        grant(uses, second);
        for (const run of all) {
          cases += 1;
          const hit = found(uses, run);
          const expected = covers([first, second], run);
          const sound =
            !!hit === expected &&
            (!hit || (hit.task === run.task && hit.computer?.id === run.computer));
          if (!sound) expect({ first, second, run, covered: !!hit }).toEqual({ expected });
        }
      }
    expect(cases).toBe(96 * 96 * 96);
  });
});
