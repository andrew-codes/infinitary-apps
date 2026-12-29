import type { CaptureKinds, CaptureRefusedWhy, CaptureStarted } from "@shared/capture";
import type { MicAccess } from "@shared/voice";
import { powerMonitor, type WebContents } from "electron";
import { askForCamera, cameraAccess } from "./cameraAccess";
import { micAccess } from "./voice/micAccess";

/**
 * The one card capture this computer runs (docs/live-prototype-security.md,
 * "Camera and microphone"). The windows' pages open the devices; the main
 * process lets them (`allows`, read by ./security/permissions.ts) only while
 * a capture it named runs, and ends it when the computer locks or sleeps, its
 * window goes or loads again, or another window starts one.
 *
 * macOS asks a person about the camera once, in the app's name, and may wait
 * for them for as long as they like. Whatever would end a capture ends that
 * wait too, so an answer that comes later starts nothing.
 */

/** A window that captures, as this owner needs it. */
export type Captor = {
  /** Tells the window its capture ended. */
  ended: (id: number) => void;
  /** Hears the window go or load again; answers the way to stop hearing. */
  onGone: (listener: () => void) => () => void;
};

export type CapturesDeps = {
  /** What the system answers for a device, read without asking a person. */
  access: (kind: keyof CaptureKinds) => MicAccess;
  /** Has the system ask a person for the camera, and answers whether they allowed it. */
  askForCamera: () => Promise<boolean>;
  /** Whether the computer is locked now, where the system can be asked. */
  locked: () => boolean;
};

/** How often a running capture asks whether the computer is locked, where no event says so. */
export const LOCK_ASKED_MS = 1_000;

export class Captures {
  private running: {
    id: number;
    window: object;
    kinds: CaptureKinds;
    tell: () => void;
    stopHearing: () => void;
    lockAsked: ReturnType<typeof setInterval>;
  } | null = null;
  /** The capture that waits for a person to answer the system about the camera. */
  private asking: { window: object; end: () => void } | null = null;
  private lastId = 0;
  /** The screen is locked, or the computer sleeps, as its events said last: a computer wakes still locked. */
  private readonly away = { locked: false, asleep: false };

  constructor(private readonly deps: CapturesDeps) {}

  /** Whether the app's own page may open a camera or microphone for a card now. */
  allows(kind: keyof CaptureKinds): boolean {
    return this.running?.kinds[kind] === true;
  }

  /** A capture that runs goes on while a person is asked, and after they say no. */
  async begin(key: object, captor: Captor, kinds: CaptureKinds): Promise<CaptureStarted> {
    this.asking?.end();
    let why = this.refusal(kinds);
    if (!why && kinds.camera && this.deps.access("camera") === "not-determined")
      why = await this.ask(key, captor, kinds);
    return why ? { ok: false, why } : this.start(key, captor, kinds);
  }

  /** Why no device may open now, read without asking a person. */
  private refusal(kinds: CaptureKinds): CaptureRefusedWhy | null {
    if (this.away.locked || this.away.asleep || this.deps.locked()) return "locked";
    for (const kind of ["camera", "microphone"] as const) {
      if (!kinds[kind]) continue;
      const access = this.deps.access(kind);
      if (access === "denied") return "off";
      if (access === "restricted") return "managed";
    }
    return null;
  }

  private ask(key: object, captor: Captor, kinds: CaptureKinds): Promise<CaptureRefusedWhy | null> {
    return new Promise((settle) => {
      const answered = (why: CaptureRefusedWhy | null) => {
        if (this.asking !== asking) return;
        this.asking = null;
        stopHearing();
        settle(why);
      };
      const asking = { window: key, end: () => answered("locked") };
      this.asking = asking;
      const stopHearing = captor.onGone(asking.end);
      this.deps.askForCamera().then(
        (allowed) => answered(this.refusal(kinds) ?? (allowed ? null : "off")),
        () => answered("off"),
      );
    });
  }

  private start(key: object, captor: Captor, kinds: CaptureKinds): CaptureStarted {
    // The same window asking again widens its own capture, which it goes on holding.
    this.stop(this.running?.window !== key);
    this.lastId += 1;
    const id = this.lastId;
    const lockAsked = setInterval(() => {
      if (this.deps.locked()) this.stop(true);
    }, LOCK_ASKED_MS);
    this.running = {
      id,
      window: key,
      kinds,
      tell: () => captor.ended(id),
      stopHearing: captor.onGone(() => {
        if (this.running?.id === id) this.stop(false);
      }),
      lockAsked,
    };
    return { ok: true, id };
  }

  /** The window ended its own capture, whether it runs or still waits for a person's answer. */
  end(key: object): void {
    if (this.asking?.window === key) this.asking.end();
    if (this.running?.window === key) this.stop(false);
  }

  /** The screen locked or the computer went to sleep, or it is back. */
  setAway(why: "locked" | "asleep", away: boolean): void {
    this.away[why] = away;
    if (!away) return;
    this.asking?.end();
    this.stop(true);
  }

  private stop(tell: boolean): void {
    const { running } = this;
    if (!running) return;
    this.running = null;
    clearInterval(running.lockAsked);
    running.stopHearing();
    if (tell) running.tell();
  }
}

export const captures = new Captures({
  access: (kind) => (kind === "camera" ? cameraAccess() : micAccess()),
  askForCamera,
  locked: () => powerMonitor.getSystemIdleState(1) === "locked",
});

/** Ends a capture as the screen locks or the computer sleeps. A Linux desktop sends no lock event, so there it is asked. */
export function followLock(): void {
  powerMonitor.on("lock-screen", () => captures.setAway("locked", true));
  powerMonitor.on("unlock-screen", () => captures.setAway("locked", false));
  powerMonitor.on("suspend", () => captures.setAway("asleep", true));
  powerMonitor.on("resume", () => captures.setAway("asleep", false));
}

export function captorOf(window: WebContents): Captor {
  return {
    ended: (id) => {
      if (!window.isDestroyed()) window.send("inf:capture:ended", { id });
    },
    onGone: (listener) => {
      const navigated = (event: { isMainFrame: boolean; isSameDocument: boolean }) => {
        if (event.isMainFrame && !event.isSameDocument) listener();
      };
      window.once("destroyed", listener);
      window.on("did-start-navigation", navigated);
      window.once("render-process-gone", listener);
      return () => {
        window.off("destroyed", listener);
        window.off("did-start-navigation", navigated);
        window.off("render-process-gone", listener);
      };
    },
  };
}
