import { WebSocket } from "ws";
import {
  cardInstructions,
  earlierResultNote,
  FINISHES_LAST,
  openingCard,
  REPEATED_CALL_RESULT,
  retoldInstructions,
  silentCardNote,
} from "../prompts/liveVoiceCall";
import type { ProviderError, ProviderEvent, Reopened } from "./callTrace";

/**
 * One live voice model's realtime session (docs/live-voice.md): it hears the
 * captain's speech, speaks, and asks for `work` for anything the app or the
 * crew must do, whether the model called a tool or its adapter built the
 * request from a mark. The realtime and Gemini adapters are here and GPT-Live's
 * and Nova Sonic's are beside it; the call service sees only this shape.
 */

/** What the session tells its call. */
export type VoiceEvents = {
  /** A piece of the voice's speech: 24 kHz 16-bit mono. */
  audio(pcm: Buffer): void;
  /** The captain talked over the voice: whatever still plays stops. */
  cut(): void;
  /**
   * Words the provider heard the captain say. `item` is the provider's id for
   * the turn they belong to, as a realtime transcript names the turn `taken`
   * named, so words written out after the voice's reply still go before it.
   */
  heard(text: string, item?: string): void;
  /**
   * Words the provider is still writing out for the captain's turn `item`:
   * the whole of that turn so far, which a later call or its `heard` may
   * correct. Only a realtime voice whose setup asks for them sends these.
   */
  hearing?(text: string, item: string): void;
  /**
   * Words the voice said. `opens` marks the first words of a new response:
   * providers write those with no space before them, even when they follow
   * the last response's sentence in the same reply.
   */
  said(text: string, opens?: true): void;
  /**
   * The voice asked for work: one request, in the captain's words.
   * `finishesLast` says it is the voice's last request with the captain's
   * later words joined to it, so it takes that request's place.
   */
  work(call: { id: string; request: string; finishesLast?: true }): void;
  /**
   * The voice pressed a move on the card stack or an act on the card in
   * front (`VoiceSetup.tools`' press): `move` is the command's or act's id
   * as the voice said it, `card` the handle of the card to go to, and
   * the rest what an act on the card in front names (`VoicePressArgs`).
   * Only a call whose setup offers press hears one.
   */
  press?(call: { id: string; move: string } & VoicePressArgs): void;
  /** What a response cost, as the provider reported it. */
  usage(usage: VoiceUsage): void;
  /**
   * The provider ended the session, or it failed; `provider-refused` when the
   * provider ended it refusing what the session sent, as Gemini's
   * `GEMINI_REFUSED` close says, and `provider-limited` when it ended it
   * because the account reached a limit, as Gemini's close words say
   * (`geminiLimited`).
   */
  closed(how: VoiceClosed, detail?: VoiceClosedDetail): void;
  /** The provider's handle on the conversation so far, which a new session can resume from. */
  resumable?(handle: string): void;
  /** The provider will end the session soon, as Gemini's GoAway says. */
  ending?(): void;
  /** The provider took the captain's turn into the conversation, as a realtime commit says, naming the turn's `item` id. */
  taken?(item?: string): void;
  /**
   * An event from the provider, by its type and the audio times it names, and
   * an error event's error, for the call trace; audio, transcript and argument
   * deltas are left out.
   */
  provider?(event: ProviderEvent): void;
  /** The speech detector's highest score in the next piece of the person's audio it read. */
  scored?(score: number): void;
  /**
   * The speech detector began or stopped hearing the person, read piece by
   * piece, whether or not a session is open.
   */
  speaking?(on: boolean): void;
  /** A quiet call opened a new session, whose audio starts at `fromAudioMs` of the call's. */
  reopened?(why: Reopened, fromAudioMs: number): void;
};

/** How a session ended (`VoiceEvents.closed`). */
export type VoiceClosed = "provider-closed" | "provider-refused" | "provider-limited" | "failed";

/**
 * What a session's end said, as far as the session heard it, for the call's
 * trace (`callTrace.ts`): the socket's close code and the provider's reason,
 * the provider's message that ended it, or what failed.
 */
export type VoiceClosedDetail = {
  /** The WebSocket close code; 1006 when the connection went with no close from the provider. */
  code?: number;
  /** The provider's words in its close frame. */
  reason?: string;
  /** The provider's message that ended the session, by its type, such as GPT-Live's `session.closed`. */
  type?: string;
  /** What failed, with what caused it (`failureOf`). */
  error?: string;
};

/** A socket's close as a session's end names it, from ws's `close` event. */
export function socketClosed(code: unknown, reason: unknown): VoiceClosedDetail {
  const words = Buffer.isBuffer(reason) ? reason.toString("utf8") : "";
  return { ...(typeof code === "number" ? { code } : {}), ...(words ? { reason: words } : {}) };
}

/**
 * What an error says, with what caused it: a session that could not open
 * throws `NoVoice`, whose cause holds the provider's own answer, such as
 * `Unexpected server response: 429`.
 */
export function failureOf(error: unknown): string {
  const words: string[] = [];
  let at = error;
  // A cause chain may loop back on itself.
  for (let depth = 0; at instanceof Error && depth < 4; depth += 1) {
    if (at.message) words.push(at.message);
    at = at.cause;
  }
  return words.join(": ");
}

