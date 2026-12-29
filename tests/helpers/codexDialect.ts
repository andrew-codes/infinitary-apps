import { mkdirSync, writeFileSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { zstdDecompressSync } from "node:zlib";
import { customCatalog } from "../../src/core/pi/customApiModels";
import { createModelRuntime } from "../../src/core/pi/modelRuntime";
import type { ModelRuntime } from "../../src/core/pi/types";

/**
 * A loopback stand-in for the ChatGPT sign-in's Codex service, spoken to by
 * Pi's own `openai-codex-responses` adapter over server-sent events, as the
 * app's ChatGPT models are. It never reads a sign-in: the runtime's key is a
 * made-up token naming a made-up account.
 */

/** One request the stand-in received. */
export type CodexRequest = {
  /** A summary call: Pi sends a summary with no tools, every turn with them. */
  summary: boolean;
  /** The output allowance Pi sent (`max_output_tokens`), after its clamp. */
  maxOutputTokens: number | undefined;
  /** The request's size in the stand-in's own count: four characters of its JSON body a token. */
  inputTokens: number;
  /** The body, decompressed. */
  raw: string;
};

/**
 * How the stand-in answers a request: `complete` ends it normally; `length`
 * stops it for length as the service does when it reaches the allowance,
 * reporting `output` tokens written; `silent` sends nothing at all, as a
 * service still reading a long request does, until the client gives up;
 * `refused` fails it with the service's HTTP status and error message;
 * `call` ends it with one call of the named tool, as the model asks for one.
 */
export type CodexAnswer =
  | { text: string; stop: "complete" }
  | { call: { name: string; arguments: object } }
  | { text: string; stop: "length"; output: number }
  | { silent: true }
  | { refused: { status: number; message: string } };

export type CodexStandIn = {
  url: string;
  requests: CodexRequest[];
  close(): Promise<void>;
};

/** The size of the last turn's request, summaries aside: how full the conversation is. */
export function filledTokens(service: CodexStandIn | undefined): number {
  return service?.requests.findLast((request) => !request.summary)?.inputTokens ?? 0;
}

/**
 * The tokens of the next update that fills a conversation: 10,000, then 1,000 once it holds
 * `near`. The seat's tool text is in every request and changes length with the app, so near a
 * limit a larger update can jump past the point its test waits for.
 */
export function fillingUpdate(service: CodexStandIn | undefined, near: number): number {
  return filledTokens(service) < near ? 10_000 : 1_000;
}

function frame(event: object): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

function writeAnswer(res: ServerResponse, answer: CodexAnswer, inputTokens: number): void {
  if ("silent" in answer) return;
  if ("call" in answer) {
    const call = {
      type: "function_call",
      id: "fc_1",
      call_id: "call_1",
      name: answer.call.name,
      arguments: JSON.stringify(answer.call.arguments),
      status: "completed",
    };
    const usage = { input_tokens: inputTokens, output_tokens: 8, total_tokens: inputTokens + 8 };
    const events = [
      { type: "response.created", response: { id: "resp_1", status: "in_progress" } },
      { type: "response.output_item.added", output_index: 0, item: call },
      { type: "response.output_item.done", output_index: 0, item: call },
      {
        type: "response.completed",
        response: { id: "resp_1", status: "completed", output: [call], usage },
      },
    ];
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(events.map(frame).join(""));
    return;
  }
  if ("refused" in answer) {
    res.writeHead(answer.refused.status, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { message: answer.refused.message } }));
    return;
  }
  const cut = answer.stop === "length";
  const output = cut ? answer.output : Math.max(1, Math.ceil(answer.text.length / 4));
  const item = {
    type: "message",
    id: "msg_1",
    role: "assistant",
    status: cut ? "incomplete" : "completed",
    content: [{ type: "output_text", text: answer.text, annotations: [] }],
  };
  const events = [
    { type: "response.created", response: { id: "resp_1", status: "in_progress" } },
    {
      type: "response.output_item.added",
      output_index: 0,
      item: { ...item, status: "in_progress", content: [] },
    },
    {
      type: "response.output_text.delta",
      output_index: 0,
      item_id: item.id,
      content_index: 0,
      delta: answer.text,
    },
    { type: "response.output_item.done", output_index: 0, item },
    {
      type: cut ? "response.incomplete" : "response.completed",
      response: {
        id: "resp_1",
        status: cut ? "incomplete" : "completed",
        ...(cut ? { incomplete_details: { reason: "max_output_tokens" } } : {}),
        output: [item],
        usage: {
          input_tokens: inputTokens,
          output_tokens: output,
          total_tokens: inputTokens + output,
        },
      },
    },
  ];
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.end(events.map(frame).join(""));
}

/** Start the stand-in; `answer` decides each reply from the request it reads. */
export async function startCodexStandIn(
  answer: (request: CodexRequest) => CodexAnswer,
): Promise<CodexStandIn> {
  const requests: CodexRequest[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      if (req.method !== "POST" || !req.url?.includes("/codex/responses")) {
        res.writeHead(404);
        res.end();
        return;
      }
      let body = Buffer.concat(chunks);
      if (req.headers["content-encoding"] === "zstd") body = zstdDecompressSync(body);
      const raw = body.toString("utf8");
      const parsed = JSON.parse(raw) as { tools?: unknown[]; max_output_tokens?: number };
      const request: CodexRequest = {
        summary: !(Array.isArray(parsed.tools) && parsed.tools.length > 0),
        maxOutputTokens: parsed.max_output_tokens,
        inputTokens: Math.ceil(raw.length / 4),
        raw,
      };
      requests.push(request);
      writeAnswer(res, answer(request), request.inputTokens);
    });
  });
  // No WebSocket: Pi falls back to server-sent events, as it does when a socket fails before its stream starts.
  server.on("upgrade", (_req, socket) => socket.destroy());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

function madeUpToken(): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64");
  return `${part({ alg: "none" })}.${part({ "https://api.openai.com/auth": { chatgpt_account_id: "acct-standin" } })}.sig`;
}

/**
 * A real Pi runtime, built the way the app builds one, whose one provider
 * serves the ChatGPT sign-in model `id` from the stand-in at `url`, with the
 * window, output allowance and price Pi's bundled catalog gives it.
 */
export async function codexStandInRuntime(
  url: string,
  store: string,
  provider: string,
  id: string,
): Promise<ModelRuntime> {
  const entry = customCatalog().find(
    (model) => model.provider === "openai-codex" && model.id === id,
  );
  if (!entry) throw new Error(`Pi's bundled catalog has no openai-codex model ${id}.`);
  mkdirSync(store, { recursive: true, mode: 0o700 });
  const modelsPath = join(store, "models.json");
  writeFileSync(
    modelsPath,
    JSON.stringify({
      providers: {
        [provider]: {
          name: "Codex stand-in",
          baseUrl: url,
          api: "openai-codex-responses",
          apiKey: madeUpToken(),
          models: [
            {
              id,
              name: id,
              input: ["text"],
              // The stand-in writes no reasoning.
              reasoning: false,
              contextWindow: entry.contextWindow,
              maxTokens: entry.maxTokens,
              cost: entry.cost,
            },
          ],
        },
      },
    }),
  );
  return createModelRuntime({
    authPath: join(store, "auth.json"),
    modelsPath,
    catalogBaseUrl: url,
  });
}
