import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LIVE_VOICE_PACES, type LiveVoicePick } from "@shared/liveVoice";
import {
  LIVE_VOICE_SAMPLE_BYTES,
  type LiveVoiceSample,
  liveVoiceSampleSchema,
} from "@shared/liveVoiceSample";
import { liveVoiceKey, liveVoiceStyleAbilities } from "@shared/liveVoiceStyle";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { SAMPLE_LINE, SAMPLE_WORDS } from "../prompts/liveVoiceCall";
import { LiveVoiceModels } from "./liveVoiceModels";
import { STYLE_VOICES, StyleStandIns } from "./liveVoiceStyleSetups";
import { SAMPLE_LEAST_BYTES, type SampleTimes, sampleName, VoiceSamples } from "./voiceSamples";

/**
 * Hear it, from INF-16688's approved plan and the captain's note on it: "make
 * sure to cache it so we don't repeatedly cost the user". A press reads the
 * app's own line in one short session and keeps it for that provider, model,
 * voice and pace, so later presses open none; one sample is read at a time;
 * a source not yet approved opens nothing. Every voice reads against its
 * provider's stand-in, so these prove what the app opens, sends and keeps,
 * never how a real voice sounds.
 */

const GROK = STYLE_VOICES[0] as LiveVoicePick;

type Used = { taskId: string; provider: string; input?: number; output?: number };

let on: StyleStandIns;
let dir: string;
let used: Used[];

beforeEach(async () => {
  on = new StyleStandIns();
  await on.start();
  dir = join(scratchDir("infinitary-voice-samples-"), "voice-samples");
  used = [];
});
afterEach(() => on.stop());

/** A first mate's computer as it starts: nothing in memory, the kept samples on its disk. */
async function started(
  times: Partial<SampleTimes> = {},
): Promise<{ samples: VoiceSamples; models: LiveVoiceModels }> {
  const models = new LiveVoiceModels(on.options);
  await models.refresh();
  const samples = new VoiceSamples({
    voices: models,
    dir,
    recordUsage: ({ taskId, model, usage }) =>
      used.push({
        taskId,
        provider: model.provider,
        ...(usage.input !== undefined ? { input: usage.input } : {}),
        ...(usage.output !== undefined ? { output: usage.output } : {}),
      }),
    times: { silentMs: 4_000, quietMs: 60, unsureMs: 120, tokensMs: 60, limitMs: 4_000, ...times },
  });
  return { samples, models };
}

/** How many sessions every provider was asked for so far. */
const sessions = () => on.voice.urls.length + on.gemini.sessions.length + on.nova.streams.length;

const seconds = (sample: LiveVoiceSample) =>
  sample.outcome === "heard" ? Buffer.from(sample.audio, "base64").length / 48_000 : sample;

