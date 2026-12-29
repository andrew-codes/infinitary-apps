import type { LiveVoiceView } from "@shared/liveVoice";
import { contractChange, listsChange } from "./contractChanges";
import { LIVE_VOICE_VIEWS } from "./liveVoiceSourcesCompatibility";

/**
 * How calls sound, beside the Live voice list (`live-voice-style.md`). A view
 * from before the change reads the list strictly, so a field it does not know
 * would leave the whole list unreadable there.
 */
export const LIVE_VOICE_STYLE_CHANGE = contractChange("live-voice-style");

/** An answer as a view without the change reads it: the Live voice list without `style`. */
export function liveVoiceStyleFor(
  channel: string,
  value: unknown,
  changes: readonly string[] | null | undefined,
): unknown {
  if (
    !LIVE_VOICE_VIEWS.has(channel) ||
    listsChange(changes, LIVE_VOICE_STYLE_CHANGE) ||
    !value ||
    typeof value !== "object" ||
    !("style" in value)
  )
    return value;
  const { style: _style, ...view } = value as LiveVoiceView;
  return view;
}
