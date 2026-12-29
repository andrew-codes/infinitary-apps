import type { AddressInfo } from "node:net";
import { type WebSocket, WebSocketServer } from "ws";
import { FINISHES_LAST, SAMPLE_LINE, SAMPLE_WORDS } from "../prompts/liveVoiceCall";
import { sampleSpeech } from "./voiceStandIn";

/**
 * A stand-in for Gemini Live's address (docs/live-voice.md, "Stand-ins"),
 * for tests: it accepts a session and keeps the session length Google's
 * session management page states. Like the other voice stand-ins it plays
 * no model, so it proves what the app sends and does, never what a real
 * voice says.
 */

/**
 * How long Google lets an audio session without context window compression
 * run (ai.google.dev/gemini-api/docs/live-session, "Session lifetime"). A
 * test shortens it, never the app's.
 */
export const GEMINI_SESSION_MS = 15 * 60_000;

/** The close code Google ends a session with past its length (the Live API reference's close codes). */
const PAST_LENGTH = 1011;

export type GeminiStandInSession = {
  /** The setup the app opened it with. */
  setup: Record<string, unknown>;
  /** How many messages the app sent after its setup. */
  heard: number;
  /** The words of each note the app put in the conversation, oldest first. */
  notes: string[];
  /** The close code it ended with, once ended. */
  closed?: number;
};

/**
 * How the stand-in closes each session, as Google closed sessions on its own
 * address: at the setup, as on a model that refuses the setup's fields, or
 * at the first message after it, as on a model that takes no typed note.
 * `spoke` sends a piece of the voice's audio before a close at the first
 * message, as Google's quota close came after a call's greeting played.
 */
export type GeminiStandInClose = {
  at: "setup" | "message";
  code: number;
  reason: string;
  spoke?: true;
};

/** A tenth of a second of 24 kHz 16-bit silence, as base64: audio the app plays, saying nothing. */
const SPOKEN = Buffer.alloc(4_800).toString("base64");

export class GeminiVoiceStandIn {
  readonly sessions: GeminiStandInSession[] = [];
  sessionMs = GEMINI_SESSION_MS;
  closes: GeminiStandInClose | undefined;
  /** How long after a sample's speech its turn ends with its tokens, as Google sends them once it would have played. */
  turnEndsMs = 50;
  /** Breaks each sample off after this much speech, as Google does with `interrupted`. */
  cutsSamplesAtMs: number | undefined;
  private server: WebSocketServer | undefined;
  private socket: WebSocket | undefined;
  private calls = 0;

  /**
   * The captain asked for something aloud: the newest session calls its
   * tool with these words, `finishesLast` when they finish its last request.
   */
  askForWork(request: string, finishesLast = false): string {
    const id = `call-${++this.calls}`;
    const args = { request, ...(finishesLast ? { [FINISHES_LAST]: true } : {}) };
    this.socket?.send(
      JSON.stringify({ toolCall: { functionCalls: [{ id, name: "work", args }] } }),
    );
    return id;
  }

  /** The newest session sends these server messages, in order. */
  sends(...messages: readonly Record<string, unknown>[]): void {
    for (const message of messages) this.socket?.send(JSON.stringify(message));
  }

  async start(): Promise<string> {
    const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
    this.server = server;
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    server.on("connection", (socket) => this.open(socket));
    return `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    for (const client of this.server?.clients ?? []) client.terminate();
    await new Promise<void>((resolve) =>
      this.server ? this.server.close(() => resolve()) : resolve(),
    );
  }

  private readSample(socket: WebSocket): void {
    const send = (message: unknown) => socket.send(JSON.stringify(message));
    for (const data of sampleSpeech(this.cutsSamplesAtMs ?? 4_000))
      send({
        serverContent: {
          modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data } }] },
        },
      });
    if (this.cutsSamplesAtMs) send({ serverContent: { interrupted: true } });
    else {
      send({ serverContent: { outputTranscription: { text: SAMPLE_LINE } } });
      send({ serverContent: { generationComplete: true } });
    }
    setTimeout(
      () =>
        send({
          serverContent: { turnComplete: true },
          usageMetadata: { promptTokenCount: 40, responseTokenCount: 12 },
        }),
      this.turnEndsMs,
    );
  }

  private open(socket: WebSocket): void {
    let session: GeminiStandInSession | undefined;
    let ends: NodeJS.Timeout | undefined;
    socket.on("close", (code) => {
      clearTimeout(ends);
      if (session) session.closed = code;
    });
    socket.on("message", (data) => {
      const message = JSON.parse(data.toString()) as {
        setup?: Record<string, unknown>;
        clientContent?: { turns?: { parts?: { text?: string }[] }[] };
      };
      if (session) {
        session.heard += 1;
        for (const turn of message.clientContent?.turns ?? [])
          for (const part of turn.parts ?? []) {
            if (part.text) session.notes.push(part.text);
            if (part.text === SAMPLE_WORDS) this.readSample(socket);
          }
        if (this.closes?.at === "message" && session.heard === 1) {
          if (this.closes.spoke)
            socket.send(
              JSON.stringify({
                serverContent: {
                  modelTurn: {
                    parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: SPOKEN } }],
                  },
                },
              }),
            );
          socket.close(this.closes.code, this.closes.reason);
        }
        return;
      }
      if (!message.setup) return;
      session = { setup: message.setup, heard: 0, notes: [] };
      this.sessions.push(session);
      if (this.closes?.at === "setup") {
        socket.close(this.closes.code, this.closes.reason);
        return;
      }
      this.socket = socket;
      if (!message.setup.contextWindowCompression)
        ends = setTimeout(
          // i18n-exempt: Google's close reason, which the app never shows
          () => socket.close(PAST_LENGTH, "Session exceeded maximum duration."),
          this.sessionMs,
        );
      socket.send(JSON.stringify({ setupComplete: {} }));
    });
  }
}
