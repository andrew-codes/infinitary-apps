import type { CaptureRefusedWhy, CaptureStarted } from "@shared/capture";
import {
  CAPTURE_ERRORS,
  CAPTURE_KINDS,
  CAPTURE_MAX,
  type CaptureAnswer,
  type CaptureAsk,
  type CaptureConstraints,
  type CaptureDevice,
  type CaptureErrorName,
  type CaptureKind,
  type CapturePermissions,
  type CapturePush,
  type CaptureRefusal,
  type CaptureTrackFacts,
  captureReplySchema,
} from "@shared/plugins/capture";
import type { Microphone, VoiceUser } from "../voice/microphone";
import { CaptureIds, openingConstraints } from "./captureConstraints";
import type { CaptureFeed, StartFeed } from "./captureFeed";

/**
 * The one owner of a card's camera and microphone in this window
 * (docs/live-prototype-security.md, "Camera and microphone"). A card's own
 * code asks through its frame's bridge; this draws the ask in the card's
 * chrome, and only the person's Allow there opens a device, in the window's
 * own page. The card is handed its pictures and sound over a port and never
 * the device.
 *
 * One capture runs at a time. Everything that turns it off ends in `end`, and
 * nothing but `allow` starts one and nothing but `resumeMicrophone` opens a
 * microphone a call or dictation took.
 */

type OpenAsk = Extract<CaptureAsk, { op: "open" }>;
type Kinds = Record<CaptureKind, boolean>;

export type DeviceChoice = { id: string; label: string };
export type MicrophoneState = "on" | "offered" | VoiceUser;

/** What the row and the chip draw; each part names its card. */
export type CaptureView = {
  /** A card asks, and waits for Allow or Not now. */
  asking: ({ cardId: string } & Kinds) | null;
  /** Allow was pressed, and the devices are opening or on. */
  on:
    | ({
        cardId: string;
        opening: boolean;
        /** When the first device came on, on `performance.now()`'s clock; null until one has. */
        since: number | null;
        microphoneState: MicrophoneState;
        choices: Record<CaptureKind, DeviceChoice[]>;
        picked: Record<CaptureKind, string>;
      } & Kinds)
    | null;
  /** Allow was pressed, and the computer keeps the microphone or camera shut. */
  shut: { cardId: string; why: CaptureRefusedWhy } | null;
};

export const NOTHING_CAPTURED: CaptureView = { asking: null, on: null, shut: null };

export type CaptureDeps = {
  media: Pick<MediaDevices, "getUserMedia" | "enumerateDevices">;
  main: {
    /** Answers once the devices may open, or not: macOS may be asking a person until then. */
    begin: (kinds: Kinds) => Promise<CaptureStarted>;
    /** Ends this window's capture there, begun or still waiting for a person's answer. */
    end: () => void;
  };
  microphone: Microphone;
  feed: StartFeed;
  now: () => number;
  /** Whether the window shows. */
  shown: () => boolean;
  /**
   * Whether the person's own press or key brought this here, which it uses
   * up, so nothing the card does next counts as pressed.
   */
  takePress: () => boolean;
  changed: (view: CaptureView) => void;
};

/**
 * How long a newly drawn or changed ask takes no Allow, so a press already
 * under way when the row arrives under it allows nothing.
 */
export const ALLOW_AFTER_MS = 500;

type Track = {
  id: number;
  kind: CaptureKind;
  constraints: CaptureConstraints;
  real: MediaStreamTrack | null;
  feed: CaptureFeed | null;
  port: MessagePort;
};

