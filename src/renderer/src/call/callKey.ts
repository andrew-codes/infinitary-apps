import { anyCallOn, callMuted, holdMicrophoneOpen, toggleMute } from "./callController";

/**
 * The dictation key during a call (docs/live-voice.md, "Mute"): a tap mutes
 * or opens the microphone again, and holding it while muted opens the
 * microphone only while it is down. It dictates nothing. The dictation key's
 * own listener (app/dictationKey.ts) hears the key and names what happened.
 */
export class CallKey {
  private press: {
    at: number;
    /** The microphone is open for this press and closes when the key comes up. */
    opened: boolean;
    untilHold: ReturnType<typeof setTimeout> | null;
  } | null = null;

  constructor(private readonly holdMs: number) {}

  get pressed(): boolean {
    return this.press !== null;
  }

  /** A key that also holds shortcuts opens the microphone only once the press is clearly a hold. */
  down(holdsShortcuts: boolean): void {
    if (this.press) return;
    const press: NonNullable<CallKey["press"]> = {
      at: performance.now(),
      opened: false,
      untilHold: null,
    };
    this.press = press;
    if (!callMuted()) return;
    const open = () => {
      press.untilHold = null;
      press.opened = true;
      holdMicrophoneOpen(true);
    };
    if (holdsShortcuts) press.untilHold = setTimeout(open, this.holdMs);
    else open();
  }

  up(): void {
    const press = this.press;
    this.drop();
    if (!press || !anyCallOn()) return;
    if (performance.now() - press.at < this.holdMs) toggleMute();
  }

  /** The press was something else, such as a shortcut, or its release will never be heard. */
  drop(): void {
    const press = this.press;
    this.press = null;
    if (press?.untilHold) clearTimeout(press.untilHold);
    if (press?.opened) holdMicrophoneOpen(false);
  }
}
