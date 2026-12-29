import type { AddressInfo } from "node:net";
import { type WebSocket, WebSocketServer } from "ws";
import {
  earlierResultNote,
  FINISHES_LAST,
  SAMPLE_LINE,
  SAMPLE_WORDS,
} from "../prompts/liveVoiceCall";

/**
 * A stand-in for the providers' realtime addresses (docs/live-voice.md,
 * "Stand-ins"), for tests and journeys: xAI's, OpenAI's realtime and Live
 * ones, and OpenRouter's. It accepts the session, answers typed words by
 * speaking and asking for work with them, and speaks each work result. It
 * plays no model: every answer is fixed, so it proves the app's side of the
 * protocol, never a real voice's instruction-following.
 */

/** The stand-in's fixed speech: a short tone, as 24 kHz 16-bit PCM. */
const SPEECH = Buffer.alloc(4_800, 1).toString("base64");
/** The same tone for `seconds`, for a reply long enough to watch or to talk over. */
const speechOf = (seconds: number) => Buffer.alloc(seconds * 48_000, 1).toString("base64");

/**
 * A sample as a voice reads it (docs/live-voice/hear-it.md): this long of a
 * tone, in 350 ms pieces of base64, so one of them crosses the six seconds a
 * sample may last, as a provider's pieces do.
 */
export function sampleSpeech(ms: number): string[] {
  const speech = Buffer.alloc(ms * 48, 1);
  const pieces: string[] = [];
  for (let at = 0; at < speech.length; at += 16_800)
    pieces.push(speech.subarray(at, at + 16_800).toString("base64"));
  return pieces;
}

/** How a note of an earlier request's result opens, whatever the request. */
const EARLIER_RESULT = earlierResultNote("\u0000", "").split("\u0000")[0] ?? "";
const SILENCE = Buffer.alloc(4_800).toString("base64");

export type StandInMessage = Record<string, unknown> & { type: string };

export class VoiceStandIn {
  readonly received: StandInMessage[] = [];
  /** The setup each session opened with, in order: a session's later `session.update` is only in `received`. */
  readonly setups: Record<string, unknown>[] = [];
  private readonly setUp = new WeakSet<WebSocket>();
  readonly headers: Record<string, string | string[] | undefined>[] = [];
  readonly urls: string[] = [];
  private server: WebSocketServer | undefined;
  private port = 0;
  private socket: WebSocket | undefined;
  private calls = 0;
  /** Whether the newest session speaks OpenAI's Live protocol, and how far its timeline is. */
  private live = false;
  /** A Live session opened with typed words it has not answered yet. */
  private typed = false;
  /** The newest Live session opened with a sample's words. */
  private liveSample = false;
  /** What a Live session says with the next audio it is sent. */
  private readonly unsaid: string[] = [];
  private at = 0;
  /** Sessions the app closed or lost. */
  closes = 0;
  /** Refuse the next session with this HTTP status, as xAI does a bad sign-in. */
  refuseWith: number | undefined;
  /** Closes each session at its setup with this code instead of accepting it, as xAI does at a quota limit. */
  closeAtSetup: number | undefined;
  /**
   * Answers a setup whose session this picks with an error event, as OpenAI
   * answers a field it does not take, and accepts any other.
   */
  refusesSetup: ((session: Record<string, unknown>) => boolean) | undefined;
  /** Answers typed words by speaking alone, never calling work, as a voice model without tool calls does. */
  speaksWithoutWork = false;
  /** How many more Live sessions let their opening words pass in silence, as GPT-Live sometimes does. */
  silentOpenings = 0;
  /** How long it takes to read a sample, which real voices do in about four seconds. */
  sampleMs = 4_000;
  /** How many more samples it passes over in silence. */
  silentSamples = 0;
  /** Hangs up once it has read a sample, before it says its reply ended. */
  hangsUpOnSamples = false;
  /** How it says its reply to a sample ended, as `response.status` names it. */
  samplesEndAs = "completed";
  /** How long it waits before it accepts a session, as a slow connection does. */
  acceptWaitMs = 0;
  /** How long it waits before it reads a sample, so a test can press again meanwhile. */
  sampleWaitMs = 0;
  /** Reports each reply's tokens; Grok reports every one as zero. */
  countsTokens = true;
  /** Names each session's conversation as it opens, as xAI does for session resumption. */
  conversationId: string | undefined;

