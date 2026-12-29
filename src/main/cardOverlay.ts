import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { writePrivate } from "@core/devices/identity";
import {
  type CardOverlay,
  type CardOverlayAbsence,
  type CardOverlayProblem,
  type CardOverlayRefusal,
  callMuteKey,
  DEFAULT_CARD_OVERLAY,
  overlayAccelerator,
  overlayKeyAllowed,
  type SavedCardOverlay,
  sameChord,
  savedCardOverlaySchema,
} from "@shared/cardOverlay";
import type { KeyChord } from "@shared/keyboardCommands";

/**
 * The card overlay's main-process side (docs/card-overlay.md): the system
 * shortcut, held only while the switch is on, and the one panel window it
 * opens and closes. Electron stays behind `CardOverlayDeps`, so the rules
 * here run without a window (./cardOverlay.test.ts).
 */

/** The overlay's one panel window, as the controller drives it. */
export type OverlayPanel = {
  /** Its page, which leaves as the panel goes out of sight (`CardOverlayDeps.left`). */
  readonly page: object;
  /** Shown and given the keys, while the front app stays the front app (a nonactivating panel). */
  showWithKeys(): void;
  /** Shown without the keys: the brief word that no card waits. */
  showWithoutKeys(): void;
  /** Out of sight at once, before its page has let go. */
  hide(): void;
  destroy(): void;
  /** Asks its page to let go: settle its unsent words, then ask `hideAsked`. */
  askToLeave(): void;
  /** The key was pressed for this panel: it moves to the display the pointer is on and notes the app in front. */
  summoned(): void;
};

export type CardOverlayDeps = {
  /** Why this desktop has no overlay, or null on a Mac and a Windows PC on x64, which have it. */
  absent: CardOverlayAbsence | null;
  /** Registers a system-wide shortcut; false when the system will not take it (a key another program holds is refused on Windows, not on a Mac). */
  register(accelerator: string, run: () => void): boolean;
  /** Whether the chord is one of the system's own keys, which would take it first or stop working everywhere. */
  systemShortcut(chord: KeyChord): boolean;
  unregister(accelerator: string): void;
  /**
   * Whether a program holds exclusive full screen now, which any window over
   * it knocks out of full screen: the key then opens nothing. Only Windows
   * reports one; a Mac has none.
   */
  exclusiveFullScreen?(): boolean;
  /** Makes the panel, hidden, and starts its page; `gone` hears it close, however it closes. */
  openPanel(gone: () => void): OverlayPanel;
  later(run: () => void, ms: number): unknown;
  cancel(handle: unknown): void;
  /** Milliseconds, for the open timing marks. */
  now(): number;
  /** One line about an open, for the timing marks a check reads. */
  mark?(line: string): void;
  /**
   * The panel's page left as the panel went out of sight, before its window
   * is destroyed: a call started in the overlay ends then (../pageLeft.ts).
   */
  left?(page: object): void;
  /** The call's mute key was pressed, while a call is on and the switch is on. */
  mute?(): void;
};

/** How long the page has to settle its words before the panel goes anyway. */
export const LEAVE_LIMIT_MS = 1_000;
/** How long the word that no card waits stays up. */
export const NOTHING_WAITS_MS = 1_600;
/** How long a page loaded on a card's notification waits, hidden, for the key before it goes. */
export const WARM_LIMIT_MS = 5 * 60_000;

type Phase =
  | { kind: "closed" }
  // Loaded, hidden, on a card's notification, so the key that follows opens it at once:
  // its page holds its card until the key (`pressed`).
  // A page whose first reads failed says so before the key; its word is kept for the key (`ready`).
  | { kind: "warm"; panel: OverlayPanel; timer: unknown; waiting: (() => void)[]; early?: boolean }
  | { kind: "opening"; panel: OverlayPanel; since: number }
  | { kind: "answering"; panel: OverlayPanel }
  | { kind: "nothing"; panel: OverlayPanel; timer: unknown }
  | { kind: "leaving"; panel: OverlayPanel; timer: unknown };

