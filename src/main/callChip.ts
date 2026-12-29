/**
 * The call's chip over other apps (docs/live-voice/chip-over-other-apps.md): a call held in
 * Infinitary's window keeps running behind a game, and the chip says so - a dot, the time and the
 * call's state in a word - while the card overlay is switched on and neither Infinitary's window
 * nor the overlay's panel is in front. It takes no keys or clicks. A call
 * started in the overlay has ended once another app is in front, so the
 * chip only ever shows a window's call. Electron stays behind `CallChipDeps`,
 * so the rules run without a window (./callChip.test.ts).
 */

/** The chip's window, as the rules drive it. */
export type ChipWindow = {
  show(): void;
  hide(): void;
  /** Moves it to the top centre of the pointer's display: its own display went. */
  moveToPointer(): void;
  destroy(): void;
};

export type CallChipDeps = {
  /** Whether the card overlay is switched on now. */
  overlayOn(): boolean;
  /** Whether a window of this program, Infinitary's window or the overlay's panel, is in front now. */
  appInFront(): boolean;
  /**
   * Windows only: whether a Direct3D program holds the screen in exclusive
   * full screen (./windowsFront.ts), where any window over it would take the
   * game out of full screen. Absent on a Mac.
   */
  exclusiveFullScreen?(): boolean;
  /** Makes the chip's window, hidden, on the display the call started on. */
  open(): ChipWindow;
  /** Tells the page holding the call to keep the microphone shut, or that it may open again. */
  hush(on: boolean): void;
  every(run: () => void, ms: number): unknown;
  stop(handle: unknown): void;
};

/** How often a call reads whether a program holds exclusive full screen, on Windows. */
export const EXCLUSIVE_READ_MS = 1000;

export class CallChipController {
  private callOn = false;
  private locked = false;
  private exclusive = false;
  private chip: ChipWindow | null = null;
  private shown = false;
  private reading: unknown = null;

  constructor(private readonly deps: CallChipDeps) {}

  /** Whether the chip is on screen now. */
  get onScreen(): boolean {
    return this.shown;
  }

  /** A call came on or ended in some page of this program. */
  calling(on: boolean): void {
    if (this.callOn === on) return;
    this.callOn = on;
    if (!on) this.endCall();
    this.update();
  }

  /**
   * Something the chip's place depends on changed: the overlay's switch, or
   * which window is in front.
   */
  update(): void {
    this.followExclusive();
    const wanted =
      this.callOn &&
      this.deps.overlayOn() &&
      !this.deps.appInFront() &&
      !this.locked &&
      !this.exclusive;
    if (wanted === this.shown) return;
    this.shown = wanted;
    if (wanted) {
      this.chip ??= this.deps.open();
      this.chip.show();
    } else this.chip?.hide();
  }

  /** The screen locked or unlocked: a locked screen shows no chip. */
  lock(locked: boolean): void {
    this.locked = locked;
    this.update();
  }

  /** A display went: a chip on it moves to the pointer's. */
  displayRemoved(): void {
    this.chip?.moveToPointer();
  }

  /** The app quits. */
  dispose(): void {
    this.calling(false);
  }

  /**
   * Exclusive full screen is read only during a call with the overlay
   * switched on: with it off, nothing changes for the person, so a game's
   * full screen never shuts their microphone.
   */
  private followExclusive(): void {
    const read = this.deps.exclusiveFullScreen;
    const wanted = this.callOn && this.deps.overlayOn() && read !== undefined;
    if (wanted && read && this.reading === null) {
      this.reading = this.deps.every(() => this.readExclusive(), EXCLUSIVE_READ_MS);
      this.setExclusive(read());
    } else if (!wanted && this.reading !== null) {
      this.deps.stop(this.reading);
      this.reading = null;
      this.setExclusive(false);
    }
  }

  private readExclusive(): void {
    this.setExclusive(this.deps.exclusiveFullScreen?.() ?? false);
    this.update();
  }

  private setExclusive(now: boolean): void {
    if (now === this.exclusive) return;
    this.exclusive = now;
    // The first mate still speaks; only the microphone shuts, and opens as the person left it.
    this.deps.hush(now);
  }

  private endCall(): void {
    if (this.reading !== null) this.deps.stop(this.reading);
    this.reading = null;
    // The next call starts unhushed: the call that was hushed has ended with its page's microphone.
    this.exclusive = false;
    this.chip?.destroy();
    this.chip = null;
    this.shown = false;
  }
}
