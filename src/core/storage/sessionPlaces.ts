import { type FollowerRead, type SessionStep, SessionStepper } from "./sessionReader";

/** What a session's entries are read into as they are given; it decides what it keeps of them. */
export type SessionFold = { add(entries: SessionStep["entries"]): unknown };

/**
 * One step of a session file: the fold with the step's entries in it, whether
 * more of the file is left to read, and the file as the step found it (null
 * when it could not be read).
 */
export type SessionPlaceStep<F> = { fold: F; more: boolean; file: FollowerRead["file"] };

/**
 * Many session files, each read into a fold of its own a bounded step at a
 * time, its place kept, so a file that grew costs only its new lines. The
 * least recently read place goes first past `max` files; a file whose place
 * was let go, or that was written again, reads from its start into a new fold.
 */
export class SessionPlaces<F extends SessionFold> {
  private readonly places = new Map<string, { stepper: SessionStepper; fold: F }>();
  private readonly begin: () => F;
  private readonly max: number;

  constructor(begin: () => F, max: number) {
    this.begin = begin;
    this.max = max;
  }

  /** The file's next `bytes` of whole lines; ask again while it answers `more`. */
  step(path: string, bytes: number): SessionPlaceStep<F> {
    const place = this.places.get(path) ?? {
      stepper: new SessionStepper(path),
      fold: this.begin(),
    };
    this.places.delete(path);
    this.places.set(path, place);
    if (this.places.size > this.max) {
      const oldest = this.places.keys().next().value;
      if (oldest !== undefined) this.places.delete(oldest);
    }
    const step = place.stepper.next(bytes);
    if (step.restarted) place.fold = this.begin();
    place.fold.add(step.entries);
    return { fold: place.fold, more: step.more, file: step.file };
  }
}
