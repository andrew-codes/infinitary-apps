import { parseInvokeRequest } from "@shared/ipc";
import {
  type TaskBrowserFrame,
  type TaskBrowserSize,
  taskBrowserFrameSchema,
} from "@shared/taskBrowser";

/** The three requests a window's view of a task's browser makes. */
export type BrowserWatchChannel = "inf:browser:watch" | "inf:browser:unwatch" | "inf:browser:size";

export function isBrowserWatchChannel(channel: string): channel is BrowserWatchChannel {
  return (
    channel === "inf:browser:watch" ||
    channel === "inf:browser:unwatch" ||
    channel === "inf:browser:size"
  );
}

/** A window that draws a task's browser, gone once it closes or loads another page. */
export type WatchingWindow = {
  show(frame: TaskBrowserFrame): void;
  onGone(listener: () => void): void;
};

/**
 * Every window here watching a task's browser through one connection
 * (docs/view.md, "A task's browser on a view"): the first mate hears one
 * watch per task, the end of the last, and every room a window asks for;
 * each picture it sends goes to the windows here that watch that task. A
 * new connection forgot every watch, so each is asked again there.
 */
export class BrowserWatches {
  /** Each task watched here, with the room each window's maximized view last asked for. */
  private readonly watching = new Map<string, Map<WatchingWindow, TaskBrowserSize | null>>();
  private readonly viewers = new WeakSet<WatchingWindow>();

  constructor(
    private readonly invoke: (channel: BrowserWatchChannel, args: unknown[]) => Promise<unknown>,
    /** A first mate known not to show its task's browsers here: nothing is asked of it. */
    private readonly waitsThere: () => boolean = () => false,
  ) {}

  /** A window's watch of a task's browser, its end, or the room its maximized view gives the page. */
  async view(
    channel: BrowserWatchChannel,
    rawArgs: unknown[],
    viewer: WatchingWindow,
  ): Promise<unknown> {
    if (channel === "inf:browser:unwatch") {
      const [taskId] = parseInvokeRequest(channel, rawArgs);
      this.unwatch(viewer, taskId);
      return { ok: true };
    }
    if (channel === "inf:browser:size") {
      const [taskId, size] = parseInvokeRequest(channel, rawArgs);
      const viewers = this.watching.get(taskId);
      if (!viewers?.has(viewer)) return { ok: true };
      viewers.set(viewer, size);
      return this.invoke("inf:browser:size", [taskId, size]);
    }
    const [taskId] = parseInvokeRequest(channel, rawArgs);
    if (this.waitsThere()) return { watching: false };
    if (!this.viewers.has(viewer)) {
      this.viewers.add(viewer);
      viewer.onGone(() => this.gone(viewer));
    }
    const viewers = this.watching.get(taskId) ?? new Map<WatchingWindow, TaskBrowserSize | null>();
    const first = viewers.size === 0;
    if (!viewers.has(viewer)) viewers.set(viewer, null);
    this.watching.set(taskId, viewers);
    // Kept while out of reach: the next welcome asks again.
    if (!first) return { watching: true };
    return this.invoke("inf:browser:watch", [taskId]);
  }

  /** One picture from the first mate, for the windows here that watch its task. */
  show(payload: unknown): void {
    const frame = taskBrowserFrameSchema.safeParse(payload);
    if (!frame.success) return;
    for (const viewer of this.watching.get(frame.data.taskId)?.keys() ?? [])
      viewer.show(frame.data);
  }

  /** Every watch again, on a connection the first mate just welcomed. */
  again(): void {
    for (const [taskId, viewers] of this.watching) {
      const room = [...viewers.values()].findLast((size) => size !== null) ?? null;
      void this.invoke("inf:browser:watch", [taskId])
        .then(() => (room ? this.invoke("inf:browser:size", [taskId, room]) : undefined))
        .catch(() => {
          // Asked again at the next welcome.
        });
    }
  }

  /** Every watch here, for the connection that carries on from this one; its welcome asks each again. */
  handTo(next: BrowserWatches): void {
    for (const [taskId, viewers] of this.watching)
      for (const [viewer, size] of viewers) next.adopt(taskId, viewer, size);
    this.watching.clear();
  }

  clear(): void {
    this.watching.clear();
  }

  private unwatch(viewer: WatchingWindow, taskId: string): void {
    const viewers = this.watching.get(taskId);
    if (!viewers?.delete(viewer)) return;
    if (viewers.size > 0) return;
    this.watching.delete(taskId);
    this.invoke("inf:browser:unwatch", [taskId]).catch(() => {
      // Out of reach: the first mate forgot the watch with the connection.
    });
  }

  private adopt(taskId: string, viewer: WatchingWindow, size: TaskBrowserSize | null): void {
    if (!this.viewers.has(viewer)) {
      this.viewers.add(viewer);
      viewer.onGone(() => this.gone(viewer));
    }
    const viewers = this.watching.get(taskId) ?? new Map<WatchingWindow, TaskBrowserSize | null>();
    viewers.set(viewer, size);
    this.watching.set(taskId, viewers);
  }

  /** A window that loaded another document or closed: its watches end. */
  private gone(viewer: WatchingWindow): void {
    this.viewers.delete(viewer);
    for (const taskId of [...this.watching.keys()]) this.unwatch(viewer, taskId);
  }
}
