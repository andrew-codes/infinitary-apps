import { isReviewAdvice } from "@shared/reviewAdvice";
import type { RouteOptions, Router } from "../routing/router";
import type { TaskRecord } from "../storage/taskRecords";

/**
 * The providers a review-kind run prefers away from (docs/routing.md, "Which
 * model reviews"): the one that served the task it reads, its basis; and for
 * the advice on a reviewer's findings, the reviewer's own provider first and
 * the builder's after it, since it judges both. Every start, reopen and move
 * of such a run asks here, so they place it the same way.
 */
export function reviewAvoids(
  router: Pick<Router, "servedProvider"> | undefined,
  run: { shape?: TaskRecord["shape"]; parentId?: string | null },
): Pick<RouteOptions, "avoidProvider" | "avoidAlso"> {
  const { shape } = run;
  const read = shape?.kind === "review" ? shape.basis : undefined;
  const built = read ? router?.servedProvider(read) : undefined;
  const reviewed =
    isReviewAdvice(shape) && run.parentId ? router?.servedProvider(run.parentId) : undefined;
  if (reviewed)
    return {
      avoidProvider: reviewed,
      ...(built && built !== reviewed ? { avoidAlso: built } : {}),
    };
  return built ? { avoidProvider: built } : {};
}
