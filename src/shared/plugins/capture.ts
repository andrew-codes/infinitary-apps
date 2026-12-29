import { z } from "zod";

/**
 * A card's camera and microphone (docs/live-prototype-security.md, "Camera
 * and microphone"): what its bridge asks of the window when the card's code
 * calls the web's own `navigator.mediaDevices`, and what passes over the port
 * the window hands that one document once the person pressed Allow. The
 * bridge's side is `FRAME_CAPTURE_SCRIPT`; the window's is
 * `src/renderer/src/capture/`.
 */

export const CAPTURE_KINDS = ["camera", "microphone"] as const;
export type CaptureKind = (typeof CAPTURE_KINDS)[number];

/** What a card's document may use now, as `navigator.permissions` words it. */
export type CapturePermission = "prompt" | "granted" | "denied";
export type CapturePermissions = Record<CaptureKind, CapturePermission>;

/** The largest picture a card gets, and how many a second. */
export const CAPTURE_MAX = { width: 1280, height: 720, frameRate: 30 } as const;
/** The picture a card gets when it names no size. */
export const CAPTURE_DEFAULT = { width: 640, height: 480, frameRate: 30 } as const;

const ID_MAX = 256;
const text = z.string().max(ID_MAX);
const number = z.number().finite();
const constrainNumber = z.union([
  number,
  z.object({
    exact: number.optional(),
    ideal: number.optional(),
    min: number.optional(),
    max: number.optional(),
  }),
]);
const texts = z.union([text, z.array(text).max(16)]);
const constrainText = z.union([
  texts,
  z.object({ exact: texts.optional(), ideal: texts.optional() }),
]);
const constrainBoolean = z.union([
  z.boolean(),
  z.object({ exact: z.boolean().optional(), ideal: z.boolean().optional() }),
]);

/** The constraints that reach the browser; any other name is dropped, as the standard drops one it does not know. */
const constraintSet = {
  width: constrainNumber.optional(),
  height: constrainNumber.optional(),
  aspectRatio: constrainNumber.optional(),
  frameRate: constrainNumber.optional(),
  facingMode: constrainText.optional(),
  resizeMode: constrainText.optional(),
  deviceId: constrainText.optional(),
  groupId: constrainText.optional(),
  sampleRate: constrainNumber.optional(),
  sampleSize: constrainNumber.optional(),
  channelCount: constrainNumber.optional(),
  latency: constrainNumber.optional(),
  echoCancellation: constrainBoolean.optional(),
  noiseSuppression: constrainBoolean.optional(),
  autoGainControl: constrainBoolean.optional(),
};
export const CAPTURE_CONSTRAINT_NAMES = Object.keys(
  constraintSet,
) as (keyof typeof constraintSet)[];

const captureConstraintSetSchema = z.object(constraintSet);
export const captureConstraintsSchema = z.object({
  ...constraintSet,
  advanced: z.array(captureConstraintSetSchema).max(16).optional(),
});
export type CaptureConstraintSet = z.infer<typeof captureConstraintSetSchema>;
export type CaptureConstraints = z.infer<typeof captureConstraintsSchema>;

const trackId = z.number().int().positive();

/** What a `capture` request asks: a stream, the devices, or new constraints on a track it has. */
export const captureAskSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("open"),
    camera: captureConstraintsSchema.optional(),
    microphone: captureConstraintsSchema.optional(),
  }),
  z.object({ op: z.literal("devices") }),
  z.object({
    op: z.literal("constrain"),
    track: trackId,
    constraints: captureConstraintsSchema,
  }),
]);
export type CaptureAsk = z.infer<typeof captureAskSchema>;

/** The names the standard gives a refused request. */
export const CAPTURE_ERRORS = [
  "NotAllowedError",
  "NotFoundError",
  "NotReadableError",
  "OverconstrainedError",
  "AbortError",
] as const;
export type CaptureErrorName = (typeof CAPTURE_ERRORS)[number];
export type CaptureRefusal = {
  ok: false;
  name: CaptureErrorName;
  message: string;
  /** The constraint an OverconstrainedError names. */
  constraint?: string;
};

/** What a card reads of a track: the device's own answers, its ids replaced. */
export type CaptureTrackFacts = {
  label: string;
  settings: Record<string, unknown>;
  capabilities: Record<string, unknown>;
};
export type CaptureTrack = CaptureTrackFacts & {
  id: number;
  kind: CaptureKind;
  muted: boolean;
};
export type CaptureDevice = {
  kind: "videoinput" | "audioinput";
  deviceId: string;
  groupId: string;
  label: string;
};
export type CaptureAnswer =
  | { ok: true; tracks: CaptureTrack[]; port: MessagePort }
  | { ok: true; devices: CaptureDevice[] }
  | { ok: true; facts: CaptureTrackFacts }
  | CaptureRefusal;

/** What the window sends over a capture's port. Times are in microseconds. */
export type CapturePush =
  | { type: "picture"; track: number; picture: ImageBitmap; at: number }
  | {
      type: "sound";
      track: number;
      /** Each channel's samples, one channel after another. */
      samples: Float32Array;
      channels: number;
      rate: number;
      at: number;
    }
  | { type: "mute"; track: number }
  | ({ type: "unmute" | "facts"; track: number } & CaptureTrackFacts)
  | { type: "end"; track: number };

/** What a card's bridge sends back: a picture or sound is drawn, or its last copy of a track stopped. */
export const captureReplySchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("taken"), track: trackId }),
  z.object({ type: z.literal("stop"), track: trackId }),
]);
export type CaptureReply = z.infer<typeof captureReplySchema>;
