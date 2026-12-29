import { z } from "zod";

/**
 * Video generation (docs/video-generation.md): the xAI models a crewmate's
 * `generate_video` may run on, and what one clip may ask for.
 */

/** Settings' two choices; a choice never made is `full`. */
export const VIDEO_MODELS = ["full", "lite"] as const;
export const videoModelSchema = z.enum(VIDEO_MODELS);
export type VideoModel = z.infer<typeof videoModelSchema>;

/** The shapes xAI takes for a clip made from words alone. */
export const VIDEO_SHAPES = [
  "16:9",
  "9:16",
  "1:1",
  "4:3",
  "3:4",
  "3:2",
  "2:3",
  "21:9",
  "5:2",
] as const;
export type VideoShape = (typeof VIDEO_SHAPES)[number];

export const VIDEO_QUALITIES = ["480p", "720p", "1080p"] as const;
export type VideoQuality = (typeof VIDEO_QUALITIES)[number];

export const VIDEO_SECONDS = { least: 1, most: 15, standard: 6 } as const;

/** One second's price at each quality, in US dollars, as xAI publishes them. */
export const VIDEO_PRICES: Record<VideoModel, Record<VideoQuality, number>> = {
  full: { "480p": 0.08, "720p": 0.14, "1080p": 0.25 },
  lite: { "480p": 0.02, "720p": 0.03, "1080p": 0.14 },
};

/** The choice Settings keeps: an absent switch is on, an absent model is `full`. */
export const videoGenerationChoiceSchema = z
  .object({ grok: z.boolean(), model: videoModelSchema })
  .partial();
export type VideoGenerationChoice = z.infer<typeof videoGenerationChoiceSchema>;

/** The Video generation list as Settings draws it. */
export const videoGenerationViewSchema = z.object({
  /** Whether a Grok subscription that may be served is connected here or on a computer that runs work. */
  shown: z.boolean(),
  allowed: z.boolean(),
  model: videoModelSchema,
});
export type VideoGenerationView = z.infer<typeof videoGenerationViewSchema>;

/** The least of a Grok meter's shared credits, in percent, a new clip is sent on. */
export const VIDEO_LEAST_PERCENT = 10;

/** One Grok subscription sign-in as a clip's gate reads it; an API key is never one. */
export type VideoAccount = {
  id: string;
  enabled: boolean;
  /** Its Use on leaves out the project of the task that asks (`usedOn`). */
  leftOut?: boolean;
  /** xAI refused videos for its plan since the app started. */
  planRefused?: boolean;
  /** The shared credits left as read for this call; absent when the meter could not be read. */
  percentLeft?: number;
  /** Another clip is being made on it from this computer. */
  busy?: boolean;
};

/** Why an account sends no new clip, in the order a person would fix it. */
export type VideoRefusal = "off" | "none" | "left-out" | "plan" | "unread" | "low" | "busy";

export function videoAllowed(choice: VideoGenerationChoice): boolean {
  return choice.grok !== false;
}

export function videoModelOf(choice: VideoGenerationChoice): VideoModel {
  return choice.model ?? "full";
}

/** Whether an account is served the tool as a session opens; the meter is read at each call. */
export function videoAccountServes(choice: VideoGenerationChoice, account: VideoAccount): boolean {
  return (
    videoAllowed(choice) &&
    account.enabled &&
    account.leftOut !== true &&
    account.planRefused !== true
  );
}

/**
 * What keeps a new clip's request from leaving on an account, undefined
 * when nothing does. The one rule every clip passes
 * (`src/core/video/videoService.rule.test.ts` checks it in every case up to
 * its bound): the switch is on, the subscription sign-in is on, its Use on
 * takes the task's project, xAI has not refused its plan, its meter was read with at least `VIDEO_LEAST_PERCENT`
 * left, and no other clip is being made on it.
 */
export function videoRefusal(
  choice: VideoGenerationChoice,
  account: VideoAccount,
): VideoRefusal | undefined {
  if (!videoAllowed(choice)) return "off";
  if (!account.enabled) return "none";
  if (account.leftOut) return "left-out";
  if (account.planRefused) return "plan";
  if (account.percentLeft === undefined || !Number.isFinite(account.percentLeft)) return "unread";
  if (account.percentLeft < VIDEO_LEAST_PERCENT) return "low";
  return account.busy ? "busy" : undefined;
}
