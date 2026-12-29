/**
 * The bound on one panel picture (`captureDockedPanel`): every step that
 * waits on Chromium shares one deadline, and the step still waiting when it
 * passes names itself in the refusal, so a crewmate hears why there is no
 * picture instead of waiting with no end (outside issue #1111).
 */

/** The steps of one picture that wait on Chromium, as the refusal names them. */
export type CaptureStep = "read" | "load" | "fonts" | "draw";

// i18n-exempt: served to the crewmate's capture_panel result, which model-served text keeps in English.
const STEP_WORDS: Record<CaptureStep, string> = {
  read: "the window never answered a read of the panel",
  load: "the hidden copy of the panel never finished loading",
  fonts: "the hidden copy's fonts never finished loading",
  draw: "the hidden copy of the panel never drew a frame for its picture",
};

/**
 * How long one picture may take, from the first read of the docked panel to
 * the hidden copy's drawn frame: a physical limit. A draft's picture takes
 * about 2.6 s, nearly all of it the bounded wait for its frame, and a docked
 * panel's about 0.2 s; a hidden copy that has drawn nothing by this bound
 * draws nothing later (one under a Wayland compositor waited 25 minutes).
 */
export const CAPTURE_WAIT_MS = 20_000;

export function captureStopped(step: CaptureStep, waitMs: number): string {
  // i18n-exempt: served to the crewmate's capture_panel result, which model-served text keeps in English.
  return `the window stopped waiting after ${Math.round(waitMs / 1000)} seconds: ${STEP_WORDS[step]}`;
}

export class CaptureDeadline {
  private readonly ends: number;

  constructor(
    private readonly waitMs = CAPTURE_WAIT_MS,
    private readonly now: () => number = Date.now,
    /** The caller's stop, such as the crewmate's turn being stopped: it ends the step waiting then. */
    private readonly signal?: AbortSignal,
  ) {
    this.ends = now() + waitMs;
  }

  /**
   * `work`'s answer, or a refusal naming `step` once the picture's deadline
   * passes, or the stop's reason once the caller stops.
   */
  step<T>(step: CaptureStep, work: Promise<T>): Promise<T> {
    const left = Math.max(0, this.ends - this.now());
    const signal = this.signal;
    return new Promise<T>((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason);
        return;
      }
      const stopped = () => {
        clearTimeout(timer);
        reject(signal?.reason);
      };
      const settle = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", stopped);
      };
      const timer = setTimeout(() => {
        settle();
        reject(new Error(captureStopped(step, this.waitMs)));
      }, left);
      signal?.addEventListener("abort", stopped, { once: true });
      work.then(
        (value) => {
          settle();
          resolve(value);
        },
        (error: unknown) => {
          settle();
          reject(error);
        },
      );
    });
  }
}