describe("a first press and the ones after it", () => {
  it.each(STYLE_VOICES.map((pick) => [liveVoiceKey(pick), pick] as const))(
    "reads the line on %s once, and a second press spends nothing, even after a restart",
    async (_name, pick) => {
      on.choose(pick);
      const { samples } = await started();
      const first = await samples.hear(pick);
      expect(seconds(first)).toBe(4);
      expect(liveVoiceSampleSchema.parse(first)).toEqual(first);
      expect(sessions()).toBe(1);

      expect(await samples.hear(pick)).toEqual(first);
      const again = await started();
      expect(await again.samples.hear(pick)).toEqual(first);
      expect(sessions()).toBe(1);
    },
  );

  it("asks for the app's own line, in the chosen voice and pace, and offers no tool", async () => {
    on.choose(GROK);
    const { samples, models } = await started();
    models.setStyle({ pace: "slower", speaker: { ...GROK, speaker: "ara" } });
    await samples.hear(GROK);
    const setup = on.voice.received.find((sent) => sent.type === "session.update")?.session;
    expect(setup).toMatchObject({ voice: "ara", tools: [], audio: { output: { speed: 0.85 } } });
    const words = on.voice.received
      .filter((sent) => sent.type === "conversation.item.create")
      .map((sent) => (sent.item as { content: { text: string }[] }).content[0]?.text);
    expect(words).toEqual([SAMPLE_WORDS]);
    expect(SAMPLE_WORDS).toContain(SAMPLE_LINE);
  });

  it("keeps a sample in a folder and file only this person's account reads", async () => {
    on.choose(GROK);
    const { samples } = await started();
    await samples.hear(GROK);
    const [file] = readdirSync(dir);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(statSync(join(dir, String(file))).mode & 0o777).toBe(0o600);
  });

  it("still pays once when the sample cannot be written to disk", async () => {
    on.choose(GROK);
    writeFileSync(dir, "a file where the folder goes");
    const { samples } = await started();
    const first = await samples.hear(GROK);
    expect(seconds(first)).toBe(4);
    expect(await samples.hear(GROK)).toEqual(first);
    expect(sessions()).toBe(1);
  });

  it("sends a window six seconds of a voice that talks on, and keeps that", async () => {
    on.choose(GROK);
    on.voice.sampleMs = 9_000;
    const { samples } = await started();
    const first = await samples.hear(GROK);
    expect(seconds(first)).toBe(6);
    expect(await samples.hear(GROK)).toEqual(first);
    expect(sessions()).toBe(1);
  });
});

/**
 * Bounded check, every case run: for every listed voice, at every speaker its
 * list offers and every pace, a kept sample is that combination's alone. The
 * rule is the captain's "cache it" beside the goal's key of provider, model,
 * voice and pace: one sample per combination, and no combination hears
 * another's. The sessions are stood in at `openSample`, since what each sends
 * is checked above and in `liveVoiceStyle.test.ts`.
 */
it("keeps one sample for every voice, speaker and pace, and never plays one for another", {
  // Every case writes a synced file, which the default limit for one case does not allow for on a busy disk.
  timeout: 30_000,
}, async () => {
  // Held here, so a run past its limit cannot save picks into the next test's stand-ins.
  const standIns = on;
  const models = new LiveVoiceModels(standIns.options);
  await models.refresh();
  let opened = 0;
  const samples = new VoiceSamples({
    voices: {
      sampleStyle: (pick) => models.sampleStyle(pick),
      refresh: () => models.refresh(),
      openSample: async (pick, style, _setup, events) => {
        opened += 1;
        // Each session's speech is its own number, so a sample says which session read it.
        const speech = Buffer.alloc(SAMPLE_LEAST_BYTES);
        for (let at = 0; at < speech.length; at += 4) speech.writeInt32LE(opened, at);
        setImmediate(() => {
          events.audio(speech);
          events.said(SAMPLE_LINE);
          events.provider?.({ type: "response.done", status: "completed" });
        });
        return {
          model: { provider: pick.source, id: pick.model },
          style,
          session: {
            sendAudio: () => {},
            setCard: () => {},
            sendResult: () => {},
            tellEarlier: () => {},
            close: () => {},
          },
        };
      },
    },
    dir,
    recordUsage: () => {},
    times: { quietMs: 0, tokensMs: 0, turnMs: 0 },
  });
  const cases = STYLE_VOICES.flatMap((pick) => {
    const { speakers, standard } = liveVoiceStyleAbilities(pick);
    const ids = new Set([null, ...speakers.map(({ id }) => (id === standard ? null : id))]);
    return [...ids].flatMap((speaker) => LIVE_VOICE_PACES.map((pace) => ({ pick, speaker, pace })));
  });
  // Counted from the providers' lists in src/shared/liveVoiceStyle.ts: two Groks of 26
  // speakers, GPT-Live's 39, GPT-Realtime's 10, Gemini's 30 and its default, two Novas of 16.
  expect(cases).toHaveLength((26 * 2 + 39 + 10 + 31 + 16 * 2) * 3);
  const choose = ({ pick, speaker, pace }: (typeof cases)[number]) => {
    standIns.choose(pick);
    models.setStyle({ pace, speaker: { ...pick, speaker } });
  };
  const read = async (pick: LiveVoicePick) => {
    const sample = await samples.hear(pick);
    if (sample.outcome !== "heard") throw new Error(JSON.stringify(sample));
    return Buffer.from(sample.audio, "base64").readInt32LE(0);
  };
  for (const [index, one] of cases.entries()) {
    choose(one);
    const heard = read(one.pick);
    // Another voice and pace chosen as soon as the press is made, before its session opens.
    choose(cases[(index + 1) % cases.length] as (typeof cases)[number]);
    expect(await heard).toBe(index + 1);
  }
  for (const [index, one] of cases.entries()) {
    choose(one);
    expect(await read(one.pick)).toBe(index + 1);
  }
  expect(opened).toBe(cases.length);
  expect(readdirSync(dir)).toHaveLength(cases.length);
});

