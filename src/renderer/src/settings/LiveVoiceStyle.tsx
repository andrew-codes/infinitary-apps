import { currentLanguage } from "@shared/i18n/current";
import { formatList } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import {
  type GeminiSpeakerStyle,
  LIVE_VOICE_PACES,
  LIVE_VOICE_WAITS,
  type LiveVoicePace,
  type LiveVoiceSpeaker,
  type LiveVoiceStyleSetting,
  type LiveVoiceStyleView,
  type LiveVoiceView,
  type LiveVoiceWait,
  liveVoiceSourceName,
} from "@shared/liveVoice";
import type { LiveVoiceSample } from "@shared/liveVoiceSample";
import type { LiveVoiceStyleSet } from "@shared/liveVoiceStyle";
import { type CSSProperties, useState } from "react";
import { GroupedPills } from "../design";
import { FIRSTMATE_SELECT_STYLE } from "./GeneralTab";
import { HearVoice, type HearVoiceLine } from "./HearVoice";
import { InfoMark } from "./InfoMark";

const NOTE_STYLE: CSSProperties = { fontSize: "var(--text-xs)", color: "var(--fg-3)" };

const LABEL_STYLE: CSSProperties = {
  fontSize: "var(--text-xs)",
  color: "var(--fg-2)",
  minWidth: "calc(var(--space-9) * 1.25)",
};

/** The select's value for a model's standard speaker. */
const STANDARD = "";

const PACE_WORDS: Record<LiveVoicePace, () => string> = {
  slower: m.settingsLiveVoicePaceSlower,
  standard: m.settingsLiveVoicePaceStandard,
  faster: m.settingsLiveVoicePaceFaster,
};

const WAIT_WORDS: Record<LiveVoiceWait, () => string> = {
  standard: m.settingsLiveVoiceWaitStandard,
  longer: m.settingsLiveVoiceWaitLonger,
};

const SETTING_WORDS: Record<LiveVoiceStyleSetting, () => string> = {
  speaker: m.settingsLiveVoiceStyleVoice,
  pace: m.settingsLiveVoiceStylePace,
  wait: m.settingsLiveVoiceStyleWait,
};

/** Google's one word for each voice's style, in the person's language. */
const STYLE_WORDS: Record<GeminiSpeakerStyle, () => string> = {
  bright: m.settingsLiveVoiceSpeakerBright,
  upbeat: m.settingsLiveVoiceSpeakerUpbeat,
  informative: m.settingsLiveVoiceSpeakerInformative,
  firm: m.settingsLiveVoiceSpeakerFirm,
  excitable: m.settingsLiveVoiceSpeakerExcitable,
  youthful: m.settingsLiveVoiceSpeakerYouthful,
  breezy: m.settingsLiveVoiceSpeakerBreezy,
  "easy-going": m.settingsLiveVoiceSpeakerEasyGoing,
  breathy: m.settingsLiveVoiceSpeakerBreathy,
  clear: m.settingsLiveVoiceSpeakerClear,
  smooth: m.settingsLiveVoiceSpeakerSmooth,
  gravelly: m.settingsLiveVoiceSpeakerGravelly,
  soft: m.settingsLiveVoiceSpeakerSoft,
  even: m.settingsLiveVoiceSpeakerEven,
  mature: m.settingsLiveVoiceSpeakerMature,
  forward: m.settingsLiveVoiceSpeakerForward,
  friendly: m.settingsLiveVoiceSpeakerFriendly,
  casual: m.settingsLiveVoiceSpeakerCasual,
  gentle: m.settingsLiveVoiceSpeakerGentle,
  lively: m.settingsLiveVoiceSpeakerLively,
  knowledgeable: m.settingsLiveVoiceSpeakerKnowledgeable,
  warm: m.settingsLiveVoiceSpeakerWarm,
};

/** A language tag in the person's own language, such as "British English" for en-GB. */
function languageName(tag: string): string {
  try {
    return new Intl.DisplayNames([currentLanguage()], { type: "language" }).of(tag) ?? tag;
  } catch {
    return tag;
  }
}

/** A speaker as the chooser lists it: its name, then Google's style word or the languages it speaks. */
function speakerLabel(speaker: LiveVoiceSpeaker, standard: boolean): string {
  const about = speaker.style
    ? STYLE_WORDS[speaker.style]()
    : speaker.languages
      ? formatList(speaker.languages.map(languageName))
      : undefined;
  const name = standard ? m.settingsLiveVoiceSpeakerStandard({ name: speaker.name }) : speaker.name;
  return about ? m.settingsLiveVoiceSpeakerAbout({ name, about }) : name;
}

/** The speakers with the one calls used before these settings first, so the chooser opens on it. */
function firstStandard(
  speakers: readonly LiveVoiceSpeaker[],
  standard: string | null,
): LiveVoiceSpeaker[] {
  return [
    ...speakers.filter((speaker) => speaker.id === standard),
    ...speakers.filter((speaker) => speaker.id !== standard),
  ];
}

/**
 * How it sounds, under the picked voice (docs/live-voice.md, "How it
 * sounds"): the picked model's own voices, and the pace and wait every model
 * shares, each written as soon as it is chosen. A line says where the picked
 * model takes a setting only approximately or not at all, and which settings
 * its provider refused. Hear it plays the chosen voice at the chosen pace,
 * where the first mate's computer answers it. The info mark says when an open
 * call takes a change and what hearing a voice uses.
 */
