import { isRepairAssessment } from "@shared/checkRepair";
import { isPlanCritique } from "@shared/planCritique";
import { isReviewAdvice } from "@shared/reviewAdvice";
import type { CrewCore } from "./crewCore";
import type { TaskRuntime } from "./crewRuntime";
import { PlanCritiques } from "./planCritiques";
import { filedOnWake, type ReportSorting, type TurnActs } from "./reportSorting";
import { ReviewAdvices } from "./reviewAdvices";

/**
 * Hands a report the app acts on itself to its owner, and says whether it
 * was one. Such a report never reaches the sort, so a filing of its turn
 * that the first mate reads wakes them once the owner is done with it.
 */
export function takeAppReport(
  core: CrewCore,
  sorting: ReportSorting,
  task: TaskRuntime,
  report: string,
  turn: {
    result: unknown;
    review: TaskRuntime["turnReview"];
    filed: TurnActs["filed"];
    /** The turn read a quiet look and no row that moves its task, and asked the first mate for nothing. */
    answersLook: boolean;
  },
): boolean {
  const shape = core.options.tasks.get(task.id)?.shape;
  const wakeForFilings = () => sorting.wakeForFilings(task, report, turn.filed);
  if (isPlanCritique(shape)) {
    // A plan critique's one typed verdict goes to its planner once (#426).
    void new PlanCritiques(core).settle(task, turn.result).then(wakeForFilings);
    return true;
  }
  if (isReviewAdvice(shape)) {
    // The advice's one typed verdict goes to its reviewer once, or onto the card.
    void new ReviewAdvices(core).settle(task, turn.result).then(wakeForFilings);
    return true;
  }
  if (isRepairAssessment(shape)) {
    // An independent repair assessment's one report decides the kept
    // merge's undecided repair (FI3-663).
    void core.reviews.settleRepairAssessment(task, report).then(wakeForFilings);
    return true;
  }
  if (shape?.kind !== "review") return false;
  if (turn.answersLook && !turn.review) {
    // A look gave its reviewer nothing to judge, so its plain answer to one is no missing
    // verdict: it stays on the record and settles nothing.
    wakeForFilings();
    return true;
  }
  // A reviewer's report settles its review (INF-1875): the typed review
  // record the turn reported is the verdict, recorded on the builder,
  // and a pass closes the review.
  void core.reviews
    .settleReview(task, report, turn.review, filedOnWake(turn.filed))
    .then((told) => {
      if (!told) wakeForFilings();
    });
  return true;
}
