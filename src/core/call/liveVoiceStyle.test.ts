import {
  LIVE_VOICE_APPROVAL_VERSION,
  LIVE_VOICE_PACES,
  LIVE_VOICE_WAITS,
  type LiveVoicePace,
  type LiveVoicePick,
  type LiveVoiceWait,
} from "@shared/liveVoice";
import {
  DEFAULT_LIVE_VOICE_STYLE,
  type LiveVoiceStyleSet,
  liveVoiceKey,
  liveVoiceStyleAbilities,
  liveVoiceStyleSetSchema,
} from "@shared/liveVoiceStyle";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoreDispatch } from "../dispatcher";
import { createAppTools } from "../pi/appTools";
import { CALL_SETUP, PACE_WORDS } from "../prompts/liveVoiceCall";
import { LiveVoiceModels } from "./liveVoiceModels";
import { type OpenedWith, STYLE_VOICES, StyleStandIns } from "./liveVoiceStyleSetups";
import type { VoiceEvents } from "./voiceSession";

/**
 * INF-16688's approved plan, from the captain's ask that people "configure a
 * lot of the live voice models parameters, like how fast it talks and which
 * voice it uses": How it sounds sets a voice, a pace and a wait, and each
 * adapter puts each in its provider's own field. The captain's ruling on
 * pace: "by default don't ask anything. ask only if the user set a
 * non-default preference". Every listed voice opens against its provider's
 * stand-in, so these read what the app sends, never how a real voice sounds.
 */

/**
 * What each voice's session opened with before How it sounds existed, typed
 * from the build before it (its instructions and tools apart).
 */
const TODAY: Record<string, Record<string, unknown>> = {
  "xai/grok-voice-latest": {
    voice: "eve",
    turn_detection: { type: "server_vad" },
    audio: {
      input: {
        format: { type: "audio/pcm", rate: 16_000 },
        transcription: { model: "grok-transcribe" },
      },
      output: { format: { type: "audio/pcm", rate: 24_000 } },
    },
    resumption: { enabled: true },
  },
  "openrouter/x-ai/grok-voice": {
    voice: "eve",
    turn_detection: { type: "server_vad" },
    audio: {
      input: {
        format: { type: "audio/pcm", rate: 16_000 },
        transcription: { model: "grok-transcribe" },
      },
      output: { format: { type: "audio/pcm", rate: 24_000 } },
    },
  },
  "openai/gpt-live-1.2": {
    model: "gpt-live-1.2",
    audio: { format: { type: "audio/pcm", rate: 24_000 }, output: { voice: "marin" } },
    speech_eagerness: "low",
    delegation: { type: "client" },
  },
  "openai/gpt-realtime-2.1": {
    type: "realtime",
    output_modalities: ["audio"],
    audio: {
      input: {
        format: { type: "audio/pcm", rate: 24_000 },
        turn_detection: { type: "server_vad" },
        transcription: { model: "gpt-realtime-whisper" },
      },
      output: { format: { type: "audio/pcm", rate: 24_000 }, voice: "marin" },
    },
  },
  "gemini/gemini-3.8-live": {
    model: "models/gemini-3.8-live",
    generationConfig: { responseModalities: ["AUDIO"] },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    contextWindowCompression: { slidingWindow: {} },
    sessionResumption: {},
  },
  ...Object.fromEntries(
    ["amazon.nova-2-5-sonic", "amazon.nova-2-sonic-v1:0"].map((model) => [
      `bedrock/${model}`,
      {
        sessionStart: {
          inferenceConfiguration: { maxTokens: 1_024, topP: 0.9, temperature: 0.7 },
          turnDetectionConfiguration: { endpointingSensitivity: "MEDIUM" },
        },
        promptStart: {
          textOutputConfiguration: { mediaType: "text/plain" },
          audioOutputConfiguration: {
            mediaType: "audio/lpcm",
            sampleRateHertz: 24_000,
            sampleSizeBits: 16,
            channelCount: 1,
            voiceId: "tiffany",
            encoding: "base64",
            audioType: "SPEECH",
          },
          toolUseOutputConfiguration: { mediaType: "application/json" },
        },
      },
    ]),
  ),
};

/** The speeds the plan names for Slower and Faster, inside both xAI's 0.7–1.5 and OpenAI's 0.25–1.5. */
const SPEED = { slower: 0.85, faster: 1.2 } as const;

type Tree = Record<string, unknown>;

type Style = { pace: LiveVoicePace; wait: LiveVoiceWait; speaker: string | undefined };

/**
 * The fields a voice opens with in a style, worked out from today's by the
 * provider's own field for each setting (docs/live-voice/how-it-sounds.md).
 */
