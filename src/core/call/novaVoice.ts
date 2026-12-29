import { randomUUID } from "node:crypto";
import type { ConnectNova, NovaEvent } from "../pi/bedrockVoice";
import {
  cardInstructions,
  earlierResultNote,
  openingCard,
  silentCardNote,
} from "../prompts/liveVoiceCall";
import {
  type Carry,
  count,
  failureOf,
  parse,
  recentTurns,
  type Said,
  type SessionFields,
  toolCalled,
  toolParameters,
  VOICE_INPUT_RATE,
  VOICE_SETUP_MS,
  type VoiceClosedDetail,
  type VoiceEvents,
  type VoicePressArgs,
  type VoiceSession,
  type VoiceSetup,
  VoiceUnreachable,
} from "./voiceSession";

/**
 * Amazon Nova Sonic, over Amazon Bedrock's two-way stream (docs/live-voice.md,
 * "Nova Sonic"). One stream holds at most eight minutes, so a longer call
 * moves to a new one with the conversation so far, in a quiet moment, and the
 * person hears one call.
 */

/** When a call first looks for a quiet moment to move to a new stream. */
export const NOVA_MOVE_MS = 6.5 * 60_000;
/** When it moves whatever is being said, before Bedrock ends the stream at eight minutes. */
export const NOVA_MOVE_BY_MS = 7.5 * 60_000;
/** How long both sides stay silent for a moment to count as quiet. */
const QUIET_MS = 1_200;
/** How long to wait after a move that failed before the next try. */
const RETRY_MS = 10_000;

/** Nova ends a stream that hears nothing, so silence fills in when no speech comes. */
const SILENCE_MS = 100;
const SILENCE = Buffer.alloc((VOICE_INPUT_RATE * 2 * SILENCE_MS) / 1_000);

/** The most conversation a new stream is told; Nova takes 200 KB in all. */
const HISTORY_BYTES = 40_000;

/** A sample this loud is speech; a quiet room stays under it. */
const SPEECH_LEVEL = 1_500;

export type NovaTimes = { moveMs: number; moveByMs: number };

/**
 * Sends each piece to exactly one stream, in order, across a move: while the
 * next stream opens, pieces are held; then the held ones go to it, or to the
 * stream that stays when it did not open.
 */
export class OneStream<Stream, Piece> {
  private held: Piece[] | undefined;

  constructor(
    private stream: Stream,
    private readonly put: (stream: Stream, piece: Piece) => void,
  ) {}

  get current(): Stream {
    return this.stream;
  }

  send(piece: Piece): void {
    if (this.held) this.held.push(piece);
    else this.put(this.stream, piece);
  }

  hold(): void {
    this.held ??= [];
  }

  /** Ends the hold, on the next stream or, without one, the one that stays. */
  release(next: Stream = this.stream): void {
    this.stream = next;
    const held = this.held ?? [];
    this.held = undefined;
    for (const piece of held) this.put(next, piece);
  }
}

/** The conversation as a new stream takes it: each side in turn, the person's words first, the newest that fit. */
export function novaHistory(said: readonly Said[], limit = HISTORY_BYTES): Said[] {
  return recentTurns(said, limit);
}

type Piece =
  | { kind: "audio"; pcm: Buffer }
  | { kind: "text"; text: string; reply: boolean }
  | { kind: "result"; id: string; request: string; result: string; reply: boolean };

/** The text Nova sends when the person talked over the voice. */
const INTERRUPTED = /^\s*\{\s*"interrupted"\s*:\s*true\s*\}\s*$/;

/**
 * What one Nova event says, as a trace type: its kind, with the role a
 * content block starts for or the reason it ends. Audio and text are left
 * out, as the realtime deltas are, except the text that says the voice was cut.
 */
function novaEvent(kind: string, body: Record<string, unknown>): string | undefined {
  if (kind === "audioOutput") return undefined;
  if (kind === "textOutput")
    return typeof body.content === "string" && INTERRUPTED.test(body.content)
      ? "textOutput.interrupted"
      : undefined;
  if (kind === "contentStart" && typeof body.role === "string") return `${kind}.${body.role}`;
  if (kind === "contentEnd" && typeof body.stopReason === "string")
    return `${kind}.${body.stopReason}`;
  return kind;
}

