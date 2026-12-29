import type { BatchChange } from "@shared/batches";
import { expect, it, vi } from "vitest";
import {
  AT,
  change,
  type Host,
  host,
  PARSER,
  run,
  write,
} from "../../../tests/helpers/combineHost";
import { type Combined, combine, pushBatch } from "./combine";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Integration budget (docs/test-cohorts.md): up to two combines and a dozen commits to a test.
vi.setConfig({ testTimeout: 20_000 });

/**
 * Intent: INF-18663's goal, that a change built on another's version goes into a batch "as its own
 * difference from that version", for a branch that then took in newer commits of the default branch.
 * Those commits are not the change's own: read as if they were, they clash with what the default
 * branch made of the same lines since, or bring back what it took out.
 */

const REPORT = "src/report.ts";
const START = "export const rows = ['date', 'total'];";
const TAKEN_IN = "export const rows = ['date', 'total', 'zone'];";
/** What the default branch made of the line the change's branch took in. */
const SINCE = {
  "changed again": "export const rows = ['date', 'total', 'zone', 'sum'];",
  "taken out again": START,
} as const;

const BATCH = "infinitary-batch/6a2b";
const PANEL = {
  taskId: "task-panel",
  title: "feat(parser): show parsed dates in the panel",
  approvedAt: 3_000,
};

function mainMoves(at: Host, rows: string): void {
  run(at.work, "fetch", "--quiet", "origin");
  run(at.work, "checkout", "--quiet", "-B", "main", "origin/main");
  write(at.work, REPORT, `${rows}\n`);
  run(at.work, "commit", "--quiet", "-am", "feat(report): change the rows");
  run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");
}

/** The change on `from`, its branch then brought up to date with a default branch that moved. */
function broughtUpToDate(at: Host, from: string): BatchChange {
  mainMoves(at, TAKEN_IN);
  run(at.work, "checkout", "--quiet", "--detach", from);
  run(at.work, "merge", "--quiet", "--no-edit", "origin/main");
  return change(at, {
    ...PANEL,
    from: run(at.work, "rev-parse", "HEAD"),
    files: { "src/panel.ts": "export const panel = 'dates';\n" },
  });
}

const combined = (at: Host, changes: BatchChange[]): Promise<Combined> =>
  combine({ repoDir: at.home, defaultBranch: "main", changes, at: AT });

async function batchVersion(at: Host, changes: BatchChange[]): Promise<BatchChange["onBatch"]> {
  const { head } = await combined(at, changes);
  await pushBatch({ repoDir: at.home, branch: BATCH, head, expected: null });
  run(at.work, "fetch", "--quiet", "origin", BATCH);
  return { head, members: changes.map((member) => ({ taskId: member.taskId, head: member.head })) };
}

/** What the change's branch started on, and the changes the next batch takes. */
const STARTS: Record<string, (at: Host) => Promise<BatchChange[]>> = {
  "another change's version": async (at) => {
    const parser = change(at, PARSER);
    const panel = broughtUpToDate(at, parser.head);
    return [parser, { ...panel, after: parser.taskId, base: parser.branch }];
  },
  "a batch's version": async (at) => {
    const parser = change(at, PARSER);
    const onBatch = await batchVersion(at, [parser]);
    if (!onBatch) throw new Error("the batch has a version");
    return [parser, { ...broughtUpToDate(at, onBatch.head), onBatch }];
  },
  "a batch's version that carried its own earlier one": async (at) => {
    const parser = change(at, PARSER);
    const earlier = change(at, { ...PANEL, files: { "src/legend.ts": "export const l = 1;\n" } });
    const onBatch = await batchVersion(at, [parser, earlier]);
    if (!onBatch) throw new Error("the batch has a version");
    return [parser, { ...broughtUpToDate(at, onBatch.head), onBatch }];
  },
};
const OWN: Record<string, string> = {
  "a batch's version that carried its own earlier one": "src/legend.ts\nsrc/panel.ts",
};

it.each(
  Object.keys(STARTS).flatMap((start) =>
    Object.keys(SINCE).map((since) => [start, since as keyof typeof SINCE] as const),
  ),
)(
  "carries only a change's own work, built on %s and then brought up to date, once the default branch's lines were %s",
  async (start, since) => {
    const at = host();
    const changes = (await STARTS[start]?.(at)) ?? [];
    mainMoves(at, SINCE[since]);

    const result = await combined(at, changes);

    expect(result.leftOut).toEqual([]);
    expect(result.members.map((member) => member.taskId)).toEqual([PARSER.taskId, PANEL.taskId]);
    const panel = result.members.at(-1)?.commit as string;
    expect(run(at.home, "diff", "--name-only", `${panel}^`, panel)).toBe(
      OWN[start] ?? "src/panel.ts",
    );
    expect(run(at.home, "show", `${result.head}:${REPORT}`)).toBe(SINCE[since]);
  },
);
