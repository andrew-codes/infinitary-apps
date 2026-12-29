import { VIDEO_QUALITIES, VIDEO_SECONDS, VIDEO_SHAPES } from "@shared/videoGeneration";
import { Type } from "typebox";
import { callWithSignal, crewmateTool, stringEnum } from "../session/tools";

/**
 * A crewmate's video tool (docs/video-generation.md): one short clip through
 * the person's Grok subscription, written as a new MP4 in the working copy
 * or task folder. Served only while a Grok subscription here may make
 * videos and its switch is on when the session opens; each call reads the
 * switch and the allowance again.
 */
export const GENERATE_VIDEO_TOOL_NAME = "generate_video";

// i18n-exempt: a tool definition served to the crewmate's model
export const GENERATE_VIDEO_TOOL = crewmateTool({
  name: GENERATE_VIDEO_TOOL_NAME,
  label: "Make a video",
  description:
    "Make one short MP4 through the person's Grok subscription (xAI) and save it as a new file, with one still beside it as a JPEG for a card's poster. Only the prompt and the starting picture you name leave your conversation, to xAI. It counts on their allowance by the second and by quality, so ask for the shortest and smallest that does the job. It can take 10 minutes; an answer that names a request is collected by calling again with it.",
  parameters: Type.Object({
    path: Type.String({
      description:
        "A new .mp4 path in your working copy or task folder; an existing file is never replaced.",
    }),
    prompt: Type.Optional(
      Type.String({
        description:
          "What happens in the video: subject, motion, camera and style. Needed unless request is given.",
      }),
    ),
    still: Type.Optional(
      Type.String({
        description:
          "A PNG, JPEG or WebP picture in your working copy or task folder for it to start from; the video takes its shape.",
      }),
    ),
    seconds: Type.Optional(
      Type.Integer({
        minimum: VIDEO_SECONDS.least,
        maximum: VIDEO_SECONDS.most,
        description: `Its length; ${VIDEO_SECONDS.standard} unless named.`,
      }),
    ),
    shape: Type.Optional(
      stringEnum(VIDEO_SHAPES, { description: "Width to height, without a starting picture." }),
    ),
    quality: Type.Optional(stringEnum(VIDEO_QUALITIES, { description: "720p unless named." })),
    sound: Type.Optional(Type.Boolean({ description: "Whether it has sound; off unless true." })),
    request: Type.Optional(
      Type.String({
        description:
          "The request an earlier call named, to collect that same video; it starts no new one.",
      }),
    ),
  }),
  bind: ({ onGenerateVideo }) =>
    onGenerateVideo &&
    (async (params, signal) => {
      const { isError: _error, ...output } = await callWithSignal(
        onGenerateVideo,
        [params],
        signal,
      );
      return output;
    }),
});
