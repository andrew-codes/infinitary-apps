import { z } from "zod";
import {
  type GeminiSpeakerStyle,
  GPT_LIVE_MODEL,
  type LiveVoicePace,
  type LiveVoicePick,
  type LiveVoiceSpeaker,
  type LiveVoiceStyleSetting,
  type LiveVoiceWait,
  liveVoicePaceSchema,
  liveVoiceSourceSchema,
  liveVoiceWaitSchema,
  OPENROUTER_GROK_VOICE_MODEL,
} from "./liveVoice";

/**
 * How a call sounds (docs/live-voice/how-it-sounds.md): the voice a live
 * voice model speaks in, how fast it talks and how long it waits before it
 * answers. In code a model's own voices are its speakers, since "voice"
 * already names a live voice model here. Standard on every setting sends
 * exactly the fields each model sent before the setting existed.
 */

/** The speed field's value for each pace, on a voice whose provider takes one (1 is its own). */
export const LIVE_VOICE_SPEEDS: Record<Exclude<LiveVoicePace, "standard">, number> = {
  slower: 0.85,
  faster: 1.2,
};

const named = (
  ids: readonly string[],
  about: (id: string) => Omit<LiveVoiceSpeaker, "id" | "name"> = () => ({}),
): LiveVoiceSpeaker[] =>
  ids.map((id) => ({ id, name: id.charAt(0).toUpperCase() + id.slice(1), ...about(id) }));

/** xAI's built-in voices (docs.grok.com, "Voice"), every one listed in English. */
// i18n-exempt: providers' own voice names
export const GROK_SPEAKERS = named(
  [
    "eve",
    "ara",
    "leo",
    "rex",
    "sal",
    "carina",
    "zagan",
    "helix",
    "orion",
    "luna",
    "iris",
    "altair",
    "zenith",
    "perseus",
    "helios",
    "lux",
    "kepler",
    "rigel",
    "cosmo",
    "celeste",
    "ursa",
    "sirius",
    "lumen",
    "castor",
    "naksh",
    "atlas",
  ],
  () => ({ languages: ["en"] }),
);

/** GPT-Realtime's voices (OpenAI's realtime reference); OpenAI names no language for them. */
// i18n-exempt: providers' own voice names
export const REALTIME_SPEAKERS = named([
  "marin",
  "cedar",
  "alloy",
  "ash",
  "ballad",
  "coral",
  "echo",
  "sage",
  "shimmer",
  "verse",
]);

/**
 * GPT-Live's voices (OpenAI's live conversations guide, "Voice options"),
 * by language and the region of its accent; marin, its default, is the one
 * the guide leaves out of its table.
 */
const GPT_LIVE_LANGUAGES: readonly [
  language: string,
  region: string | null,
  ids: readonly string[],
][] = [
  ["en", "US", ["marin", "gleam", "meridian", "delta", "cinder"]],
  ["en", "AU", ["pearl", "quartz", "ripple"]],
  ["en", "GB", ["halo", "vesper"]],
  ["en", "IN", ["aabha"]],
  ["en", "IE", ["willow", "stone"]],
  ["en", "PH", ["beacon"]],
  ["ar", "EG", ["yomna", "nader"]],
  ["pt", "BR", ["bossa", "tempo"]],
  ["es", "AR", ["calandria", "compas", "hornero"]],
  ["es", "MX", ["luciernaga", "destello"]],
  ["es", "ES", ["senda", "lino"]],
  ["de", null, ["nuri", "juni", "flitz"]],
  ["fr", null, ["brise", "sillage"]],
  ["hi", null, ["nira"]],
  ["ja", null, ["harema", "shida"]],
  ["ko", null, ["noeul", "sandeul"]],
  ["zh", null, ["bailin", "tanyang"]],
  ["tr", null, ["yaz", "orkun"]],
];
/** The guide writes these two with accents its voice ids leave out. */
// i18n-exempt: providers' own voice names
const GPT_LIVE_NAMES: Record<string, string> = { compas: "Compás", luciernaga: "Luciérnaga" };
export const GPT_LIVE_SPEAKERS: LiveVoiceSpeaker[] = GPT_LIVE_LANGUAGES.flatMap(
  ([language, region, ids]) =>
    named(ids, () => ({ languages: [region ? `${language}-${region}` : language] })).map(
      (speaker) => ({
        ...speaker,
        name: GPT_LIVE_NAMES[speaker.id] ?? speaker.name,
      }),
    ),
);

