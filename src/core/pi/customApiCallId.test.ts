import type { ServerResponse } from "node:http";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import { Type } from "typebox";
import { describe, expect, it } from "vitest";
import {
  beginAnthropicStream,
  finishAnthropicStream,
  writeAnthropicText,
  writeAnthropicToolUse,
} from "../../../tests/helpers/anthropicDialect";
import {
  customChatCall,
  customChatText,
  customResponsesCall,
  customResponsesText,
} from "../../../tests/helpers/customApiDialect";
import { checkCustomApiModel } from "./customApiCheck";
import { type CustomApiProtocol, generateCustomApi } from "./customApiProtocol";
import type { CustomApiTransport } from "./customApiTransport";

/**
 * Outside issues #665 and #1781: a server's tool call id is its own text. The
 * connection check, a crewmate's turn and a saved conversation accept it and
 * send it back unchanged, whatever its length or punctuation.
 */

const TOKEN = "FIRSTMATE_CUSTOM_API_OK";
const PROTOCOLS = ["openai-completions", "openai-responses", "anthropic-messages"] as const;
const letters = (count: number) =>
  "abcdefghijklmnopqrstuvwxyz".repeat(count / 26 + 1).slice(0, count);

function anthropic(write: (response: ServerResponse) => void): string {
  let sent = "";
  const response = {
    writeHead() {},
    write(chunk: string) {
      sent += chunk;
    },
    end() {},
  };
  write(response as unknown as ServerResponse);
  return sent;
}

function callReply(protocol: CustomApiProtocol, id: string): string {
  const args = { text: TOKEN };
  if (protocol === "openai-completions")
    return customChatCall("firstmate_echo", JSON.stringify(args), id);
  if (protocol === "openai-responses")
    return customResponsesCall("firstmate_echo", JSON.stringify(args), id);
  return anthropic((response) => {
    beginAnthropicStream(response, 9, 1);
    writeAnthropicToolUse(response, 0, { id, name: "firstmate_echo", args });
    finishAnthropicStream(response, "tool_use", 9);
  });
}

function textReply(protocol: CustomApiProtocol): string {
  if (protocol === "openai-completions") return customChatText(TOKEN);
  if (protocol === "openai-responses") return customResponsesText(TOKEN);
  return anthropic((response) => {
    beginAnthropicStream(response, 9, 2);
    writeAnthropicText(response, 0, TOKEN);
    finishAnthropicStream(response, "end_turn", 9);
  });
}

type Item = Record<string, unknown>;
/** The ids a request carries on its calls and on their results, where each protocol puts them. */
function sentIds(protocol: CustomApiProtocol, body: { messages?: Item[]; input?: Item[] }) {
  const items = body.messages ?? body.input ?? [];
  if (protocol === "openai-completions")
    return {
      calls: items.flatMap((item) => ((item.tool_calls as Item[]) ?? []).map((call) => call.id)),
      results: items.filter((item) => item.role === "tool").map((item) => item.tool_call_id),
    };
  if (protocol === "openai-responses")
    return {
      calls: items.filter((item) => item.type === "function_call").map((item) => item.call_id),
      results: items
        .filter((item) => item.type === "function_call_output")
        .map((item) => item.call_id),
    };
  const parts = items.flatMap((item) => (Array.isArray(item.content) ? item.content : []));
  return {
    calls: parts.filter((part) => part.type === "tool_use").map((part) => part.id),
    results: parts.filter((part) => part.type === "tool_result").map((part) => part.tool_use_id),
  };
}

function server(protocol: CustomApiProtocol, id: string) {
  const requests: ReturnType<typeof sentIds>[] = [];
  const transport: CustomApiTransport = {
    async request(_operation, raw) {
      const seen = sentIds(protocol, JSON.parse(raw ?? "{}"));
      requests.push(seen);
      return new Response(seen.results.length ? textReply(protocol) : callReply(protocol, id), {
        headers: { "Content-Type": "text/event-stream" },
      });
    },
    assertSafeOutput() {},
    close() {},
  };
  return { requests, transport };
}

