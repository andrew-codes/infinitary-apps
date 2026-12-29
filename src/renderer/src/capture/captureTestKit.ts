import type { CaptureStarted } from "@shared/capture";
import type { CaptureAnswer, CaptureAsk, CaptureKind } from "@shared/plugins/capture";
import { vi } from "vitest";
import { Microphone } from "../voice/microphone";
import {
  ALLOW_AFTER_MS,
  CaptureDesk,
  type CaptureDoor,
  type CaptureView,
  NOTHING_CAPTURED,
} from "./captureDesk";

/**
 * A capture desk's outside ends for its tests: a camera and a microphone that
 * open when a test says so, the main process, which lets a capture run and
 * ends it when the computer locks, and the port to the card. The desk and the
 * microphone's owner between them are the real ones.
 */

export class StandInTrack extends EventTarget {
  live = true;
  constructor(readonly kind: CaptureKind) {
    super();
  }
  readonly label = "Built-in";
  stop() {
    this.live = false;
  }
  /** The device was unplugged. */
  unplug() {
    this.live = false;
    this.dispatchEvent(new Event("ended"));
  }
  getSettings() {
    return { deviceId: `${this.kind}-1`, groupId: "built-in" };
  }
  getCapabilities() {
    return { deviceId: `${this.kind}-1`, width: { min: 1, max: 1920 } };
  }
  applyConstraints() {
    return Promise.resolve();
  }
}

type Opening = {
  kind: CaptureKind;
  /** Whether the capture that asked for it is still on, with the microphone it had then. */
  wanted: () => boolean;
  open: () => void;
  refuse: (name: string) => void;
};

export class CaptureStage {
  now = 0;
  hidden = false;
  locked = false;
  /** Whether the person's own press or key is behind what happens next. */
  pressed = false;
  view: CaptureView = NOTHING_CAPTURED;
  /** Every device that opened, open or closed. */
  tracks: StandInTrack[] = [];
  /** Devices being opened. */
  opening: Opening[] = [];
  /**
   * Captures the main process has not answered yet, as while macOS asks a
   * person; one that is `over` starts nothing, whatever the person says.
   */
  asked: {
    settle: (started: CaptureStarted) => void;
    wanted: () => boolean;
    over: boolean;
  }[] = [];
  running: number | null = null;
  /** What each of a card's tracks was told, by its number. */
  told = new Map<number, string[]>();
  readonly microphone = new Microphone();
  readonly desk: CaptureDesk;
  private captures = 0;
  /** How often no capture was on, and how often a call or dictation took a card's microphone. */
  private over = 0;
  private lost = 0;

  constructor() {
    const { told } = this;
    vi.stubGlobal(
      "MessageChannel",
      class {
        port1 = {
          onmessage: null as ((event: { data: unknown }) => void) | null,
          close: () => {},
          postMessage: ({ type, track }: { type: string; track: number }) =>
            void told.set(track, [...(told.get(track) ?? []), type]),
        };
        port2 = { say: (data: unknown) => this.port1.onmessage?.({ data }) };
      },
    );
    const claim = this.microphone.claim.bind(this.microphone);
    this.microphone.claim = (user) => {
      if (this.microphone.user === "card") this.lost += 1;
      return claim(user);
    };
    this.desk = new CaptureDesk({
      media: {
        getUserMedia: (asked) =>
          new Promise((resolve, reject) => {
            const kind = asked?.video ? "camera" : "microphone";
            const { lost } = this;
            const running = this.sameCapture();
            this.opening.push({
              kind,
              wanted: () => running() && (kind === "camera" || lost === this.lost),
              open: () => {
                const track = new StandInTrack(kind);
                this.tracks.push(track);
                resolve({ getTracks: () => [track] } as unknown as MediaStream);
              },
              refuse: (name) => reject(Object.assign(new Error(name), { name })),
            });
          }),
        enumerateDevices: () =>
          Promise.resolve([
            { kind: "videoinput", deviceId: "camera-1", groupId: "built-in", label: "Built-in" },
            {
              kind: "audioinput",
              deviceId: "microphone-1",
              groupId: "built-in",
              label: "Built-in",
            },
          ] as MediaDeviceInfo[]),
      },
      main: {
        begin: () =>
          new Promise((settle) => {
            this.giveUpAsked();
            this.asked.push({ settle, wanted: this.sameCapture(), over: false });
          }),
        end: () => {
          this.running = null;
          this.giveUpAsked();
        },
      },
      microphone: this.microphone,
      feed: () => ({ taken: () => {}, stop: () => {} }),
      now: () => this.now,
      shown: () => !this.hidden,
      takePress: () => {
        const { pressed } = this;
        this.pressed = false;
        return pressed;
      },
      changed: (view) => {
        if (!view.on) this.over += 1;
        this.view = view;
      },
    });
  }

  /** Answers whether the capture on now is still on. */
  private sameCapture(): () => boolean {
    const { over } = this;
    return () => over === this.over;
  }

  /** The main process answers the oldest capture asked for, as ../../../main/capture.ts does. */
  answer(): void {
    const asked = this.asked.shift();
    if (this.locked || asked?.over) {
      asked?.settle({ ok: false, why: "locked" });
      return;
    }
    this.captures += 1;
    this.running = this.captures;
    asked?.settle({ ok: true, id: this.captures });
  }

  private giveUpAsked(): void {
    for (const asked of this.asked) asked.over = true;
  }

  /** The main process answers that the computer's settings keep a device off; a capture already running goes on. */
  keepOff(): void {
    this.asked.shift()?.settle({ ok: false, why: "off" });
  }

  lock(): void {
    this.locked = true;
    const { running } = this;
    this.running = null;
    this.giveUpAsked();
    if (running !== null) this.desk.endedByMain(running);
  }

  hide(): void {
    this.hidden = true;
    this.desk.end();
  }

  press(does: () => unknown): void {
    this.pressed = true;
    does();
    this.pressed = false;
  }

  /** Allow, pressed once the row has been in view long enough. */
  allow(): void {
    this.now += ALLOW_AFTER_MS;
    this.press(() => void this.desk.allow());
  }

  live(kind: CaptureKind): number {
    return this.tracks.filter((track) => track.live && track.kind === kind).length;
  }
}

export const settled = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};

export const OPEN_BOTH: CaptureAsk = { op: "open", camera: {}, microphone: {} };

/** A card in front that asks for both devices, with each device open. */
export async function captured(stage: CaptureStage, door: CaptureDoor): Promise<CaptureAnswer> {
  const answer = door.ask(OPEN_BOTH);
  await settled();
  stage.allow();
  stage.answer();
  await settled();
  while (stage.opening.length) {
    stage.opening.shift()?.open();
    await settled();
  }
  return answer;
}
