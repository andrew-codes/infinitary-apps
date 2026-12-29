import type { ScriptedCall } from "../../helpers/scriptedCalls";
import type { Scenario } from "../mockProvider";
import { requestToolNames, sinceLastAsked } from "../providerRequest";

/**
 * A crewmate that makes videos (docs/video-generation.md): a commission
 * whose title carries VIDEO_CREW_MARKER calls `generate_video` twice when
 * it has the tool, then reports both answers. The journey reads the answers
 * from its report.
 */
export const VIDEO_CREW_MARKER = "make the launch clip";
type VideoArgs = Extract<ScriptedCall, { name: "generate_video" }>["args"];
export const VIDEO_CREW_CALLS: readonly VideoArgs[] = [
  { prompt: "A paper boat sails across a dark sea", path: "launch.mp4", quality: "480p" },
  { prompt: "The boat reaches the shore", path: "arrival.mp4" },
];

/**
 * The crewmate's turn so far. Pi hands a tool answer's pictures to this kind
 * of model as a user message of its own, which asks nothing new.
 */
export const videoCrewTurn = (body: string) =>
  sinceLastAsked(body, (words) => words.trim() === "Attached image(s) from tool result:");

export const videoCrew: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream }) => {
    if (isFirstmate || !wantsStream || !body.includes(VIDEO_CREW_MARKER)) return undefined;
    const { user, results } = videoCrewTurn(body);
    if (!user.includes(VIDEO_CREW_MARKER)) return { text: "Nothing new to do." };
    if (!requestToolNames(body).includes("generate_video"))
      return { text: "I had no generate_video tool." };
    const args = VIDEO_CREW_CALLS[results.length];
    if (args) return { calls: [{ name: "generate_video", args }] };
    if (results.length === VIDEO_CREW_CALLS.length)
      return {
        calls: [
          { name: "report", args: { text: results.join("\n---\n"), summary: "Made the clip." } },
        ],
      };
    return { text: "Reported." };
  };
