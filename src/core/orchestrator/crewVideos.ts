import { dirname } from "node:path";
import { GROK_PROVIDER_ID } from "@shared/providers";
import { contractChange } from "../connection/contractChanges";
import { LOCAL_MACHINE_ID, type SessionBinding } from "../session/session";
import type { CrewmateSpec } from "./crewSession";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";

/** A computer that runs `generate_video` beside its crewmate (`video-generation.md`). */
const VIDEO_GENERATION = contractChange("video-generation");

/**
 * The video tool a crewmate session opening now is served
 * (docs/video-generation.md): `generate_video` and its line, only while the
 * computer it runs on has a Grok subscription that is on and whose Use on
 * takes the task's project, and the switch is on. An unsafe data reader, which writes no file, and a computer without
 * the change get none.
 */
export function crewVideos(
  options: Pick<CrewSupervisorOptions, "videos" | "machines">,
  taskId: string,
  crewmate: CrewmateSpec,
  binding: SessionBinding,
): Pick<CrewmateSpec, "videos" | "onGenerateVideo" | "videoChoice" | "onVideoUsage"> {
  const videos = options.videos;
  if (!videos || crewmate.fenced) return {};
  const here = crewmate.machineId === LOCAL_MACHINE_ID;
  if (!here && !options.machines?.listsChange?.(crewmate.machineId, VIDEO_GENERATION)) return {};
  if (!videos.served(crewmate.machineId, taskId)) return {};
  const own =
    binding.backend === "pi" && crewmate.model?.provider === GROK_PROVIDER_ID
      ? binding.accountId
      : undefined;
  const cwd = crewmate.cwd;
  return {
    videos: true,
    // Bound here so the session's tools name it; on a computer that runs
    // work the video is made there, in that computer's folders.
    ...(cwd
      ? {
          onGenerateVideo: (input, signal) =>
            videos.generate(
              {
                taskId,
                cwd,
                roots: [cwd, ...(crewmate.evidenceDir ? [dirname(crewmate.evidenceDir)] : [])],
                ...(own ? { own } : {}),
              },
              input,
              signal,
            ),
        }
      : {}),
    ...(!here
      ? {
          videoChoice: () => videos.answer(),
          onVideoUsage: (input) => videos.book({ taskId, ...input }),
        }
      : {}),
  };
}
