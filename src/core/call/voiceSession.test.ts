import { expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { CALL_SETUP, FINISHES_LAST, WORK_TOOL } from "../prompts/liveVoiceCall";
import { GeminiVoiceStandIn } from "./geminiVoiceStandIn";
import {
  OPENAI_REALTIME,
  openGeminiVoice,
  openRealtimeVoice,
  upsampler,
  type VoiceEvents,
} from "./voiceSession";
import { VoiceStandIn } from "./voiceStandIn";

/**
 * INF-13679: OpenAI's voices take speech at 24 kHz and the window sends it
 * at 16, in pieces of any size.
 * The rule: the voice hears the same speech however it was cut into pieces.
 * Every way to cut twelve samples runs on the real code.
 */
it("turns 16 kHz speech into the same 24 kHz speech however it is cut", () => {
  const samples = [0, 300, -600, 900, 30_000, -30_000, 12, 7, -3, 0, 4_500, 4_800];
  const bytes = (values: readonly number[]) => {
    const pcm = Buffer.alloc(values.length * 2);
    for (const [i, value] of values.entries()) pcm.writeInt16LE(value, i * 2);
    return pcm;
  };
  // Three new samples for every two old ones, each on the line between its neighbors.
  const expected = [
    0, 200, 0, -600, 400, 10_600, 30_000, -10_000, -19_996, 12, 9, 4, -3, -1, 1_500, 4_500, 4_700,
  ];
  for (let cuts = 0; cuts < 2 ** (samples.length - 1); cuts++) {
    const faster = upsampler();
    const heard: Buffer[] = [];
    let piece: number[] = [];
    for (const [i, value] of samples.entries()) {
      piece.push(value);
      if ((cuts >> i) & 1 || i === samples.length - 1) {
        heard.push(faster(bytes(piece)));
        piece = [];
      }
    }
    const made = Buffer.concat(heard);
    expect([...new Int16Array(made.buffer, made.byteOffset, made.length / 2)]).toEqual(expected);
  }
});

/**
 * INF-14723: Google ends a Gemini Live audio session at 15 minutes unless it
 * was opened with context window compression, so a call stopped there. The
 * stand-in keeps that limit, shortened to a third of a second.
 */
it("keeps a Gemini call going past the length Google ends an uncompressed audio session at", async () => {
  const standIn = new GeminiVoiceStandIn();
  standIn.sessionMs = 300;
  const url = await standIn.start();
  const closed: string[] = [];
  const quiet = () => {};
  const events: VoiceEvents = {
    audio: quiet,
    cut: quiet,
    heard: quiet,
    said: quiet,
    work: quiet,
    usage: quiet,
    closed: (how) => closed.push(how),
  };
  const session = await openGeminiVoice({
    url,
    model: "gemini-live-1",
    token: "one-session-token",
    setup: CALL_SETUP,
    events,
  });
  try {
    // A tenth of a second of a steady tone each tenth of a second, as the window sends speech, for three times the limit.
    const speech = Buffer.alloc(3_200);
    for (let i = 0; i < speech.length; i += 2) speech.writeInt16LE(900, i);
    for (let piece = 0; piece < 9; piece += 1) {
      session.sendAudio(speech);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(closed).toEqual([]);
    expect(standIn.sessions).toHaveLength(1);
    expect(standIn.sessions[0]?.closed).toBeUndefined();
    expect(standIn.sessions[0]?.heard).toBe(9);
  } finally {
    session.close();
    await standIn.stop();
  }
});

// INF-15560: the captain chose a typed flag on the work tool saying a request finishes the last one.
it("declares a Gemini voice's flag that a request finishes the last one, and passes it on with the request", async () => {
  const standIn = new GeminiVoiceStandIn();
  const url = await standIn.start();
  const work: Parameters<VoiceEvents["work"]>[0][] = [];
  const quiet = () => {};
  const session = await openGeminiVoice({
    url,
    model: "gemini-live-1",
    token: "one-session-token",
    setup: CALL_SETUP,
    events: {
      audio: quiet,
      cut: quiet,
      heard: quiet,
      said: quiet,
      work: (asked) => work.push(asked),
      usage: quiet,
      closed: quiet,
    },
  });
  try {
    const setup = standIn.sessions[0]?.setup as {
      tools: { functionDeclarations: { parameters: Record<string, unknown> }[] }[];
    };
    expect(setup.tools[0]?.functionDeclarations[0]?.parameters).toMatchObject({
      properties: {
        finishes_last: {
          type: "BOOLEAN",
          description: WORK_TOOL.parameters[FINISHES_LAST]?.description,
        },
      },
      required: ["request"],
    });

    const first = standIn.askForWork("Show me the next.");
    const whole = standIn.askForWork("Show me the next important card.", true);
    await vi.waitFor(() => expect(work).toHaveLength(2));
    expect(work).toEqual([
      { id: first, request: "Show me the next." },
      { id: whole, request: "Show me the next important card.", finishesLast: true },
    ]);
  } finally {
    session.close();
    await standIn.stop();
  }
});

// INF-16688's approved plan: a lasting "talk slower on calls" must reach work, which Gemini needs its own words for.
it("gives a Gemini voice its own description of the work tool, and GPT-Realtime the shared one", async () => {
  const gemini = new GeminiVoiceStandIn();
  const realtime = new VoiceStandIn();
  const quiet = () => {};
  const events: VoiceEvents = {
    audio: quiet,
    cut: quiet,
    heard: quiet,
    said: quiet,
    work: quiet,
    usage: quiet,
    closed: quiet,
  };
  const setup = CALL_SETUP;
  const sessions = [
    await openGeminiVoice({
      url: await gemini.start(),
      model: "gemini-3.8-live",
      token: "one-session-token",
      setup,
      events,
    }),
    await openRealtimeVoice({
      socket: new WebSocket(await realtime.start()),
      dialect: OPENAI_REALTIME,
      setup,
      events,
    }),
  ];
  try {
    const opened = gemini.sessions[0]?.setup as {
      tools: { functionDeclarations: { description: string }[] }[];
    };
    expect(opened.tools[0]?.functionDeclarations[0]?.description).toBe(WORK_TOOL.geminiDescription);
    const update = realtime.received.find((message) => message.type === "session.update");
    expect(update?.session).toMatchObject({ tools: [{ description: WORK_TOOL.description }] });
  } finally {
    for (const session of sessions) session.close();
    await gemini.stop();
    await realtime.stop();
  }
});

// The project's call replay, Grok Voice call 7: each response's words start with no space,
// so core spaces only a new response's first words (ReplyClock).
it("marks the first words of each new response, on GPT-Realtime and Grok and on Gemini", async () => {
  const gemini = new GeminiVoiceStandIn();
  const realtime = new VoiceStandIn();
  const said: { voice: string; text: string; opens?: true }[] = [];
  const quiet = () => {};
  const events = (voice: string): VoiceEvents => ({
    audio: quiet,
    cut: quiet,
    heard: quiet,
    said: (text, opens) => said.push({ voice, text, ...(opens ? { opens } : {}) }),
    work: quiet,
    usage: quiet,
    closed: quiet,
  });
  const sessions = [
    await openGeminiVoice({
      url: await gemini.start(),
      model: "gemini-live-1",
      token: "one-session-token",
      setup: CALL_SETUP,
      events: events("gemini"),
    }),
    await openRealtimeVoice({
      socket: new WebSocket(await realtime.start()),
      dialect: OPENAI_REALTIME,
      setup: CALL_SETUP,
      events: events("realtime"),
    }),
  ];
  try {
    realtime.say("Going to card four.");
    realtime.say("No card is titled card four.");
    gemini.sends(
      { serverContent: { outputTranscription: { text: "Going to" } } },
      { serverContent: { outputTranscription: { text: " card four." } } },
      { serverContent: { turnComplete: true } },
      { serverContent: { outputTranscription: { text: "No card" } } },
      { serverContent: { interrupted: true } },
      { serverContent: { outputTranscription: { text: "Sorry." } } },
    );
    await vi.waitFor(() => expect(said).toHaveLength(6));
    expect(said.filter((piece) => piece.voice === "realtime")).toEqual([
      { voice: "realtime", text: "Going to card four.", opens: true },
      { voice: "realtime", text: "No card is titled card four.", opens: true },
    ]);
    expect(said.filter((piece) => piece.voice === "gemini")).toEqual([
      { voice: "gemini", text: "Going to" },
      { voice: "gemini", text: " card four." },
      { voice: "gemini", text: "No card", opens: true },
      { voice: "gemini", text: "Sorry.", opens: true },
    ]);
  } finally {
    for (const session of sessions) session.close();
    await gemini.stop();
    await realtime.stop();
  }
});