/**
 * The error a realtime or Live `error` event carries, as the call trace keeps
 * it: OpenAI's and xAI's protocols name its kind, code and words.
 */
export function providerError(value: unknown): ProviderError {
  const error = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const kept: ProviderError = {};
  for (const field of ["type", "code", "message"] as const) {
    const text = error[field];
    if (typeof text === "string" && text) kept[field] = text;
  }
  return kept;
}

/** How a realtime reply says it ended: completed, or cancelled, failed or incomplete. */
function replyStatus(response: unknown): { status?: string } {
  const status = (response as { status?: unknown } | null | undefined)?.status;
  return typeof status === "string" ? { status } : {};
}

/** One side's words on the call, as a new session is told them. */
export type Said = { role: "USER" | "ASSISTANT"; text: string };

/**
 * What a session opened partway through a call starts from (docs/live-voice.md,
 * "A quiet call"): the provider's own handle on the conversation while it
 * still holds one, otherwise what was said, told again; and the card in front.
 */
export type Carry = { resume?: string; said: readonly Said[]; card?: string; cards?: string };

/** The conversation as a new session takes it: each side in turn, the person's words first, the newest that fit. */
export function recentTurns(said: readonly Said[], limit: number): Said[] {
  const turns: Said[] = [];
  let bytes = 0;
  for (const { role, text } of said.toReversed()) {
    bytes += Buffer.byteLength(text) + 1;
    if (bytes > limit) break;
    const first = turns[0];
    if (first?.role === role) first.text = `${text} ${first.text}`;
    else turns.unshift({ role, text });
  }
  return turns[0]?.role === "ASSISTANT" ? turns.slice(1) : turns;
}

/** The most of the conversation a new session's instructions retell. */
export const RETOLD_BYTES = 8_000;

/** `reasoning` is thinking tokens, already included in `output`, as the usage record keeps them. */
export type VoiceUsage = { input?: number; output?: number; reasoning?: number };

export type VoiceSession = {
  /** A piece of the captain's speech: 16 kHz 16-bit mono. */
  sendAudio(pcm: Buffer): void;
  /**
   * The card in front, or none; it replaces the one before and asks for no
   * reply. `cards` is the cards list when it changed since the last one
   * (docs/live-voice/cards-list.md), and replaces it too.
   */
  setCard(note: string | undefined, cards?: string): void;
  /** A work request's result; `speak` false adds it without a reply of its own. */
  sendResult(id: string, result: string, speak: boolean): void;
  /** Typed words, which the voice answers. GPT-Live takes none once it runs (`VoiceSetup.typed`). */
  sendText?(text: string): void;
  /** A result for a request an earlier session of the call asked, told in words. */
  tellEarlier(request: string, result: string, speak: boolean): void;
  /**
   * How the call sounds changed: a quiet call moves to a new session at its
   * next quiet moment, and that session opens with the change. A call that
   * keeps one session hears the change at its next call.
   */
  restyle?(): void;
  close(): void;
};

/** What a press names beside its move, each only when the voice gave it. */
export type VoicePressArgs = {
  card?: string;
  /** For a go-to: the handles of every card the captain's words fit, joined by |, or none. */
  fits?: string;
  /** For a go-to: the captain's own words for the card. */
  asked?: string;
  /** For a go-to whose last result asked the voice to look again: whether the card is the very thing asked for. */
  same?: string;
  section?: string;
  question?: string;
  value?: string;
  words?: string;
  button?: string;
  version?: string;
};

const PRESS_ARGS = [
  "card",
  "fits",
  "asked",
  "same",
  "section",
  "question",
  "value",
  "words",
  "button",
  "version",
] as const;

/**
 * One tool a voice may call. `work` takes the captain's `request` and the
 * `finishes_last` flag; `press` takes a `move` and, for Go to a card, the
 * `card`'s handle, for a section its `section` handle, or an act on the card in front and what it names.
 * Each argument is a string, or true or false when it is a `flag`; `options`
 * lists the only values it takes.
 */
export type VoiceTool = {
  kind: "work" | "press";
  name: string;
  description: string;
  /** What the Gemini voices read in place of `description`. */
  geminiDescription?: string;
  parameters: Readonly<
    Record<
      string,
      { description: string; options?: readonly string[]; optional?: true; flag?: true }
    >
  >;
};

/** A work call's typed fields; a flag sent as anything but `true` is no flag. */
export function workCall(
  id: string,
  args: { request?: unknown; [FINISHES_LAST]?: unknown } | undefined,
): { id: string; request: string; finishesLast?: true } {
  return {
    id,
    request: typeof args?.request === "string" ? args.request : "",
    ...(args?.[FINISHES_LAST] === true ? { finishesLast: true as const } : {}),
  };
}

/**
 * A tool's arguments as a JSON schema. Gemini names the types in capitals
 * and refuses the lowercase names the others take.
 */
export function toolParameters(tool: VoiceTool, capitals = false): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  for (const [name, parameter] of Object.entries(tool.parameters))
    properties[name] = {
      type: parameter.flag ? (capitals ? "BOOLEAN" : "boolean") : capitals ? "STRING" : "string",
      description: parameter.description,
      ...(parameter.options ? { enum: [...parameter.options] } : {}),
    };
  return {
    type: capitals ? "OBJECT" : "object",
    properties,
    required: Object.entries(tool.parameters)
      .filter(([, parameter]) => !parameter.optional)
      .map(([name]) => name),
  };
}

