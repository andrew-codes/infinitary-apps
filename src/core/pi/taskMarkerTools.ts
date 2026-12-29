import { Type } from "typebox";
import { MARKER_MAX_CHARS, MARKERS_MAX, markerRefusal } from "../tasks/taskMarkers";

/**
 * A task's markers as the task tools take them (docs/task-record.md, "A
 * task's markers"): the list a filing sets, and the two list reads that
 * find a task by one.
 */

/** The markers a filing gives its task, asked for alike by every tool that files one. */
export const MARKERS_PARAM = Type.Array(Type.String(), {
  description: `Strings later work finds this task by, as your instructions name them, such as item:2065: at most ${MARKERS_MAX}, each 1-${MARKER_MAX_CHARS} printable ASCII, no spaces.`,
});

/** How the `tasks` query asks for the tasks a marker or a prefix finds. */
export const MARKER_QUERY_PARAMETERS = {
  marker: Type.Optional(
    Type.String({
      description:
        "Tasks carrying this whole marker, or carrying on a closed task's that does; rows name the markers",
    }),
  ),
  marker_prefix: Type.Optional(Type.String({ description: "As marker, by prefix" })),
};

/** Why a `tasks` query cannot look for the marker it names, in words that say what passes, or undefined. */
export function markerQueryRefusal(params: {
  marker?: string;
  marker_prefix?: string;
  key?: string;
  field?: string;
  projects?: boolean;
}): string | undefined {
  if (params.marker === undefined && params.marker_prefix === undefined) return undefined;
  if (params.key || params.field || params.projects)
    return "marker and marker_prefix apply only to task lists.";
  if (params.marker !== undefined && params.marker_prefix !== undefined)
    return "Give marker or marker_prefix, not both.";
  return params.marker !== undefined
    ? markerRefusal(params.marker)
    : markerRefusal(params.marker_prefix ?? "", "marker prefix");
}
