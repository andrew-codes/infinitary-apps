import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MOVING_CALL_SETUP } from "../prompts/liveVoiceCall";
import {
  GROK_REALTIME,
  OPENAI_REALTIME,
  openRealtimeVoice,
  openSocket,
  type VoiceEvents,
  type VoiceSession,
  XAI_REALTIME,
} from "./voiceSession";
import { VoiceStandIn } from "./voiceStandIn";

/**
 * Part call-interim-words of INF-15922's approved plan: "Grok: set
 * audio.input.transcription.model to grok-transcribe ... and read
 * conversation.item.input_audio_transcription.updated, a cumulative snapshot
 * that may correct earlier words"; "GPT-Realtime: read
 * conversation.item.input_audio_transcription.delta. Feed both to the turn
 * rule by item id." Each adapter runs against a stand-in sending the events
 * as the providers' pages name them, so this shows how the app asks for and
 * reads interim words, never what a real provider sends.
 */

let session: VoiceSession | undefined;
let standIn: VoiceStandIn;
let url: string;
let hearing: [string, string][];
let heard: [string, string | undefined][];

const events = (): VoiceEvents => ({
  audio: () => {},
  cut: () => {},
  heard: (text, item) => heard.push([text, item]),
  hearing: (text, item) => hearing.push([text, item]),
  said: () => {},
  work: () => {},
  usage: () => {},
  closed: () => {},
});

const open = async (dialect: typeof GROK_REALTIME) => {
  session = await openRealtimeVoice({
    socket: openSocket(url, {}),
    dialect,
    setup: MOVING_CALL_SETUP,
    events: events(),
  });
};

const settles = () =>
  new Promise<void>((resolve, reject) => {
    const started = Date.now();
    const look = () => {
      if (heard.length > 0) resolve();
      else if (Date.now() - started > 2_000) reject(new Error("no completed transcript arrived"));
      else setTimeout(look, 5);
    };
    look();
  });

beforeEach(async () => {
  hearing = [];
  heard = [];
  standIn = new VoiceStandIn();
  url = await standIn.start();
});

afterEach(async () => {
  session?.close();
  session = undefined;
  await standIn.stop();
});

describe.each([
  ["Grok Voice at xAI", XAI_REALTIME],
  ["Grok Voice through OpenRouter", GROK_REALTIME],
])("%s", (_name, dialect) => {
  it("asks for grok-transcribe, the model xAI sends interim words for", async () => {
    await open(dialect);
    const setup = standIn.received.find((message) => message.type === "session.update");
    expect(setup?.session).toMatchObject({
      audio: { input: { transcription: { model: "grok-transcribe" } } },
    });
  });

  it("passes each updated snapshot on whole, corrections included, then the completed words once", async () => {
    await open(dialect);
    standIn.replays([
      {
        type: "conversation.item.input_audio_transcription.updated",
        item_id: "item-1",
        transcript: "Show me",
      },
      {
        type: "conversation.item.input_audio_transcription.updated",
        item_id: "item-1",
        transcript: "Show me the next",
      },
      {
        type: "conversation.item.input_audio_transcription.updated",
        item_id: "item-1",
        transcript: "Show me the neck's important",
      },
      {
        type: "conversation.item.input_audio_transcription.completed",
        item_id: "item-1",
        transcript: "Show me the next important card",
      },
    ]);
    await settles();
    expect(hearing).toEqual([
      ["Show me", "item-1"],
      ["Show me the next", "item-1"],
      ["Show me the neck's important", "item-1"],
    ]);
    expect(heard).toEqual([["Show me the next important card", "item-1"]]);
  });

  // The order Grok sent through OpenRouter on the Dec 22 live replay: each
  // updated snapshot came again as a completed transcript still in_progress.
  it("reads a completed transcript still in progress as words being written out", async () => {
    await open(dialect);
    const item_id = "46485915-85c2-4956-be3b-0903778d78ed";
    standIn.replays([
      {
        type: "conversation.item.input_audio_transcription.updated",
        item_id,
        transcript: "Okay.",
        content_index: 0,
      },
      {
        type: "conversation.item.input_audio_transcription.completed",
        item_id,
        transcript: "Okay.",
        content_index: 0,
        status: "in_progress",
      },
      {
        type: "conversation.item.input_audio_transcription.updated",
        item_id,
        transcript: "Okay, start a fix for",
        content_index: 0,
      },
      {
        type: "conversation.item.input_audio_transcription.completed",
        item_id,
        transcript: "Okay, start a fix for",
        content_index: 0,
        status: "in_progress",
      },
      {
        type: "input_audio_buffer.committed",
        previous_item_id: "4b8af10c-f51b-4b10-bb20-43f53384823a",
        item_id,
      },
      {
        type: "conversation.item.input_audio_transcription.completed",
        item_id,
        transcript: "Okay, start a fix for this one.",
        content_index: 0,
      },
    ]);
    await settles();
    expect(hearing).toEqual([
      ["Okay.", item_id],
      ["Okay, start a fix for", item_id],
    ]);
    expect(heard).toEqual([["Okay, start a fix for this one.", item_id]]);
  });
});