it("keeps a model two providers offer once for each, though no listed voice shares its name today", () => {
  const style = { pace: "standard", wait: "standard" } as const;
  expect(sampleName({ source: "openrouter", model: GROK.model }, style)).not.toBe(
    sampleName({ source: "xai", model: GROK.model }, style),
  );
});

it("reads the voice and pace that were chosen at the press, though others are chosen before its session opens", async () => {
  on.choose(GROK);
  const { samples, models } = await started();
  models.setStyle({ pace: "slower", speaker: { ...GROK, speaker: "rex" } });
  const pressed = samples.hear(GROK);
  models.setStyle({ pace: "faster", speaker: { ...GROK, speaker: "ara" } });
  const first = await pressed;
  expect(seconds(first)).toBe(4);
  const read = () =>
    on.voice.received.filter((sent) => sent.type === "session.update").map((sent) => sent.session);
  expect(read()).toHaveLength(1);
  expect(read()[0]).toMatchObject({ voice: "rex", audio: { output: { speed: 0.85 } } });

  // Kept as what it is, so the voice chosen since is read for itself.
  await samples.hear(GROK);
  expect(read()).toHaveLength(2);
  expect(read()[1]).toMatchObject({ voice: "ara", audio: { output: { speed: 1.2 } } });
  models.setStyle({ pace: "slower", speaker: { ...GROK, speaker: "rex" } });
  expect(await samples.hear(GROK)).toEqual(first);
  expect(read()).toHaveLength(2);
});

describe("one sample at a time", () => {
  it("joins a second press for the sample being read, and turns away one for another voice", async () => {
    on.choose(GROK);
    on.voice.sampleWaitMs = 200;
    const { samples, models } = await started();
    const first = samples.hear(GROK);
    const joined = samples.hear(GROK);
    models.setStyle({ speaker: { ...GROK, speaker: "ara" } });
    expect(await samples.hear(GROK)).toEqual({ outcome: "busy" });
    expect(await joined).toEqual(await first);
    expect(sessions()).toBe(1);
    expect(seconds(await samples.hear(GROK))).toBe(4);
    expect(sessions()).toBe(2);
  });

  it("plays a kept sample while another is being read, and opens nothing for it", async () => {
    on.choose(GROK);
    const { samples, models } = await started();
    const kept = await samples.hear(GROK);
    on.voice.sampleWaitMs = 200;
    models.setStyle({ pace: "slower" });
    const reading = samples.hear(GROK);
    models.setStyle({ pace: "standard" });
    expect(await samples.hear(GROK)).toEqual(kept);
    expect(seconds(await reading)).toBe(4);
    expect(sessions()).toBe(2);
  });

  it("closes a sample's session before the next one opens", async () => {
    on.choose(GROK);
    // Long enough that a session opened without waiting always comes before the close.
    const { samples, models } = await started({ tokensMs: 1_000 });
    const order: string[] = [];
    const open = models.openSample.bind(models);
    models.openSample = async (...args) => {
      order.push("opens");
      const opened = await open(...args);
      const close = () => {
        order.push("closes");
        opened.session.close();
      };
      return { ...opened, session: { ...opened.session, close } };
    };
    await samples.hear(GROK);
    models.setStyle({ pace: "faster" });
    await samples.hear(GROK);
    expect(order.slice(0, 3)).toEqual(["opens", "closes", "opens"]);
  });
});

