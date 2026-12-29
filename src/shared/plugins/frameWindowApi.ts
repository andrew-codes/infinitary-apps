import type { FrameMountAnswer, FrameMountRequest } from "./frameDocument";

/** What the window asks of Electron for the frames it draws (`plugins` in windowApi.ts). */
export type FrameWindowApi = {
  mountFrame: (request: FrameMountRequest) => Promise<FrameMountAnswer>;
  unmountFrame: (mountId: string) => Promise<{ ok: true }>;
  /** Answers once the main process runs; the frame watchdog asks it each tick. */
  mainAlive: () => Promise<{ ok: true }>;
  /** The name of the window's frame Chromium has focus in, or null for the window's own page. */
  focusedFrame: () => Promise<string | null>;
  /**
   * Gives the window's page a press and spends it before it returns, for a
   * frame the window hands sound down to (docs/live-prototype-security.md, "Sound").
   */
  pressForSound: () => void;
};