  async start(): Promise<string> {
    const server = new WebSocketServer({
      port: 0,
      host: "127.0.0.1",
      verifyClient: (_info, done) => {
        if (this.refuseWith) done(false, this.refuseWith);
        else if (this.acceptWaitMs) setTimeout(() => done(true), this.acceptWaitMs);
        else done(true);
      },
    });
    this.server = server;
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    server.on("connection", (socket, request) => {
      this.socket = socket;
      this.headers.push(request.headers);
      this.urls.push(request.url ?? "");
      socket.on("message", (data) => this.heard(socket, data.toString()));
      socket.on("close", () => {
        this.closes += 1;
      });
      if (this.conversationId)
        socket.send(
          JSON.stringify({
            type: "conversation.created",
            conversation: { id: this.conversationId, object: "realtime.conversation" },
          }),
        );
    });
    this.port = (server.address() as AddressInfo).port;
    return `ws://127.0.0.1:${this.port}/v1/realtime`;
  }

  /** The address OpenAI's voices stand under, as `ws://…/v1`. */
  get openAi(): string {
    return `ws://127.0.0.1:${this.port}/v1`;
  }

  /** The newest session's instructions, as its last `session.update` set them. */
  instructions(): string | undefined {
    const update = this.received.filter((message) => message.type === "session.update").at(-1);
    return (update?.session as { instructions?: string } | undefined)?.instructions;
  }

  /**
   * The captain asked for something aloud: the voice asks for work with
   * these words, `finishesLast` when they finish its last request. A Live
   * session marks instead, and its mark carries no flag.
   */
  askForWork(request: string, finishesLast = false): string {
    const callId = `call-${++this.calls}`;
    this.speak(
      this.live
        ? [this.transcript("input", request), this.mark(callId)]
        : [
            { type: "response.created" },
            {
              type: "response.function_call_arguments.done",
              call_id: callId,
              arguments: JSON.stringify({
                request,
                ...(finishesLast ? { [FINISHES_LAST]: true } : {}),
              }),
            },
            this.done(120, 8),
          ],
    );
    return callId;
  }

  /**
   * The captain asked aloud for a move on the card stack: the voice presses it, as a realtime voice does.
   * A go-to names its own card as the only one that fits and asks for it by its whole title, unless `more` says otherwise.
   */
  press(move: string, card?: string, more: Readonly<Record<string, string>> = {}): string {
    const callId = `call-${++this.calls}`;
    this.speak([
      { type: "response.created" },
      {
        type: "response.function_call_arguments.done",
        call_id: callId,
        name: "press",
        arguments: JSON.stringify({
          move,
          ...(card ? { card } : {}),
          ...(card && move === "cards.go-to"
            ? { fits: card, asked: this.listedTitle(card) ?? card }
            : {}),
          ...more,
        }),
      },
      this.done(120, 8),
    ]);
    return callId;
  }

  /** The title the cards list in the newest session's instructions gives a handle. */
  private listedTitle(handle: string): string | undefined {
    const opening = `${handle.trim().toLowerCase()} "`;
    const line = this.instructions()
      ?.split("\n")
      .find((one) => one.startsWith(opening));
    return line?.slice(opening.length, line.lastIndexOf('" ('));
  }

  /** The tools the newest session offers, by name. */
  tools(): string[] {
    const update = this.received.filter((message) => message.type === "session.update").at(-1);
    const tools = (update?.session as { tools?: { name?: string }[] } | undefined)?.tools ?? [];
    return tools.map((tool) => tool.name ?? "");
  }

