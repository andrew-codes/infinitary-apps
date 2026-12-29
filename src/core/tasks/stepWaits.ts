import type { CaptainAction, StepWayBack } from "@shared/requiredActions";
import type { TaskRecord } from "../storage/taskRecords";
import type { ProjectShares } from "./tagProjects";
import { TaskGraph } from "./taskGraph";
import { blockerCleared } from "./taskHolds";

export type StepWaits = {
  ready: boolean;
  tag?: string;
  unmerged?: TaskRecord[];
  projects?: ProjectShares;
};

/**
 * How a step's waits stand (docs/required-actions.md, "A step's waits"); a
 * closed task or one with no step is never ready. Whether its card may show
 * is the ready query's own rule (`TaskGraph.waitsClear`), so every wait that
 * holds a start holds the card: an outside event's gate, every task it waits
 * on closed done, and with a tag wait a matching tag holding their merged
 * work, which the card then names. The step's own choice is that waits no
 * tag will ever hold, a dropped one, ones that all closed with nothing merged
 * or ones that merged in more than one project (`TaskGraph.untaggedWaits`),
 * show the card at once, naming them, for the captain to decide.
 * The tag the step kept when its card went up (`keptStepTag`) still counts
 * while it answers for the same expression and merges, so a restart before
 * the watcher's next look keeps the card up.
 */
export function stepWaits(graph: TaskGraph, row: TaskRecord | undefined): StepWaits {
  const action = row?.status === "open" ? row.delivery?.captainAction : undefined;
  if (!row || !action) return { ready: false };
  if (!graph.waitsClear(row, { kept: action.tag, untaggedClears: true })) return { ready: false };
  const untagged = graph.untaggedWaits(row);
  if (untagged) return { ready: true, ...untagged };
  const tag = TaskGraph.startsAtTag(row) ? graph.heldTag(row, action.tag) : undefined;
  return tag ? { ready: true, tag } : { ready: true };
}

/** The tag a step's card shows, with the expression and merges it answered for, to keep. */
export function keptStepTag(graph: TaskGraph, row: TaskRecord): Pick<CaptainAction, "tag"> {
  const { tag } = stepWaits(graph, row);
  if (!tag) return {};
  const inputs = TaskGraph.tagInputs(row.shape?.side_effect_tag, graph.mergedWaits(row));
  return { tag: { name: tag, inputs } };
}

/**
 * What brings an open step's card back (docs/required-actions.md, "A step's
 * way back"), read from the same waits `stepWaits` holds it on, never from a
 * list of its own: an outside event's gate, work it waits on, or a tag; none
 * while no wait holds, so a card taken down then has nothing to bring it back.
 */
export function stepWayBack(graph: TaskGraph, row: TaskRecord | undefined): StepWayBack {
  if (!row || row.status !== "open" || !row.delivery?.captainAction) return { kind: "none" };
  if (stepWaits(graph, row).ready) return { kind: "none" };
  if (TaskGraph.gateHolds(row)) return { kind: "event", event: row.gate?.reason?.trim() ?? "" };
  const work = graph.waitingOn(row.id);
  const keys = work.map((task) => task.key || task.id);
  if (TaskGraph.startsAtTag(row) && graph.blockers(row.id).every(blockerCleared)) {
    const expression = row.shape?.side_effect_tag?.trim();
    return { kind: "tag", ...(expression ? { tag: expression } : {}) };
  }
  return { kind: "work", work: keys };
}
