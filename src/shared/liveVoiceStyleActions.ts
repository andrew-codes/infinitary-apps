import type { ActionLine } from "./actions";
import type { LiveVoiceView } from "./liveVoice";
import { type LiveVoiceStyleSet, liveVoiceStyleSetSchema } from "./liveVoiceStyle";

/** The settings a request changed, in the words of its saved title. */
function doneParts(v: Record<string, unknown>): string[] {
  const speaker = v.speaker as { model: string; speaker: string | null } | undefined;
  return [
    // i18n-exempt: an operation's saved title, written in English like every catalog line's done
    ...(v.pace ? [`pace ${String(v.pace)}`] : []),
    // i18n-exempt: an operation's saved title, written in English like every catalog line's done
    ...(v.wait ? [`wait ${String(v.wait)}`] : []),
    // i18n-exempt: an operation's saved title, written in English like every catalog line's done
    ...(speaker ? [`${speaker.model} voice ${speaker.speaker ?? "standard"}`] : []),
  ];
}

/** Which of a request's settings changed, each with what it was; null when none did. */
function changedOf(
  sent: LiveVoiceStyleSet,
  before: LiveVoiceView,
): { now: LiveVoiceStyleSet; was: Record<string, unknown> } | null {
  const now: LiveVoiceStyleSet = {};
  const was: Record<string, unknown> = {};
  const style = before.style;
  if (sent.pace !== undefined && sent.pace !== style?.pace) {
    now.pace = sent.pace;
    was.pace = style?.pace;
  }
  if (sent.wait !== undefined && sent.wait !== style?.wait) {
    now.wait = sent.wait;
    was.wait = style?.wait;
  }
  if (sent.speaker) {
    const { source, model } = sent.speaker;
    // The view holds only the picked model's speaker, so a change to another model's always counts.
    const pick =
      style?.pick?.source === source && style.pick.model === model ? style.pick : undefined;
    // A model's standard speaker is saved, and read back, as none.
    const chosen = (id: string | null) => (id === pick?.standard ? null : id);
    const speaker = chosen(sent.speaker.speaker);
    const earlier = pick && chosen(pick.speaker);
    if (speaker !== earlier) {
      now.speaker = { source, model, speaker };
      was.speaker = pick && { source, model, speaker: earlier };
    }
  }
  return Object.keys(now).length ? { now, was } : null;
}

/**
 * The catalog line for how calls sound (docs/live-voice.md, "How it
 * sounds"): the request Settings → Intelligence → Live voice sends, on the
 * captain's ask, so a lasting "talk slower on calls" said on a call, or on a
 * phone, which has no Live voice settings, changes the setting. It is no
 * consent ground: the provider a call reaches and what leaves the computer
 * stay as they were.
 */
export const liveVoiceStyleLines = {
  "live-voice-style": {
    fields: ["pace", "wait", "speaker"],
    area: "intelligence",
    tier: "asked",
    change: "inf:settings:live-voice:style",
    current: "inf:settings:live-voice",
    value: liveVoiceStyleSetSchema,
    // i18n-exempt: served to the first mate, a model, never shown
    line: 'Set how calls with the captain sound when asked, such as "talk slower on calls from now on": pace "slower", "standard" or "faster"; wait "standard" or "longer" (more time before the voice answers, for someone who pauses mid-thought); or speaker { source, model, speaker } for one live voice model, with an id from that model\'s speakers or null for its standard one. Every model shares pace and wait. The current value lists the picked model\'s speakers and says which settings it takes; a call open now changes at its next pause.',
    toRequest: (v) => [v],
    readValue: (c) => {
      const view = c as LiveVoiceView;
      const style = view.style;
      if (!style) return { pace: "standard", wait: "standard" };
      const pick = style.pick;
      return {
        pace: style.pace,
        wait: style.wait,
        ...(pick
          ? {
              picked: {
                source: pick.source,
                model: pick.model,
                speaker: pick.speaker ?? pick.standard,
                takes: { speed: pick.pace === "field", wait: pick.wait },
                speakers: pick.speakers.map((row) => ({
                  id: row.id,
                  ...(row.style ? { style: row.style } : {}),
                  ...(row.languages ? { languages: row.languages } : {}),
                })),
                ...(pick.refused ? { refused: pick.refused } : {}),
              },
            }
          : {}),
      };
    },
    // The value read back holds the voice inside the picked model, so its line would never name one.
    trailOf: ([sent], _result, before) => {
      const changed = changedOf(sent as LiveVoiceStyleSet, before as LiveVoiceView);
      return changed && { ...changed.now, was: changed.was };
    },
    settlesAs: ({ was, ...now }) => ({
      target: [
        ...Object.keys(now),
        (now.speaker as { model: string } | undefined)?.model ?? "",
      ].join("/"),
      from: was,
      to: now,
    }),
    // i18n-exempt: an operation's saved title, written in English like every catalog line's done
    done: (v) => `set calls to ${doneParts(v).join(", ")}`,
  },
} as const satisfies Record<string, ActionLine>;
