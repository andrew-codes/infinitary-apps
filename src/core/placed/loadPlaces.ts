import type { LoadDemand, LoadPlace } from "@shared/load";
import { PASSING_WINDOW_MS } from "./loadFront";
import { type RestartPlaces, rejoinBehind } from "./loadRestartPlaces";
import type { Held } from "./loadRunCalls";

/**
 * How long a waiting run whose wrapper or caller ended while the app ran keeps
 * its place, so the same task asking again with the same declaration rejoins
 * where it was, such as after its shell's time limit stopped the wait. In
 * memory only; a run an app restart ended keeps a saved place (`RestartPlaces`).
 */
export const KEPT_PLACE_MS = 2 * 60_000;
/**
 * How long a place given back after its task's move ended waits for the task's
 * claim (docs/heavy-runs.md, "A task that moves"). The crewmate is woken as the
 * move ends and asks again in its next turn, which may first wait for its
 * conversation to open and its dependencies to install on another computer.
 * In memory only.
 */
export const MOVED_PLACE_MS = 30 * 60_000;

/** What the places read of their line, and the sets they share with it. */
type PlacesLine = {
  /** Places of runs an app restart ended, waiting or running, saved beside the holds (#2120). */
  away: RestartPlaces;
  now: () => number;
  wallNow: () => number;
  granted: ReadonlySet<string>;
  unclaimed: ReadonlySet<string>;
  restoredRunning: ReadonlySet<string>;
  used: Map<string, number>;
  windowUsed: (held: Held) => number | undefined;
};

/**
 * The places kept for runs that are out of the line, for the one `LoadLine`
 * that builds it: in memory after a waiter left or a task moved, and saved
 * after an app restart.
 */
export class LoadPlaces {
  /**
   * Places of waiting runs that left because their group or caller ended, and
   * places the home gave back after a move (`takePlaces`), until `until` on
   * this host lifetime's clock: their join time, and their passing window's
   * start when they had been first in line.
   */
  private kept: {
    taskId: string;
    demand: LoadDemand;
    joined?: number;
    since?: number;
    until: number;
    /** The task's stay the home named on a place it gave back (`stay-numbers.md`). */
    stay?: number;
  }[] = [];
  /**
   * The newest stay of each task this line heard of, from the session host
   * here (`beganStay`) or a place the home gave back: a place of an earlier
   * stay is an ended stay's, never taken.
   */
  private readonly stays = new Map<string, number>();
  /**
   * The home's places given back after a move (`takePlaces`) that the newest
   * order listed, kept or already taken, so an order sent again gives none twice.
   */
  private readonly placesSeen = new Set<string>();

  constructor(private readonly line: PlacesLine) {}

  /** Whether a place an app restart ended is kept. */
  anyAway(): boolean {
    return this.line.away.any();
  }

  /** Drops the places kept in memory whose time is over at `now`. */
  expire(now: number): void {
    this.kept = this.kept.filter((place) => place.until > now);
  }

  /** Keeps a leaving waiter's place for `KEPT_PLACE_MS`, with its passing window's start. */
  keep(held: Held, since: number | undefined): void {
    this.kept.push({
      taskId: held.taskId,
      demand: held.demand,
      ...(held.joined === undefined ? {} : { joined: held.joined }),
      ...(since === undefined ? {} : { since }),
      until: this.line.now() + KEPT_PLACE_MS,
    });
  }

  /** `LoadLine.takePlaces`' rule over `held`; the line saves and admits what it answers. */
  given(places: readonly LoadPlace[], held: Held[]): { listed: string[]; next: Held[] } {
    const listed = new Set(places.map((place) => place.id));
    for (const id of this.placesSeen) if (!listed.has(id)) this.placesSeen.delete(id);
    const fresh = places.filter((place) => !this.placesSeen.has(place.id));
    if (fresh.length === 0) return { listed: [...listed], next: held };
    const now = this.line.now();
    const wall = this.line.wallNow();
    let next = held;
    for (const place of fresh) {
      this.placesSeen.add(place.id);
      if (place.stay !== undefined) {
        // Given back, taken by nothing: an ended stay's run never rejoins.
        if (place.stay < (this.stays.get(place.taskId) ?? 0)) continue;
        this.stays.set(place.taskId, place.stay);
      }
      const joined = Math.max(0, wall - place.waitedMs);
      const since = place.windowUsedMs === undefined ? undefined : now - place.windowUsedMs;
      const rejoined = rejoinBehind(
        next,
        { ...place, joined },
        (held) => !this.line.granted.has(held.id),
      );
      next = rejoined.next;
      if (rejoined.taken && since !== undefined) this.line.used.set(rejoined.taken.id, now - since);
      if (!rejoined.taken)
        this.kept.push({
          taskId: place.taskId,
          demand: place.demand,
          joined,
          ...(since === undefined ? {} : { since }),
          until: now + MOVED_PLACE_MS,
          ...(place.stay === undefined ? {} : { stay: place.stay }),
        });
    }
    return { listed: [...listed], next };
  }

  /**
   * The task began `stay` on this computer (docs/helper.md, "A task's
   * stay"): the places kept for its ended stays go, and a place the home
   * gives back for one of them later is never taken.
   */
  beganStay(taskId: string, stay: number): void {
    if (stay <= (this.stays.get(taskId) ?? 0)) return;
    this.stays.set(taskId, stay);
    this.kept = this.kept.filter(
      (place) => place.taskId !== taskId || place.stay === undefined || place.stay >= stay,
    );
  }

  /** Takes the oldest place kept for this task and declaration, in memory or saved (`RestartPlaces`). */
  take(taskId: string, demand: LoadDemand): { joined?: number; since?: number } | undefined {
    const now = this.line.now();
    this.kept = this.kept.filter((place) => place.until > now);
    const matching = this.kept.filter(
      (place) =>
        place.taskId === taskId &&
        place.demand.cpu === demand.cpu &&
        place.demand.memoryBytes === demand.memoryBytes,
    );
    const place = matching.sort((a, b) => (a.joined ?? Infinity) - (b.joined ?? Infinity))[0];
    const away = this.line.away.oldest(taskId, demand, this.line.wallNow());
    if (away && (place?.joined === undefined || away.joined < place.joined)) {
      this.line.away.take(away);
      return {
        joined: away.joined,
        ...(away.windowUsedMs === undefined ? {} : { since: now - away.windowUsedMs }),
      };
    }
    if (place) this.kept = this.kept.filter((each) => each !== place);
    return place;
  }

  /**
   * Saves the place of each hold in `leaving` an app restart ended, unless a run
   * that asked before the line saw its group end takes it at once (`rejoinBehind`).
   */
  keepRestartPlaces(next: Held[], leaving: readonly Held[]): Held[] {
    const wall = this.line.wallNow();
    for (const held of leaving) {
      const place = {
        hold: held.id,
        taskId: held.taskId,
        demand: held.demand,
        joined: held.joined ?? wall,
      };
      // A run that started could have been first in line, so the restart spends its window too.
      const windowUsedMs = this.line.restoredRunning.has(held.id)
        ? PASSING_WINDOW_MS
        : this.line.windowUsed(held);
      const free = (other: Held) =>
        !this.line.granted.has(other.id) && !this.line.unclaimed.has(other.id);
      const rejoined = rejoinBehind(next, place, free);
      next = rejoined.next;
      if (!rejoined.taken)
        this.line.away.add(
          { ...place, ...(windowUsedMs === undefined ? {} : { windowUsedMs }) },
          wall,
        );
      else if (windowUsedMs !== undefined) this.line.used.set(rejoined.taken.id, windowUsedMs);
    }
    return next;
  }
}
