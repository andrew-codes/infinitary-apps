import type { LiveVoiceView } from "@shared/liveVoice";
import { contractChange, listsChange } from "./contractChanges";
import { LIVE_VOICE_VIEWS } from "./liveVoiceSourcesCompatibility";

/**
 * Every live voice source, ready or locked, beside the reachable list
 * (`live-voice-catalog.md`). A view from before the change reads the Live
 * voice list strictly, so a field it does not know would leave the whole
 * list unreadable there.
 */
export const LIVE_VOICE_CATALOG_CHANGE = contractChange("live-voice-catalog");

/** An answer as a view without the change reads it: the Live voice list without `sources`. */
export function liveVoiceCatalogFor(
  channel: string,
  value: unknown,
  changes: readonly string[] | null | undefined,
): unknown {
  if (
    !LIVE_VOICE_VIEWS.has(channel) ||
    listsChange(changes, LIVE_VOICE_CATALOG_CHANGE) ||
    !value ||
    typeof value !== "object" ||
    !("sources" in value)
  )
    return value;
  const { sources: _sources, ...view } = value as LiveVoiceView;
  return view;
}
