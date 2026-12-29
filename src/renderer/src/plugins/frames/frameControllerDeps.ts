import type {
  PersonalStoreChange,
  PersonalStoreRequest,
  PersonalStoreResponse,
} from "@shared/personal/manifest";
import type { MediatedFetchCall, MediatedFetchResult } from "@shared/plugins/fetch";
import type { ReadExecutor } from "../reads/executor";

/** What the window hands a frame's controller (./frameController): its reads, stores, files and clocks. */

export type WatchdogTimers = {
  setInterval: (callback: () => void, ms: number) => unknown;
  clearInterval: (handle: unknown) => void;
};

/** The extension store's two ends, as the app's IPC serves them (`inf:plugins:db`). */
export type FrameStoreDeps = {
  request: (request: PersonalStoreRequest) => Promise<PersonalStoreResponse>;
  onChange: (listener: (change: PersonalStoreChange) => void) => () => void;
  /**
   * Hears each time the view this frame is drawn in read everything again
   * (docs/view.md, "A gap"), when the store's changes it missed meanwhile
   * were not sent again. Absent, the view never misses one.
   */
  onResync?: (listener: () => void) => () => void;
};

export type FrameControllerDeps = {
  executor: ReadExecutor;
  fetch: (call: MediatedFetchCall) => Promise<MediatedFetchResult>;
  /** Absent, every store request is refused whatever the mount was bound to. */
  store?: FrameStoreDeps;
  /** A card's kept data file's text by its minted name; absent, every data request is refused. */
  data?: (name: string) => Promise<string>;
  /** A card's kept binary file by its minted name, a buffer the frame may take; absent, every bytes request is refused. */
  bytes?: (name: string) => Promise<ArrayBuffer>;
  /** The watchdog's clock; tests drive a fake one. */
  timers?: WatchdogTimers;
  /**
   * While this is true, a missed ping is not a wedge: the page is hidden
   * (a collapsed or off-rail panel, or the window itself) and may not run.
   * Absent, every miss counts, as a showing card does.
   */
  paused?: () => boolean;
  /**
   * Whether the window's page is hidden, as a covered or minimized window's
   * is, and its word once the page shows again. A frame of a hidden page is
   * hidden too, so a paused tick there stops the watchdog's clock until the
   * page shows, and a window at rest out of sight wakes for no tick. Absent,
   * the clock runs while the document is watched.
   */
  page?: { hidden: () => boolean; onShown: (listener: () => void) => () => void };
  /**
   * Asks the main process for an answer that changes nothing. Every message
   * between the window and a frame passes through the main process, so a
   * second in which it has not answered says nothing about the frame: that
   * tick counts no miss (INF-935), and a ping is judged only by the answer
   * to a question asked after the main process passed it on (INF-3798).
   * Absent, the main process is taken to answer each question by the next
   * tick.
   */
  askMain?: () => Promise<unknown>;
};
