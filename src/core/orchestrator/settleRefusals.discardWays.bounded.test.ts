/**
 * The first mate's discard of a task holding unmerged work, refused with
 * its ways (`unlandedWorkRefusal`). Rule: Discard anyway is always offered,
 * and a merge or land way instead only on work that has a merge - a change
 * that is not a review - in the mode its project's delivery sends; an
 * answer, an operation or a review is never offered a merge the settle
 * refuses (docs/task-record.md, "merge-pr and land are refused on it
 * outright"; #1600, where an answer task with commits of its own and no
 * pull request was offered "Merge the pull request instead").
 *
 * Bound: every task shape the app files - a fix, an answer, an operation, a
 * builder's code review, its repair assessment and a plan's critique -
 * under every delivery, through the real settle and drop on the settle
 * harness (tests/helpers/settleHarness.ts).
 */
import { REPAIR_ASSESSMENT_SOURCE } from "@shared/checkRepair";
import { PLAN_CRITIQUE_SOURCE } from "@shared/planCritique";
import type { WorkShape } from "@shared/routingPolicy";
import { MERGE_WORDS } from "@shared/vocabulary";
import { describe, expect, it } from "vitest";
import { settleWorld, TASK } from "../../../tests/helpers/settleHarness";
import { seedTask } from "../tasks/seedTask";

const SUBJECT = "meter-work";

type Shape = {
  name: string;
  deliverable: "change" | "answer" | "operation";
  shape: WorkShape;
  /** A review reads its builder, the harness's own task. */
  builder?: true;
  /** Worked out from the rule above: only a change that is not a review. */
  hasMerge: boolean;
};

const SHAPES: Shape[] = [
  { name: "a fix", deliverable: "change", shape: { kind: "fix" }, hasMerge: true },
  {
    name: "an answer",
    deliverable: "answer",
    shape: { kind: "reproduce", deliverable: "answer" },
    hasMerge: false,
  },
  {
    name: "an operation",
    deliverable: "operation",
    shape: { kind: "chore", deliverable: "operation" },
    hasMerge: false,
  },
  {
    name: "a code review",
    deliverable: "change",
    shape: { kind: "review", kind_source: "host:review", basis: TASK },
    builder: true,
    hasMerge: false,
  },
  {
    name: "a repair assessment",
    deliverable: "change",
    shape: { kind: "review", kind_source: REPAIR_ASSESSMENT_SOURCE, basis: TASK },
    builder: true,
    hasMerge: false,
  },
  {
    name: "a plan critique",
    deliverable: "change",
    shape: { kind: "review", kind_source: PLAN_CRITIQUE_SOURCE, basis: TASK },
    builder: true,
    hasMerge: false,
  },
];

const DELIVERIES = [
  { delivery: "direct-pr", mode: "merge-pr", label: () => MERGE_WORDS["merge-pr"] },
  { delivery: "queue-pr", mode: "merge-pr", label: () => MERGE_WORDS["merge-pr"] },
  { delivery: "local-only", mode: "land", label: () => MERGE_WORDS.land },
] as const;

const CASES = SHAPES.flatMap((shape) => DELIVERIES.map((delivery) => ({ shape, delivery })));

describe("the first mate's discard of unmerged work offers only ways the settle takes", () => {
  it.each(CASES.map((c) => [`${c.shape.name} under ${c.delivery.delivery}`, c] as const))(
    "%s",
    async (_name, { shape, delivery }) => {
      const world = settleWorld();
      world.live.deliverable = shape.deliverable;
      world.live.delivery = delivery.delivery;
      world.live.work = { dirty: false, unlandedCommits: 2 };
      seedTask(world.tasks, {
        id: SUBJECT,
        title: "Read the slow meter",
        status: "idle",
        repoId: "project",
        repoDir: "/not-mounted/project",
        worktreeDir: "/not-mounted/meter-work",
        branch: "fm/task-meter-work",
        shape: shape.shape,
        ...(shape.builder ? { parentId: TASK } : {}),
      });

      const answer = await world.settle.settleTaskDetailed(SUBJECT, "discard");

      const discard = {
        label: "Discard anyway",
        tool: "settle_task",
        args: { task_id: SUBJECT, mode: "discard", confirm: true },
      };
      const instead = {
        label: `${delivery.label()} instead`,
        tool: "settle_task",
        args: { task_id: SUBJECT, mode: delivery.mode },
      };
      expect(answer.ok).toBe(false);
      expect(answer.refusal?.refused).toBe("unlanded-work");
      expect(answer.refusal?.ways).toEqual(shape.hasMerge ? [discard, instead] : [discard]);
      const named = delivery.mode === "merge-pr" ? "merge the pull request" : "merge the branch";
      expect(answer.text.endsWith(`, or ${named} instead.`)).toBe(shape.hasMerge);
      expect(world.tasks.get(SUBJECT)?.status).toBe("active");

      // The one way every case offers runs: the discard with confirm drops the task.
      const confirmed = await world.settle.settleTaskDetailed(SUBJECT, "discard", true);
      expect(confirmed.ok).toBe(true);
      expect(world.tasks.get(SUBJECT)).toMatchObject({
        status: "dropped",
        closedReason: "discarded",
      });
    },
  );
});