function expected(pick: LiveVoicePick, style: Style): Record<string, unknown> {
  const today = structuredClone(TODAY[liveVoiceKey(pick)]) as Tree;
  const speed = style.pace === "standard" ? undefined : SPEED[style.pace];
  const longer = style.wait === "longer";
  const set = (path: string[], value: unknown) => {
    let at = today;
    for (const step of path.slice(0, -1)) at = at[step] as Tree;
    at[path.at(-1) as string] = value;
  };
  switch (liveVoiceKey(pick)) {
    case "xai/grok-voice-latest":
      if (style.speaker) set(["voice"], style.speaker);
      if (speed) set(["audio", "output", "speed"], speed);
      if (longer) set(["turn_detection", "silence_duration_ms"], 1_000);
      return today;
    case "openrouter/x-ai/grok-voice":
      if (style.speaker) set(["voice"], style.speaker);
      if (speed) set(["audio", "output", "speed"], speed);
      if (longer) set(["turn_detection", "silence_duration_ms"], 1_000);
      return today;
    case "openai/gpt-live-1.2":
      if (style.speaker) set(["audio", "output", "voice"], style.speaker);
      return today;
    case "openai/gpt-realtime-2.1":
      if (style.speaker) set(["audio", "output", "voice"], style.speaker);
      if (speed) set(["audio", "output", "speed"], speed);
      if (longer) set(["audio", "input", "turn_detection", "silence_duration_ms"], 1_000);
      return today;
    case "gemini/gemini-3.8-live":
      if (style.speaker)
        set(["generationConfig", "speechConfig"], {
          voiceConfig: { prebuiltVoiceConfig: { voiceName: style.speaker } },
        });
      if (longer)
        set(["realtimeInputConfig"], {
          automaticActivityDetection: {
            endOfSpeechSensitivity: "END_SENSITIVITY_LOW",
            silenceDurationMs: 1_200,
          },
        });
      return today;
    default:
      if (style.speaker) set(["promptStart", "audioOutputConfiguration", "voiceId"], style.speaker);
      if (longer)
        set(["sessionStart", "turnDetectionConfiguration", "endpointingSensitivity"], "LOW");
      return today;
  }
}

/** The voices whose provider takes no speed field, whose pace goes in the instructions. */
const PACE_IN_WORDS = new Set([
  "openai/gpt-live-1.2",
  "gemini/gemini-3.8-live",
  "bedrock/amazon.nova-2-5-sonic",
  "bedrock/amazon.nova-2-sonic-v1:0",
]);

const QUIET: VoiceEvents = {
  audio: () => {},
  cut: () => {},
  heard: () => {},
  said: () => {},
  work: () => {},
  usage: () => {},
  closed: () => {},
};

let standIns: StyleStandIns;

beforeEach(async () => {
  standIns = new StyleStandIns();
  await standIns.start();
});

afterEach(() => standIns.stop());

const saveStyle = (pick: LiveVoicePick, style: Style) =>
  standIns.settings.setLiveVoiceStyle({
    ...DEFAULT_LIVE_VOICE_STYLE,
    pace: style.pace,
    wait: style.wait,
    speakers: style.speaker ? { [liveVoiceKey(pick)]: style.speaker } : {},
  });

/**
 * A bounded check of two rules from the plan, over every listed voice: at
 * Standard each voice opens with exactly today's fields, and every pace, wait
 * and speaker lands in its provider's own field or, for pace with no field,
 * in the instructions alone.
 */