type Capture = {
  door: CaptureDoor;
  granted: Kinds;
  /** The main process's name for it, once it answered. */
  mainId: number | null;
  /** Its answer to the newest Allow, which every opening waits for. */
  started: Promise<CaptureRefusedWhy | "ended" | null>;
  /** The main process has not answered the newest Allow it was sent. */
  beginning: boolean;
  since: number | null;
  over: boolean;
  /** Openings under way; a capture with no track ends once none is left. */
  opening: number;
  tracks: Set<Track>;
  /** Devices an ask has open while its other one still opens, so every ending closes them too. */
  unhanded: Set<MediaStreamTrack>;
  /**
   * Lets the microphone go. Held from Allow to the end, card's tracks or not:
   * a claim taken anew at each ask would open a microphone a call took with
   * no press.
   */
  releaseMicrophone: (() => void) | null;
  microphoneState: MicrophoneState;
  choices: Record<CaptureKind, DeviceChoice[]>;
  picked: Record<CaptureKind, string>;
};

type Waiting = { ask: OpenAsk; settle: (answer: CaptureAnswer) => void };

// The words a browser gives a page for each refusal: a card's own code reads them, in English as a browser's.
const MESSAGES: Record<CaptureErrorName, string> = {
  NotAllowedError: "Permission denied", // i18n-exempt: read by a card's code
  NotFoundError: "Requested device not found", // i18n-exempt: read by a card's code
  NotReadableError: "Could not start the device", // i18n-exempt: read by a card's code
  OverconstrainedError: "", // The browser's own is empty too; the constraint says it.
  AbortError: "The capture ended while it was starting", // i18n-exempt: read by a card's code
};

function refusal(name: CaptureErrorName, constraint?: string): CaptureRefusal {
  return {
    ok: false,
    name,
    message: MESSAGES[name],
    ...(constraint === undefined ? {} : { constraint }),
  };
}

/** The browser's own error as the card is told it; one the standard does not name reads as a busy device. */
function refusalOf(error: unknown): CaptureRefusal {
  const { name, constraint } = (error ?? {}) as { name?: string; constraint?: string };
  const known = CAPTURE_ERRORS.find((one) => one === name);
  return known === "OverconstrainedError"
    ? refusal(known, constraint ?? "")
    : refusal(known ?? "NotReadableError");
}

const wants = (ask: OpenAsk): Kinds => ({
  camera: ask.camera !== undefined,
  microphone: ask.microphone !== undefined,
});

const inputOf = (kind: CaptureKind) => (kind === "camera" ? "videoinput" : "audioinput");

/** One card's frame at the desk: what its documents ask, and what they are told. */
export class CaptureDoor {
  /** The person pressed Not now, and the card has not been opened again since. */
  refused = false;
  shown = false;
  waiting: Waiting[] = [];
  /** Counts the frame's documents, so an answer still on its way finds the one that asked gone. */
  documents = 0;
  readonly ids = new CaptureIds();
  private told: string;

  constructor(
    readonly cardId: string,
    private readonly desk: CaptureDesk,
    private readonly tell: (permissions: CapturePermissions) => void,
  ) {
    this.told = JSON.stringify(this.permissions());
  }

  ask(ask: CaptureAsk): Promise<CaptureAnswer> {
    return this.desk.ask(this, ask);
  }

  /** The card came to the front, which counts as opening it, or left it. */
  show(shown: boolean): void {
    if (shown === this.shown) return;
    this.shown = shown;
    if (shown) this.refused = false;
    else this.desk.leave(this);
    this.tellPermissions();
  }

  /** The frame's document went, by a revision, a reload or the card closing. */
  documentGone(): void {
    this.documents += 1;
    this.desk.leave(this);
    // A new document starts from the permissions its bridge starts from.
    this.told = JSON.stringify({ camera: "prompt", microphone: "prompt" });
    this.tellPermissions();
  }

  permissions(): CapturePermissions {
    const granted = this.desk.grantedTo(this);
    const say = (kind: CaptureKind) =>
      granted?.[kind] ? "granted" : this.refused ? "denied" : "prompt";
    return { camera: say("camera"), microphone: say("microphone") };
  }

  tellPermissions(): void {
    const permissions = this.permissions();
    const told = JSON.stringify(permissions);
    if (told === this.told) return;
    this.told = told;
    this.tell(permissions);
  }
}