describe("a source not yet approved", () => {
  it.each(STYLE_VOICES.map((pick) => [liveVoiceKey(pick), pick] as const))(
    "opens no session on %s and asks for its approval screen",
    async (_name, pick) => {
      on.settings.setLiveVoice({ version: 1, pick, approvals: {} });
      const { samples } = await started();
      expect(await samples.hear(pick)).toEqual({ outcome: "approve" });
      expect(sessions()).toBe(0);
    },
  );
});

it.each([
  ["xai/grok-voice-latest", "xai", 40, 12],
  ["openai/gpt-realtime-2.1", "openai", 40, 12],
  ["gemini/gemini-3.8-live", "google", 40, 12],
  ["bedrock/amazon.nova-2-5-sonic", "amazon-bedrock", 50, 9],
])("books %s's tokens as live-voice-sample, once", async (name, provider, input, output) => {
  const pick = STYLE_VOICES.find((voice) => liveVoiceKey(voice) === name) as LiveVoicePick;
  on.choose(pick);
  const { samples } = await started();
  await samples.hear(pick);
  await samples.hear(pick);
  await expect.poll(() => used).toEqual([{ taskId: "live-voice-sample", provider, input, output }]);
});

describe("a voice that does not read the line", () => {
  it("asks once more after silence, as GPT-Live passes some openings over", async () => {
    const live = STYLE_VOICES.find(({ model }) => model.startsWith("gpt-live")) as LiveVoicePick;
    on.choose(live);
    on.voice.silentSamples = 1;
    const { samples } = await started({ silentMs: 150 });
    expect(seconds(await samples.hear(live))).toBe(4);
    expect(sessions()).toBe(2);
  });

  it.each([
    [
      "a stump of a session cut off in its first words",
      () => {
        on.voice.sampleMs = 500;
      },
    ],
    [
      "a session that ended partway",
      () => {
        on.voice.hangsUpOnSamples = true;
      },
    ],
  ])("keeps nothing of %s", async (_name, breaks) => {
    on.choose(GROK);
    breaks();
    const { samples } = await started();
    expect(await samples.hear(GROK)).toEqual({ outcome: "unreachable", reason: "network" });
    on.voice.sampleMs = 4_000;
    on.voice.hangsUpOnSamples = false;
    expect(seconds(await samples.hear(GROK))).toBe(4);
    expect(sessions()).toBe(2);
  });

  it.each(["incomplete", "failed", "cancelled"])(
    "keeps nothing of a reply that ends %s after two seconds of speech",
    async (status) => {
      on.choose(GROK);
      on.voice.sampleMs = 2_000;
      on.voice.samplesEndAs = status;
      const { samples } = await started();
      expect(await samples.hear(GROK)).toEqual({ outcome: "unreachable", reason: "network" });
      on.voice.sampleMs = 4_000;
      on.voice.samplesEndAs = "completed";
      expect(seconds(await samples.hear(GROK))).toBe(4);
      expect(sessions()).toBe(2);
    },
  );

  it("keeps nothing of a Gemini reply broken off after two seconds of speech", async () => {
    const gemini = STYLE_VOICES.find(({ source }) => source === "gemini") as LiveVoicePick;
    on.choose(gemini);
    on.gemini.cutsSamplesAtMs = 2_000;
    const { samples } = await started();
    expect(await samples.hear(gemini)).toEqual({ outcome: "unreachable", reason: "network" });
    on.gemini.cutsSamplesAtMs = undefined;
    expect(seconds(await samples.hear(gemini))).toBe(4);
    expect(sessions()).toBe(2);
  });

  it.each([
    [401, "sign-in"],
    [429, "limited"],
  ])("says why when the provider answers %i", async (status, reason) => {
    on.choose(GROK);
    on.voice.refuseWith = status;
    const { samples } = await started();
    expect(await samples.hear(GROK)).toEqual({ outcome: "unreachable", reason });
  });

  it("reads again over a kept file that is no whole sample", async () => {
    on.choose(GROK);
    const { samples } = await started();
    const first = await samples.hear(GROK);
    const [file] = readdirSync(dir);
    for (const broken of [Buffer.alloc(0), Buffer.alloc(LIVE_VOICE_SAMPLE_BYTES + 2)]) {
      writeFileSync(join(dir, String(file)), broken);
      expect(await samples.hear(GROK)).toEqual(first);
    }
    rmSync(dir, { recursive: true });
    mkdirSync(dir);
    expect(await samples.hear(GROK)).toEqual(first);
    expect(sessions()).toBe(4);
  });
});

