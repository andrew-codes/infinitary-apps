import { readFileSync } from "node:fs";
import { type LoadDemand, loadDemandSchema } from "@shared/load";
import { z } from "zod";
import type { Held } from "./loadRunCalls";

/** Where the line saves the places of runs an app restart ended, beside `holds.json`. */
export const RESTART_PLACES_FILE = "restart-places.json";
/**
 * How long after the app opens a place an app restart ended waits for its
 * task's next claim with the same processors and memory (#2120, the captain's
 * "keep its place until its task runs it again"). A crewmate resumes after a
 * restart only once its model answers, which can take hours; an away place
 * reserves nothing and ranks ahead of nothing, so waiting long holds nobody back.
 */
export const RESTART_PLACE_MS = 24 * 60 * 60_000;

const restartPlaceSchema = z.object({
  /** The hold the restart ended; a place is saved once per hold. */
  hold: z.string().min(1),
  taskId: z.string().min(1),
  demand: loadDemandSchema,
  /** When the run first joined the line, on this computer's wall clock. */
  joined: z.number().int().nonnegative(),
  /** Passing-window time the run had used, at most `PASSING_WINDOW_MS`, which reads as used up. */
  windowUsedMs: z.number().nonnegative().optional(),
  /** When the place goes, on this computer's wall clock. */
  until: z.number(),
});
export type RestartPlace = z.infer<typeof restartPlaceSchema>;

/**
 * The places of waiting and running runs an app restart ended (docs/heavy-runs.md,
 * "A whole group's lifetime"). Kept apart from `holds.json`, whose shape older
 * code reads, so a version without them restores the holds as before and
 * leaves this file alone. Each place goes when its task's claim takes it,
 * when its task closes, or `RESTART_PLACE_MS` after the app last opened.
 */
export class RestartPlaces {
  private places: RestartPlace[];

  constructor(
    file: string,
    private readonly opened: number,
    /** Places never gate admission: a failed write keeps them in memory for the next one. */
    private readonly write: (text: string) => void,
    private readonly closed?: (taskId: string) => boolean,
  ) {
    let saved: RestartPlace[] = [];
    try {
      saved = z.array(restartPlaceSchema).parse(JSON.parse(readFileSync(file, "utf8")));
    } catch {
      // A missing or unreadable file holds no place: every run joins where it asks, as before #2120.
    }
    // A day after each open, so a further restart gives the resumed crewmate a day again.
    this.places = saved.map((place) => ({ ...place, until: opened + RESTART_PLACE_MS }));
    this.prune(opened);
    if (saved.length) this.save();
  }

  /** Whether any place is kept, as read at this open. */
  any(): boolean {
    return this.places.length > 0;
  }

  /**
   * Keeps a place for a hold an app restart ended until a day after this open;
   * a hold already kept is not kept twice.
   */
  add(place: Omit<RestartPlace, "until">, wall: number): void {
    this.prune(wall);
    if (this.places.some((each) => each.hold === place.hold)) return;
    this.places.push({ ...place, until: this.opened + RESTART_PLACE_MS });
    this.save();
  }

  /** The oldest place kept for this task and declaration, left in place. */
  oldest(taskId: string, demand: LoadDemand, wall: number): RestartPlace | undefined {
    if (this.prune(wall)) this.save();
    return this.places
      .filter(
        (place) =>
          place.taskId === taskId &&
          place.demand.cpu === demand.cpu &&
          place.demand.memoryBytes === demand.memoryBytes,
      )
      .sort((a, b) => a.joined - b.joined)[0];
  }

  take(place: RestartPlace): void {
    this.places = this.places.filter((each) => each !== place);
    this.save();
  }

  /** Drops places past their day or of a closed task; answers whether any went. */
  private prune(wall: number): boolean {
    const before = this.places.length;
    this.places = this.places.filter(
      (place) => place.until > wall && this.closed?.(place.taskId) !== true,
    );
    return this.places.length !== before;
  }

  private save(): void {
    this.write(JSON.stringify(this.places));
  }
}

/**
 * Gives a place to the run of its task and declaration already waiting behind
 * its join, one that asked before the place came, when `free` lets it: that run
 * moves ahead of every waiting run that joined after the place, taking its join
 * time. Answers the next holds and the run that took it, if any.
 */
export function rejoinBehind(
  next: Held[],
  place: { taskId: string; demand: LoadDemand; joined: number },
  free: (held: Held) => boolean,
): { next: Held[]; taken?: Held } {
  const taken = next.find(
    (held) =>
      held.taskId === place.taskId &&
      held.state === "waiting" &&
      free(held) &&
      held.demand.cpu === place.demand.cpu &&
      held.demand.memoryBytes === place.demand.memoryBytes &&
      (held.joined ?? Number.POSITIVE_INFINITY) > place.joined,
  );
  if (!taken) return { next };
  const others = next.filter((held) => held !== taken);
  const at = others.findIndex(
    (other) =>
      other.state === "waiting" && other.joined !== undefined && other.joined > place.joined,
  );
  const moved = { ...taken, joined: place.joined };
  return { next: at < 0 ? [...others, moved] : others.toSpliced(at, 0, moved), taken };
}
