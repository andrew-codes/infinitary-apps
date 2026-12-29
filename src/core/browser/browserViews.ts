import { type CoreInvokeChannel, parseInvokeRequest } from "@shared/ipc";
import type { CallLive } from "@shared/liveVoice";
import type { TaskBrowserFrame, TaskBrowserSize, TaskBrowserWatch } from "@shared/taskBrowser";
import {
  type BrowserWatchWants,
  type PagePicture,
  PicturePace,
  type PictureTimer,
  wantsOf,
} from "./pagePictures";
import type { BrowserFrameSink } from "./taskBrowsers";

/**
 * Whoever watches a task's browser (docs/task-browser.md, "The view"): a
 * window on the first mate's computer, or a connection from a computer that
 * controls it. Its pictures go to it alone.
 */
export type BrowserViewer = {
  /** A promise it answers settles once the picture is written, which a paced watch waits for. */
  show(frame: TaskBrowserFrame): unknown;
  /**
   * Hears it go once: its window loads another document or closes, its
   * connection drops. A viewer that watches again afterwards is heard again.
   */
  onGone(listener: () => void): void;
  /**
   * A call this viewer started says its state and speech here alone
   * (docs/live-voice.md); a viewer that cannot hear one starts no call.
   */
  hear?(live: CallLive): void;
  /** The contract changes its connection's hello listed, for a viewer on one. */
  readonly changes?: readonly string[];
  /** A phone, by its kept pairing record, for a viewer on a connection. */
  readonly phone?: boolean;
  /** A paired browser's id, for a viewer on that browser's connection (docs/browser-door.md). */
  readonly browser?: string | undefined;
};

/** The browsers a viewer watches: this computer's and those of tasks on other computers. */
export type WatchedBrowsers = {
  watch(taskId: string, sink: BrowserFrameSink, wants?: BrowserWatchWants): () => void;
  sizeView(taskId: string, sink: BrowserFrameSink, size: TaskBrowserSize | null): void;
};

type Watch = {
  sink: BrowserFrameSink;
  unwatch: () => void;
  /** What a small view asked for; none for one that takes the page's stream. */
  options?: TaskBrowserWatch;
  pace: PicturePace<PagePicture>;
  /** The last picture sent with options, so the same one is not sent twice. */
  last?: TaskBrowserFrame;
};

function sameFrame(a: TaskBrowserFrame | undefined, b: TaskBrowserFrame): boolean {
  return a?.data === b.data && JSON.stringify(a.field) === JSON.stringify(b.field);
}

/** The picture a watch with options gets: the sharp one where it asked for stills. */
function pictureFor(
  taskId: string,
  options: TaskBrowserWatch,
  { data, width, height, still, field }: PagePicture,
): TaskBrowserFrame {
  const sharp = options.still ? still : undefined;
  return {
    taskId,
    data: sharp ?? data,
    width,
    height,
    ...(field === undefined ? {} : { field }),
    ...(sharp ? { sharp: true } : {}),
  };
}

/**
 * The one path every view watches a task's browser by (`inf:browser:watch`,
 * `inf:browser:unwatch`, `inf:browser:size`): each viewer's watches, ended
 * when it unwatches or goes, so a page never sends pictures to nobody. The
 * browsers keep a watched page from its idle stop, and lay it out at the
 * room a watch asks for until that watch ends.
 */
export class BrowserViews {
  private readonly watches = new Map<BrowserViewer, Map<string, Watch>>();

  constructor(
    private readonly browsers: () => WatchedBrowsers | undefined,
    private readonly timer: PictureTimer = (ms, fn) => {
      const handle = setTimeout(fn, ms);
      handle.unref?.();
      return () => clearTimeout(handle);
    },
  ) {}

  /**
   * Starts sending the task's pictures to the viewer; false when there are no
   * task browsers. A viewer that asks again changes its options, and one with
   * options is sent the page as it is now.
   */
  watch(viewer: BrowserViewer, taskId: string, options?: TaskBrowserWatch): { watching: boolean } {
    const browsers = this.browsers();
    if (!browsers) return { watching: false };
    let mine = this.watches.get(viewer);
    if (!mine) {
      mine = new Map();
      this.watches.set(viewer, mine);
      viewer.onGone(() => this.forget(viewer));
    }
    const held = mine.get(taskId);
    if (held && !held.options && !options) return { watching: true };
    const watch = held ?? this.newWatch(viewer, taskId);
    watch.options = options;
    watch.last = undefined;
    watch.pace.retime();
    mine.set(taskId, watch);
    // A task that moved to another computer since is still watched where it was: both end together.
    const before = watch.unwatch;
    const now = browsers.watch(taskId, watch.sink, wantsOf(options));
    watch.unwatch = () => {
      now();
      before();
    };
    return { watching: true };
  }

  /** A viewer's watch or unwatch, or undefined for any other request. */
  answer(
    channel: CoreInvokeChannel,
    rawArgs: unknown,
    viewer: BrowserViewer,
  ): { watching: boolean } | { ok: true } | undefined {
    if (channel === "inf:browser:watch")
      return this.watch(viewer, ...parseInvokeRequest("inf:browser:watch", rawArgs));
    if (channel !== "inf:browser:unwatch") return undefined;
    this.unwatch(viewer, ...parseInvokeRequest("inf:browser:unwatch", rawArgs));
    return { ok: true };
  }

  unwatch(viewer: BrowserViewer, taskId: string): void {
    const mine = this.watches.get(viewer);
    const watch = mine?.get(taskId);
    if (watch) this.endWatch(watch);
    mine?.delete(taskId);
  }

  private newWatch(viewer: BrowserViewer, taskId: string): Watch {
    const pace = new PicturePace<PagePicture>(
      () => watch.options?.everyMs ?? 0,
      async (picture) => {
        if (!watch.options) return;
        const frame = pictureFor(taskId, watch.options, picture);
        if (sameFrame(watch.last, frame)) return;
        watch.last = frame;
        await viewer.show(frame);
      },
      this.timer,
    );
    const watch: Watch = {
      sink: (picture, paced) => {
        if (paced) pace.push(picture);
        else void viewer.show({ taskId, ...picture });
      },
      unwatch: () => undefined,
      pace,
    };
    return watch;
  }

  private endWatch(watch: Watch): void {
    watch.pace.end();
    watch.unwatch();
  }

  /** The room the viewer's maximized view gives the page; only a watch it holds may ask. */
  size(viewer: BrowserViewer, taskId: string, size: TaskBrowserSize | null): void {
    const watch = this.watches.get(viewer)?.get(taskId);
    if (watch) this.browsers()?.sizeView(taskId, watch.sink, size);
  }

  private forget(viewer: BrowserViewer): void {
    for (const watch of this.watches.get(viewer)?.values() ?? []) this.endWatch(watch);
    this.watches.delete(viewer);
  }
}