/** The 20 seconds a press may last (docs/live-voice/hear-it.md), shortened here. */
describe("a press that runs out of time", () => {
  /** Counts sessions as they are asked for, which a provider hears of only later. */
  const asked = (models: LiveVoiceModels) => {
    const open = models.openSample.bind(models);
    const picks: LiveVoicePick[] = [];
    models.openSample = (...args) => {
      picks.push(args[0]);
      return open(...args);
    };
    return picks;
  };

  it("answers while a slow session is still opening, then closes it with no words sent", async () => {
    on.choose(GROK);
    on.voice.acceptWaitMs = 1_500;
    const { samples } = await started({ limitMs: 500 });
    expect(await samples.hear(GROK)).toEqual({ outcome: "unreachable", reason: "timeout" });
    expect(sessions()).toBe(0);
    await expect.poll(() => on.voice.closes, { timeout: 3_000 }).toBe(1);
    expect(sessions()).toBe(1);
    expect(on.voice.received.map(({ type }) => type)).not.toContain("conversation.item.create");
  });

  it("opens no second session after a silence that took all of it", async () => {
    on.choose(GROK);
    on.voice.silentSamples = 1;
    const { samples, models } = await started({ limitMs: 1_000 });
    const opened = asked(models);
    expect(await samples.hear(GROK)).toEqual({ outcome: "unreachable", reason: "timeout" });
    expect(opened).toEqual([GROK]);
  });

  it("counts the wait for the last session to close", async () => {
    on.choose(GROK);
    const { samples, models } = await started({ limitMs: 1_500, tokensMs: 3_000 });
    const opened = asked(models);
    expect(seconds(await samples.hear(GROK))).toBe(4);
    models.setStyle({ pace: "faster" });
    expect(await samples.hear(GROK)).toEqual({ outcome: "unreachable", reason: "timeout" });
    expect(opened).toEqual([GROK]);
  });
});

it("keeps a refused style's sample as Standard's, which that voice's calls open at", async () => {
  on.choose(GROK);
  on.voice.refusesSetup = (session) =>
    "speed" in ((session.audio as { output?: object } | undefined)?.output ?? {});
  const { samples, models } = await started();
  models.setStyle({ pace: "faster" });
  const first = await samples.hear(GROK);
  expect(seconds(first)).toBe(4);
  expect(models.view().style?.pick?.refused).toEqual(["pace"]);
  const opened = sessions();
  expect(await samples.hear(GROK)).toEqual(first);
  models.setStyle({ pace: "standard" });
  expect(await samples.hear(GROK)).toEqual(first);
  expect(sessions()).toBe(opened);
});
