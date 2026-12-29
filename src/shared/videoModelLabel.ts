import { formatUsd } from "./i18n/format";
import * as m from "./i18n/messages.generated";
import { VIDEO_PRICES, type VideoModel } from "./videoGeneration";

// i18n-exempt: xAI's own names for its models
const MODEL_NAMES: Record<VideoModel, string> = {
  full: "Grok Imagine Video 1.5",
  lite: "Grok Imagine Video 1.5 Lite",
};

/** A model as Settings lists it, with what a second costs at the quality a video has unless asked otherwise. */
export function videoModelLabel(model: VideoModel): string {
  const name = MODEL_NAMES[model];
  return m.settingsVideoGenerationModelPrice({
    name: model === "full" ? m.settingsVideoGenerationModelStandard({ name }) : name,
    price: formatUsd(VIDEO_PRICES[model]["720p"], 2),
  });
}
