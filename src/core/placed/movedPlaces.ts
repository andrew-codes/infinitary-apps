import { contractChange, listsChange } from "@core/connection/contractChanges";
import type { LoadPlace } from "@shared/load";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import type { MoveEnding } from "@shared/workStay";
import type { InboxStore } from "../storage/inboxStore";
import type { TaskService } from "../tasks/taskService";

/** A computer takes back places its home gives after a move (`load-moved-places.md`). */
export const LOAD_MOVED_PLACES = contractChange("load-moved-places");

/** Whether a computer's listed changes take places back after a move. */
export function takesPlaces(changes: readonly string[] | undefined): boolean {
  return listsChange(changes, LOAD_MOVED_PLACES);
}

/**
 * The places of heavy runs that left a line for their task's move, from the
 * move's end until the line where the task continues holds them
 * (docs/heavy-runs.md, "A task that moves"). The task record keeps each place
 * (`WorkShape.line_places`) from when the home hears the run left; at the
 * move's end every one goes to the computer the task continues on, and the
 * crewmate is woken once with what left and where it runs. The home's own
 * line takes its places on each pass, another computer's in the next
 * `inf:computer:load` order, sent at once.
 */
export class MovedPlaces {
  constructor(
    private readonly options: {
      tasks: Pick<TaskService, "get" | "placement">;
      inbox: Pick<InboxStore, "enqueueOnce">;
      /** A computer by the name Devices gives it, `this-mac` for the home's own. */
      computerName: (computer: string) => string;
      /** Sends that computer's order now, `this-mac` for the home's own line, so its places go at once. */
      resend?: (computer: string) => void;
      /**
       * Whether the task's crewmate takes a turn on its own for what waits on
       * its lane: not in the backlog, stopped, or on a held lane, where the
       * wake waits for words sent to it and never tells it to carry on.
       */
      goesOn?: (taskId: string) => boolean;
    },
  ) {}

  /**
   * The task's move ended, as its one written ending says (`MoveEnding`):
   * its places go to where it runs now, and its crewmate hears it once,
   * naming each run whose place waits for it. A second telling of the same
   * ending does nothing.
   */
  moveEnded(taskId: string, end: MoveEnding): void {
    const record = this.options.tasks.get(taskId);
    if (!record || (record.status !== "open" && record.status !== "active")) return;
    const here = record.deviceId ?? RUNS_ON_THIS_MAC;
    const places = record.shape?.line_places ?? [];
    const woken = this.options.inbox.enqueueOnce(taskId, {
      facts: {
        kind: "computer-move-ended",
        computer: this.options.computerName(here),
        ...(end.outcome !== "landed"
          ? {
              stayed: {
                to: this.options.computerName(end.to),
                ...(end.reason ? { reason: end.reason } : {}),
              },
            }
          : {}),
        runs: places.map((place) => ({
          processors: place.demand.cpu,
          memoryMib: Math.round(place.demand.memoryBytes / 1024 ** 2),
        })),
        ...(this.options.goesOn?.(taskId) ? { goesOn: true as const } : {}),
      },
      once: `computer-move-ended:${end.move}`,
    });
    // Told already: a later telling of the same end moves nothing again.
    if (woken === null || places.length === 0) return;
    this.options.tasks.placement.linePlacesDue(taskId, here);
    this.options.resend?.(here);
  }
}

type PlaceTasks = Pick<TaskService, "listActiveWithLinePlaces" | "placement">;

/**
 * The places due on that computer's line, null for the home's own, as lengths
 * read at `now` on the home's wall clock. A task moving again keeps its places
 * until that move ends, which sends them where it continues.
 */
export function placesDueOn(
  tasks: PlaceTasks,
  computerId: string | null,
  now: number,
): LoadPlace[] {
  const there = computerId ?? RUNS_ON_THIS_MAC;
  return tasks.listActiveWithLinePlaces().flatMap((record) => {
    const move = record.shape?.computer_move;
    if (move?.phase === "waiting" || move?.phase === "moving") return [];
    return (record.shape?.line_places ?? []).flatMap((place) =>
      place.due === there
        ? [
            {
              id: place.id,
              taskId: record.id,
              demand: place.demand,
              waitedMs: Math.max(0, now - (place.joined ?? place.left)),
              ...(place.windowUsedMs === undefined ? {} : { windowUsedMs: place.windowUsedMs }),
            },
          ]
        : [],
    );
  });
}

/** A line holds these places, or they cannot go to it: they leave their tasks. */
export function placesHeld(tasks: PlaceTasks, ids: readonly string[]): void {
  if (ids.length === 0) return;
  const named = new Set(ids);
  for (const record of tasks.listActiveWithLinePlaces()) {
    const mine = (record.shape?.line_places ?? []).filter((place) => named.has(place.id));
    if (mine.length > 0)
      tasks.placement.linePlacesGiven(
        record.id,
        mine.map((place) => place.id),
      );
  }
}