describe.each(STYLE_VOICES)("how $source/$model sounds", (pick) => {
  const key = liveVoiceKey(pick);
  const { speakers, standard } = liveVoiceStyleAbilities(pick);
  const others = speakers.filter((row) => row.id !== standard).map((row) => row.id);

  it("opens at Standard with exactly today's fields and no pace words, whatever another voice keeps", async () => {
    standIns.choose(pick);
    const readings: OpenedWith[] = [await standIns.call(pick)];
    saveStyle(pick, { pace: "standard", wait: "standard", speaker: standard ?? undefined });
    readings.push(await standIns.call(pick));
    standIns.settings.setLiveVoiceStyle({
      ...DEFAULT_LIVE_VOICE_STYLE,
      speakers: { "xai/grok-voice-latest": "ara", "bedrock/amazon.nova-2-sonic-v1:0": "matthew" },
    });
    if (key !== "xai/grok-voice-latest" && key !== "bedrock/amazon.nova-2-sonic-v1:0")
      readings.push(await standIns.call(pick));
    // A speaker this build does not list reads as the standard one.
    saveStyle(pick, { pace: "standard", wait: "standard", speaker: "a-later-builds-voice" });
    readings.push(await standIns.call(pick));
    for (const reading of readings) {
      expect(reading.fields).toEqual(TODAY[key]);
      for (const words of Object.values(PACE_WORDS))
        expect(reading.instructions).not.toContain(words);
    }
    expect(new Set(readings.map((reading) => reading.instructions)).size).toBe(1);
  });

  it("sets every speaker its list offers in the provider's own field", async () => {
    standIns.choose(pick);
    for (const speaker of others) {
      saveStyle(pick, { pace: "standard", wait: "standard", speaker });
      const reading = await standIns.call(pick);
      expect(reading.fields, speaker).toEqual(
        expected(pick, { pace: "standard", wait: "standard", speaker }),
      );
    }
  });

  it.each(LIVE_VOICE_PACES.flatMap((pace) => LIVE_VOICE_WAITS.map((wait) => ({ pace, wait }))))(
    "opens at pace $pace and wait $wait with each setting where its provider takes it",
    async ({ pace, wait }) => {
      standIns.choose(pick);
      const plain = await standIns.call(pick);
      for (const speaker of [undefined, others[0], others.at(-1)]) {
        saveStyle(pick, { pace, wait, speaker });
        const reading = await standIns.call(pick);
        expect(reading.fields).toEqual(expected(pick, { pace, wait, speaker }));
        expect(reading.instructions).toBe(
          PACE_IN_WORDS.has(key) && pace !== "standard"
            ? `${plain.instructions}\n\n${PACE_WORDS[pace]}`
            : plain.instructions,
        );
        expect(reading.address).toBe(plain.address);
      }
    },
  );

  it("never changes the pick, its approvals or where a call goes when how it sounds changes", async () => {
    standIns.choose(pick);
    const saved = standIns.settings.getLiveVoice();
    const models = new LiveVoiceModels(standIns.options);
    const before = standIns.counts();
    const plain = await models.open(CALL_SETUP, QUIET);
    const address = standIns.read(pick, before).address;
    plain.session.close();
    const changes: LiveVoiceStyleSet[] = [
      ...LIVE_VOICE_PACES.map((pace) => ({ pace })),
      ...LIVE_VOICE_WAITS.map((wait) => ({ wait })),
      ...[standard, others[0] ?? null, null].map((speaker) => ({
        speaker: { source: pick.source, model: pick.model, speaker },
      })),
      // Another voice's speaker.
      { speaker: { source: "xai", model: "grok-voice-latest", speaker: "rex" } as const },
    ];
    for (const change of changes) {
      models.setStyle(change);
      expect(standIns.settings.getLiveVoice(), JSON.stringify(change)).toEqual(saved);
      const counts = standIns.counts();
      const opened = await models.open(CALL_SETUP, QUIET);
      expect(opened.model).toEqual(plain.model);
      expect(opened.accountId).toEqual(plain.accountId);
      expect(standIns.read(pick, counts).address).toBe(address);
      opened.session.close();
    }
    expect(models.view().pick).toEqual(pick);
    expect(saved.approvals).toEqual({ [pick.source]: LIVE_VOICE_APPROVAL_VERSION });
  });
});

/**
 * The plan: a setup refused with a setting away from Standard opens once more
 * at Standard, and Settings names the refused setting. The stand-in refuses
 * the way OpenAI answers a field it does not take: an error event in place
 * of the setup's acknowledgement.
 */
describe("a provider that refuses a setting", () => {
  const pick: LiveVoicePick = { source: "openai", model: "gpt-realtime-2.1" };
  const sentSpeed = (session: Record<string, unknown>) =>
    "speed" in ((session.audio as { output?: object } | undefined)?.output ?? {});
  const setups = () => standIns.voice.received.filter((sent) => sent.type === "session.update");

  beforeEach(() => {
    standIns.choose(pick);
    standIns.voice.refusesSetup = sentSpeed;
  });

  it("opens the call at Standard, names the refused setting, and asks nothing again until the person chooses", async () => {
    const models = new LiveVoiceModels(standIns.options);
    models.setStyle({ pace: "slower" });
    const opened = await models.open(CALL_SETUP, QUIET);
    opened.session.close();
    expect(setups().map((sent) => sentSpeed(sent.session as Record<string, unknown>))).toEqual([
      true,
      false,
    ]);
    expect(models.view().style?.pick?.refused).toEqual(["pace"]);
    expect(standIns.settings.getLiveVoice().pick).toEqual(pick);

    const again = await models.open(CALL_SETUP, QUIET);
    again.session.close();
    expect(setups()).toHaveLength(3);
    expect(sentSpeed(setups()[2]?.session as Record<string, unknown>)).toBe(false);

    // Choosing again tries the setting once more.
    models.setStyle({ pace: "slower" });
    expect(models.view().style?.pick?.refused).toBeUndefined();
    standIns.voice.refusesSetup = undefined;
    const tried = await models.open(CALL_SETUP, QUIET);
    tried.session.close();
    expect(setups()).toHaveLength(4);
    expect(sentSpeed(setups()[3]?.session as Record<string, unknown>)).toBe(true);
  });

  it("tries a setup refused at Standard once, and the call does not open", async () => {
    standIns.voice.refusesSetup = () => true;
    const models = new LiveVoiceModels(standIns.options);
    await expect(models.open(CALL_SETUP, QUIET)).rejects.toMatchObject({
      why: { outcome: "refused" },
    });
    expect(setups()).toHaveLength(1);
    expect(standIns.settings.getLiveVoiceStyle()).toEqual(DEFAULT_LIVE_VOICE_STYLE);
  });
});

