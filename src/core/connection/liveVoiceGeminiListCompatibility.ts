import { type LiveVoiceCatalog, type LiveVoiceView, liveVoiceListUnread } from "@shared/liveVoice";
import { contractChange, listsChange } from "./contractChanges";
import { LIVE_VOICE_VIEWS } from "./liveVoiceSourcesCompatibility";

/**
 * What Google's list for the kept Gemini key came to when Live voice offers
 * none of its voices (`live-voice-gemini-list.md`): the ones it left out, or
 * why the list could not be read. A view from before the change reads the
 * Live voice list strictly, so a field or a reason it does not know would
 * leave the whole list unreadable there.
 */
export const LIVE_VOICE_GEMINI_LIST_CHANGE = contractChange("live-voice-gemini-list");

/** Google's row as a view without the change knows a list that could not be read: ready, with no voice. */
function knownRow(entry: LiveVoiceCatalog): LiveVoiceCatalog {
  return entry.state === "locked" && liveVoiceListUnread(entry.reason)
    ? { source: entry.source, state: "ready", voices: [] }
    : entry;
}

/** An answer as a view without the change reads it: no `geminiLeftOut`, and no reason why a list could not be read. */
export function liveVoiceGeminiListFor(
  channel: string,
  value: unknown,
  changes: readonly string[] | null | undefined,
): unknown {
  if (
    !LIVE_VOICE_VIEWS.has(channel) ||
    listsChange(changes, LIVE_VOICE_GEMINI_LIST_CHANGE) ||
    !value ||
    typeof value !== "object"
  )
    return value;
  const { geminiLeftOut: _geminiLeftOut, sources, ...view } = value as LiveVoiceView;
  return { ...view, ...(sources ? { sources: sources.map(knownRow) } : {}) };
}