describe("GPT-Realtime", () => {
  it("joins the transcription's pieces into the turn's words so far, then passes the completed words once", async () => {
    await open(OPENAI_REALTIME);
    standIn.replays([
      {
        type: "conversation.item.input_audio_transcription.delta",
        item_id: "item-1",
        delta: "Show",
      },
      {
        type: "conversation.item.input_audio_transcription.delta",
        item_id: "item-1",
        delta: " me the",
      },
      { type: "conversation.item.input_audio_transcription.delta", item_id: "item-2", delta: "Hi" },
      {
        type: "conversation.item.input_audio_transcription.delta",
        item_id: "item-1",
        delta: " next card",
      },
      {
        type: "conversation.item.input_audio_transcription.completed",
        item_id: "item-1",
        transcript: "Show me the next card",
      },
    ]);
    await settles();
    expect(hearing).toEqual([
      ["Show", "item-1"],
      ["Show me the", "item-1"],
      ["Hi", "item-2"],
      ["Show me the next card", "item-1"],
    ]);
    expect(heard).toEqual([["Show me the next card", "item-1"]]);
  });

  it("ends a turn whose interim words came to nothing, and stays silent for an empty turn shown nothing", async () => {
    await open(OPENAI_REALTIME);
    standIn.replays([
      {
        type: "conversation.item.input_audio_transcription.completed",
        item_id: "item-0",
        transcript: "",
      },
      { type: "conversation.item.input_audio_transcription.delta", item_id: "item-1", delta: "Mm" },
      {
        type: "conversation.item.input_audio_transcription.completed",
        item_id: "item-1",
        transcript: "",
      },
    ]);
    await settles();
    expect(heard).toEqual([["", "item-1"]]);
  });

  it("ends a turn the provider took and wrote nothing for", async () => {
    // INF-17918's review: left waiting, its bubble stood empty for the rest of the call.
    await open(OPENAI_REALTIME);
    standIn.replays([
      { type: "input_audio_buffer.committed", item_id: "item-1" },
      {
        type: "conversation.item.input_audio_transcription.completed",
        item_id: "item-1",
        transcript: "",
      },
    ]);
    await settles();
    expect(heard).toEqual([["", "item-1"]]);
  });

  it("settles a turn whose transcription failed on the words written out before it", async () => {
    // INF-16755's review: a failed transcription sends no completed words.
    await open(OPENAI_REALTIME);
    standIn.replays([
      {
        type: "conversation.item.input_audio_transcription.delta",
        item_id: "item-1",
        delta: "Show me",
      },
      {
        type: "conversation.item.input_audio_transcription.failed",
        item_id: "item-1",
        error: { type: "transcription_error", message: "Audio could not be transcribed" },
      },
    ]);
    await settles();
    expect(heard).toEqual([["Show me", "item-1"]]);
  });
});
