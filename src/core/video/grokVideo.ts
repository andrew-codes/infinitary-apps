import type { FmUsage } from "@shared/events";
import { GROK_PROVIDER_ID } from "@shared/providers";
import type { VideoModel, VideoQuality, VideoShape } from "@shared/videoGeneration";
import { grokUsage, XAI_API_URL } from "../image/grokImage";
import type { ModelRuntime } from "../pi/types";
import type { ManagedAuth } from "../quota/auth";
import { readBoundedBody, requestHeaders } from "../quota/http";
import type { SessionImage } from "../session/session";

/**
 * One clip through a Grok subscription (docs/video-generation.md): xAI takes
 * the request and answers with its id, is asked for that id until the clip
 * is made, and serves the file at an address of its own. Pi has no xAI video
 * call, so the requests are the app's own, on the account's own sign-in.
 */

/** xAI's names for its two video models. */
export const GROK_VIDEO_MODELS: Record<VideoModel, string> = {
  full: "grok-imagine-video-1.5",
  lite: "grok-imagine-video-1.5-lite",
};

/** How long one call waits for its clip before it answers with the request's id. */
export const VIDEO_WAIT_MS = 10 * 60_000;
const ASK_EVERY_MS = 5_000;
const START_TIMEOUT_MS = 60_000;
const ASK_TIMEOUT_MS = 30_000;
const DOWNLOAD_TIMEOUT_MS = 2 * 60_000;

/**
 * The refusals of a reading that pass, about the sign-in, the allowance or
 * the moment and never the request itself.
 */
const PASSING_REFUSALS = new Set([401, 402, 403, 408, 425, 429]);

/** xAI's answers here are ids, states and addresses, never the clip. */
const MAX_REPLY_BYTES = 256 * 1024;
/** A 15-second 1080p clip runs to tens of megabytes; past this it is no clip asked for here. */
const MAX_CLIP_BYTES = 256 * 1024 * 1024;

export type GrokVideoInput = {
  runtime: Pick<ModelRuntime, "getAuth" | "isUsingOAuth">;
  /** xAI's API, or a stand-in's. */
  url?: string;
  fetch?: typeof fetch;
  /** Waits between two readings of a request; a test hands in its own clock. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => number;
};

export type GrokVideoRequest = {
  model: VideoModel;
  prompt: string;
  seconds: number;
  quality: VideoQuality;
  sound: boolean;
  /** Left out with a starting still, whose own shape the clip takes. */
  shape?: VideoShape;
  still?: SessionImage;
};

/**
 * Why no clip came back, in fixed words' keys. `unclear` is a start whose
 * answer never arrived: xAI may be making the clip, so it is never sent again
 * by itself.
 */
export type VideoFailure =
  | "refused"
  | "plan"
  | "retention"
  | "limited"
  | "unsupported"
  | "sign-in"
  | "unknown"
  | "unclear"
  | "stopped"
  | "undelivered"
  | "failed";

export type VideoStart = { requestId: string } | { failure: VideoFailure };

export type VideoReading =
  | { state: "making" }
  | { state: "made"; url: string; usage?: FmUsage }
  | { state: "ended"; failure: VideoFailure; usage?: FmUsage };

/** How a request last stood as its wait ended: `unasked` when xAI gave no answer about it. */
export type VideoWait = "making" | "made" | "unasked";

export type GrokVideoOutcome = {
  requestId?: string;
  clip?: Buffer;
  /** The wait ended with no clip in hand: its id collects it later. */
  waiting?: VideoWait;
  failure?: VideoFailure;
  usage?: FmUsage;
};

/** The request's body. The quality is always named: xAI's own default is 480p. */
export function grokVideoBody(request: GrokVideoRequest): Record<string, unknown> {
  return {
    model: GROK_VIDEO_MODELS[request.model],
    prompt: request.prompt,
    duration: request.seconds,
    resolution: request.quality,
    // xAI makes sound unless told not to, and documents only this value.
    ...(request.sound ? {} : { generate_audio: false }),
    ...(request.still
      ? { image: { url: `data:${request.still.mimeType};base64,${request.still.data}` } }
      : request.shape
        ? { aspect_ratio: request.shape }
        : {}),
  };
}