/**
 * Tells the call what the voice called: a press when it named the setup's
 * press tool, otherwise work, as a call with one tool always took any call.
 * OpenAI's Realtime reference lists no name on a call's arguments event, so a
 * call that names no tool is a press when the setup offers one and its
 * arguments carry a move and no request.
 */
export function toolCalled(
  setup: Pick<VoiceSetup, "tools">,
  events: Pick<VoiceEvents, "work" | "press">,
  call: { id: string; name?: unknown; args: Record<string, unknown> | undefined },
): void {
  const text = (key: string) => (typeof call.args?.[key] === "string" ? call.args[key] : "");
  const tool =
    typeof call.name === "string"
      ? setup.tools.find((candidate) => candidate.name === call.name)
      : setup.tools.find(
          (candidate) =>
            candidate.kind === "press" &&
            typeof call.args?.move === "string" &&
            call.args.request === undefined,
        );
  if (tool?.kind === "press" && events.press) {
    const args: VoicePressArgs = {};
    for (const key of PRESS_ARGS) {
      const given = call.args?.[key];
      if (typeof given !== "string") continue;
      // A card or section given as nothing names none; a value given as nothing clears a pick.
      if (key === "card" || key === "section") {
        if (given.trim()) args[key] = given.trim();
      } else args[key] = given;
    }
    events.press({ id: call.id, move: text("move"), ...args });
  } else events.work(workCall(call.id, call.args));
}

/** What a session opens with: the instructions and tools, or `marking` alone. */
export type VoiceSetup = {
  instructions: string;
  /** Work first; a call whose window runs no move offers work alone, and a sample offers none. */
  tools: readonly VoiceTool[];
  /** The instructions for a voice that calls no tool and marks when it needs work instead, as GPT-Live does. */
  marking: string;
  /**
   * Words typed before the session opened, which GPT-Live answers first.
   * Told of them while it runs, it speaks of doing the work and marks nothing.
   */
  typed?: string;
};

/** How long a provider may take to accept the session's setup. */
export const VOICE_SETUP_MS = 20_000;

export type Socket = Pick<WebSocket, "send" | "close" | "readyState" | "on" | "once" | "off">;

/** Opens a socket; tests stand in their own server's address, never a provider's. */
export type OpenSocket = (url: string, headers: Record<string, string>) => Socket;

export const openSocket: OpenSocket = (url, headers) => new WebSocket(url, { headers });

