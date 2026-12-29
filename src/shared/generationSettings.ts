import type { ImageGenerationRow, ImageGenerationView } from "./imageGeneration";
import type { VideoGenerationChoice, VideoGenerationView } from "./videoGeneration";

/** The window's calls for the Image and Video generation lists in Settings. */
export type GenerationSettingsApi = {
  /** docs/image-generation.md */
  getImageGeneration: () => Promise<ImageGenerationView>;
  setImageGeneration: (row: ImageGenerationRow, allowed: boolean) => Promise<ImageGenerationView>;
  /** docs/video-generation.md; a change names only what it changes. */
  getVideoGeneration: () => Promise<VideoGenerationView>;
  setVideoGeneration: (change: VideoGenerationChoice) => Promise<VideoGenerationView>;
};