/** One stream: what it is sent, in Nova's order of events. */
class NovaStream {
  private readonly prompt = randomUUID();
  private readonly speech = randomUUID();
  private readonly waiting: NovaEvent[] = [];
  private wake: (() => void) | undefined;
  private ended = false;
  /** The requests this stream made, whose results only it can take as a tool's. */
  readonly asked = new Set<string>();

  constructor(
    setup: VoiceSetup,
    instructions: string,
    history: readonly Said[],
    fields: Pick<SessionFields, "speaker" | "longerWait">,
  ) {
    this.push("sessionStart", {
      inferenceConfiguration: { maxTokens: 1_024, topP: 0.9, temperature: 0.7 },
      turnDetectionConfiguration: { endpointingSensitivity: fields.longerWait ? "LOW" : "MEDIUM" },
    });
    this.push("promptStart", {
      promptName: this.prompt,
      textOutputConfiguration: { mediaType: "text/plain" },
      audioOutputConfiguration: {
        mediaType: "audio/lpcm",
        sampleRateHertz: 24_000,
        sampleSizeBits: 16,
        channelCount: 1,
        voiceId: fields.speaker ?? "tiffany",
        encoding: "base64",
        audioType: "SPEECH",
      },
      ...(setup.tools.length
        ? {
            toolUseOutputConfiguration: { mediaType: "application/json" },
            toolConfiguration: {
              tools: setup.tools.map((tool) => ({
                toolSpec: {
                  name: tool.name,
                  description: tool.description,
                  inputSchema: { json: JSON.stringify(toolParameters(tool)) },
                },
              })),
            },
          }
        : {}),
    });
    this.text("SYSTEM", instructions, false);
    for (const turn of history) this.text(turn.role, turn.text, false);
    this.push("contentStart", {
      promptName: this.prompt,
      contentName: this.speech,
      type: "AUDIO",
      interactive: true,
      role: "USER",
      audioInputConfiguration: {
        mediaType: "audio/lpcm",
        sampleRateHertz: VOICE_INPUT_RATE,
        sampleSizeBits: 16,
        channelCount: 1,
        audioType: "SPEECH",
        encoding: "base64",
      },
    });
  }

  put(piece: Piece): void {
    if (piece.kind === "audio")
      this.push("audioInput", {
        promptName: this.prompt,
        contentName: this.speech,
        content: piece.pcm.toString("base64"),
      });
    else if (piece.kind === "text") this.text("USER", piece.text, piece.reply);
    else if (this.asked.has(piece.id)) this.result(piece.id, piece.result);
    // The stream that asked is gone, so its result is told in words.
    else this.text("USER", earlierResultNote(piece.request, piece.result), piece.reply);
  }

  end(): void {
    if (this.ended) return;
    this.push("contentEnd", { promptName: this.prompt, contentName: this.speech });
    this.push("promptEnd", { promptName: this.prompt });
    this.push("sessionEnd", {});
    this.ended = true;
    this.wake?.();
  }

  async *sent(): AsyncGenerator<NovaEvent> {
    for (;;) {
      const next = this.waiting.shift();
      if (next) yield next;
      else if (this.ended) return;
      else
        await new Promise<void>((resolve) => {
          this.wake = resolve;
        });
    }
  }

  private text(role: "SYSTEM" | "USER" | "ASSISTANT", text: string, reply: boolean): void {
    const name = { promptName: this.prompt, contentName: randomUUID() };
    this.push("contentStart", {
      ...name,
      type: "TEXT",
      interactive: reply,
      role,
      textInputConfiguration: { mediaType: "text/plain" },
    });
    this.push("textInput", { ...name, content: text });
    this.push("contentEnd", name);
  }

  private result(id: string, result: string): void {
    const name = { promptName: this.prompt, contentName: randomUUID() };
    this.push("contentStart", {
      ...name,
      interactive: false,
      type: "TOOL",
      role: "TOOL",
      toolResultInputConfiguration: {
        toolUseId: id,
        type: "TEXT",
        textInputConfiguration: { mediaType: "text/plain" },
      },
    });
    this.push("toolResult", { ...name, content: JSON.stringify({ result }) });
    this.push("contentEnd", name);
  }