describe("a change to how calls sound", () => {
  it("refuses a speaker the model does not list and writes nothing", () => {
    const pick: LiveVoicePick = { source: "xai", model: "grok-voice-latest" };
    standIns.choose(pick);
    const models = new LiveVoiceModels(standIns.options);
    expect(() => models.setStyle({ speaker: { ...pick, speaker: "marin" } })).toThrow(
      "marin is not one of grok-voice-latest's voices",
    );
    expect(standIns.settings.getLiveVoiceStyle()).toEqual(DEFAULT_LIVE_VOICE_STYLE);
  });

  it("keeps each model's own speaker and shares pace and wait", () => {
    const models = new LiveVoiceModels(standIns.options);
    models.setStyle({ speaker: { source: "xai", model: "grok-voice-latest", speaker: "ara" } });
    models.setStyle({
      speaker: { source: "bedrock", model: "amazon.nova-2-sonic-v1:0", speaker: "matthew" },
    });
    models.setStyle({ pace: "faster", wait: "longer" });
    models.setStyle({ speaker: { source: "xai", model: "grok-voice-latest", speaker: null } });
    expect(standIns.settings.getLiveVoiceStyle()).toEqual({
      version: 1,
      pace: "faster",
      wait: "longer",
      speakers: { "bedrock/amazon.nova-2-sonic-v1:0": "matthew" },
    });
  });

  it("reaches a call already open at its next quiet moment, whose new session opens at the new pace", async () => {
    const pick: LiveVoicePick = { source: "xai", model: "grok-voice-latest" };
    standIns.choose(pick);
    // A quiet call: nobody speaks, so the moment comes 1.2 s after the
    // change, well before the quiet stretch would close the session.
    const models = new LiveVoiceModels({
      ...standIns.options,
      speech: async () => ({ hears: async () => false }),
      quietTimes: { quietMs: 60_000, moveLookMs: 3_000, moveByMs: 1_000 },
    });
    const opened = await models.open(CALL_SETUP, QUIET);
    const before = standIns.counts();
    models.setStyle({ pace: "slower" });
    await vi.waitFor(() => standIns.read(pick, before), { timeout: 4_000 });
    expect(standIns.read(pick, before).fields).toEqual(
      expected(pick, { pace: "slower", wait: "standard", speaker: undefined }),
    );
    expect(standIns.voice.urls).toHaveLength(before.urls + 1);
    opened.session.close();
  });
});

/**
 * The plan's catalog line: a lasting "talk slower on calls from now on" is the
 * first mate's to set, as Settings would, and its current value names what
 * the picked model takes.
 */
describe("the first mate's live-voice-style line", () => {
  it("sets the pace a person asked for and reads back the picked model's speakers and settings", async () => {
    const pick: LiveVoicePick = { source: "bedrock", model: "amazon.nova-2-5-sonic" };
    standIns.choose(pick);
    const models = new LiveVoiceModels(standIns.options);
    const asked: string[] = [];
    const dispatch = (async (channel: string, args: unknown[]) => {
      asked.push(channel);
      if (channel === "inf:settings:live-voice") return models.view();
      if (channel === "inf:settings:live-voice:style")
        return models.setStyle(liveVoiceStyleSetSchema.parse(args[0]));
      throw new Error(`no ${channel} here`);
    }) as CoreDispatch;
    const tools = createAppTools({
      dispatch,
      actor: () => ({ kind: "firstmate", wake: "captain" }),
    });
    const change = tools.find((tool) => tool.name === "app_change");
    if (!change) throw new Error("Missing app_change");
    const answer = await change.run({
      action: "live-voice-style",
      value: { pace: "slower" },
      evidence: "From now on, talk a bit slower on calls.",
    });
    expect(asked).toContain("inf:settings:live-voice:style");
    expect(standIns.settings.getLiveVoiceStyle()).toMatchObject({
      pace: "slower",
      wait: "standard",
    });
    expect(standIns.settings.getLiveVoice().pick).toEqual(pick);
    const current = JSON.parse(answer.text).current;
    expect(current).toMatchObject({
      pace: "slower",
      wait: "standard",
      picked: {
        source: "bedrock",
        model: "amazon.nova-2-5-sonic",
        speaker: "tiffany",
        takes: { speed: false, wait: true },
      },
    });
    expect(current.picked.speakers).toHaveLength(16);
  });
});