/**
 * The keys a person was already holding when the panel took the keys - the
 * overlay's own chord, a game's movement key - repeat into the panel but were
 * never pressed there. `carried` is true for each of those presses and their
 * let-go, which the panel drops, so a held key never answers or moves on a
 * card; a key pressed fresh in the panel works, held or not.
 */
export function carriedKeys(): {
  carried(input: { type: string; code: string; isAutoRepeat: boolean }): boolean;
} {
  const fresh = new Set<string>();
  return {
    carried: ({ type, code, isAutoRepeat }) => {
      if (type === "keyDown") {
        if (!isAutoRepeat) {
          fresh.add(code);
          return false;
        }
        return !fresh.has(code);
      }
      if (type === "keyUp") return !fresh.delete(code);
      return false;
    },
  };
}

export class CardOverlayController {
  private saved: SavedCardOverlay;
  private registered: string | null = null;
  private problem: CardOverlayProblem | null = null;
  private phase: Phase = { kind: "closed" };
  /** Whether a call is on in a page of this program: the mute key is held only then. */
  private callOn = false;
  private muteRegistered: string | null = null;
  /** The system would not hold the mute key for the call on now. */
  private muteTaken = false;
  private readonly listeners = new Set<(value: CardOverlay) => void>();

  constructor(
    private readonly deps: CardOverlayDeps,
    private readonly store: { read(): SavedCardOverlay; write(next: SavedCardOverlay): void },
  ) {
    this.saved = store.read();
    this.install(this.saved);
  }

  current(): CardOverlay {
    // A desktop without the overlay shows its switch off, whatever its file says.
    return {
      ...this.saved,
      on: this.saved.on && !this.deps.absent,
      muteKey: callMuteKey(this.saved),
      problem: this.problem,
      ...(this.muteTaken ? { muteTaken: true } : {}),
    };
  }

