import type { CaptureKind, CapturePush } from "@shared/plugins/capture";
import { loudness } from "../voice/callLevels";

/**
 * One open device's pictures or sound on their way to a card. The next
 * picture is read only once the card took the last one, and the browser keeps
 * one picture back, the newest, so a slow card misses pictures and never
 * falls behind. Sound waits in the port, up to a second of it.
 */
export type CaptureFeed = {
  /** The card took a picture or a piece of sound. */
  taken: () => void;
  stop: () => void;
};

export type StartFeed = (
  kind: CaptureKind,
  track: MediaStreamTrack,
  send: (push: UntrackedPush, transfer: Transferable[]) => void,
  heard: (level: number) => void,
) => CaptureFeed;

type Untracked<P> = P extends { track: number } ? Omit<P, "track"> : never;
/** A push as the feed makes it, before the desk names its track. */
export type UntrackedPush = Untracked<Extract<CapturePush, { type: "picture" | "sound" }>>;

/** Chromium's reader of a track's own frames, which TypeScript's DOM library does not name. */
declare class MediaStreamTrackProcessor<T> {
  constructor(init: { track: MediaStreamTrack; maxBufferSize?: number });
  readonly readable: ReadableStream<T>;
}

const SOUND_WAITING_MAX_S = 1;

export const startFeed: StartFeed = (kind, track, send, heard) => {
  let stopped = false;
  let took: (() => void) | null = null;
  let waiting = 0;
  const cancels: (() => void)[] = [];
  const reading = <T extends { close: () => void }>(
    buffer: number | undefined,
    each: (frame: T) => Promise<void> | void,
  ) => {
    const reader = new MediaStreamTrackProcessor<T>({
      track,
      ...(buffer === undefined ? {} : { maxBufferSize: buffer }),
    }).readable.getReader();
    cancels.push(() => void reader.cancel().catch(() => {}));
    void (async () => {
      while (!stopped) {
        const { value, done } = await reader.read();
        if (done || !value) return;
        try {
          if (!stopped) await each(value);
        } finally {
          value.close();
        }
      }
    })().catch(() => {});
  };
  if (kind === "camera")
    reading<VideoFrame>(1, async (frame) => {
      const picture = await createImageBitmap(frame);
      if (stopped) {
        picture.close();
        return;
      }
      const drawn = new Promise<void>((resolve) => {
        took = resolve;
      });
      send({ type: "picture", picture, at: frame.timestamp }, [picture]);
      await drawn;
    });
  else
    reading<AudioData>(undefined, (sound) => {
      const { numberOfFrames: frames, numberOfChannels: channels, sampleRate: rate } = sound;
      const samples = new Float32Array(frames * channels);
      for (let channel = 0; channel < channels; channel++)
        sound.copyTo(samples.subarray(channel * frames, (channel + 1) * frames), {
          planeIndex: channel,
          format: "f32-planar",
        });
      heard(loudness(samples.subarray(0, frames)));
      if ((waiting * frames) / rate >= SOUND_WAITING_MAX_S) return;
      waiting += 1;
      send({ type: "sound", samples, channels, rate, at: sound.timestamp }, [samples.buffer]);
    });
  return {
    taken: () => {
      waiting = Math.max(0, waiting - 1);
      took?.();
      took = null;
    },
    stop: () => {
      if (stopped) return;
      stopped = true;
      took?.();
      took = null;
      for (const cancel of cancels) cancel();
    },
  };
};