/** Gemini's 30 named voices (Google's speech generation guide), each with Google's style word. */
const GEMINI_VOICES: readonly [string, GeminiSpeakerStyle][] = [
  ["zephyr", "bright"],
  ["puck", "upbeat"],
  ["charon", "informative"],
  ["kore", "firm"],
  ["fenrir", "excitable"],
  ["leda", "youthful"],
  ["orus", "firm"],
  ["aoede", "breezy"],
  ["callirrhoe", "easy-going"],
  ["autonoe", "bright"],
  ["enceladus", "breathy"],
  ["iapetus", "clear"],
  ["umbriel", "easy-going"],
  ["algieba", "smooth"],
  ["despina", "smooth"],
  ["erinome", "clear"],
  ["algenib", "gravelly"],
  ["rasalgethi", "informative"],
  ["laomedeia", "upbeat"],
  ["achernar", "soft"],
  ["alnilam", "firm"],
  ["schedar", "even"],
  ["gacrux", "mature"],
  ["pulcherrima", "forward"],
  ["achird", "friendly"],
  ["zubenelgenubi", "casual"],
  ["vindemiatrix", "gentle"],
  ["sadachbia", "lively"],
  ["sadaltager", "knowledgeable"],
  ["sulafat", "warm"],
];
// Google names each voice capitalized and matches the name it is sent as.
export const GEMINI_SPEAKERS: LiveVoiceSpeaker[] = GEMINI_VOICES.map(([id, style]) => ({
  id: id.charAt(0).toUpperCase() + id.slice(1),
  name: id.charAt(0).toUpperCase() + id.slice(1),
  style,
}));

/** Nova Sonic's voices (Amazon's Nova 2 language support); tiffany and matthew speak every language it does. */
const NOVA_VOICES: readonly [string, readonly string[]][] = [
  ["tiffany", []],
  ["matthew", []],
  ["amy", ["en-GB"]],
  ["olivia", ["en-AU"]],
  ["kiara", ["en-IN", "hi-IN"]],
  ["arjun", ["en-IN", "hi-IN"]],
  ["ambre", ["fr-FR"]],
  ["florian", ["fr-FR"]],
  ["beatrice", ["it-IT"]],
  ["lorenzo", ["it-IT"]],
  ["tina", ["de-DE"]],
  ["lennart", ["de-DE"]],
  ["lupe", ["es-US"]],
  ["carlos", ["es-US"]],
  ["carolina", ["pt-BR"]],
  ["leo", ["pt-BR"]],
];
export const NOVA_SPEAKERS: LiveVoiceSpeaker[] = NOVA_VOICES.flatMap(([id, languages]) =>
  named([id], () => (languages.length ? { languages: [...languages] } : {})),
);

/**
 * What one model takes: its speakers and the one it spoke in before the
 * setting existed (null where the provider chose, as Google's does), whether
 * its pace goes in a speed field or is asked for in its instructions, and
 * whether it takes a longer wait.
 */
export type LiveVoiceStyleAbilities = {
  speakers: readonly LiveVoiceSpeaker[];
  standard: string | null;
  pace: "field" | "words";
  wait: boolean;
};

/**
 * The one owner of which setting each voice takes (docs/live-voice.md, "How
 * it sounds"). OpenRouter documents no speed field for Grok, but it passes
 * Grok Voice's `audio.output.speed` on: its `session.updated` echoes the
 * speed it was sent. Neither xAI nor OpenRouter documents turn-taking tuning
 * for Grok, but both honor GPT-Realtime's `silence_duration_ms`: their
 * `session.updated` echoes 1,000 and the call replay's answers come later at
 * Longer. GPT-Live already waits at its lowest eagerness.
 */
export function liveVoiceStyleAbilities(pick: LiveVoicePick): LiveVoiceStyleAbilities {
  switch (pick.source) {
    case "xai":
      return { speakers: GROK_SPEAKERS, standard: "eve", pace: "field", wait: true };
    case "openrouter":
      return pick.model === OPENROUTER_GROK_VOICE_MODEL
        ? { speakers: GROK_SPEAKERS, standard: "eve", pace: "field", wait: true }
        : { speakers: [], standard: null, pace: "words", wait: false };
    case "openai":
      return pick.model === GPT_LIVE_MODEL
        ? { speakers: GPT_LIVE_SPEAKERS, standard: "marin", pace: "words", wait: false }
        : { speakers: REALTIME_SPEAKERS, standard: "marin", pace: "field", wait: true };
    case "gemini":
      return { speakers: GEMINI_SPEAKERS, standard: null, pace: "words", wait: true };
    case "bedrock":
      return { speakers: NOVA_SPEAKERS, standard: "tiffany", pace: "words", wait: true };
  }
}

