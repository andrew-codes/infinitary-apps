import { createServer, type Http2Server, type ServerHttp2Stream } from "node:http2";
import type { AddressInfo } from "node:net";
import { EventStreamCodec } from "@smithy/core/event-streams";
import { fromUtf8, toUtf8 } from "@smithy/core/serde";
import type { NovaEvent } from "../pi/bedrockVoice";
import { SAMPLE_LINE, SAMPLE_WORDS } from "../prompts/liveVoiceCall";
import { sampleSpeech } from "./voiceStandIn";

/**
 * A stand-in for Nova Sonic's two-way stream at Amazon Bedrock
 * (docs/live-voice.md, "Stand-ins"). It speaks AWS's own wire format, so the
 * shipped AWS client signs and reads it; like the other voice stand-ins it
 * plays no model.
 */

/** The stand-in's fixed speech: a tenth of a second as 24 kHz 16-bit PCM. */
const SPEECH = Buffer.alloc(4_800, 1).toString("base64");

export type NovaStandInStream = {
  path: string;
  authorization: string | undefined;
  /** What the app sent, in order. */
  received: NovaEvent[];
  /** Whether the app ended it. */
  ended: boolean;
  send(events: NovaEvent[]): void;
};

export class NovaVoiceStandIn {
  readonly streams: NovaStandInStream[] = [];
  private readonly codec = new EventStreamCodec(toUtf8, fromUtf8);
  private server: Http2Server | undefined;
  private calls = 0;
  /** Refuse the next streams with this HTTP status, as AWS does a sign-in it will not take. */
  refuseWith: number | undefined;

  async start(): Promise<string> {
    const server = createServer();
    this.server = server;
    server.on("stream", (stream, headers) => {
      if (this.refuseWith) {
        stream.respond({ ":status": this.refuseWith, "content-type": "application/json" });
        stream.end(JSON.stringify({ message: "refused" }));
        return;
      }
      this.open(stream, String(headers[":path"]), headers.authorization);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  /** The stream the call talks on now. */
  get current(): NovaStandInStream {
    const stream = this.streams.at(-1);
    if (!stream) throw new Error("no stream is open");
    return stream;
  }

  /** The captain asked for something aloud: the voice calls work with these words. */
  askForWork(request: string, stream = this.current): string {
    const toolUseId = `nova-call-${++this.calls}`;
    const contentId = `tool-${this.calls}`;
    stream.send([
      ...this.words("USER", request),
      { contentStart: { contentId, type: "TOOL", role: "TOOL" } },
      {
        toolUse: { contentId, toolUseId, toolName: "work", content: JSON.stringify({ request }) },
      },
      { contentEnd: { contentId, type: "TOOL", stopReason: "TOOL_USE" } },
    ]);
    return toolUseId;
  }

  /** The voice speaks these words: planned, then heard, then as they were spoken. */
  say(words: string, stream = this.current, speech: readonly string[] = [SPEECH]): void {
    stream.send([
      ...this.words("ASSISTANT", words, "SPECULATIVE"),
      ...speech.map((content) => ({ audioOutput: { contentId: "speech", content } })),
      ...this.words("ASSISTANT", words, "FINAL"),
      {
        usageEvent: {
          details: { delta: { input: { speechTokens: 50 }, output: { speechTokens: 9 } } },
        },
      },
    ]);
  }

  async stop(): Promise<void> {
    const server = this.server;
    if (!server) return;
    for (const stream of this.sockets) stream.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private readonly sockets = new Set<ServerHttp2Stream>();

  private words(role: string, content: string, stage = "FINAL"): NovaEvent[] {
    const contentId = `${role}-${stage}`;
    const additionalModelFields = JSON.stringify({ generationStage: stage });
    return [
      { contentStart: { contentId, type: "TEXT", role, additionalModelFields } },
      { textOutput: { contentId, role, content } },
      { contentEnd: { contentId, type: "TEXT", stopReason: "END_TURN" } },
    ];
  }

  private open(stream: ServerHttp2Stream, path: string, authorization: string | undefined): void {
    const opened: NovaStandInStream = {
      path,
      authorization,
      received: [],
      ended: false,
      send: (events) => {
        for (const event of events)
          stream.write(
            this.codec.encode({
              headers: {
                ":message-type": { type: "string", value: "event" },
                ":event-type": { type: "string", value: "chunk" },
                ":content-type": { type: "string", value: "application/json" },
              },
              body: fromUtf8(
                JSON.stringify({
                  bytes: Buffer.from(JSON.stringify({ event })).toString("base64"),
                }),
              ),
            }),
          );
      },
    };
    this.streams.push(opened);
    this.sockets.add(stream);
    stream.on("error", () => {});
    stream.on("close", () => {
      opened.ended = true;
      this.sockets.delete(stream);
    });
    stream.respond({ ":status": 200, "content-type": "application/vnd.amazon.eventstream" });
    let rest = Buffer.alloc(0);
    stream.on("data", (data: Buffer) => {
      rest = Buffer.concat([rest, data]);
      while (rest.length >= 4 && rest.length >= rest.readUInt32BE(0)) {
        const size = rest.readUInt32BE(0);
        const signed = this.codec.decode(rest.subarray(0, size));
        rest = rest.subarray(size);
        // AWS's client ends its side with an empty signed frame.
        if (signed.body.length > 0) this.heard(opened, this.codec.decode(signed.body).body);
      }
    });
    stream.on("end", () => {
      opened.ended = true;
      stream.end();
    });
  }

  private heard(stream: NovaStandInStream, body: Uint8Array): void {
    const { bytes } = JSON.parse(toUtf8(body)) as { bytes: string };
    const { event } = JSON.parse(Buffer.from(bytes, "base64").toString("utf8")) as {
      event: NovaEvent;
    };
    stream.received.push(event);
    const start = event.contentStart;
    if (start?.type === "TEXT" && start.role === "USER" && start.interactive === true)
      this.answering = stream;
    if (event.textInput && this.answering === stream) {
      this.answering = undefined;
      if (event.textInput.content === SAMPLE_WORDS) {
        this.say(SAMPLE_LINE, stream, sampleSpeech(4_000));
        return;
      }
      // i18n-exempt: a stand-in's fixed words
      this.say("On it.", stream);
      this.askForWork(String(event.textInput.content), stream);
    }
    if (event.toolResult)
      this.say((JSON.parse(String(event.toolResult.content)) as { result: string }).result, stream);
  }

  /** The stream whose typed words are about to come. */
  private answering: NovaStandInStream | undefined;
}