/** The account's own subscription sign-in, read anew for each request: a clip can outlast a token. */
export async function grokSignIn(
  runtime: GrokVideoInput["runtime"],
): Promise<ManagedAuth | undefined> {
  try {
    // A subscription sign-in only: an API key bills each clip in dollars.
    if (!runtime.isUsingOAuth(GROK_PROVIDER_ID)) return undefined;
    const auth = (await runtime.getAuth(GROK_PROVIDER_ID))?.auth;
    if (typeof auth?.apiKey !== "string" || !auth.apiKey) return undefined;
    return {
      apiKey: auth.apiKey,
      headers: Object.fromEntries(
        Object.entries(auth.headers ?? {}).filter(
          (entry): entry is [string, string] => typeof entry[1] === "string",
        ),
      ),
      usingOAuth: true,
    };
  } catch {
    return undefined;
  }
}

async function signedHeaders(input: GrokVideoInput): Promise<Record<string, string> | undefined> {
  const auth = await grokSignIn(input.runtime);
  return auth && requestHeaders(auth, { "Content-Type": "application/json" });
}

function bounded(ms: number, signal: AbortSignal | undefined): AbortSignal {
  const timeout = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

type Reply = { status: number; ok: boolean; body?: Record<string, unknown>; text: string };

async function answered(
  input: GrokVideoInput,
  path: string,
  init: RequestInit,
  signal: AbortSignal,
): Promise<Reply> {
  const response = await (input.fetch ?? fetch)(`${input.url ?? XAI_API_URL}/${path}`, {
    ...init,
    redirect: "error",
    signal,
  });
  const text = new TextDecoder().decode(await readBoundedBody(response, MAX_REPLY_BYTES, signal));
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  return {
    status: response.status,
    ok: response.ok,
    text,
    ...(body && typeof body === "object" ? { body: body as Record<string, unknown> } : {}),
  };
}

/**
 * A refused start as one of the fixed failures; xAI's own words never reach
 * the crewmate. A team set to zero data retention is told by its answer
 * alone, the words xAI's own Grok program reads it by.
 */
function startFailure(reply: Reply): VideoFailure {
  if (/must provide output\.upload_url/i.test(reply.text)) return "retention";
  if (reply.status === 401) return "sign-in";
  if (reply.status === 403) return "plan";
  if (reply.status === 402 || reply.status === 429) return "limited";
  if (reply.status === 400 || reply.status === 422) return "unsupported";
  // A server that failed may have taken the request first.
  return reply.status >= 500 ? "unclear" : "failed";
}

/** Sends the one request that starts a clip; it is never sent twice. */
export async function startGrokVideo(
  input: GrokVideoInput,
  request: GrokVideoRequest,
  signal?: AbortSignal,
): Promise<VideoStart> {
  const headers = await signedHeaders(input);
  if (!headers) return { failure: "sign-in" };
  if (signal?.aborted) return { failure: "stopped" };
  let reply: Reply;
  try {
    // The caller's stop does not cut this short: the id it answers with is
    // the only way to a clip already being paid for.
    reply = await answered(
      input,
      "videos/generations",
      { method: "POST", headers, body: JSON.stringify(grokVideoBody(request)) },
      AbortSignal.timeout(START_TIMEOUT_MS),
    );
  } catch {
    return { failure: "unclear" };
  }
  if (!reply.ok) return { failure: startFailure(reply) };
  const id = reply.body?.request_id;
  return typeof id === "string" && id ? { requestId: id } : { failure: "unclear" };
}

/** Where a made clip may be fetched from: xAI's own hosts, or the stand-in that named it. */
function clipAddress(input: GrokVideoInput, value: unknown): string | undefined {
  if (typeof value !== "string" || !URL.canParse(value)) return undefined;
  const url = new URL(value);
  if (input.url && url.origin === new URL(input.url).origin) return url.href;
  return url.protocol === "https:" && (url.hostname === "x.ai" || url.hostname.endsWith(".x.ai"))
    ? url.href
    : undefined;
}

/** Asks how one request stands; undefined when xAI could not be asked just now. */
export async function readGrokVideo(
  input: GrokVideoInput,
  requestId: string,
  signal?: AbortSignal,
): Promise<VideoReading | undefined> {
  const headers = await signedHeaders(input);
  if (!headers) return undefined;
  let reply: Reply;
  try {
    reply = await answered(
      input,
      `videos/${encodeURIComponent(requestId)}`,
      { method: "GET", headers },
      bounded(ASK_TIMEOUT_MS, signal),
    );
  } catch {
    return undefined;
  }
  if (!reply.ok)
    return reply.status >= 400 && reply.status < 500 && !PASSING_REFUSALS.has(reply.status)
      ? { state: "ended", failure: "unknown" }
      : undefined;
  const usage = grokUsage(reply.body?.usage);
  const spent = usage ? { usage } : {};
  const status = reply.body?.status;
  if (status === "failed") {
    const error = reply.body?.error as { code?: unknown } | undefined;
    return {
      state: "ended",
      failure: error?.code === "invalid_argument" ? "refused" : "failed",
      ...spent,
    };
  }
  if (status === "expired") return { state: "ended", failure: "unknown", ...spent };
  if (status !== "done") return { state: "making" };
  const video = reply.body?.video as { url?: unknown; respect_moderation?: unknown } | undefined;
  if (video?.respect_moderation === false) return { state: "ended", failure: "refused", ...spent };
  const url = clipAddress(input, video?.url);
  return url
    ? { state: "made", url, ...spent }
    : { state: "ended", failure: "undelivered", ...spent };
}

/** The clip's bytes; its address carries its own permission, so the sign-in is never sent there. */
async function download(
  input: GrokVideoInput,
  url: string,
  signal: AbortSignal | undefined,
): Promise<Buffer | undefined> {
  const within = bounded(DOWNLOAD_TIMEOUT_MS, signal);
  try {
    const response = await (input.fetch ?? fetch)(url, { redirect: "error", signal: within });
    if (!response.ok) return undefined;
    const bytes = await readBoundedBody(response, MAX_CLIP_BYTES, within);
    return bytes.length > 0 ? Buffer.from(bytes) : undefined;
  } catch {
    return undefined;
  }
}

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done);
  });
}

