import type { TaskDelivery } from "../storage/taskRecords";

/**
 * The running checks whose next news the app brings, so a task waiting on
 * them is moving and nobody is asked to act: a standing check watch, or
 * checks running on past their watch's bound, which the quiet refresh reads
 * (docs/forge.md, "Told once at the bound"). Every reader of "the app
 * watches these checks" asks here, never `ciWatch` alone.
 *
 * Past the bound it takes a good reading since the crewmate was told or a
 * read was refused, and the check watch ends it 24 hours after the watch
 * began, reads or none, so a run that never ends is not quiet forever.
 */
export function checksFollowed(
  delivery: TaskDelivery | null | undefined,
): { head: string; since: number } | undefined {
  if (delivery?.ciWatch) return delivery.ciWatch;
  const told = delivery?.ciToldRunning;
  if (!told || told.over || told.head !== delivery?.headSha) return undefined;
  if (delivery.ci === "merged" || delivery.ci === "no-pr" || delivery.checks?.problem)
    return undefined;
  return (delivery.ciAt ?? 0) >= told.at ? { head: told.head, since: told.since } : undefined;
}
