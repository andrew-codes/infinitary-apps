import type { LiveVoiceSource, LiveVoiceView } from "@shared/liveVoice";
import { contractChange, listsChange } from "./contractChanges";

/** Live voice models on Amazon Bedrock, OpenAI and OpenRouter accounts (`live-voice-sources.md`). */
export const LIVE_VOICE_SOURCES_CHANGE = contractChange("live-voice-sources");

/** The sources a view from before the change knows. */
const FIRST_SOURCES: readonly LiveVoiceSource[] = ["xai", "gemini"];

/** The answers that carry the Live voice list. */
export const LIVE_VOICE_VIEWS = new Set([
  "inf:settings:live-voice",
  "inf:settings:live-voice:set",
  "inf:settings:live-voice:style",
  "inf:live-voice:key:set",
  "inf:live-voice:key:remove",
]);

/**
 * The Live voice list as a view without the change reads it. That view reads
 * a source as a closed set, so one model of a later source would leave its
 * whole list unreadable: it gets the first sources' models, and a pick on a
 * later one shows there as none.
 */
export function liveVoiceSourcesFor(
  channel: string,
  value: unknown,
  changes: readonly string[] | null | undefined,
): unknown {
  if (!LIVE_VOICE_VIEWS.has(channel) || listsChange(changes, LIVE_VOICE_SOURCES_CHANGE))
    return value;
  const { check, ...view } = value as LiveVoiceView;
  const reads = (source: LiveVoiceSource) => FIRST_SOURCES.includes(source);
  const pickReads = !view.pick || reads(view.pick.source);
  return {
    ...view,
    ...(pickReads ? { pick: view.pick, state: view.state } : { pick: null, state: "none" }),
    models: view.models.filter((model) => reads(model.source)),
    approvals: Object.fromEntries(
      Object.entries(view.approvals).filter(([source]) => reads(source as LiveVoiceSource)),
    ),
    ...(check && pickReads ? { check } : {}),
  };
}