/** Waits for a request already sent and fetches its clip, up to `VIDEO_WAIT_MS`. */
export async function collectGrokVideo(
  input: GrokVideoInput,
  requestId: string,
  signal?: AbortSignal,
): Promise<GrokVideoOutcome> {
  const now = input.now ?? Date.now;
  const until = now() + VIDEO_WAIT_MS;
  for (;;) {
    const reading = await readGrokVideo(input, requestId, signal);
    if (reading?.state === "ended")
      return {
        requestId,
        failure: reading.failure,
        ...(reading.usage ? { usage: reading.usage } : {}),
      };
    const spent = reading?.state === "made" && reading.usage ? { usage: reading.usage } : {};
    if (reading?.state === "made") {
      const clip = await download(input, reading.url, signal);
      if (clip) return { requestId, clip, ...spent };
    }
    if (signal?.aborted || now() + ASK_EVERY_MS > until)
      return { requestId, waiting: reading?.state ?? "unasked", ...spent };
    await (input.sleep ?? pause)(ASK_EVERY_MS, signal);
  }
}

/**
 * One clip from its request to its bytes: never throws. `onStarted` hears the
 * id as soon as xAI gives it, before the wait, so it outlives whatever ends
 * the wait.
 */
export async function runGrokVideo(
  input: GrokVideoInput,
  request: GrokVideoRequest,
  options: { signal?: AbortSignal; onStarted?: (requestId: string) => void | Promise<void> } = {},
): Promise<GrokVideoOutcome> {
  const started = await startGrokVideo(input, request, options.signal);
  if ("failure" in started) return { failure: started.failure };
  await options.onStarted?.(started.requestId);
  return collectGrokVideo(input, started.requestId, options.signal);
}
