import { partsStatusOf } from "@shared/recordAttention";
import type { TaskView } from "@shared/tasks";
import type { Lookup } from "./graphIndex";

/**
 * Each view's `partsStatus` read from the views of its parts among these
 * (INF-6805's plan, piece 2): a part's own status word is read only once its
 * own parts are settled, so a parent of a parent follows its deepest work.
 * A finished part passes up the open work under it in its place (INF-13436's
 * plan, the captain's answer "the mark reads the same work as the bar"), so
 * a plan answered with its builds filed under it still lends them to its
 * parent. A part the views leave out is not counted. Answers the views whose
 * `partsStatus` moved, each a new object; every other view keeps its
 * identity, so a board push carries only the parents that moved.
 */
export function settlePartsStatus(views: ReadonlyMap<string, TaskView>): Map<string, TaskView> {
  return settlePartsAmong(views.keys(), views, partsAmong(views));
}

/**
 * `settlePartsStatus` of these views alone, every other view already settled:
 * a caller that names each view that moved and every parent above one
 * settles what all of them would, since a view's `partsStatus` reads only
 * itself and the work under it.
 */
export function settlePartsAmong(
  ids: Iterable<string>,
  views: Lookup<TaskView | undefined>,
  partsOf: (id: string) => readonly string[],
): Map<string, TaskView> {
  const among = new Set(ids);
  const walk = partsWalk(views, partsOf, (id) => !among.has(id));
  for (const id of among) walk.settle(id);
  return walk.moved;
}

/**
 * The open work under a parent's finished parts, as `settlePartsStatus`
 * passes it up, through the same walk: down each line from a finished part,
 * the nearest open task, through finished parts of their own. The record's
 * parts sentence counts these beside the open parts, so it names the work
 * its status word reads (INF-13436's plan; the captain's answer "Count the
 * work under finished parts in the sentence too"). A task the views leave
 * out is not counted.
 */
export function openWorkUnderFinished(
  parts: readonly TaskView[],
  views: ReadonlyMap<string, TaskView>,
): TaskView[] {
  const walk = partsWalk(views, partsAmong(views));
  return parts
    .filter((part) => part.status === "done" || part.status === "dropped")
    .flatMap((part) => walk.liveUnder(walk.settle(part.id)));
}

/** Each view's parts among these views. */
function partsAmong(views: ReadonlyMap<string, TaskView>): (id: string) => readonly string[] {
  const partIds = new Map<string, string[]>();
  for (const view of views.values()) {
    if (!view.parentId || !views.has(view.parentId)) continue;
    const ids = partIds.get(view.parentId);
    if (ids) ids.push(view.id);
    else partIds.set(view.parentId, [view.id]);
  }
  return (id) => partIds.get(id) ?? [];
}

function partsWalk(
  views: Lookup<TaskView | undefined>,
  partsOf: (id: string) => readonly string[],
  stands: (id: string) => boolean = () => false,
) {
  const settled = new Map<string, TaskView>();
  const moved = new Map<string, TaskView>();
  // A row met again while its own parts are read would be a loop of parents,
  // which the graph refuses to write; it is read as it stands rather than
  // recursing without end.
  const reading = new Set<string>();
  const settle = (id: string): TaskView => {
    const done = settled.get(id);
    if (done) return done;
    const view = views.get(id) as TaskView;
    if (reading.has(id) || stands(id)) return view;
    reading.add(id);
    const ids = partsOf(id);
    const parts = ids.flatMap((part) => liveUnder(settle(part)));
    const status = ids.length > 0 ? partsStatusOf(view, parts) : undefined;
    let next = view;
    if (view.partsStatus !== status) {
      const { partsStatus: _was, ...rest } = view;
      next = status ? { ...rest, partsStatus: status } : rest;
      moved.set(id, next);
    }
    settled.set(id, next);
    return next;
  };
  // An open part reads as itself; a finished one as the open work under it,
  // through finished parts of its own, each already settled.
  const liveUnder = (part: TaskView, depth = 0): TaskView[] => {
    if (part.status !== "done" && part.status !== "dropped") return [part];
    if (depth >= 64) return [];
    return partsOf(part.id).flatMap((id) => liveUnder(settle(id), depth + 1));
  };
  return { settle, liveUnder, moved };
}