  /** The captain says something on a Live call, which the voice has not answered yet. */
  captainSays(words: string): void {
    this.speak([this.transcript("input", words)]);
  }

  /** Sends a Live session's messages as OpenAI sent them on a real call, at their own places on its timeline. */
  replays(messages: readonly StandInMessage[]): void {
    for (const { end_ms, offset_ms } of messages)
      for (const at of [end_ms, offset_ms])
        if (typeof at === "number") this.at = Math.max(this.at, at);
    this.speak([...messages]);
  }

  /** A Live voice marks that it needs work, with nothing new said. */
  markAgain(): string {
    const callId = `call-${++this.calls}`;
    this.speak([this.mark(callId)]);
    return callId;
  }

  /** The provider wrote out what the captain said, in the turn `item` names when given. */
  hears(words: string, item?: string): void {
    this.speak([
      {
        type: "conversation.item.input_audio_transcription.completed",
        transcript: words,
        ...(item ? { item_id: item } : {}),
      },
    ]);
  }

  /** The provider writes out turn `item` as the captain speaks: the whole of it so far, which may still change. */
  writes(words: string, item: string): void {
    this.speak([
      {
        type: "conversation.item.input_audio_transcription.updated",
        transcript: words,
        item_id: item,
      },
    ]);
  }

  /** The provider took the captain's turn into the conversation, naming it `item` when given. */
  takesTurn(item?: string): void {
    this.speak([{ type: "input_audio_buffer.committed", ...(item ? { item_id: item } : {}) }]);
  }

  /** The voice speaks these words, as audio with its transcript, all sent at once as real voices do. */
  say(words: string, seconds?: number): void {
    if (this.live) {
      this.unsaid.push(words);
      return;
    }
    this.speak([
      { type: "response.created" },
      { type: "response.output_audio.delta", delta: seconds ? speechOf(seconds) : SPEECH },
      { type: "response.output_audio_transcript.delta", delta: words },
      this.done(30, 10),
    ]);
  }

  /** The captain started talking over the voice. */
  talkOver(): void {
    this.speak([{ type: "input_audio_buffer.speech_started" }]);
  }

  /** The provider sends an error event, as a session does when it hits a limit before it closes. */
  sendsError(error: Record<string, unknown>): void {
    this.speak([{ type: "error", error }]);
  }

  /** Closes the session from the provider's side, with the close code and reason given. */
  hangUp(code = 1000, reason = "done"): void {
    this.socket?.close(code, reason);
  }

  async stop(): Promise<void> {
    for (const client of this.server?.clients ?? []) client.terminate();
    await new Promise<void>((resolve) =>
      this.server ? this.server.close(() => resolve()) : resolve(),
    );
  }

  /** A piece of the Live transcript, a second after the one before it. */
  private transcript(side: "input" | "output", delta: string): StandInMessage {
    this.at += 1_500;
    const [start_ms, end_ms] = [this.at - 500, this.at];
    return { type: `session.${side}_transcript.delta`, delta, start_ms, end_ms };
  }

  /** A Live session says only that it needs work, at a moment on the timeline. */
  private mark(id: string): StandInMessage {
    return { type: "session.delegation.created", delegation: { id }, offset_ms: this.at };
  }

  /** A Live session moves only with the audio it is sent: it answers with as much, silent unless it speaks. */
  private tick(): void {
    this.speak([{ type: "session.output_audio.delta", delta: SILENCE }]);
    const typed = this.typed && !this.liveSample;
    if (this.typed && this.liveSample) this.readSample();
    this.typed = false;
    // i18n-exempt: a stand-in's fixed words
    if (typed) this.say("On it.");
    for (const words of this.unsaid.splice(0))
      this.speak([
        { type: "session.output_audio.delta", delta: SPEECH },
        this.transcript("output", words),
      ]);
    if (typed && !this.speaksWithoutWork) this.speak([this.mark(`call-${++this.calls}`)]);
  }