export class CaptureDesk {
  private capture: Capture | null = null;
  private asker: CaptureDoor | null = null;
  private askedAt = 0;
  private shut: CaptureView["shut"] = null;
  private nextTrack = 1;
  private readonly captured = new Set<string>();
  /** How loud the microphone is now, 0 to 1. */
  level = 0;

  constructor(private readonly deps: CaptureDeps) {
    deps.microphone.onFree(() => {
      const capture = this.capture;
      if (!capture || capture.microphoneState === "on") return;
      capture.microphoneState = "offered";
      this.draw();
    });
  }

  /** Whether this card has had a capture allowed in this window, whatever came of it. */
  hasCaptured(cardId: string): boolean {
    return this.captured.has(cardId);
  }

  door(cardId: string, tell: (permissions: CapturePermissions) => void): CaptureDoor {
    return new CaptureDoor(cardId, this, tell);
  }

  grantedTo(door: CaptureDoor): Kinds | undefined {
    return this.capture?.door === door ? this.capture.granted : undefined;
  }

  async ask(door: CaptureDoor, ask: CaptureAsk): Promise<CaptureAnswer> {
    if (ask.op === "devices") return { ok: true, devices: await this.devices(door) };
    if (ask.op === "constrain") return this.constrain(door, ask.track, ask.constraints);
    const { documents } = door;
    if (!door.shown || door.refused) return refusal("NotAllowedError");
    const kinds = wants(ask);
    const there = await this.present();
    if (door.documents !== documents || !door.shown || door.refused)
      return refusal("NotAllowedError");
    if (CAPTURE_KINDS.some((kind) => kinds[kind] && !there[kind])) return refusal("NotFoundError");
    const capture = this.capture;
    const allowed = ({ granted }: Capture) =>
      CAPTURE_KINDS.every((kind) => !kinds[kind] || granted[kind]);
    if (capture?.door === door && allowed(capture)) {
      await capture.started;
      return !capture.over && allowed(capture)
        ? this.open(capture, ask)
        : refusal("NotAllowedError");
    }
    return new Promise((settle) => {
      const before = this.asking(door);
      door.waiting.push({ ask, settle });
      if (this.asker && this.asker !== door) this.refuse(this.asker);
      this.asker = door;
      const now = this.asking(door);
      if (CAPTURE_KINDS.some((kind) => now[kind] !== before[kind])) this.askedAt = this.deps.now();
      this.shut = null;
      this.draw();
    });
  }

  /** The person pressed Allow in the card's own chrome, or its key. */
  async allow(): Promise<void> {
    const door = this.asker;
    if (!door?.shown || !this.deps.shown()) return;
    if (this.deps.now() - this.askedAt < ALLOW_AFTER_MS) return;
    if (!this.deps.takePress()) return;
    const kinds = this.asking(door);
    const asked = door.waiting;
    door.waiting = [];
    this.asker = null;
    let capture = this.capture;
    const before = this.grantedTo(door) ?? null;
    if (capture?.door === door) {
      capture.granted = {
        camera: capture.granted.camera || kinds.camera,
        microphone: capture.granted.microphone || kinds.microphone,
      };
    } else {
      this.end();
      capture = {
        door,
        granted: kinds,
        mainId: null,
        started: Promise.resolve(null),
        beginning: false,
        since: null,
        over: false,
        opening: 0,
        tracks: new Set(),
        unhanded: new Set(),
        releaseMicrophone: null,
        microphoneState: "on",
        choices: { camera: [], microphone: [] },
        picked: { camera: "", microphone: "" },
      };
      this.capture = capture;
    }
    if (kinds.microphone && !before?.microphone) this.takeMicrophone(capture);
    this.captured.add(door.cardId);
    capture.opening += 1;
    this.draw();
    // One at a time: the main process answers only a window's newest ask, so a second one
    // sent while macOS asks about the camera would end the capture the first one waits for.
    capture.started = capture.beginning
      ? capture.started.then(() => this.begin(capture, before))
      : this.begin(capture, before);
    const started = await capture.started;
    if (started !== null) {
      for (const { settle } of asked) settle(refusal("NotAllowedError"));
      if (started !== "ended") this.shut = { cardId: door.cardId, why: started };
      this.opened(capture);
      this.draw();
      return;
    }
    door.tellPermissions();
    await Promise.all(asked.map(async ({ ask, settle }) => settle(await this.open(capture, ask))));
    this.opened(capture);
  }