const voiceKeySchema = z
  .string()
  .min(3)
  .max(200)
  .regex(/^[a-z]+\/.+$/);

/**
 * The saved row (`live-voice-style`), apart from `live-voice`, whose strict
 * schema in older builds would read an extra key as no pick. `speakers` holds
 * each model's chosen speaker by `source/model`, absent for its standard one;
 * `refused` holds the style each model's provider refused, which its calls
 * open without until the person changes it. Loose, so a later build's own
 * keys survive this build's writes.
 */
export const liveVoiceStyleSettingsSchema = z.looseObject({
  version: z.literal(1),
  pace: liveVoicePaceSchema,
  wait: liveVoiceWaitSchema,
  speakers: z.record(voiceKeySchema, z.string().min(1).max(80)),
  refused: z
    .record(
      voiceKeySchema,
      z.looseObject({
        speaker: z.string().min(1).max(80).optional(),
        pace: liveVoicePaceSchema,
        wait: liveVoiceWaitSchema,
      }),
    )
    .optional(),
});
export type LiveVoiceStyleSettings = z.infer<typeof liveVoiceStyleSettingsSchema>;

export const DEFAULT_LIVE_VOICE_STYLE: LiveVoiceStyleSettings = {
  version: 1,
  pace: "standard",
  wait: "standard",
  speakers: {},
};

export const liveVoiceKey = (pick: LiveVoicePick) => `${pick.source}/${pick.model}`;

/**
 * What one model's session opens with, as far as it takes each setting: a
 * speaker other than its standard one, the pace, and the wait only where it
 * takes one. Every field at Standard is the session it opened before.
 */
export type LiveVoiceSessionStyle = {
  speaker?: string;
  pace: LiveVoicePace;
  wait: LiveVoiceWait;
};

/** The saved style as one model takes it. A speaker no longer on its list is its standard one. */
export function liveVoiceSessionStyle(
  saved: LiveVoiceStyleSettings,
  pick: LiveVoicePick,
  abilities = liveVoiceStyleAbilities(pick),
): LiveVoiceSessionStyle {
  const chosen = saved.speakers[liveVoiceKey(pick)];
  const speaker =
    chosen !== undefined &&
    chosen !== abilities.standard &&
    abilities.speakers.some((row) => row.id === chosen)
      ? chosen
      : undefined;
  return {
    ...(speaker ? { speaker } : {}),
    pace: saved.pace,
    wait: abilities.wait ? saved.wait : "standard",
  };
}

export const STANDARD_SESSION_STYLE: LiveVoiceSessionStyle = { pace: "standard", wait: "standard" };

/** The settings a session style sets away from Standard, in the order Settings names them. */
export function nonStandard(style: LiveVoiceSessionStyle): LiveVoiceStyleSetting[] {
  return [
    ...(style.speaker !== undefined ? (["speaker"] as const) : []),
    ...(style.pace !== "standard" ? (["pace"] as const) : []),
    ...(style.wait !== "standard" ? (["wait"] as const) : []),
  ];
}

export function sameSessionStyle(a: LiveVoiceSessionStyle, b: LiveVoiceSessionStyle): boolean {
  return a.speaker === b.speaker && a.pace === b.pace && a.wait === b.wait;
}

/**
 * A change to how it sounds, from Settings or the first mate: the pace, the
 * wait, or one model's speaker (null for its standard one). It never changes
 * the pick, its approvals or which provider a call reaches.
 */
export const liveVoiceStyleSetSchema = z
  .strictObject({
    pace: liveVoicePaceSchema.optional(),
    wait: liveVoiceWaitSchema.optional(),
    speaker: z
      .strictObject({
        source: liveVoiceSourceSchema,
        model: z.string().min(1).max(160),
        speaker: z.string().min(1).max(80).nullable(),
      })
      .optional(),
  })
  .refine(
    (sent) => sent.pace !== undefined || sent.wait !== undefined || sent.speaker !== undefined,
    // i18n-exempt: a schema refusal the first mate reads
    "name a pace, a wait or a speaker",
  );
export type LiveVoiceStyleSet = z.infer<typeof liveVoiceStyleSetSchema>;