export function parse(data: unknown): Record<string, unknown> | undefined {
  try {
    const text = typeof data === "string" ? data : Buffer.from(data as Buffer).toString("utf8");
    const value = JSON.parse(text) as unknown;
    return value && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

function itemOf(message: Record<string, unknown>): string | undefined {
  return typeof message.item_id === "string" && message.item_id ? message.item_id : undefined;
}

export function count(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/**
 * Waits for the provider to accept the setup: `ready` says which message
 * means accepted. A close, an error or the time running out rejects with
 * words that carry no credential.
 */
export function untilReady(
  socket: Socket,
  ready: (message: Record<string, unknown>) => boolean | Error,
  onOpen: () => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = (error?: Error) => {
      clearTimeout(timer);
      socket.off("message", onMessage);
      socket.off("close", onClose);
      socket.off("error", onError);
      socket.off("open", onOpen);
      if (error) {
        // Closing a socket still connecting makes ws emit 'error' on a later
        // tick; without a listener that is an uncaught exception.
        socket.on("error", () => {});
        try {
          socket.close();
        } catch {
          // already gone
        }
        reject(error);
      } else resolve();
    };
    const onMessage = (data: unknown) => {
      const message = parse(data);
      if (!message) return;
      const verdict = ready(message);
      if (verdict instanceof Error) done(verdict);
      else if (verdict) done();
    };
    const onClose = (code: number, reason: Buffer) =>
      done(new VoiceRefused(code, socketClosed(code, reason).reason));
    const onError = (error: Error & { message: string }) =>
      done(new VoiceUnreachable(error.message));
    const timer = setTimeout(() => done(new VoiceUnreachable("timeout")), VOICE_SETUP_MS);
    socket.on("message", onMessage);
    socket.once("close", onClose);
    socket.once("error", onError);
    socket.once("open", onOpen);
  });
}

/** The provider closed the socket during setup: its code, and the words it closed with, say why. */
export class VoiceRefused extends Error {
  constructor(
    readonly code: number,
    /** The provider's words in its close frame. */
    readonly reason?: string,
  ) {
    // i18n-exempt: never shown; the call's trace keeps it (`failureOf`)
    super(`closed during setup: ${code}${reason ? ` ${reason}` : ""}`);
  }
}

/** The provider ended the setup because the account reached a limit, such as its credit or quota. */
export class VoiceLimited extends Error {}

/** The provider answered the setup with an error. */
export const REFUSED_SETUP = "refused-setup";

/** The provider could not be reached, or did not answer in time. */
export class VoiceUnreachable extends Error {}

/**
 * What differs between the providers that speak the realtime protocol: the
 * speech rate they take and the session fields they accept. `later` is the
 * update a changed card sends, as fields beside the new instructions.
 */
export type RealtimeDialect = {
  inputRate: typeof VOICE_INPUT_RATE | 24_000;
  first(tools: readonly Record<string, unknown>[], fields?: SessionFields): Record<string, unknown>;
  later(tools: readonly Record<string, unknown>[], fields?: SessionFields): Record<string, unknown>;
  /**
   * How a new session is told what was said when it resumes nothing: as
   * conversation items, or in its instructions for a voice that reads no
   * item as context, as Grok does.
   */
  retell: "items" | "instructions";
};

/** The rate the window captures speech at, 16-bit mono. */
export const VOICE_INPUT_RATE = 16_000;

/**
 * What a session sets beyond the fields it always sent, from how the call
 * sounds (docs/live-voice/how-it-sounds.md): a speaker other than its
 * standard one, a speed, and a longer wait before it answers. Each adapter
 * sets only the ones its provider takes; with none, every field is the
 * session's standard one.
 */
export type SessionFields = { speaker?: string; speed?: number; longerWait?: true };

/** GPT-Realtime's wait after speech stops before it answers, at Longer; 500 ms is OpenAI's own. */
export const REALTIME_LONGER_SILENCE_MS = 1_000;
/** Gemini's wait after speech stops before it answers, at Longer; Google's own is about 800 ms. */
export const GEMINI_LONGER_SILENCE_MS = 1_200;

/**
 * Grok Voice's session, at xAI and through OpenRouter. Neither documents a
 * wait field but both honor GPT-Realtime's `silence_duration_ms`, so a longer
 * wait sends it.
 */
const grokSession = (tools: readonly Record<string, unknown>[], fields: SessionFields = {}) => ({
  voice: fields.speaker ?? "eve",
  turn_detection: fields.longerWait
    ? { type: "server_vad", silence_duration_ms: REALTIME_LONGER_SILENCE_MS }
    : { type: "server_vad" },
  audio: {
    input: {
      format: { type: "audio/pcm", rate: VOICE_INPUT_RATE },
      // xAI writes the captain's words out while they speak only for this model.
      transcription: { model: "grok-transcribe" },
    },
    output: {
      format: { type: "audio/pcm", rate: 24_000 },
      ...(fields.speed !== undefined ? { speed: fields.speed } : {}),
    },
  },
  tools,
});

/** Grok Voice through OpenRouter, which passes no resumption on to xAI. */
export const GROK_REALTIME: RealtimeDialect = {
  inputRate: VOICE_INPUT_RATE,
  first: grokSession,
  later: grokSession,
  retell: "instructions",
};

/**
 * Grok Voice at xAI, which keeps the conversation for a reconnect that names
 * its id: each session opts in, and xAI drops it after 30 quiet minutes.
 */
export const XAI_REALTIME: RealtimeDialect = {
  ...GROK_REALTIME,
  first: (tools, fields) => ({ ...grokSession(tools, fields), resumption: { enabled: true } }),
  later: (tools, fields) => ({ ...grokSession(tools, fields), resumption: { enabled: true } }),
};

/**
 * GPT-Realtime. OpenAI takes speech at 24 kHz alone, refuses the field names
 * Grok takes, and keeps every field an update leaves out.
 */
export const OPENAI_REALTIME: RealtimeDialect = {
  inputRate: 24_000,
  first: (tools, fields = {}) => ({
    type: "realtime",
    output_modalities: ["audio"],
    audio: {
      input: {
        format: { type: "audio/pcm", rate: 24_000 },
        turn_detection: fields.longerWait
          ? { type: "server_vad", silence_duration_ms: REALTIME_LONGER_SILENCE_MS }
          : { type: "server_vad" },
        transcription: { model: "gpt-realtime-whisper" },
      },
      output: {
        format: { type: "audio/pcm", rate: 24_000 },
        voice: fields.speaker ?? "marin",
        ...(fields.speed !== undefined ? { speed: fields.speed } : {}),
      },
    },
    tools,
  }),
  later: () => ({ type: "realtime" }),
  retell: "items",
};

/**
 * Speech from 16 to 24 kHz, piece by piece: two new samples for each three
 * places, read on a straight line between the old ones, so the pieces join
 * as one unbroken stream whatever their sizes.
 */
export function upsampler(): (pcm: Buffer) => Buffer {
  let held: number[] = [];
  /** The next new sample's place after the first held one, in thirds of an old sample. */
  let at = 0;
  return (pcm) => {
    const samples = held;
    for (let i = 0; i + 1 < pcm.length; i += 2) samples.push(pcm.readInt16LE(i));
    const made: number[] = [];
    while (Math.floor(at / 3) + 1 < samples.length) {
      const i = Math.floor(at / 3);
      const part = at % 3;
      made.push(Math.round(((samples[i] ?? 0) * (3 - part) + (samples[i + 1] ?? 0) * part) / 3));
      at += 2;
    }
    const done = Math.min(Math.floor(at / 3), Math.max(0, samples.length - 1));
    held = samples.slice(done);
    at -= done * 3;
    const out = Buffer.alloc(made.length * 2);
    for (const [i, value] of made.entries()) out.writeInt16LE(value, i * 2);
    return out;
  };
}

/**
 * A voice that speaks the realtime protocol: Grok Voice at xAI or through
 * OpenRouter, and GPT-Realtime. `socket` is its connection, just opened with
 * the sign-in or key that its owner put in the Authorization header.
 */
export async function openRealtimeVoice(input: {
  socket: Socket;
  dialect: RealtimeDialect;
  setup: VoiceSetup;
  events: VoiceEvents;
  /** What a session opened partway through the call starts from. */
  carry?: Carry;
  fields?: SessionFields;
}): Promise<VoiceSession> {
  const { socket, dialect, carry, fields } = input;
  const opening = openingCard(Boolean(carry));
  /** The newest cards list, which every later instructions update keeps. */
  let list = carry?.cards;
  const retold = carry && !carry.resume ? recentTurns(carry.said, RETOLD_BYTES) : [];
  const instructions =
    dialect.retell === "instructions"
      ? retoldInstructions(input.setup.instructions, retold)
      : input.setup.instructions;
  const tools = input.setup.tools.map((tool) => ({
    type: "function",
    name: tool.name,
    description: tool.description,
    parameters: toolParameters(tool),
  }));
  const update = (fields: Record<string, unknown>, instructions: string) => ({
    type: "session.update",
    session: { ...fields, instructions },
  });
  const faster = dialect.inputRate === VOICE_INPUT_RATE ? undefined : upsampler();
  // xAI names the conversation as the socket opens, before the setup is accepted.
  const onConversation = (data: unknown) => {
    const message = parse(data);
    const id = (message?.conversation as { id?: unknown } | undefined)?.id;
    if (message?.type === "conversation.created" && typeof id === "string" && id)
      input.events.resumable?.(id);
  };
  socket.on("message", onConversation);
  await untilReady(
    socket,
    (message) =>
      message.type === "session.updated"
        ? true
        : message.type === "error"
          ? new VoiceUnreachable(REFUSED_SETUP)
          : false,
    () =>
      socket.send(
        JSON.stringify(
          update(
            dialect.first(tools, fields),
            carry ? cardInstructions(instructions, carry.card, false, carry.cards) : instructions,
          ),
        ),
      ),
  ).catch((error: unknown) => {
    socket.off("message", onConversation);
    throw error;
  });
  let responding = false;
  let newResponse = false;
  let lastAudio = 0;
  let wantResponse = false;
  const queued: string[] = [];
  let closed = false;
  /**
   * Each turn's words so far while the provider writes them out: GPT-Realtime
   * sends pieces, which join here, and Grok sends the whole each time.
   */
  const writing = new Map<string, string>();
  /** Turns the provider took whose words it has not finished. */
  const unwritten = new Set<string>();
  const send = (message: unknown) => {
    if (!closed && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };
  if (dialect.retell === "items")
    for (const turn of retold)
      send({
        type: "conversation.item.create",
        item: {
          type: "message",
          role: turn.role === "USER" ? "user" : "assistant",
          content: [{ type: turn.role === "USER" ? "input_text" : "output_text", text: turn.text }],
        },
      });
  const ask = (item: unknown, speak: boolean) => {
    if (responding) queued.push(JSON.stringify(item));
    else send(item);
    if (!speak) return;
    if (responding) wantResponse = true;
    else send({ type: "response.create" });
  };
  socket.on("message", (data) => {
    const message = parse(data);
    if (!message) return;
    if (typeof message.type === "string" && !message.type.endsWith(".delta"))
      input.events.provider?.({
        type: message.type,
        ...(count(message.audio_start_ms) !== undefined
          ? { audioStartMs: count(message.audio_start_ms) }
          : {}),
        ...(count(message.audio_end_ms) !== undefined
          ? { audioEndMs: count(message.audio_end_ms) }
          : {}),
        ...(message.type === "error" ? { error: providerError(message.error) } : {}),
        ...(message.type === "response.done" ? replyStatus(message.response) : {}),
      });
    switch (message.type) {
      case "response.created":
        responding = true;
        newResponse = true;
        break;
      case "response.output_audio.delta":
      case "response.audio.delta":
        if (typeof message.delta === "string") {
          lastAudio = Date.now();
          input.events.audio(Buffer.from(message.delta, "base64"));
        }
        break;
      case "response.output_audio_transcript.delta":
        if (typeof message.delta !== "string" || !message.delta) break;
        if (newResponse) input.events.said(message.delta, true);
        else input.events.said(message.delta);
        newResponse = false;
        break;
      case "conversation.item.input_audio_transcription.delta":
      case "conversation.item.input_audio_transcription.updated": {
        const item = itemOf(message);
        const pieces = message.type === "conversation.item.input_audio_transcription.delta";
        const piece = pieces ? message.delta : message.transcript;
        if (!item || typeof piece !== "string") break;
        const text = pieces ? (writing.get(item) ?? "") + piece : piece;
        writing.set(item, text);
        if (text.trim()) input.events.hearing?.(text, item);
        break;
      }
      case "conversation.item.input_audio_transcription.failed":
      case "conversation.item.input_audio_transcription.completed": {
        const item = itemOf(message);
        // With grok-transcribe, xAI sends each updated snapshot again as a
        // completed transcript whose status is still in_progress, before the
        // turn's own completed transcript, which names no status (seen through
        // OpenRouter on Dec 22): only that last one ends the turn.
        if (message.status === "in_progress") {
          const text = message.transcript;
          if (!item || typeof text !== "string" || writing.get(item) === text) break;
          writing.set(item, text);
          if (text.trim()) input.events.hearing?.(text, item);
          break;
        }
        const sofar = item === undefined ? undefined : writing.get(item);
        const wrote = item !== undefined && writing.delete(item);
        const taken = item !== undefined && unwritten.delete(item);
        // A failed transcription keeps the words written out before it.
        const text =
          message.type === "conversation.item.input_audio_transcription.failed"
            ? (sofar ?? "")
            : typeof message.transcript === "string"
              ? message.transcript
              : "";
        // A turn that was taken, or whose words were shown as they came, still
        // ends when it came to nothing, so nothing of it stays waiting to settle.
        if (text || wrote || taken) input.events.heard(text, item);
        break;
      }
      case "input_audio_buffer.committed": {
        const item = itemOf(message);
        if (item) unwritten.add(item);
        input.events.taken?.(item);
        break;
      }
      case "input_audio_buffer.speech_started":
        // The provider cuts its own response; what the window still plays is cut here.
        if (responding || Date.now() - lastAudio < 15_000) input.events.cut();
        break;
      case "response.function_call_arguments.done": {
        const args = parse(typeof message.arguments === "string" ? message.arguments : "{}");
        if (typeof message.call_id === "string")
          toolCalled(input.setup, input.events, { id: message.call_id, name: message.name, args });
        break;
      }
      case "error": {
        // A reply the provider began on its own crossed the one asked for here:
        // what the ask was for is said once that reply ends.
        const error = message.error as { code?: unknown } | undefined;
        if (error?.code === "conversation_already_has_active_response") wantResponse = true;
        break;
      }
      case "response.done": {
        responding = false;
        const response = message.response as Record<string, unknown> | undefined;
        const usage = response?.usage as Record<string, unknown> | undefined;
        const tokens = { input: count(usage?.input_tokens), output: count(usage?.output_tokens) };
        // Grok bills a call by its audio and reports every reply as zero tokens.
        if (tokens.input || tokens.output)
          input.events.usage({
            ...(tokens.input !== undefined ? { input: tokens.input } : {}),
            ...(tokens.output !== undefined ? { output: tokens.output } : {}),
          });
        // Results that came while the voice spoke go in now, then one reply for them.
        for (const item of queued.splice(0)) send(JSON.parse(item));
        if (wantResponse) {
          wantResponse = false;
          send({ type: "response.create" });
        }
        break;
      }
    }
  });
  socket.on("close", (code: number, reason: Buffer) => {
    if (closed) return;
    closed = true;
    input.events.closed("provider-closed", socketClosed(code, reason));
  });
  socket.on("error", (error: Error) => {
    if (closed) return;
    closed = true;
    input.events.closed("failed", { error: error.message });
  });
  return {
    sendAudio(pcm) {
      const heard = faster ? faster(pcm) : pcm;
      if (heard.length > 0)
        send({ type: "input_audio_buffer.append", audio: heard.toString("base64") });
    },
    setCard(note, cards) {
      if (cards !== undefined) list = cards;
      // Grok reads no conversation item as context, so the card and the cards list ride the instructions.
      send(
        update(dialect.later(tools, fields), cardInstructions(instructions, note, opening(), list)),
      );
    },
    sendResult(id, result, speak) {
      ask(
        {
          type: "conversation.item.create",
          item: { type: "function_call_output", call_id: id, output: result },
        },
        speak,
      );
    },
    tellEarlier(request, result, speak) {
      ask(
        {
          type: "conversation.item.create",
          item: {
            type: "message",
            role: "user",
            content: [{ type: "input_text", text: earlierResultNote(request, result) }],
          },
        },
        speak,
      );
    },
    sendText(text) {
      send({
        type: "conversation.item.create",
        item: { type: "message", role: "user", content: [{ type: "input_text", text }] },
      });
      send({ type: "response.create" });
    },
    close() {
      if (closed) return;
      closed = true;
      try {
        socket.close(1000, "done");
      } catch {
        // already gone
      }
    },
  };
}

/**
 * What one Gemini message says, as trace types: Gemini names no type, so each
 * is the field that carries it. Audio and transcripts are left out, as the
 * realtime deltas are.
 */
function geminiEvents(message: Record<string, unknown>): string[] {
  const content = message.serverContent as Record<string, unknown> | undefined;
  const types = ["interrupted", "turnComplete", "generationComplete", "waitingForInput"]
    .filter((field) => content?.[field])
    .map((field) => `serverContent.${field}`);
  for (const field of ["toolCall", "toolCallCancellation", "goAway", "sessionResumptionUpdate"])
    if (message[field] !== undefined) types.push(field);
  return types;
}

/**
 * The close code Gemini Live ends a session with when the model refuses what
 * the session sent, as read on Google's own address: the setup's fields, as
 * audio replies for a transcribe model, or a typed note, which a translate
 * model takes no part of. Google closes with it for a missing or malformed
 * token too, which the token minted for this one session just before it
 * opened is not.
 */
export const GEMINI_REFUSED = 1007;

/** The trace type of a call Gemini made again before the captain spoke, which `openGeminiVoice` answers and never runs. */
export const GEMINI_REPEATED_CALL = "toolCall.repeated";

/**
 * Google's words in a Live close for a key whose project reached a limit:
 * its prepaid credit ran out, or its quota did. The close carries no typed
 * field for either, and its code, 1011, is also Google's close for an
 * internal error, so only the words tell them apart. The credit close was
 * read on Google's own address at a test call's setup; the quota closes are
 * as developers reported them from Google's address, at the setup and
 * partway through a call.
 */
const GEMINI_CREDIT_OR_QUOTA_WORDS =
  /prepayment credits are depleted|exceeded your current quota|resource has been exhausted/i;

/** Whether Google's close words say the key's project reached a limit. */
export function geminiLimited(reason: string | undefined): boolean {
  return reason !== undefined && GEMINI_CREDIT_OR_QUOTA_WORDS.test(reason);
}

/**
 * Gemini Live, over Google's bidirectional protocol, opened with a
 * one-session token minted from the person's key inside Secrets, so the key
 * never reaches the session or its address.
 */
export async function openGeminiVoice(input: {
  url: string;
  model: string;
  token: string;
  setup: VoiceSetup;
  events: VoiceEvents;
  open?: OpenSocket;
  /** What a session opened partway through the call starts from. */
  carry?: Carry;
  fields?: SessionFields;
}): Promise<VoiceSession> {
  const { carry, fields = {} } = input;
  const opening = openingCard(Boolean(carry));
  const instructions = carry
    ? cardInstructions(
        carry.resume
          ? input.setup.instructions
          : retoldInstructions(input.setup.instructions, recentTurns(carry.said, RETOLD_BYTES)),
        carry.card,
        false,
        carry.cards,
      )
    : input.setup.instructions;
  const socket = (input.open ?? openSocket)(
    `${input.url}?access_token=${encodeURIComponent(input.token)}`,
    {},
  );
  await untilReady(
    socket,
    (message) =>
      message.setupComplete !== undefined
        ? true
        : message.error !== undefined
          ? new VoiceUnreachable(REFUSED_SETUP)
          : false,
    () =>
      socket.send(
        JSON.stringify({
          setup: {
            model: `models/${input.model}`,
            generationConfig: {
              responseModalities: ["AUDIO"],
              ...(fields.speaker
                ? {
                    speechConfig: {
                      voiceConfig: { prebuiltVoiceConfig: { voiceName: fields.speaker } },
                    },
                  }
                : {}),
            },
            ...(fields.longerWait
              ? {
                  realtimeInputConfig: {
                    automaticActivityDetection: {
                      endOfSpeechSensitivity: "END_SENSITIVITY_LOW",
                      silenceDurationMs: GEMINI_LONGER_SILENCE_MS,
                    },
                  },
                }
              : {}),
            systemInstruction: { parts: [{ text: instructions }] },
            ...(input.setup.tools.length
              ? {
                  tools: [
                    {
                      functionDeclarations: input.setup.tools.map((tool) => ({
                        name: tool.name,
                        description: tool.geminiDescription ?? tool.description,
                        parameters: toolParameters(tool, true),
                        behavior: "NON_BLOCKING",
                      })),
                    },
                  ],
                }
              : {}),
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            // Google ends an audio session without compression at 15 minutes;
            // with it, the oldest turns drop out as the context fills and the session runs on.
            contextWindowCompression: { slidingWindow: {} },
            // Every session asks for handles, so a later one can resume the conversation.
            sessionResumption: carry?.resume ? { handle: carry.resume } : {},
          },
        }),
      ),
  ).catch((error: unknown) => {
    if (!(error instanceof VoiceRefused)) throw error;
    if (error.code === GEMINI_REFUSED) throw new VoiceUnreachable(REFUSED_SETUP);
    throw geminiLimited(error.reason) ? new VoiceLimited(error.message) : error;
  });
  let closed = false;
  const send = (message: unknown) => {
    if (!closed && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };
  // Every call since the captain was last heard, by its tool and arguments,
  // with its id and whether a repeat of it was answered aloud. Google warns
  // that Gemini Live can make the same call twice, and Gemini 4 Live made it
  // again about half a second after its result, with nothing said between:
  // such a call is answered and never runs again. Hearing the captain clears
  // it, so words asked again run again; the transcript clears it too, since a
  // voice may send no voice activity, as Gemini 2.5 did, and only write the
  // words out before their call.
  const sinceHeard = new Map<string, { id: string; aloud: boolean }>();
  let newResponse = false;
  const spokenResults = new Set<string>();
  const heardAgain = () => {
    sinceHeard.clear();
    spokenResults.clear();
  };
  // Gemini takes a result only under the name of the function that asked for it.
  const named = new Map<string, string>();
  const respond = (id: string, result: string, speak: boolean) => {
    if (speak) spokenResults.add(id);
    send({
      toolResponse: {
        functionResponses: [
          {
            id,
            name: named.get(id) ?? input.setup.tools[0]?.name,
            response: { result },
            // Google reads scheduling beside the response, never inside it: there
            // it ignored SILENT, so a result meant to pass unspoken was spoken, and
            // the model read "scheduling" as part of what its press or work did.
            scheduling: speak ? "WHEN_IDLE" : "SILENT",
          },
        ],
      },
    });
  };
  socket.on("message", (data) => {
    const message = parse(data);
    if (!message) return;
    const content = message.serverContent as Record<string, unknown> | undefined;
    for (const type of geminiEvents(message)) input.events.provider?.({ type });
    if ((message.voiceActivity as { type?: unknown } | undefined)?.type === "ACTIVITY_START")
      heardAgain();
    if (content) {
      const turn = content.modelTurn as { parts?: unknown[] } | undefined;
      for (const part of turn?.parts ?? []) {
        const inline = (part as { inlineData?: { data?: unknown; mimeType?: unknown } }).inlineData;
        if (
          typeof inline?.data === "string" &&
          String(inline.mimeType ?? "").startsWith("audio/pcm")
        )
          input.events.audio(Buffer.from(inline.data, "base64"));
      }
      const heard = (content.inputTranscription as { text?: unknown } | undefined)?.text;
      if (typeof heard === "string" && heard) {
        heardAgain();
        input.events.heard(heard);
      }
      const said = (content.outputTranscription as { text?: unknown } | undefined)?.text;
      if (typeof said === "string" && said) {
        if (newResponse) input.events.said(said, true);
        else input.events.said(said);
        newResponse = false;
      }
      if (content.interrupted) input.events.cut();
      if (content.interrupted || content.turnComplete) newResponse = true;
    }
    const calls = (message.toolCall as { functionCalls?: unknown[] } | undefined)?.functionCalls;
    for (const call of calls ?? []) {
      const typed = call as { id?: unknown; name?: unknown; args?: Record<string, unknown> };
      if (typeof typed.id !== "string") continue;
      if (typeof typed.name === "string") named.set(typed.id, typed.name);
      const same = JSON.stringify([
        typed.name,
        Object.entries(typed.args ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      ]);
      const first = sinceHeard.get(same);
      if (first) {
        input.events.provider?.({ type: GEMINI_REPEATED_CALL });
        // Gemini 4 Live made the repeat in place of saying its first result, and
        // a silent answer left the captain with no word of the move or press it
        // made, so the first repeat of a spoken result is answered aloud. Only
        // once, so a voice calling again on that answer cannot loop on it.
        const aloud = !first.aloud && spokenResults.has(first.id);
        if (aloud) first.aloud = true;
        respond(typed.id, REPEATED_CALL_RESULT, aloud);
        continue;
      }
      sinceHeard.set(same, { id: typed.id, aloud: false });
      toolCalled(input.setup, input.events, { id: typed.id, name: typed.name, args: typed.args });
    }
    const resumption = message.sessionResumptionUpdate as
      | { newHandle?: unknown; resumable?: unknown }
      | undefined;
    if (resumption?.resumable && typeof resumption.newHandle === "string" && resumption.newHandle)
      input.events.resumable?.(resumption.newHandle);
    if (message.goAway !== undefined) input.events.ending?.();
    const usage = message.usageMetadata as Record<string, unknown> | undefined;
    if (usage) {
      const prompt = count(usage.promptTokenCount);
      const response = count(usage.responseTokenCount);
      // Gemini bills thinking as output but reports it apart from the response.
      const thoughts = count(usage.thoughtsTokenCount);
      const output =
        response === undefined && thoughts === undefined
          ? undefined
          : (response ?? 0) + (thoughts ?? 0);
      input.events.usage({
        ...(prompt !== undefined ? { input: prompt } : {}),
        ...(output !== undefined ? { output } : {}),
        ...(thoughts !== undefined ? { reasoning: thoughts } : {}),
      });
    }
  });
  socket.on("close", (code: number, reason: Buffer) => {
    if (closed) return;
    closed = true;
    const detail = socketClosed(code, reason);
    input.events.closed(
      code === GEMINI_REFUSED
        ? "provider-refused"
        : geminiLimited(detail.reason)
          ? "provider-limited"
          : "provider-closed",
      detail,
    );
  });
  socket.on("error", (error: Error) => {
    if (closed) return;
    closed = true;
    input.events.closed("failed", { error: error.message });
  });
  return {
    sendAudio(pcm) {
      send({
        realtimeInput: {
          audio: { data: pcm.toString("base64"), mimeType: "audio/pcm;rate=16000" },
        },
      });
    },
    setCard(note, cards) {
      // A note in the conversation with no turn of its own: Gemini reads it and does not answer.
      send({
        clientContent: {
          turns: [
            {
              role: "user",
              parts: [
                {
                  text: silentCardNote(note, opening(), cards),
                },
              ],
            },
          ],
          turnComplete: false,
        },
      });
    },
    sendResult: respond,
    sendText(text) {
      heardAgain();
      send({ clientContent: { turns: [{ role: "user", parts: [{ text }] }], turnComplete: true } });
    },
    tellEarlier(request, result, speak) {
      send({
        clientContent: {
          turns: [{ role: "user", parts: [{ text: earlierResultNote(request, result) }] }],
          turnComplete: speak,
        },
      });
    },
    close() {
      if (closed) return;
      closed = true;
      try {
        socket.close(1000, "done");
      } catch {
        // already gone
      }
    },
  };
}