  /** The person pressed Not now: the card is refused until it is opened again. */
  notNow(): void {
    const door = this.asker;
    if (!door) {
      this.shut = null;
      this.draw();
      return;
    }
    door.refused = true;
    this.refuse(door);
    door.tellPermissions();
  }

  /** The person pressed Stop, or the window was hidden, or the computer locked or slept. */
  end(): void {
    const capture = this.capture;
    if (!capture) return;
    this.capture = null;
    capture.over = true;
    for (const track of [...capture.tracks]) this.close(capture, track);
    for (const real of capture.unhanded) real.stop();
    capture.unhanded.clear();
    this.letMicrophoneGo(capture);
    this.deps.main.end();
    this.level = 0;
    this.draw();
    capture.door.tellPermissions();
  }

  /** The main process ended a capture of this window: the computer locked or slept, or another window started one. */
  endedByMain(id: number): void {
    if (this.capture?.mainId === id) this.end();
  }

  /** The card is not in front any more, or its document went. */
  leave(door: CaptureDoor): void {
    if (this.capture?.door === door) this.end();
    if (this.shut?.cardId === door.cardId) this.shut = null;
    this.refuse(door);
  }

  /** The person pressed Turn on after a call or dictation let the microphone go. */
  async resumeMicrophone(): Promise<void> {
    const capture = this.capture;
    if (capture?.microphoneState !== "offered" || !this.deps.shown()) return;
    if (!this.deps.takePress()) return;
    const taken = this.takeMicrophone(capture);
    this.draw();
    if (!taken) return;
    for (const track of [...capture.tracks]) {
      if (track.kind !== "microphone" || track.real) continue;
      const real = await this.openDevice(capture, "microphone", track.constraints);
      if (real === null) return;
      if (!("ok" in real)) {
        if (!capture.tracks.has(track)) {
          real.stop();
          continue;
        }
        this.attach(capture, track, real);
        this.push(track, { type: "unmute", track: track.id, ...this.facts(capture.door, real) });
      } else this.trackEnded(capture, track);
    }
    await this.readChoices(capture);
  }

  /** The person picked another camera or microphone in the row. */
  async pick(kind: CaptureKind, deviceId: string): Promise<void> {
    const capture = this.capture;
    if (!capture || capture.picked[kind] === deviceId) return;
    if (!capture.choices[kind].some((choice) => choice.id === deviceId)) return;
    if (kind === "microphone" && capture.microphoneState !== "on") return;
    for (const track of [...capture.tracks]) {
      if (track.kind !== kind) continue;
      const { deviceId: _asked, groupId: _group, ...rest } = track.constraints;
      const constraints = { ...rest, deviceId: { exact: deviceId } };
      const real = await this.openDevice(capture, kind, constraints);
      if (real === null) return;
      // The device picked could not open: the one before it stays on.
      if ("ok" in real) return;
      if (!capture.tracks.has(track)) {
        real.stop();
        continue;
      }
      track.constraints = constraints;
      this.detach(track);
      this.attach(capture, track, real);
      this.push(track, { type: "facts", track: track.id, ...this.facts(capture.door, real) });
    }
    capture.picked[kind] = deviceId;
    this.draw();
  }

  /** The computer's cameras or microphones changed. */
  devicesChanged(): void {
    if (this.capture) void this.readChoices(this.capture);
  }