const shared = (protocol: CustomApiProtocol) =>
  ({
    protocol,
    model: "stand-in-model",
    limits: { context: 32_768, output: 4_096 },
    storage: { kind: "no-store" },
  }) as const;

async function check(protocol: CustomApiProtocol, id: string) {
  const { requests, transport } = server(protocol, id);
  await checkCustomApiModel(
    {
      ...shared(protocol),
      baseUrl: "https://proxy.example.com/v1",
      mode: "public",
      credential: { kind: "bearer", key: "synthetic-key" },
      credentialRevision: "test-revision",
      textOnly: true,
    },
    undefined,
    () => transport,
  );
  return requests;
}

/** One tool call and its result through the reader every turn uses, the second request holding the first's reply as history. */
async function callAndAnswer(protocol: CustomApiProtocol, id: string) {
  const { requests, transport } = server(protocol, id);
  const system = {
    systemPrompt: "Synthetic instructions.",
    tools: [
      {
        name: "firstmate_echo",
        description: "Echo.",
        parameters: Type.Object({ text: Type.String() }),
      },
    ],
  };
  const user = { role: "user" as const, content: "Go.", timestamp: 0 };
  const input = { ...shared(protocol), provider: "custom" };
  const reply = await generateCustomApi(transport, {
    ...input,
    context: normalizeContext({ ...system, messages: [user] }),
  });
  const call = reply.content.find((block) => block.type === "toolCall");
  if (!call) throw new Error("Expected a tool call");
  await generateCustomApi(transport, {
    ...input,
    context: normalizeContext({
      ...system,
      messages: [
        user,
        reply,
        {
          role: "toolResult",
          toolCallId: call.id,
          toolName: call.name,
          content: [{ type: "text", text: TOKEN }],
          isError: false,
          timestamp: 1,
        },
      ],
    }),
  });
  return requests;
}

const ACCEPTED = [
  ["129 letters", letters(129)],
  ["256 letters", letters(256)],
  ["4,096 letters", letters(4_096)],
  ["a dot and a colon", "functions.read:0"],
  ["a space and quotes", `call 1 "a" 'b' \\`],
  ["a thought signature past 65,536 characters", `call_1__thought__${letters(130_000)}`],
  // The Responses reader joins its own item id to the call's, so the whole is longer by "|fc_1".
  ["the most characters", letters(524_288 - "|fc_1".length)],
] as const;

describe.each(PROTOCOLS)("a server's tool call id on %s", (protocol) => {
  it.each(ACCEPTED)("passes the check and returns unchanged with %s", async (_name, id) => {
    const answered = (await check(protocol, id)).filter((request) => request.results.length > 0);
    expect(answered.length).toBeGreaterThan(0);
    for (const request of answered) expect(request).toEqual({ calls: [id], results: [id] });
  });

  it.each(ACCEPTED)("returns unchanged from history with %s", async (_name, id) => {
    expect(await callAndAnswer(protocol, id)).toEqual([
      { calls: [], results: [] },
      { calls: [id], results: [id] },
    ]);
  });
});

it("refuses a Responses call id holding the character Pi joins its item id with, since only part of it would return", async () => {
  await expect(check("openai-responses", "call|1")).rejects.toMatchObject({
    category: "incompatible",
  });
  expect((await callAndAnswer("openai-completions", "call|1")).at(-1)).toEqual({
    calls: ["call|1"],
    results: ["call|1"],
  });
});

/** The rule for every id, with a fixed seed: any printable ASCII id goes back as it came. */
it("returns any printable ASCII id unchanged on its call and its result", async () => {
  let state = 0x665;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  for (let n = 0; n < 600; n++) {
    const protocol = PROTOCOLS[n % 3] as CustomApiProtocol;
    const length = 1 + Math.floor(2 ** (next() * 12));
    let id = Array.from({ length }, () => String.fromCharCode(0x20 + Math.floor(next() * 95))).join(
      "",
    );
    if (protocol === "openai-responses") id = id.replaceAll("|", ":");
    expect((await callAndAnswer(protocol, id)).at(-1), `${protocol} ${JSON.stringify(id)}`).toEqual(
      {
        calls: [id],
        results: [id],
      },
    );
  }
});