  subscribe(listener: (value: CardOverlay) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * A person's change. A key that cannot be held is refused whole: the
   * switch and the key stay as they were and keep working.
   */
  set(next: SavedCardOverlay): { overlay: CardOverlay; refused: CardOverlayRefusal | null } {
    const muteKey = callMuteKey(next);
    if (!overlayKeyAllowed(next.key) || !overlayKeyAllowed(muteKey))
      return { overlay: this.current(), refused: "not-allowed" };
    if (sameChord(next.key, muteKey)) return { overlay: this.current(), refused: "same" };
    // The mute key is checked first, so a refusal of either leaves both as they were.
    // It is tried at every change, switch on or off: turning the switch on later
    // checks only the overlay's key, so a mute key saved unchecked while off
    // would be held during calls unchecked.
    const mute = overlayAccelerator(muteKey);
    if (
      !this.deps.absent &&
      mute !== this.muteRegistered &&
      mute !== overlayAccelerator(callMuteKey(this.saved))
    ) {
      if (this.deps.systemShortcut(muteKey)) return { overlay: this.current(), refused: "system" };
      // Held only during a call, so it is tried now, as the overlay's key is, and let go again.
      if (!this.deps.register(mute, () => {})) return { overlay: this.current(), refused: "taken" };
      this.deps.unregister(mute);
    }
    if (next.on && !this.deps.absent) {
      const accelerator = overlayAccelerator(next.key);
      if (accelerator !== this.registered) {
        if (this.deps.systemShortcut(next.key))
          return { overlay: this.current(), refused: "system" };
        if (!this.deps.register(accelerator, () => this.summon())) {
          return { overlay: this.current(), refused: "taken" };
        }
        if (this.registered) this.deps.unregister(this.registered);
        this.registered = accelerator;
      }
      this.problem = null;
    } else {
      this.release();
      this.problem = this.deps.absent;
    }
    this.saved = next;
    this.store.write(next);
    this.holdMute();
    this.tell();
    return { overlay: this.current(), refused: null };
  }

  /**
   * A call came on or ended in some page of this program. The mute key is
   * held only while one is on and the switch is on, so outside a call it is
   * every other app's again.
   */
  calling(on: boolean): void {
    if (this.callOn === on) return;
    this.callOn = on;
    const taken = this.muteTaken;
    this.holdMute();
    if (taken !== this.muteTaken) this.tell();
  }

  private holdMute(): void {
    const wanted =
      this.callOn && this.saved.on && !this.deps.absent
        ? overlayAccelerator(callMuteKey(this.saved))
        : null;
    if (wanted === null) this.muteTaken = false;
    if (wanted === this.muteRegistered) return;
    if (this.muteRegistered) this.deps.unregister(this.muteRegistered);
    this.muteRegistered = null;
    this.muteTaken = false;
    if (!wanted) return;
    if (this.deps.register(wanted, () => this.deps.mute?.())) this.muteRegistered = wanted;
    else this.muteTaken = true;
  }

  /**
   * A notification about a card went up on this computer: the panel's page
   * loads now, hidden, and waits for the key, so the key that follows opens
   * it without loading it. It goes unpressed after `WARM_LIMIT_MS`, counted
   * from the newest notification.
   */
  noticed(): void {
    const phase = this.phase;
    if (phase.kind === "warm") {
      this.deps.cancel(phase.timer);
      this.phase = { ...phase, timer: this.deps.later(() => this.leave(), WARM_LIMIT_MS) };
      return;
    }
    if (phase.kind !== "closed" || !this.registered) return;
    const panel = this.deps.openPanel(() => this.gone(panel));
    const timer = this.deps.later(() => this.leave(), WARM_LIMIT_MS);
    this.phase = { kind: "warm", panel, timer, waiting: [] };
  }

  /**
   * Settles once the key was pressed for `panel`: at once for a panel the
   * key opened, and for one loaded on a notification when the key comes.
   * Its page picks its card only then, so the card is the newest
   * notification's at the press.
   */
  pressed(panel: OverlayPanel): Promise<void> {
    const phase = this.phase;
    if (phase.kind !== "warm" || phase.panel !== panel) return Promise.resolve();
    return new Promise((resolve) => phase.waiting.push(resolve));
  }

  /** The system shortcut was pressed. */
  summon(): void {
    const phase = this.phase;
    if ((phase.kind === "closed" || phase.kind === "warm") && this.deps.exclusiveFullScreen?.()) {
      // i18n-exempt: a timing line for a check, read by no person in the app
      this.deps.mark?.("pressed over exclusive full screen: opened nothing");
      return;
    }
    if (phase.kind === "closed") {
      const since = this.deps.now();
      this.deps.mark?.("pressed");
      const panel = this.deps.openPanel(() => this.gone(panel));
      panel.summoned();
      this.phase = { kind: "opening", panel, since };
      return;
    }
    if (phase.kind === "warm") {
      const since = this.deps.now();
      // i18n-exempt: a timing line for a check, read by no person in the app
      this.deps.mark?.("pressed (loaded on a notification)");
      this.deps.cancel(phase.timer);
      phase.panel.summoned();
      this.phase = { kind: "opening", panel: phase.panel, since };
      for (const resolve of phase.waiting) resolve();
      if (phase.early !== undefined) this.ready(phase.panel, phase.early);
      return;
    }
    // A press while the page starts, or while it lets go, is spent on nothing.
    if (phase.kind === "answering" || phase.kind === "nothing") this.leave();
  }

  /**
   * The panel's page has its cards: with a card to answer, or the first
   * mate's message box alone, the panel takes the keys; when its first reads
   * failed it only says so and goes, the keys staying where they were.
   */
  ready(panelAsking: OverlayPanel, cards: boolean): void {
    const phase = this.phase;
    if (phase.kind === "warm" && phase.panel === panelAsking) {
      this.phase = { ...phase, early: cards };
      return;
    }
    if (phase.kind !== "opening" || phase.panel !== panelAsking) return;
    // i18n-exempt: a timing line for a check, read by no person in the app
    this.deps.mark?.(`ready ${this.deps.now() - phase.since}ms cards=${cards}`);
    if (cards) {
      phase.panel.showWithKeys();
      this.phase = { kind: "answering", panel: phase.panel };
      return;
    }
    phase.panel.showWithoutKeys();
    const timer = this.deps.later(() => this.leave(), NOTHING_WAITS_MS);
    this.phase = { kind: "nothing", panel: phase.panel, timer };
  }

  /** The panel's page let go, or asked to go (Escape, an answer, an empty stack). */
  hideAsked(panelAsking: OverlayPanel): void {
    const phase = this.phase;
    if (phase.kind === "closed" || phase.panel !== panelAsking) return;
    this.finish();
  }

  /**
   * Sends the panel away: out of sight at once, then gone once its page has
   * settled its words, or after `LEAVE_LIMIT_MS`. Every way out comes here
   * - the key, a click or app elsewhere, a lock, a display gone.
   */
  leave(): void {
    const phase = this.phase;
    if (phase.kind === "closed" || phase.kind === "leaving") return;
    if (phase.kind === "nothing") this.deps.cancel(phase.timer);
    if (phase.kind === "opening" || phase.kind === "warm") {
      // Nothing was shown and nothing typed: there is nothing to settle.
      this.finish();
      return;
    }
    // Leaving before the panel hides: hiding takes its keys, and the blur that
    // follows must find it already on its way out.
    const timer = this.deps.later(() => this.finish(), LEAVE_LIMIT_MS);
    this.phase = { kind: "leaving", panel: phase.panel, timer };
    this.deps.left?.(phase.panel.page);
    phase.panel.hide();
    phase.panel.askToLeave();
  }

  /** The panel lost the keys: a click on the game, another app, another Space. */
  blurred(panelLosing: OverlayPanel): void {
    const phase = this.phase;
    if (phase.kind === "answering" && phase.panel === panelLosing) this.leave();
  }

  /** Whether `panel` is the overlay's now, for the channels only it may ask. */
  owns(panel: OverlayPanel): boolean {
    return this.phase.kind !== "closed" && this.phase.panel === panel;
  }

  /** The app is quitting: the key goes back to the system. */
  dispose(): void {
    this.finish();
    this.release();
    this.calling(false);
  }

  private install(saved: SavedCardOverlay): void {
    if (this.deps.absent) {
      this.problem = this.deps.absent;
      return;
    }
    if (!saved.on || !overlayKeyAllowed(saved.key)) return;
    const accelerator = overlayAccelerator(saved.key);
    if (this.deps.register(accelerator, () => this.summon())) this.registered = accelerator;
    else this.problem = "taken";
  }

  private release(): void {
    if (this.registered) this.deps.unregister(this.registered);
    this.registered = null;
    this.leave();
  }

  private finish(): void {
    const phase = this.phase;
    if (phase.kind === "closed") return;
    if (phase.kind === "leaving" || phase.kind === "nothing" || phase.kind === "warm")
      this.deps.cancel(phase.timer);
    this.phase = { kind: "closed" };
    this.deps.left?.(phase.panel.page);
    phase.panel.destroy();
  }

  /** The panel closed on its own, such as its page ending. */
  private gone(panel: OverlayPanel): void {
    const phase = this.phase;
    if (phase.kind === "closed" || phase.panel !== panel) return;
    if (phase.kind === "leaving" || phase.kind === "nothing" || phase.kind === "warm")
      this.deps.cancel(phase.timer);
    this.phase = { kind: "closed" };
    this.deps.left?.(panel.page);
  }

  private tell(): void {
    const value = this.current();
    for (const listener of this.listeners) listener(value);
  }
}

/**
 * The switch and key in one file of this computer's own, whichever first
 * mate its window follows: the key is pressed on this keyboard. The one
 * writer of that file. A file that cannot be read is a new profile's: off.
 */
export function cardOverlayFile(path: string): {
  read(): SavedCardOverlay;
  write(next: SavedCardOverlay): void;
} {
  return {
    read: () => {
      try {
        return savedCardOverlaySchema.parse(JSON.parse(readFileSync(path, "utf8")));
      } catch {
        return DEFAULT_CARD_OVERLAY;
      }
    },
    write: (next) => {
      try {
        mkdirSync(dirname(path), { recursive: true });
        writePrivate(path, JSON.stringify(next));
      } catch (error) {
        // The key still works for this run.
        console.warn(`[card overlay] could not save: ${(error as Error).message}`);
      }
    },
  };
}
