import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { standingApproval } from "../../../tests/helpers/settleHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import type { MergeAuthorization } from "../storage/taskRecordTypes";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { seedProject } from "../workspace/seedProject";
import {
  decideMergeRepair,
  declareMergeGuidance,
  declareMergeRepair,
  mergeHold,
} from "./mergeAuthorization";

/**
 * The rule (INF-9847, the captain's ask that a held batch's fix not wait
 * for their click; INF-15301, the captain's "don't i have standing direction
 * to auto merge all batch repairs like this?"; docs/delivery-rigor.md,
 * "Ends"): when a kept merge approval ends because a repair changed the
 * approved work - declared by its crewmate, or found, unshown or unfinished
 * by the independent assessment - the end holds the task's merge for the
 * captain exactly when the task neither merges on its own at that moment
 * nor has its merges decided by the merge question (its project's setting
 * asks before merging and the merge question is on), whoever approved the
 * earlier version; an end from the captain's own newer guidance holds
 * whatever the task's autonomy. The task's note names who decides the new
 * card: the captain, the app on its own, or the captain's standing directions.
 *
 * A bounded check: every approver (the captain's click, the app's own
 * approval) by every autonomy (on or off, set by the task or by its project)
 * by the merge question (on, off) by every such end runs the host's own
 * end - `declareMergeRepair`, `decideMergeRepair` or `declareMergeGuidance` -
 * over a real task record, and reads the hold the merge gate reads
 * (`mergeHold`). The expected hold is worked out from the case's own
 * inputs, never from the code's reading.
 */

const ISSUERS = ["captain", "autonomy"] as const;
const AUTONOMY = [
  { merges: true, setBy: "task" },
  { merges: false, setBy: "task" },
  { merges: true, setBy: "project" },
  { merges: false, setBy: "project" },
] as const;
const QUESTION = [true, false] as const;
const ENDS = [
  "declared-changed",
  "assessed-changed",
  "assessed-unknown",
  "assessed-unstated",
  "assessed-failed",
  "guidance-changed",
] as const;
type End = (typeof ENDS)[number];

const APPROVED = "approved0001";
const REPAIRED = "repaired0002";

function approvalFor(issuer: MergeAuthorization["issuer"], end: End): MergeAuthorization {
  const undecided = end.startsWith("assessed")
    ? {
        undecided: {
          fromHead: APPROVED,
          toHead: REPAIRED,
          newBase: "mainmoved003",
          impact: "unknown" as const,
          changedPaths: [],
          evidence: "rebuilt on the newer base",
          validation: "the unit tests",
          generation: 1,
          at: 1,
          assessment: { taskId: "assessor", at: 2 },
        },
      }
    : {};
  const guidance =
    end === "guidance-changed" ? { guidance: { latest: 1, declared: 0, at: 2 } } : {};
  return standingApproval({ issuer, approvedHead: APPROVED, ...undecided, ...guidance });
}

function endApproval(tasks: TaskService, taskId: string, end: End, question: boolean): void {
  if (end === "declared-changed") {
    declareMergeRepair(
      tasks,
      taskId,
      {
        fromHead: APPROVED,
        toHead: REPAIRED,
        newBase: "mainmoved003",
        impact: "changed-work",
        changedPaths: ["src/meter.ts"],
        evidence: "the fix rewrote how the meter rounds",
        validation: "the unit tests",
      },
      { known: false, why: "not read" },
      3,
      undefined,
      false,
      question,
    );
    return;
  }
  if (end === "guidance-changed") {
    declareMergeGuidance(
      tasks,
      taskId,
      { mark: 1, impact: "changed-work", evidence: "They asked for a new name." },
      3,
    );
    return;
  }
  const verdict = end.slice("assessed-".length) as "changed" | "unknown" | "unstated" | "failed";
  decideMergeRepair(
    tasks,
    taskId,
    "assessor",
    verdict === "changed" ? "changed-work" : verdict,
    3,
    question,
  );
}

describe("a changed-work end of a kept merge approval", () => {
  it("holds the merge exactly when the captain decides the new card or their guidance changed the work, in every bounded case", () => {
    const wrong: string[] = [];
    let cases = 0;
    let unheld = 0;
    let asked = 0;
    for (const issuer of ISSUERS) {
      for (const autonomy of AUTONOMY) {
        for (const question of QUESTION) {
          for (const end of ENDS) {
            cases++;
            const db = freshDatabase();
            const project = seedProject(db, {
              id: "meter",
              name: "meter",
              path: "/projects/meter",
              autonomy: autonomy.merges,
            });
            const tasks = new TaskService({
              db,
              repos: { get: (id) => (id === project.id ? project : undefined) },
              now: () => 1_000,
            });
            const task = seedTask(tasks, {
              id: "meter-fix",
              title: "Ship the meter",
              status: "running",
              repoId: project.id,
              shape: {
                kind: "implement",
                ...(autonomy.setBy === "task" ? { autonomy_ask: autonomy.merges } : {}),
              },
            });
            seedDelivery(tasks, task.id, { mergeAuthorization: approvalFor(issuer, end) });
            endApproval(tasks, task.id, end, question);
            const delivery = tasks.get(task.id)?.delivery;
            const status = delivery?.mergeAuthorization?.status;
            const held = mergeHold(delivery) !== undefined;
            const directions = !autonomy.merges && autonomy.setBy === "project" && question;
            const expected = end === "guidance-changed" || (!autonomy.merges && !directions);
            const note =
              end === "guidance-changed"
                ? undefined
                : autonomy.merges
                  ? "keptEndedChangedSelf"
                  : directions
                    ? "keptEndedChangedDirections"
                    : "keptEndedChanged";
            const said = tasks
              .timeline(task.id)
              .map((event) => (event.data?.said as { m?: string } | undefined)?.m)
              .filter((m) => m?.startsWith("keptEnded"));
            if (!held) unheld++;
            if (!held && directions) asked++;
            const label = `${issuer} approval, autonomy ${autonomy.merges ? "on" : "off"} set by the ${autonomy.setBy}, merge question ${question ? "on" : "off"}, ${end}`;
            if (status !== "invalidated" || held !== expected) {
              wrong.push(
                `${label}: expected ${expected ? "a hold" : "no hold"} on an ended approval, got ${status} with ${held ? "a hold" : "no hold"}`,
              );
            }
            if (note && said.at(-1) !== note)
              wrong.push(`${label}: expected the note ${note}, got ${said.at(-1) ?? "none"}`);
            db.close();
          }
        }
      }
    }
    expect(cases).toBe(ISSUERS.length * AUTONOMY.length * QUESTION.length * ENDS.length);
    expect(wrong).toEqual([]);
    // The good outcomes happen: a self-merging task's changed repair leaves no hold
    // (2 approvers x 2 autonomy-on settings x 2 question settings x 5 repair ends),
    expect(unheld - asked).toBe(2 * 2 * 2 * 5);
    // and so does one on a task the merge question decides (2 approvers x 5 repair ends).
    expect(asked).toBe(2 * 5);
  });
});