  // ------------------------------------------------------------------------

  private asking(door: CaptureDoor): Kinds {
    return {
      camera: door.waiting.some(({ ask }) => ask.camera !== undefined),
      microphone: door.waiting.some(({ ask }) => ask.microphone !== undefined),
    };
  }

  private refuse(door: CaptureDoor): void {
    const waiting = door.waiting;
    door.waiting = [];
    if (this.asker === door) this.asker = null;
    for (const { settle } of waiting) settle(refusal("NotAllowedError"));
    this.draw();
  }

  /**
   * Asks the main process to let the devices open; why not, or null once it
   * does. A capture that already ran goes on after a refusal with what it was
   * allowed `before`, as a website's first stream does.
   */
  private async begin(
    capture: Capture,
    before: Kinds | null,
  ): Promise<CaptureRefusedWhy | "ended" | null> {
    if (capture.over) return "ended";
    capture.beginning = true;
    const started = await this.deps.main
      .begin(capture.granted)
      .catch((): CaptureStarted => ({ ok: false, why: "locked" }));
    capture.beginning = false;
    if (capture.over) return "ended";
    if (!started.ok) {
      if (before) {
        capture.granted = before;
        if (!before.microphone) this.letMicrophoneGo(capture);
      } else this.end();
      return started.why;
    }
    capture.mainId = started.id;
    return null;
  }

  private letMicrophoneGo(capture: Capture): void {
    capture.microphoneState = "on";
    capture.releaseMicrophone?.();
    capture.releaseMicrophone = null;
  }

  private takeMicrophone(capture: Capture): boolean {
    if (capture.releaseMicrophone) return true;
    const release = this.deps.microphone.claimForCard((to) => {
      capture.releaseMicrophone = null;
      capture.microphoneState = to;
      this.level = 0;
      for (const track of capture.tracks) {
        if (track.kind !== "microphone" || !track.real) continue;
        this.detach(track);
        this.push(track, { type: "mute", track: track.id });
      }
      this.draw();
    });
    if (!release) {
      const { user } = this.deps.microphone;
      if (user === "call" || user === "dictation") capture.microphoneState = user;
      return false;
    }
    capture.releaseMicrophone = release;
    capture.microphoneState = "on";
    return true;
  }

  /**
   * Opens one device: its track, why it could not, or null once the capture
   * is over or its microphone was taken while it opened. A device that opened
   * too late is closed here.
   */
  private async openDevice(
    capture: Capture,
    kind: CaptureKind,
    constraints: CaptureConstraints,
  ): Promise<MediaStreamTrack | CaptureRefusal | null> {
    const held = capture.releaseMicrophone;
    const wanted = openingConstraints(kind, capture.door.ids.read(constraints));
    const stale = () =>
      capture.over || (kind === "microphone" && capture.releaseMicrophone !== held);
    if (stale()) return null;
    try {
      const stream = await this.deps.media.getUserMedia(
        kind === "camera" ? { video: wanted, audio: false } : { audio: wanted, video: false },
      );
      const [track] = stream.getTracks();
      if (track && !stale()) {
        if (capture.since === null) {
          capture.since = this.deps.now();
          this.draw();
        }
        return track;
      }
      for (const late of stream.getTracks()) late.stop();
      return stale() ? null : refusal("NotReadableError");
    } catch (error) {
      return stale() ? null : refusalOf(error);
    }
  }

