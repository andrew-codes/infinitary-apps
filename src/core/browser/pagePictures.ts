import {
  type TaskBrowserField,
  type TaskBrowserWatch,
  taskBrowserFrameSchema,
} from "@shared/taskBrowser";
import type { HostBrowserFrame, HostBrowserPage } from "../host";

/**
 * How a task page's pictures reach those who watch it (docs/task-browser.md,
 * "Pictures for a small view"). A watch without options gets the page's
 * stream as it comes. A watch with options, as a phone's, gets at most one
 * picture per interval, the newest, each saying which kind of field has
 * focus, and one sharp still once the page rests.
 */

/** A picture on its way to a watch with options: `still` is the same page at two pixels per point. */
export type PagePicture = HostBrowserFrame & {
  still?: string;
  field?: TaskBrowserField | null;
};

/** What a watch, or everyone who watches one task together, wants of its page. */
export type BrowserWatchWants = {
  /** The page's stream as it comes. */
  plain: boolean;
  /** Paced pictures with the field reading, for the watches that gave options. */
  paced?: TaskBrowserWatch;
};

export const PLAIN_WATCH: BrowserWatchWants = { plain: true };

export function wantsOf(options: TaskBrowserWatch | undefined): BrowserWatchWants {
  return options ? { plain: false, paced: options } : PLAIN_WATCH;
}

/** One watch that serves them all: the shortest interval asked for, and a still when anyone wants one. */
export function togetherWants(all: Iterable<BrowserWatchWants>): BrowserWatchWants {
  let plain = false;
  let paced: TaskBrowserWatch | undefined;
  for (const wants of all) {
    plain ||= wants.plain;
    if (!wants.paced) continue;
    paced = {
      everyMs: Math.min(wants.paced.everyMs, paced?.everyMs ?? Number.POSITIVE_INFINITY),
      still: wants.paced.still === true || paced?.still === true,
    };
  }
  return { plain, ...(paced ? { paced } : {}) };
}

export type PictureTimer = (ms: number, fn: () => void) => () => void;

/**
 * Sends one thing at a time, then nothing for the interval, then the newest
 * that came meanwhile. The interval starts once the last was sent, so a slow
 * link never has two close together.
 */
export class PicturePace<T> {
  private next: { value: T } | undefined;
  private busy = false;
  private ended = false;
  private sentAt = 0;
  private cancel: (() => void) | undefined;

  constructor(
    private readonly everyMs: () => number,
    private readonly send: (value: T) => void | Promise<void>,
    private readonly timer: PictureTimer,
  ) {}

  push(value: T): void {
    if (this.ended) return;
    this.next = { value };
    if (!this.busy) void this.run();
  }

  /** The interval changed: a wait already begun ends by the new one, still counted from the last sent. */
  retime(): void {
    if (!this.cancel || this.ended) return;
    this.cancel();
    this.wait();
  }

  end(): void {
    this.ended = true;
    this.next = undefined;
    this.cancel?.();
  }

  private async run(): Promise<void> {
    const next = this.next;
    if (!next) return;
    this.next = undefined;
    this.busy = true;
    try {
      await this.send(next.value);
    } catch {
      // One that could not be sent is gone; the next is newer.
    }
    if (this.ended) return;
    this.sentAt = performance.now();
    this.wait();
  }

  private wait(): void {
    // Rounded up: a timer drops the part of a millisecond, and would end the wait early.
    const left = Math.max(0, Math.ceil(this.everyMs() - (performance.now() - this.sentAt)));
    this.cancel = this.timer(left, () => {
      this.cancel = undefined;
      this.busy = false;
      void this.run();
    });
  }
}

/** How long a page draws nothing before it counts as resting. */
export const PAGE_REST_MS = 250;
/** How long a picture waits for the field reading: a page stopped on a dialog never answers it. */
const FIELD_WAIT_MS = 300;
/** A page whose text cursor blinks rests in two pictures, so the stills of the last two are kept. */
const STILLS_KEPT = 2;

/** One page's pictures while anyone watches it. */
export class PageFeed {
  /** The last picture the page drew. */
  private newest: HostBrowserFrame | undefined;
  private stills: { data: string; still: string }[] = [];
  private taking = false;
  private reading = false;
  private ended = false;
  private cancelRest: (() => void) | undefined;
  private readonly pace: PicturePace<PagePicture>;
  private readonly unwatch: () => void;

  constructor(
    private readonly page: Pick<HostBrowserPage, "watch" | "still" | "field">,
    private readonly wants: () => BrowserWatchWants,
    private readonly show: (picture: PagePicture, paced?: true) => void,
    private readonly timer: PictureTimer,
  ) {
    this.pace = new PicturePace(
      () => this.wants().paced?.everyMs ?? 0,
      (picture) => this.send(picture),
      timer,
    );
    this.unwatch = page.watch((frame) => this.drawn(frame));
  }

  /** The page as it is now, at the interval asked for now: a watch with options just began, maybe on a page that rests. */
  again(): void {
    this.pace.retime();
    if (this.newest && this.wants().paced) this.offer(this.newest);
  }

  end(): void {
    if (this.ended) return;
    this.ended = true;
    this.cancelRest?.();
    this.pace.end();
    this.unwatch();
  }

  private drawn(frame: HostBrowserFrame): void {
    if (this.ended) return;
    const { plain, paced } = this.wants();
    // Taking a still makes the browser draw the resting page once more: the
    // same picture again is no change, or each still would bring another.
    const same = this.newest?.data === frame.data;
    this.newest = frame;
    if (plain) this.show(frame);
    if (paced && !same) this.offer(frame);
  }

  private offer(frame: HostBrowserFrame): void {
    const still = this.stills.find((kept) => kept.data === frame.data)?.still;
    this.pace.push({ ...frame, ...(still ? { still } : {}) });
    this.cancelRest?.();
    this.cancelRest = undefined;
    if (!still) this.stillAtRest();
  }

  private stillAtRest(): void {
    this.cancelRest?.();
    this.cancelRest = this.timer(PAGE_REST_MS, () => void this.takeStill());
  }

  private async takeStill(): Promise<void> {
    const frame = this.newest;
    if (!frame || this.taking || !this.wants().paced?.still) return;
    this.taking = true;
    const still = await this.page.still().catch(() => undefined);
    this.taking = false;
    if (this.ended || !this.newest) return;
    if (this.newest.data !== frame.data) {
      // The page moved on, so this still may show either; a rest that came meanwhile found this one busy.
      this.stillAtRest();
      return;
    }
    // One the message cannot carry is left out: the page's stream already shows it.
    if (!taskBrowserFrameSchema.shape.data.safeParse(still).success || !still) return;
    this.stills = [...this.stills, { data: frame.data, still }].slice(-STILLS_KEPT);
    this.pace.push({ ...frame, still });
  }

  private async send(picture: PagePicture): Promise<void> {
    const field = await this.field();
    if (this.ended || !this.wants().paced) return;
    this.show({ ...picture, ...(field === undefined ? {} : { field }) }, true);
  }

  /** The focused field, or nothing when the page does not answer soon. */
  private async field(): Promise<TaskBrowserField | null | undefined> {
    // One still unanswered means a page that is stopped: asking again would only queue there.
    if (this.reading) return undefined;
    this.reading = true;
    let cancel: (() => void) | undefined;
    const read = this.page
      .field()
      .catch(() => undefined)
      .finally(() => {
        this.reading = false;
        cancel?.();
      });
    const late = new Promise<undefined>((resolve) => {
      cancel = this.timer(FIELD_WAIT_MS, () => resolve(undefined));
    });
    return Promise.race([read, late]);
  }
}
