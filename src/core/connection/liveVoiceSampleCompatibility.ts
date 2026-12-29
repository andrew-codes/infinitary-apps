import type { LiveVoiceView } from "@shared/liveVoice";
import { contractChange, listsChange } from "./contractChanges";
import { LIVE_VOICE_VIEWS } from "./liveVoiceSourcesCompatibility";

/**
 * Hear it, beside Voice in How it sounds (`live-voice-sample.md`). A view
 * from before the change reads the picked voice's settings strictly, so a
 * field it does not know would leave the whole list unreadable there.
 */
export const LIVE_VOICE_SAMPLE_CHANGE = contractChange("live-voice-sample");

/** An answer as a view without the change reads it: the picked voice's settings without `sample`. */
export function liveVoiceSampleFor(
  channel: string,
  value: unknown,
  changes: readonly string[] | null | undefined,
): unknown {
  if (!LIVE_VOICE_VIEWS.has(channel) || listsChange(changes, LIVE_VOICE_SAMPLE_CHANGE))
    return value;
  const view = value as LiveVoiceView | undefined;
  if (!view?.style?.pick?.sample) return value;
  const { sample: _sample, ...pick } = view.style.pick;
  return { ...view, style: { ...view.style, pick } };
}