  /** Opens what one ask names, within a capture the person allowed. */
  private async open(capture: Capture, ask: OpenAsk): Promise<CaptureAnswer> {
    capture.opening += 1;
    const { port1: port, port2 } = new MessageChannel();
    const opened: { kind: CaptureKind; real: MediaStreamTrack | null }[] = [];
    let refused: CaptureRefusal | null = null;
    for (const kind of CAPTURE_KINDS) {
      if (!ask[kind] || refused || capture.over) continue;
      if (kind === "microphone" && !capture.releaseMicrophone) {
        // A call or dictation took it: the card's track waits, muted, for the press on Turn on.
        opened.push({ kind, real: null });
        continue;
      }
      const real = await this.openDevice(capture, kind, ask[kind]);
      if (real !== null && "ok" in real) refused = real;
      else opened.push({ kind, real });
      if (real !== null && !("ok" in real)) capture.unhanded.add(real);
    }
    for (const { real } of opened) if (real) capture.unhanded.delete(real);
    if (capture.over) refused ??= refusal("AbortError");
    if (refused) {
      for (const { real } of opened) real?.stop();
      port.close();
      this.opened(capture);
      return refused;
    }
    const tracks = opened.map(({ kind, real }) => {
      const track: Track = {
        id: this.nextTrack++,
        kind,
        constraints: ask[kind] ?? {},
        real: null,
        feed: null,
        port,
      };
      capture.tracks.add(track);
      // A call can take the microphone while the camera still opens, after this microphone opened.
      const kept = real && (kind === "camera" || capture.releaseMicrophone) ? real : null;
      if (kept) this.attach(capture, track, kept);
      else real?.stop();
      return track;
    });
    port.onmessage = (event) => this.heard(capture, port, event.data);
    this.opened(capture);
    await this.readChoices(capture);
    return {
      ok: true,
      port: port2,
      tracks: tracks.map((track) => ({
        id: track.id,
        kind: track.kind,
        muted: track.real === null,
        ...this.facts(capture.door, track.real),
      })),
    };
  }

  /** One opening is done; a capture that got no device ends. */
  private opened(capture: Capture): void {
    capture.opening -= 1;
    if (capture.over) return;
    if (capture.opening === 0 && capture.tracks.size === 0) this.end();
    else this.draw();
  }

  private attach(capture: Capture, track: Track, real: MediaStreamTrack): void {
    track.real = real;
    // Fired when the device goes, never by this window's own stop.
    real.addEventListener("ended", () => {
      if (track.real === real) this.trackEnded(capture, track);
    });
    track.feed = this.deps.feed(
      track.kind,
      real,
      (push, transfer) => {
        if (track.real === real)
          this.push(track, { ...push, track: track.id } as CapturePush, transfer);
      },
      (level) => {
        if (track.real === real) this.level = level;
      },
    );
  }

  /** Closes the track's device; the card's track stays. */
  private detach(track: Track): void {
    track.feed?.stop();
    track.feed = null;
    track.real?.stop();
    track.real = null;
  }

  private close(capture: Capture, track: Track): void {
    this.detach(track);
    capture.tracks.delete(track);
    this.push(track, { type: "end", track: track.id });
  }

  private trackEnded(capture: Capture, track: Track): void {
    if (!capture.tracks.has(track)) return;
    this.close(capture, track);
    if (!this.hasTrack(capture, "microphone")) this.level = 0;
    if (capture.tracks.size === 0 && capture.opening === 0) this.end();
    else this.draw();
  }

  private push(track: Track, push: CapturePush, transfer: Transferable[] = []): void {
    track.port.postMessage(push, transfer);
  }

  private heard(capture: Capture, port: MessagePort, data: unknown): void {
    const reply = captureReplySchema.safeParse(data);
    if (!reply.success) return;
    const track = [...capture.tracks].find(
      (one) => one.id === reply.data.track && one.port === port,
    );
    if (!track) return;
    if (reply.data.type === "taken") track.feed?.taken();
    else this.trackEnded(capture, track);
  }

  private hasTrack(capture: Capture, kind: CaptureKind): boolean {
    return [...capture.tracks].some((track) => track.kind === kind);
  }