  private push(kind: string, body: Record<string, unknown>): void {
    if (this.ended) return;
    this.waiting.push({ [kind]: body });
    this.wake?.();
  }
}

function loud(pcm: Buffer): boolean {
  for (let i = 0; i + 1 < pcm.length; i += 2)
    if (Math.abs(pcm.readInt16LE(i)) > SPEECH_LEVEL) return true;
  return false;
}

/** Tokens Nova reports since its last reading, speech and text together. */
function usageOf(body: Record<string, unknown>): { input?: number; output?: number } {
  const delta = (body.details as { delta?: Record<string, Record<string, unknown>> } | undefined)
    ?.delta;
  const sum = (side: Record<string, unknown> | undefined) => {
    const speech = count(side?.speechTokens);
    const text = count(side?.textTokens);
    return speech === undefined && text === undefined ? undefined : (speech ?? 0) + (text ?? 0);
  };
  const input = sum(delta?.input);
  const output = sum(delta?.output);
  return { ...(input ? { input } : {}), ...(output ? { output } : {}) };
}

export async function openNovaVoice(input: {
  connect: ConnectNova;
  setup: VoiceSetup;
  events: VoiceEvents;
  times?: NovaTimes;
  /** What a stream opened partway through the call starts from; Nova resumes nothing, so it is told. */
  carry?: Carry;
  /** Nova takes no speed field. */
  fields?: Pick<SessionFields, "speaker" | "longerWait">;
}): Promise<VoiceSession> {
  const { setup, events, carry, fields = {} } = input;
  const times = input.times ?? { moveMs: NOVA_MOVE_MS, moveByMs: NOVA_MOVE_BY_MS };
  const said: Said[] = [...(carry?.said ?? [])];
  const requests = new Map<string, string>();
  // What each call asked, so a result a later stream hears in words names it.
  const recorded: Pick<VoiceEvents, "work" | "press"> = {
    work: (call) => {
      requests.set(call.id, call.request);
      events.work(call);
    },
    ...(events.press
      ? {
          press: (call: { id: string; move: string } & VoicePressArgs) => {
            requests.set(call.id, call.move);
            events.press?.(call);
          },
        }
      : {}),
  };
  let note: string | undefined = carry?.card;
  /** The newest cards list, which a stream opened later starts with. */
  let list: string | undefined = carry?.cards;
  const opening = openingCard(Boolean(carry));
  let closed = false;
  let openedAt = Date.now();
  let lastSpeech = 0;
  let lastAudioIn = 0;
  let voiceUntil = 0;
  let retryAt = 0;

  const close = (how: "provider-closed" | "failed", detail?: VoiceClosedDetail) => {
    if (closed) return;
    closed = true;
    clearInterval(beat);
    events.closed(how, detail);
  };

  /** Hears one stream until it ends; a stream the call has left only finishes what it was saying. */
  const hear = async (stream: NovaStream, received: AsyncIterable<NovaEvent>) => {
    const blocks = new Map<unknown, { role: unknown; planned: boolean }>();
    try {
      for await (const event of received) {
        if (closed) return;
        const [kind, body] = Object.entries(event)[0] ?? [];
        if (!body) continue;
        const traced = kind ? novaEvent(kind, body) : undefined;
        if (traced) events.provider?.({ type: traced });
        if (kind === "contentStart") {
          const fields = parse(body.additionalModelFields ?? "{}");
          blocks.set(body.contentId, {
            role: body.role,
            planned: fields?.generationStage === "SPECULATIVE",
          });
        } else if (kind === "textOutput") {
          const text = typeof body.content === "string" ? body.content : "";
          const block = blocks.get(body.contentId);
          if (INTERRUPTED.test(text)) {
            voiceUntil = 0;
            events.cut();
          } else if (text && block?.role === "USER") {
            said.push({ role: "USER", text });
            events.heard(text);
          } else if (text && block?.planned) events.said(text);
          // What was planned may be cut short; the final words are what was spoken.
          else if (text) said.push({ role: "ASSISTANT", text });
        } else if (kind === "audioOutput" && typeof body.content === "string") {
          const pcm = Buffer.from(body.content, "base64");
          // Nova speaks faster than it plays, so the reply lasts as long as its samples do.
          voiceUntil = Math.max(voiceUntil, Date.now()) + pcm.length / 48;
          events.audio(pcm);
        } else if (kind === "toolUse" && typeof body.toolUseId === "string") {
          const args = parse(body.content);
          stream.asked.add(body.toolUseId);
          toolCalled(setup, recorded, { id: body.toolUseId, name: body.toolName, args });
        } else if (kind === "contentEnd" && body.stopReason === "INTERRUPTED") {
          voiceUntil = 0;
          events.cut();
        } else if (kind === "usageEvent") {
          const usage = usageOf(body);
          if (usage.input !== undefined || usage.output !== undefined) events.usage(usage);
        }
      }
      if (stream === line.current) close("provider-closed");
    } catch (error) {
      if (stream === line.current) close("failed", { error: failureOf(error) });
    }
  };

  const start = async (stream: NovaStream) => {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new VoiceUnreachable("timeout")), VOICE_SETUP_MS);
    });
    try {
      return await Promise.race([input.connect(stream.sent()), late]);
    } finally {
      clearTimeout(timer);
    }
  };

  const first = carry
    ? new NovaStream(
        setup,
        cardInstructions(setup.instructions, note, false, list),
        novaHistory(said),
        fields,
      )
    : new NovaStream(setup, setup.instructions, [], fields);
  const line = new OneStream<NovaStream, Piece>(first, (stream, piece) => stream.put(piece));

  /** Moves the call to a new stream; while it opens, speech and results wait, so none is lost or said twice. */
  const move = async () => {
    const old = line.current;
    line.hold();
    const next = new NovaStream(
      setup,
      cardInstructions(setup.instructions, note, false, list),
      novaHistory(said),
      fields,
    );
    try {
      const received = await start(next);
      if (closed) {
        next.end();
        void hear(next, received);
        return;
      }
      openedAt = Date.now();
      line.release(next);
      old.end();
      void hear(next, received);
    } catch {
      next.end();
      retryAt = Date.now() + RETRY_MS;
      line.release();
    }
  };

  let moving = false;
  const beat = setInterval(() => {
    const now = Date.now();
    if (now - lastAudioIn >= SILENCE_MS * 2) line.send({ kind: "audio", pcm: SILENCE });
    const age = now - openedAt;
    if (moving || now < retryAt || age < times.moveMs) return;
    const quiet = now - Math.max(lastSpeech, voiceUntil) >= QUIET_MS;
    if (!quiet && age < times.moveByMs) return;
    moving = true;
    void move().finally(() => {
      moving = false;
    });
  }, SILENCE_MS);

  try {
    void hear(first, await start(first));
  } catch (error) {
    closed = true;
    clearInterval(beat);
    first.end();
    throw error;
  }

  return {
    sendAudio(pcm) {
      if (closed) return;
      lastAudioIn = Date.now();
      if (loud(pcm)) lastSpeech = lastAudioIn;
      line.send({ kind: "audio", pcm });
    },
    setCard(next, cards) {
      note = next;
      if (cards !== undefined) list = cards;
      const first = opening();
      if (!closed)
        line.send({ kind: "text", text: silentCardNote(next, first, cards), reply: false });
    },
    sendResult(id, result, speak) {
      if (closed) return;
      line.send({ kind: "result", id, request: requests.get(id) ?? "", result, reply: speak });
    },
    sendText(text) {
      if (!closed) line.send({ kind: "text", text, reply: true });
    },
    tellEarlier(request, result, speak) {
      // An id no stream of this session asked, so the result is told in words.
      if (!closed) line.send({ kind: "result", id: "", request, result, reply: speak });
    },
    close() {
      if (closed) return;
      closed = true;
      clearInterval(beat);
      line.current.end();
    },
  };
}
