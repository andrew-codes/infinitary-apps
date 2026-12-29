/**
 * INF-16076's approved plan, part failed-start-frees-place: a start that
 * prepared nothing and returns its task to the backlog lets Automatic's
 * choice go, so the task reads as never started; a start whose preparation
 * began keeps its order. A bounded check: every way a start returns, from a
 * queued or a claimed task, with and without preparation begun and with and
 * without a conversation, on the real `TaskStarts.returnStart`.
 */
import { placementSnapshotSchema } from "@shared/placement";
import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { seedTask } from "./seedTask";
import { TaskService } from "./taskService";
import type { StartReturn } from "./taskStarts";

const PC = "desk-pc";

const outcomes: Record<string, StartReturn> = {
  retry: { kind: "retry", text: "returned to the queue - the start was not confirmed" },
  "retry to the backlog": {
    kind: "retry",
    text: "Desk PC's person said Not now",
    backlog: true,
  },
  lost: {
    kind: "lost",
    text: "Desk PC went out of reach",
    step: "working-copy",
    keepWorkspace: true,
  },
  behind: {
    kind: "behind",
    text: "Desk PC must be updated first",
    said: { m: "updateStartReturned", a: { name: "Desk PC" } },
  },
  held: {
    kind: "held",
    gate: {
      kind: "captain",
      ref: "forge-sign-in:github.com",
      reason: "waiting for GitHub sign-in",
    },
  },
  failed: { kind: "failed", reason: "it was refused there" },
};

type Case = { outcome: string; status: "queued" | "running"; prepared: boolean; session: boolean };

const cases: Case[] = Object.keys(outcomes).flatMap((outcome) =>
  (["queued", "running"] as const).flatMap((status) =>
    [false, true].flatMap((prepared) =>
      [false, true].map((session) => ({ outcome, status, prepared, session })),
    ),
  ),
);

/**
 * The rule, from the approved plan: the choice goes only when the return
 * sends the task to the backlog, nothing was prepared and no conversation
 * began. A retry to the backlog returns only a claimed start, as every
 * retry does (`StartReturn`).
 */
function frees({ outcome, status, prepared, session }: Case): boolean {
  if (prepared || session) return false;
  if (outcome === "failed") return true;
  return outcome === "retry to the backlog" && status === "running";
}

function placed(tasks: TaskService, c: Case): string {
  const id = `t-${c.outcome.replaceAll(" ", "-")}-${c.status}-${c.prepared}-${c.session}`;
  seedTask(tasks, {
    id,
    title: "Index the meeting notes by date",
    prompt: "p",
    status: c.status,
  });
  tasks.placement.commitPlacement(id, () =>
    placementSnapshotSchema.parse({
      version: 1,
      at: Date.parse("2026-12-20T05:04:00Z"),
      computerId: PC,
      computerName: "Desk PC",
      physicalComputerId: "d".repeat(64),
      orderId: `order-${id}`,
      demand: { cpu: 0.5, memoryBytes: 2 * 1024 ** 3 },
      model: { provider: "fm-mock", id: "mock-1" },
      acceptedFallback: false,
      requirements: { tools: [] },
      candidateCount: 1,
      candidates: [],
    }),
  );
  if (c.prepared) tasks.placement.beginPlacementPreparation(id);
  // A conversation opens only after the choice is committed, as a start opens it.
  if (c.session) tasks.turns.setSessionFile(id, `/sessions/${id}.jsonl`);
  return id;
}

describe("a start's return and Automatic's choice", () => {
  it(`frees the choice exactly when nothing was prepared and the task goes to the backlog, in all ${cases.length} cases`, () => {
    const tasks = new TaskService({ db: freshDatabase(), strict: true });
    const wrong: string[] = [];
    for (const c of cases) {
      const id = placed(tasks, c);
      tasks.starts.returnStart(id, outcomes[c.outcome] as StartReturn);
      const after = tasks.get(id);
      const freed = !after?.placement;
      if (freed !== frees(c)) wrong.push(`${id}: freed ${freed}`);
      if (freed && after?.deviceId !== null) wrong.push(`${id}: still on ${after?.deviceId}`);
      if (!freed && after?.placement?.snapshot.orderId !== `order-${id}`)
        wrong.push(`${id}: order changed`);
    }
    expect(wrong).toEqual([]);
  });
});