export function LiveVoiceStyle({
  style,
  modelName,
  disabled,
  onSet,
  onHear,
}: {
  style: LiveVoiceStyleView & { pick: NonNullable<LiveVoiceStyleView["pick"]> };
  modelName: string;
  disabled: boolean;
  onSet: (sent: LiveVoiceStyleSet) => Promise<LiveVoiceView>;
  /** Hear it: the sample, or null when the person closed the approval screen. */
  onHear: () => Promise<LiveVoiceSample | null>;
}) {
  const [heard, setHeard] = useState<HearVoiceLine>(null);
  const { pick } = style;
  const provider = liveVoiceSourceName(pick.source);
  const chosen = pick.speaker ?? STANDARD;
  const row = (label: string, control: React.ReactNode, id: string) => (
    <div
      data-live-voice-style-row={id}
      style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", minWidth: 0 }}
    >
      <span id={`live-voice-style-${id}`} style={LABEL_STYLE}>
        {label}
      </span>
      {control}
    </div>
  );
  const notes = [
    ...(pick.refused?.length
      ? [
          {
            id: "refused",
            warn: true,
            text: m.settingsLiveVoiceStyleRefused({
              provider,
              model: modelName,
              settings: formatList(pick.refused.map((setting) => SETTING_WORDS[setting]())),
            }),
          },
        ]
      : []),
    ...(pick.pace === "words" && style.pace !== "standard"
      ? [
          {
            id: "pace-words",
            warn: false,
            text: m.settingsLiveVoicePaceWords({ model: modelName }),
          },
        ]
      : []),
    ...(!pick.wait
      ? [{ id: "no-wait", warn: false, text: m.settingsLiveVoiceWaitNone({ model: modelName }) }]
      : []),
  ];
  return (
    <fieldset
      data-live-voice-style=""
      // Named by the heading alone, since the legend also holds the info mark's words.
      aria-labelledby="live-voice-style-heading"
      disabled={disabled}
      style={{
        border: 0,
        margin: 0,
        padding: "4px 0 6px",
        // The picked row's 12 px ring, borders included, and the 10 px after it, so this starts under the voice's name.
        paddingInlineStart: 22,
        display: "flex",
        flexDirection: "column",
        gap: 6,
        minWidth: 0,
      }}
    >
      <legend
        style={{
          display: "flex",
          alignItems: "center",
          gap: "var(--space-2)",
          padding: 0,
          fontSize: "var(--text-xs)",
          fontWeight: 500,
          color: "var(--fg-2)",
          marginBlockEnd: 2,
        }}
      >
        <span id="live-voice-style-heading">{m.settingsLiveVoiceStyleHeading()}</span>
        <InfoMark
          words={[
            m.settingsLiveVoiceStyleNote(),
            ...(pick.sample ? [m.settingsLiveVoiceHearNote()] : []),
          ].join(" ")}
        />
      </legend>
      {pick.speakers.length > 0 &&
        row(
          m.settingsLiveVoiceStyleVoice(),
          <>
            <select
              aria-labelledby="live-voice-style-speaker"
              data-live-voice-speaker=""
              value={chosen}
              onChange={(event) =>
                void onSet({
                  speaker: {
                    source: pick.source,
                    model: pick.model,
                    speaker: event.target.value || null,
                  },
                }).catch(() => {})
              }
              style={{ ...FIRSTMATE_SELECT_STYLE, fontFamily: "var(--font-ui)" }}
            >
              {pick.standard === null && (
                <option value={STANDARD}>{m.settingsLiveVoiceSpeakerDefault({ provider })}</option>
              )}
              {firstStandard(pick.speakers, pick.standard).map((speaker) => (
                <option
                  key={speaker.id}
                  value={speaker.id === pick.standard ? STANDARD : speaker.id}
                >
                  {speakerLabel(speaker, speaker.id === pick.standard)}
                </option>
              ))}
            </select>
            {pick.sample && (
              <HearVoice
                key={`${chosen}/${style.pace}`}
                modelName={modelName}
                provider={provider}
                onHear={onHear}
                onLine={setHeard}
              />
            )}
          </>,
          "speaker",
        )}
      {pick.sample && (
        <span
          role="status"
          data-live-voice-heard=""
          style={{
            ...NOTE_STYLE,
            ...(heard ? {} : { display: "contents" }),
            ...(heard?.warn ? { color: "var(--warn)" } : {}),
          }}
        >
          {heard?.text}
        </span>
      )}
      {row(
        m.settingsLiveVoiceStylePace(),
        <GroupedPills
          name={m.settingsLiveVoiceStylePace()}
          htmlName="live-voice-pace"
          value={style.pace}
          options={LIVE_VOICE_PACES.map((pace) => ({ value: pace, label: PACE_WORDS[pace]() }))}
          onChange={(pace) => void onSet({ pace }).catch(() => {})}
          disabled={disabled}
        />,
        "pace",
      )}
      {row(
        m.settingsLiveVoiceStyleWait(),
        <GroupedPills
          name={m.settingsLiveVoiceStyleWait()}
          htmlName="live-voice-wait"
          value={style.wait}
          options={LIVE_VOICE_WAITS.map((wait) => ({ value: wait, label: WAIT_WORDS[wait]() }))}
          onChange={(wait) => void onSet({ wait }).catch(() => {})}
          disabled={disabled}
        />,
        "wait",
      )}
      {notes.map((note) => (
        <span
          key={note.id}
          data-live-voice-style-note={note.id}
          style={{ ...NOTE_STYLE, ...(note.warn ? { color: "var(--warn)" } : {}) }}
        >
          {note.text}
        </span>
      ))}
    </fieldset>
  );
}
