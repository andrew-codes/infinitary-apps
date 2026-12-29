import { hasChangeRequests } from "@shared/forge";
import { type ForgeRepo, requestAtRepo, requestLinkAtRepo } from "../forge";

export { requestAtRepo, requestLinkAtRepo } from "../forge";

import type { TaskRecord } from "../storage/taskRecords";

/** A prepared task keeps its own publication identity; other managed targets keep theirs. */
export function publicationRepo<T extends ForgeRepo>(record: TaskRecord, repo: T): T {
  return "id" in repo && repo.id === record.repoId && record.delivery?.publicationOrigin
    ? {
        ...repo,
        origin: record.delivery.publicationOrigin,
        contribution: record.delivery.contribution,
      }
    : repo;
}

/**
 * Names the repository a task's runs and versions are read in, so those of
 * one place are asked about together (`WatchRound`). Tasks of one contribution
 * project publish to its fork or to the project it came from, so the project
 * alone does not say which one is read.
 */
export function publicationPlace(record: TaskRecord, repo: ForgeRepo & { id: string }): string {
  return `${repo.id} ${publicationRepo(record, repo).origin ?? ""}`;
}

/**
 * The managed repository a kept approval pinned its pull request in
 * (INF-5193): the task's own project first, as it publishes, then any other
 * managed one. Its origin must name the pinned repository and its forge the
 * pinned host, so a project repointed to another host since, whose task
 * still publishes under the old origin, never answers for it.
 */
export function pinnedRequestRepo<T extends ForgeRepo & { id: string }>(
  record: TaskRecord,
  repos: { get(id: string): T | undefined; list(): T[] },
  place: { host: string; owner: string; name: string },
): T | undefined {
  const own = record.repoId ? repos.get(record.repoId) : undefined;
  return [...(own ? [own] : []), ...repos.list()]
    .map((item) => publicationRepo(record, item))
    .find((item) => item.host?.name === place.host && requestAtRepo(item, place));
}

/** Verify saved evidence before using the number, independently of whichever request is selected. */
export function savedRequestAtRepo(
  record: TaskRecord,
  repo: ForgeRepo,
  number: number,
  branch: string,
  link?: string | null,
): boolean {
  if (link) return requestLinkAtRepo(repo, link);
  return (
    !hasChangeRequests(repo.host?.kind) ||
    Boolean(
      record.delivery?.mergeReviews?.some(
        (review) =>
          review.number === number &&
          review.branch === branch &&
          (review.repoId ?? record.repoId) === ("id" in repo ? repo.id : record.repoId) &&
          requestAtRepo(repo, review),
      ),
    )
  );
}
