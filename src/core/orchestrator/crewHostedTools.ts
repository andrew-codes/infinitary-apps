import type { SessionBinding } from "../session/session";
import { crewImages } from "./crewImages";
import type { CrewmateSpec } from "./crewSession";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import { crewVideos } from "./crewVideos";
import { crewWebSearch } from "./crewWebSearch";

/**
 * The hosted-tool calls a crewmate session opening now is served, each by
 * its own list in Settings > Intelligence: web search (`crewWebSearch`,
 * docs/web-search.md), pictures (`crewImages`, docs/image-generation.md) and
 * videos (`crewVideos`, docs/video-generation.md).
 */
export function crewHostedTools(
  options: Pick<CrewSupervisorOptions, "webSearch" | "images" | "videos" | "machines">,
  taskId: string,
  crewmate: CrewmateSpec,
  binding: SessionBinding,
): ReturnType<typeof crewWebSearch> &
  ReturnType<typeof crewImages> &
  ReturnType<typeof crewVideos> {
  return {
    ...crewWebSearch(options, taskId, crewmate, binding),
    ...crewImages(options, taskId, crewmate, binding),
    ...crewVideos(options, taskId, crewmate, binding),
  };
}
