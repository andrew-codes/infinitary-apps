import { said, saidLine } from "@shared/i18n/said";
import type { MarkerSetter } from "../storage/taskMarkerStore";
import type { TaskWriter } from "./taskWriter";

/**
 * A task's markers (docs/task-record.md, "A task's markers"), written for
 * `TaskService`, the one writer of `task_markers`: each change writes one
 * quiet line on the task's timeline, with no feed line. What a marker
 * means lives in the instructions that set it; the app only checks its
 * bounds, stores it whole and matches it.
 */

export const MARKER_MAX_CHARS = 64;
export const MARKERS_MAX = 20;

/** Printable ASCII with no space, so a prefix find seeks one range of the marker index. */
const MARKER_CHARS = /^[\x21-\x7e]+$/;

// i18n-exempt: served to the model as a tool answer
const WHAT_PASSES = `A marker is 1 to ${MARKER_MAX_CHARS} printable ASCII characters with no spaces, such as item:2065.`;

/** Why one marker or prefix cannot be kept or matched, in words that say what passes, or undefined. */
export function markerRefusal(marker: string, label = "marker"): string | undefined {
  // i18n-exempt: served to the model as a tool answer
  if (marker.length === 0) return `A ${label} cannot be empty. ${WHAT_PASSES}`;
  if (marker.length > MARKER_MAX_CHARS)
    // i18n-exempt: served to the model as a tool answer
    return `The ${label} ${JSON.stringify(marker.slice(0, MARKER_MAX_CHARS))}… is longer than ${MARKER_MAX_CHARS} characters. ${WHAT_PASSES}`;
  if (!MARKER_CHARS.test(marker))
    // i18n-exempt: served to the model as a tool answer
    return `The ${label} ${JSON.stringify(marker)} holds a space or a character outside printable ASCII. ${WHAT_PASSES}`;
  return undefined;
}

/** Why a task's list of markers cannot be kept, or undefined; a marker named twice counts once. */
export function markersRefusal(markers: readonly string[]): string | undefined {
  const distinct = new Set(markers);
  if (distinct.size > MARKERS_MAX)
    // i18n-exempt: served to the model as a tool answer
    return `A task carries at most ${MARKERS_MAX} markers; ${distinct.size} were given.`;
  for (const marker of distinct) {
    const refused = markerRefusal(marker);
    if (refused) return refused;
  }
  return undefined;
}

/** A marker list refused, in the words `markersRefusal` gives. */
export class TaskMarkerRefusal extends Error {}

export type MarkersSet = { added: string[]; removed: string[] };

/**
 * A task's markers become exactly these, inside one write, with one quiet
 * timeline line for each direction they moved. Refused whole, writing
 * nothing, when the list breaks a bound.
 */
export function replaceTaskMarkers(
  writer: TaskWriter,
  taskId: string,
  markers: readonly string[],
  by: MarkerSetter,
): MarkersSet {
  const refused = markersRefusal(markers);
  if (refused) throw new TaskMarkerRefusal(refused);
  return writer.write((): MarkersSet => {
    writer.mustGet(taskId);
    const wanted = new Set(markers);
    const current = new Set(writer.store.markers.of(taskId));
    const at = writer.now();
    const added = [...wanted].filter((marker) => !current.has(marker)).sort();
    const removed = [...current].filter((marker) => !wanted.has(marker)).sort();
    for (const marker of added) writer.store.markers.add(taskId, marker, by, at);
    for (const marker of removed) writer.store.markers.remove(taskId, marker);
    if (added.length + removed.length > 0) writer.patch(taskId, { updatedAt: at });
    for (const [list, on] of [
      [added, true],
      [removed, false],
    ] as const) {
      if (list.length === 0) continue;
      const line = saidLine(
        said(on ? "taskMarkersAdded" : "taskMarkersRemoved", { markers: list.join(", ") }),
      );
      writer.addEvent({
        taskId,
        at,
        actor: by,
        kind: "note",
        text: line.text,
        data: { said: line.said, markers: { [on ? "added" : "removed"]: list }, news: false },
        feed: false,
      });
    }
    return { added, removed };
  })();
}
