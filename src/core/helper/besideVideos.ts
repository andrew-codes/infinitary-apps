import type { CredentialKind } from "@shared/accounts";
import { GROK_PROVIDER_ID } from "@shared/providers";
import type { VideoGenerationChoice } from "@shared/videoGeneration";
import type { PlacedSpec } from "@shared/work";
import type { PlanRefusals } from "../image/imageService";
import type { MediaProbe } from "../pi/cardImages";
import { GENERATE_VIDEO_TOOL_NAME } from "../pi/generateVideoTool";
import type { SessionBinding } from "../session/session";
import type { ToolOutput } from "../session/tools";
import { videoAccountsOf } from "../video/homeVideos";
import type { VideoRequests } from "../video/videoRequests";
import {
  type GenerateVideoInput,
  generateVideo,
  type VideoServiceOptions,
} from "../video/videoService";

/**
 * A crewmate's `generate_video` on this computer, made here beside it on
 * this computer's own Grok subscriptions (docs/video-generation.md): the
 * home answers only its switch and model, before each request; this computer
 * reads its own accounts and meter and keeps its own requests; what a video
 * spent is booked at the home.
 */

/** What this computer gives its videos. */
export type BesideVideosHere = Pick<
  VideoServiceOptions,
  "requests" | "grokUrl" | "meterUrl" | "fetch" | "sleep"
> & {
  accounts: () => Promise<
    readonly { id: string; providerId: string; enabled: boolean; kind?: CredentialKind }[]
  >;
  /** The accounts here a request met xAI's refusal for the plan on. */
  refusals: PlanRefusals;
};

type AskHome = (
  channel: "inf:work:video-choice" | "inf:work:video-usage",
  args: Record<string, unknown>,
) => Promise<unknown>;

/** The `generate_video` a conversation opening here is bound: only when the home named the tool. */
export function conversationVideos(
  host: {
    videos?: BesideVideosHere | undefined;
    mediaProbe?: MediaProbe | undefined;
    bind: (binding: PlacedSpec["binding"], model?: PlacedSpec["model"]) => Promise<SessionBinding>;
  },
  spec: Pick<PlacedSpec, "tools" | "model"> & { binding: Pick<PlacedSpec["binding"], "project"> },
  input: {
    ask: AskHome;
    log: (line: string) => void;
    taskId: string;
    binding: SessionBinding;
    cwd: string;
    taskFolder: string;
  },
):
  | ((input: GenerateVideoInput, signal?: AbortSignal) => Promise<ToolOutput & { isError?: true }>)
  | undefined {
  const here = host.videos;
  if (!here || !spec.tools.includes(GENERATE_VIDEO_TOOL_NAME)) return undefined;
  const own =
    input.binding.backend === "pi" && spec.model?.provider === GROK_PROVIDER_ID
      ? input.binding.accountId
      : undefined;
  return (asked, signal) =>
    generateVideo(
      {
        requests: here.requests,
        probe: host.mediaProbe,
        ...(here.grokUrl ? { grokUrl: here.grokUrl } : {}),
        ...(here.meterUrl ? { meterUrl: here.meterUrl } : {}),
        ...(here.fetch ? { fetch: here.fetch } : {}),
        ...(here.sleep ? { sleep: here.sleep } : {}),
        choice: async () => {
          try {
            return (await input.ask("inf:work:video-choice", {})) as VideoGenerationChoice;
          } catch (error) {
            // i18n-exempt: a line in this computer's own log, read in English like its others
            input.log(`the Video generation switch could not be read: ${messageOf(error)}`);
            // generateVideo reads a throw as the home out of reach, and sends nothing.
            throw error;
          }
        },
        accounts: async () =>
          here.refusals.apply(videoAccountsOf(await here.accounts().catch(() => []))),
        bind: (accountId) =>
          host.bind({
            backend: "pi",
            provider: GROK_PROVIDER_ID,
            accountId,
            ...(spec.binding.project !== undefined ? { project: spec.binding.project } : {}),
          }),
        onPlanRefused: (account) => here.refusals.mark(account),
        recordUsage: ({ taskId: _task, ...spent }) => {
          void input.ask("inf:work:video-usage", { ...spent }).catch((error: unknown) =>
            // i18n-exempt: a line in this computer's own log, read in English like its others
            input.log(`a video's usage could not be booked: ${messageOf(error)}`),
          );
        },
      },
      {
        taskId: input.taskId,
        cwd: input.cwd,
        roots: [input.cwd, input.taskFolder],
        ...(own ? { own } : {}),
      },
      asked,
      signal,
    );
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