  /** Reads the app's sample line, in the shape the session's protocol speaks in. */
  private readSample(): void {
    if (this.silentSamples > 0) {
      this.silentSamples -= 1;
      return;
    }
    const pieces = sampleSpeech(this.sampleMs);
    const messages = this.live
      ? [
          ...pieces.map((delta) => ({ type: "session.output_audio.delta", delta })),
          this.transcript("output", SAMPLE_LINE),
        ]
      : [
          { type: "response.created" },
          ...pieces.map((delta) => ({ type: "response.output_audio.delta", delta })),
          { type: "response.output_audio_transcript.delta", delta: SAMPLE_LINE },
          ...(this.hangsUpOnSamples ? [] : [this.done(40, 12, this.samplesEndAs)]),
        ];
    const { socket } = this;
    setTimeout(() => {
      for (const message of messages) socket?.send(JSON.stringify(message));
      if (this.hangsUpOnSamples) socket?.close(1000, "done");
    }, this.sampleWaitMs);
  }

  private done(input: number, output: number, status = "completed"): StandInMessage {
    const usage = this.countsTokens
      ? { input_tokens: input, output_tokens: output }
      : { input_tokens: 0, output_tokens: 0 };
    return { type: "response.done", response: { status, usage } };
  }

  private speak(messages: StandInMessage[]): void {
    for (const message of messages) this.socket?.send(JSON.stringify(message));
  }

  private heard(socket: WebSocket, text: string): void {
    const message = JSON.parse(text) as StandInMessage;
    this.received.push(message);
    this.live = message.type.startsWith("session.") && message.type !== "session.update";
    if (message.type === "session.update" || message.type === "session.start") {
      if (!this.setUp.has(socket)) {
        this.setUp.add(socket);
        this.setups.push(message.session as Record<string, unknown>);
      }
      if (this.closeAtSetup) {
        socket.close(this.closeAtSetup);
        return;
      }
      if (this.refusesSetup?.(message.session as Record<string, unknown>)) {
        socket.send(JSON.stringify({ type: "error", error: { type: "invalid_request_error" } }));
        return;
      }
      const { input } = message.session as { input?: unknown[] };
      this.unsaid.length = 0;
      this.liveSample = JSON.stringify(input ?? []).includes(JSON.stringify(SAMPLE_WORDS));
      this.typed = this.live && Boolean(input?.length) && this.silentOpenings === 0;
      if (this.live && !this.typed && this.silentOpenings > 0) this.silentOpenings -= 1;
      socket.send(JSON.stringify({ type: this.live ? "session.started" : "session.updated" }));
      return;
    }
    // The note after a result is the voice's to read, never to say.
    if (message.type === "session.commentary.append")
      this.say(String(message.content).replace(/ \[[^\]]*\]$/, ""));
    if (message.type === "session.input_audio.append") this.tick();
    if (message.type !== "response.create") return;
    const items = this.received.filter((item) => item.type === "conversation.item.create");
    const last = items.at(-1)?.item as
      | { type: string; content?: { text?: string }[]; output?: string }
      | undefined;
    if (last?.type === "message") {
      const text = last.content?.[0]?.text ?? "";
      if (text === SAMPLE_WORDS) {
        this.readSample();
        return;
      }
      // An earlier request's result, told to a quiet call's next session, is the voice's to say.
      if (!this.speaksWithoutWork && !text.startsWith(EARLIER_RESULT)) this.askForWork(text);
      this.speak([
        { type: "response.created" },
        { type: "response.output_audio.delta", delta: SPEECH },
        this.done(40, 12),
      ]);
      return;
    }
    this.speak([
      { type: "response.created" },
      { type: "response.output_audio.delta", delta: SPEECH },
      { type: "response.output_audio_transcript.delta", delta: last?.output ?? "" },
      this.done(60, 20),
    ]);
  }
}