  private async constrain(
    door: CaptureDoor,
    id: number,
    constraints: CaptureConstraints,
  ): Promise<CaptureAnswer> {
    const capture = this.capture;
    const track =
      capture?.door === door ? [...capture.tracks].find((one) => one.id === id) : undefined;
    if (!track) return refusal("AbortError");
    const { real } = track;
    if (real) {
      try {
        await real.applyConstraints(openingConstraints(track.kind, door.ids.read(constraints)));
      } catch (error) {
        return refusalOf(error);
      }
    }
    track.constraints = constraints;
    return { ok: true, facts: this.facts(door, track.real) };
  }

  /** What the card may read of an open device: its answers, with this card's own ids. */
  private facts(door: CaptureDoor, real: MediaStreamTrack | null): CaptureTrackFacts {
    if (!real) return { label: "", settings: {}, capabilities: {} };
    const own = <T extends { deviceId?: string; groupId?: string }>(said: T): T => {
      const given = { ...said };
      for (const name of ["deviceId", "groupId"] as const) {
        const id = said[name];
        if (id !== undefined) given[name] = door.ids.give(id);
      }
      return given;
    };
    const capabilities: MediaTrackCapabilities = own(real.getCapabilities());
    for (const name of ["width", "height", "frameRate"] as const) {
      const range = capabilities[name];
      if (range?.max !== undefined)
        capabilities[name] = { ...range, max: Math.min(range.max, CAPTURE_MAX[name]) };
    }
    return {
      label: real.label,
      settings: { ...own(real.getSettings()) },
      capabilities: { ...capabilities },
    };
  }

  /** Which kinds of device this computer has. */
  private async present(): Promise<Kinds> {
    const { camera, microphone } = await this.inputs();
    return { camera: camera.length > 0, microphone: microphone.length > 0 };
  }

  private async inputs(): Promise<Record<CaptureKind, MediaDeviceInfo[]>> {
    const devices = await this.deps.media.enumerateDevices().catch(() => []);
    const of = (kind: CaptureKind) => devices.filter((device) => device.kind === inputOf(kind));
    return { camera: of("camera"), microphone: of("microphone") };
  }

  /**
   * The devices as a browser lists them to a page: a kind the card may use
   * in full, and otherwise only whether there is one.
   */
  private async devices(door: CaptureDoor): Promise<CaptureDevice[]> {
    const inputs = await this.inputs();
    const granted = this.grantedTo(door);
    return (["microphone", "camera"] as const).flatMap((kind) => {
      const listed = inputs[kind].map((device) => ({
        kind: inputOf(kind) as CaptureDevice["kind"],
        deviceId: door.ids.give(device.deviceId),
        groupId: door.ids.give(device.groupId),
        label: device.label,
      }));
      return granted?.[kind]
        ? listed
        : listed.slice(0, 1).map((one) => ({ ...one, deviceId: "", groupId: "", label: "" }));
    });
  }

  private async readChoices(capture: Capture): Promise<void> {
    const inputs = await this.inputs();
    if (capture.over) return;
    for (const kind of CAPTURE_KINDS) {
      capture.choices[kind] = inputs[kind].map(({ deviceId, label }) => ({
        id: deviceId,
        label,
      }));
      const track = [...capture.tracks].find((one) => one.kind === kind && one.real);
      const id = track?.real?.getSettings().deviceId;
      if (id !== undefined) capture.picked[kind] = id;
    }
    this.draw();
  }

  private draw(): void {
    const { asker, capture } = this;
    this.deps.changed({
      asking: asker ? { cardId: asker.cardId, ...this.asking(asker) } : null,
      on: capture
        ? {
            cardId: capture.door.cardId,
            opening: capture.tracks.size === 0,
            since: capture.since,
            camera: this.hasTrack(capture, "camera"),
            microphone: this.hasTrack(capture, "microphone"),
            microphoneState: this.hasTrack(capture, "microphone") ? capture.microphoneState : "on",
            choices: { ...capture.choices },
            picked: { ...capture.picked },
          }
        : null,
      shut: this.shut,
    });
  }
}
