import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { zstdDecompressSync } from "node:zlib";
import type { AssistantMessage, Context, Model } from "@earendil-works/pi-ai";
import { streamSimple as streamCodex } from "@earendil-works/pi-ai/api/openai-codex-responses";
import { OPENAI_CODEX_MODELS } from "@earendil-works/pi-ai/providers/openai-codex.models";
import { afterEach, describe, expect, it } from "vitest";
import { responseFrame, sendCustomStream } from "../../../tests/helpers/customApiDialect";
import type { PersistentAsk, PersistentSelection, SessionSpec } from "../session/session";
import { type PersistentState, persistentRuntime } from "./crewPersistent";
import type { ModelRuntime } from "./types";

/**
 * OpenAI's Persistent reasoning level for crew conversations (INF-16713's
 * approved plan, part persistent-level, item 4: "Pi opens at Max; a
 * per-session request hook sends reasoning.effort disabled and rewrites
 * configuration_update items the same way ... crew turns only, never
 * summaries"; item 6: "a refusal before any output ... runs Max on the same
 * model and account"; item 5: "past the deadline, a configuration_update
 * returns the session to Max"). Each request goes through Pi's real Codex
 * client to a local socket; the refusal is the one Codex gave a ChatGPT
 * sign-in for an effort it does not take in INF-16722's live check.
 */

/** Codex's own refusal of `reasoning.effort` "persistent", inside the opened stream (INF-16722). */
const CODEX_EFFORT_REFUSAL = {
  type: "error",
  error: {
    type: "invalid_request_error",
    code: null,
    message:
      "[ReasoningEffortParam] [reasoning.effort] [invalid_enum_value] Invalid value: 'persistent'. Supported values are: 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', and 'max'.",
    param: null,
  },
  status: 400,
};

const servers: Server[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

type Answer = (reply: ServerResponse) => void;

/** A local Codex endpoint answering each request in turn; `bodies` keeps what Pi sent. */
async function codex(answers: Answer[]) {
  const bodies: Record<string, unknown>[] = [];
  const server = createServer(async (request: IncomingMessage, reply) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks);
    const text =
      request.headers["content-encoding"] === "zstd"
        ? zstdDecompressSync(raw).toString("utf8")
        : raw.toString("utf8");
    bodies.push(JSON.parse(text) as Record<string, unknown>);
    const answer = answers[bodies.length - 1];
    if (!answer) throw new Error(`No answer for request ${bodies.length}`);
    answer(reply);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing endpoint address");
  return { baseUrl: `http://127.0.0.1:${address.port}`, bodies };
}

const item = {
  type: "message",
  id: "msg_1",
  role: "assistant",
  status: "completed",
  content: [{ type: "output_text", text: "one, two, three" }],
};

/** A completed reply, as Codex streams one. */
const answered: Answer = (reply) =>
  sendCustomStream(
    reply,
    [
      { type: "response.created", response: { id: "resp_1", status: "in_progress" } },
      {
        type: "response.output_item.added",
        output_index: 0,
        item: { ...item, status: "in_progress" },
      },
      {
        type: "response.output_text.delta",
        output_index: 0,
        item_id: item.id,
        content_index: 0,
        delta: "one, two, three",
      },
      { type: "response.output_item.done", output_index: 0, item },
      {
        type: "response.completed",
        response: {
          id: "resp_1",
          status: "completed",
          output: [item],
          usage: { input_tokens: 1000, output_tokens: 500 },
        },
      },
    ]
      .map(responseFrame)
      .join(""),
  );

/** Codex's effort refusal, before any output. */
const refused: Answer = (reply) =>
  sendCustomStream(reply, [CODEX_EFFORT_REFUSAL].map(responseFrame).join(""));

/** Output first, then the same error: a refusal after output. */
const refusedAfterOutput: Answer = (reply) =>
  sendCustomStream(
    reply,
    [
      { type: "response.created", response: { id: "resp_1", status: "in_progress" } },
      {
        type: "response.output_item.added",
        output_index: 0,
        item: { ...item, status: "in_progress" },
      },
      {
        type: "response.output_text.delta",
        output_index: 0,
        item_id: item.id,
        content_index: 0,
        delta: "one, ",
      },
      CODEX_EFFORT_REFUSAL,
    ]
      .map(responseFrame)
      .join(""),
  );

const ACCOUNT = "acct_chatgpt";

/**
 * GPT-6.3 Astra reaches Pi from the pi.dev overlay; GPT-6.2 Astra is the
 * shipped catalog's closest definition, with the same levels and effort
 * updates, so it stands in under the newer id.
 */
function astra(baseUrl: string): Model<"openai-codex-responses"> {
  const model = OPENAI_CODEX_MODELS["gpt-6.2-astra"];
  if (!model) throw new Error("Pi's catalog no longer lists gpt-6.2-astra");
  return { ...model, id: "gpt-6.3-astra", baseUrl } as Model<"openai-codex-responses">;
}

/** A ChatGPT access token as Pi reads it: a JWT whose claim names the account. */
const TOKEN = [
  "e30",
  Buffer.from(
    JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "acct-1" } }),
  ).toString("base64url"),
  "sig",
].join(".");

/** A crew session's spec asking `ask` before each request, and what it recorded. */
function session(
  ask: () => PersistentAsk,
  {
    offered = true,
    now = () => 1_000,
    opens,
  }: { offered?: boolean | (() => boolean); now?: () => number; opens?: true } = {},
) {
  const recorded: PersistentSelection[] = [];
  const spec = {
    binding: { backend: "pi", accountId: ACCOUNT },
    persistent: {
      ask,
      record: (_model: unknown, s: PersistentSelection) => recorded.push(s),
      ...(opens ? { opens } : {}),
    },
  } as unknown as SessionSpec;
  const state: PersistentState = {};
  const offers: [string | undefined, string][] = [];
  const runtime = persistentRuntime(
    { streamSimple: streamCodex } as unknown as ModelRuntime,
    spec,
    state,
    (accountId, modelId) => {
      offers.push([accountId, modelId]);
      return typeof offered === "function" ? offered() : offered;
    },
    now,
  );
  return { runtime, recorded, state, offers };
}

const context: Context = {
  systemPrompt: "You are a test endpoint.",
  messages: [{ role: "user", content: "Count to three.", timestamp: 0 }],
};

async function ask(
  runtime: ModelRuntime,
  model: Model<"openai-codex-responses">,
  options: { cacheRetention?: "none"; reasoning?: "max" | "high"; on?: Context } = {},
): Promise<AssistantMessage> {
  return runtime
    .streamSimple(model, options.on ?? context, {
      apiKey: TOKEN,
      maxRetries: 0,
      transport: "sse",
      reasoning: options.reasoning ?? "max",
      ...(options.cacheRetention ? { cacheRetention: options.cacheRetention } : {}),
    } as never)
    .result();
}

const effortOf = (body: Record<string, unknown>) =>
  (body.reasoning as { effort?: string } | undefined)?.effort;
const updatesOf = (body: Record<string, unknown>) =>
  (body.input as { type?: string; reasoning?: { effort?: string } }[])
    .filter((entry) => entry.type === "configuration_update")
    .map((entry) => entry.reasoning?.effort);

/** A reply Pi kept, at the effort it sent. */
function assistantTurn(level: string, timestamp: number): AssistantMessage {
  return {
    role: "assistant",
    content: [{ type: "text", text: "one, two, three" }],
    api: "openai-codex-responses",
    provider: "openai-codex",
    model: "gpt-6.3-astra",
    providerThinkingLevel: level,
    usage: {
      input: 10,
      output: 5,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 15,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "stop",
    timestamp,
  } as AssistantMessage;
}

/** An earlier turn at High, which makes Pi send the conversation's Max as an update item. */
function afterHighTurn(): Context {
  const earlier = assistantTurn("high", 1);
  return {
    ...context,
    messages: [
      ...context.messages,
      earlier,
      { role: "user", content: "Again, to four.", timestamp: 2 },
    ],
  };
}

/** The conversation one exchange on: the reply Pi kept at Max, then a new ask. */
function laterStill(before: Context): Context {
  return {
    ...before,
    messages: [
      ...before.messages,
      assistantTurn("max", 3),
      { role: "user", content: "And five.", timestamp: 4 },
    ],
  };
}

describe("a crew conversation at Persistent", () => {
  it("sends its Max request as Persistent and records it", async () => {
    const endpoint = await codex([answered]);
    const { runtime, recorded, state, offers } = session(() => ({ until: 5_000 }));
    const reply = await ask(runtime, astra(endpoint.baseUrl));
    expect(reply.stopReason).toBe("stop");
    expect(effortOf(endpoint.bodies[0] ?? {})).toBe("disabled");
    expect(offers).toEqual([[ACCOUNT, "gpt-6.3-astra"]]);
    expect(recorded).toEqual([{ sent: "persistent", until: 5_000 }]);
    expect(state.sent).toBe("persistent");
  });

  it("rewrites a Max update item the same way, leaving another effort as Pi built it", async () => {
    const endpoint = await codex([answered]);
    const { runtime } = session(() => ({ until: 5_000 }));
    await ask(runtime, astra(endpoint.baseUrl), { on: afterHighTurn() });
    const body = endpoint.bodies[0] ?? {};
    expect(effortOf(body)).toBe("high");
    expect(updatesOf(body)).toEqual(["disabled"]);
  });

  it("leaves a summary at Max", async () => {
    const endpoint = await codex([answered]);
    const { runtime, recorded } = session(() => ({ until: 5_000 }));
    await ask(runtime, astra(endpoint.baseUrl), { cacheRetention: "none" });
    expect(effortOf(endpoint.bodies[0] ?? {})).toBe("max");
    expect(recorded).toEqual([]);
  });

  it("leaves a request at another level as Pi built it", async () => {
    const endpoint = await codex([answered]);
    const { runtime, recorded } = session(() => ({ until: 5_000 }));
    await ask(runtime, astra(endpoint.baseUrl), { reasoning: "high" });
    expect(effortOf(endpoint.bodies[0] ?? {})).toBe("high");
    expect(recorded).toEqual([]);
  });

  it("sends Max and records nothing when the task asks for no Persistent", async () => {
    const endpoint = await codex([answered]);
    const { runtime, recorded } = session(() => undefined);
    await ask(runtime, astra(endpoint.baseUrl));
    expect(effortOf(endpoint.bodies[0] ?? {})).toBe("max");
    expect(recorded).toEqual([]);
  });

  it("sends Max with the reason when the account's list no longer names Persistent", async () => {
    const endpoint = await codex([answered]);
    const { runtime, recorded, state } = session(() => ({ until: 5_000 }), { offered: false });
    await ask(runtime, astra(endpoint.baseUrl));
    expect(effortOf(endpoint.bodies[0] ?? {})).toBe("max");
    expect(recorded).toEqual([
      {
        sent: "max",
        reason: "this account's model list does not name Persistent for this model now",
      },
    ]);
    expect(state.sent).toBe("max");
  });

  it("runs the turn again at Max on the same model after a refusal before any output, and stays there", async () => {
    const endpoint = await codex([refused, answered, answered]);
    const { runtime, recorded, state } = session(() => ({ until: 5_000 }));
    const model = astra(endpoint.baseUrl);
    const reply = await ask(runtime, model);
    expect(reply.stopReason).toBe("stop");
    expect(endpoint.bodies.map(effortOf)).toEqual(["disabled", "max"]);
    expect(endpoint.bodies.map((body) => body.model)).toEqual(["gpt-6.3-astra", "gpt-6.3-astra"]);
    expect(recorded).toEqual([
      { sent: "persistent", until: 5_000 },
      { sent: "max", until: 5_000, reason: "OpenAI refused Persistent before any output" },
    ]);
    await ask(runtime, model);
    expect(endpoint.bodies.map(effortOf)).toEqual(["disabled", "max", "max"]);
    expect(state.sent).toBe("max");
  });

  it("never replays a turn whose refusal came after output", async () => {
    const endpoint = await codex([refusedAfterOutput]);
    const { runtime, recorded } = session(() => ({ until: 5_000 }));
    const reply = await ask(runtime, astra(endpoint.baseUrl));
    expect(reply.stopReason).toBe("error");
    expect(endpoint.bodies).toHaveLength(1);
    expect(recorded).toEqual([{ sent: "persistent", until: 5_000 }]);
  });

  it("returns to Max past the deadline with one update where the conversation stood, kept on later requests", async () => {
    let clock = 1_000;
    const endpoint = await codex([answered, answered, answered]);
    const { runtime, recorded } = session(() => ({ until: 5_000 }), { now: () => clock });
    const model = astra(endpoint.baseUrl);
    await ask(runtime, model);
    clock = 6_000;
    const later = afterHighTurn();
    await ask(runtime, model, { on: later });
    const past = endpoint.bodies[1] ?? {};
    // Pi built this request with the High turn's baseline and one Max update at its end.
    expect(effortOf(past)).toBe("high");
    expect(updatesOf(past)).toEqual(["disabled", "max"]);
    const input = past.input as unknown[];
    expect(input.at(-1)).toEqual({ type: "configuration_update", reasoning: { effort: "max" } });
    // The next request holds the reply to the one before, which Pi kept at Max.
    await ask(runtime, model, { on: laterStill(later) });
    const next = endpoint.bodies[2] ?? {};
    // The return to Max stays where it was first put, so the cached start is kept.
    expect((next.input as unknown[]).slice(0, input.length)).toEqual(input);
    expect(recorded).toEqual([
      { sent: "persistent", until: 5_000 },
      { sent: "max", until: 5_000, reason: "the Persistent time budget ended" },
    ]);
  });

  it("sends a conversation that never ran at Persistent at Max past the deadline", async () => {
    const endpoint = await codex([answered]);
    const { runtime } = session(() => ({ until: 5_000 }), { now: () => 6_000 });
    await ask(runtime, astra(endpoint.baseUrl));
    const body = endpoint.bodies[0] ?? {};
    expect(effortOf(body)).toBe("max");
    expect(updatesOf(body)).toEqual([]);
  });

  it("records its return to Max when the task stops asking Persistent, keeping the cached start", async () => {
    // INF-16723 review finding F2: the record names what runs.
    let asked: PersistentAsk = { until: 5_000 };
    const endpoint = await codex([answered, answered, answered]);
    const { runtime, recorded, state } = session(() => asked);
    const model = astra(endpoint.baseUrl);
    await ask(runtime, model);
    asked = undefined;
    const later = afterHighTurn();
    await ask(runtime, model, { on: later });
    const returned = endpoint.bodies[1] ?? {};
    expect(updatesOf(returned)).toEqual(["disabled", "max"]);
    // INF-16723 review finding F10: the request after next keeps that start too.
    await ask(runtime, model, { on: laterStill(later) });
    const input = returned.input as unknown[];
    expect(((endpoint.bodies[2] ?? {}).input as unknown[]).slice(0, input.length)).toEqual(input);
    expect(recorded).toEqual([{ sent: "persistent", until: 5_000 }, { sent: "max" }]);
    expect(state.sent).toBe("max");
  });

  it("sends Pi's own Max body when OpenAI refuses a returned body before any output, and stays there", async () => {
    // INF-16723 review finding F11; plan part persistent-level, item 8: what no longer takes Persistent runs Max.
    let asked: PersistentAsk = { until: 5_000 };
    const endpoint = await codex([answered, refused, answered, answered]);
    const { runtime, recorded } = session(() => asked);
    const model = astra(endpoint.baseUrl);
    await ask(runtime, model);
    asked = undefined;
    const later = afterHighTurn();
    const reply = await ask(runtime, model, { on: later });
    expect(reply.stopReason).toBe("stop");
    expect(updatesOf(endpoint.bodies[1] ?? {})).toEqual(["disabled", "max"]);
    expect(updatesOf(endpoint.bodies[2] ?? {})).toEqual(["max"]);
    await ask(runtime, model, { on: laterStill(later) });
    expect(updatesOf(endpoint.bodies[3] ?? {})).toEqual(["max"]);
    expect(effortOf(endpoint.bodies[3] ?? {})).toBe("high");
    expect(recorded).toEqual([{ sent: "persistent", until: 5_000 }, { sent: "max" }]);
  });

  it("records Max on a resumed conversation that opened at Persistent once the task stops asking it", async () => {
    const endpoint = await codex([answered]);
    const { runtime, recorded } = session(() => undefined, { opens: true });
    await ask(runtime, astra(endpoint.baseUrl));
    expect(recorded).toEqual([{ sent: "max" }]);
  });
});

describe("every case of which crew request goes at Persistent", () => {
  // INF-16723 review finding F5, a bounded check over the rule of INF-16713's
  // plan part persistent-level: a request goes at Persistent only when the
  // task asks it, the account's list names it now, it is a Max crew request
  // and not a summary, before the deadline, and not after OpenAI refused it
  // in the same conversation.
  it("sends Persistent exactly when every condition holds, over all 64 cases", async () => {
    const wrong: string[] = [];
    let cases = 0;
    for (const chosen of [true, false])
      for (const offered of [true, false])
        for (const reasoning of ["max", "high"] as const)
          for (const summary of [false, true])
            for (const before of [true, false])
              for (const refusedEarlier of [false, true]) {
                cases++;
                const endpoint = await codex(
                  refusedEarlier ? [refused, answered, answered] : [answered],
                );
                let priming = refusedEarlier;
                let clock = 1_000;
                const { runtime, state } = session(
                  () => (priming || chosen ? { until: 5_000 } : undefined),
                  { offered: () => priming || offered, now: () => clock },
                );
                const model = astra(endpoint.baseUrl);
                // A refused first request: Codex refuses, the turn runs again at Max.
                if (refusedEarlier) await ask(runtime, model);
                priming = false;
                clock = before ? 1_000 : 6_000;
                const reply = await ask(runtime, model, {
                  reasoning,
                  ...(summary ? { cacheRetention: "none" as const } : {}),
                });
                const expected =
                  chosen && offered && reasoning === "max" && !summary && before && !refusedEarlier;
                const sent = effortOf(endpoint.bodies.at(-1) ?? {});
                const want = expected ? "disabled" : reasoning;
                if (
                  sent !== want ||
                  reply.stopReason !== "stop" ||
                  (expected && state.sent !== "persistent")
                )
                  wrong.push(
                    `chosen ${chosen}, offered ${offered}, ${reasoning}, summary ${summary}, before ${before}, refused ${refusedEarlier}: sent ${sent}`,
                  );
              }
    expect(cases).toBe(64);
    expect(wrong).toEqual([]);
  });

  // INF-16723 review finding F14, a bounded check over the return and fallback
  // rule (plan part persistent-level, items 5, 6 and 8): once a conversation ran
  // at Persistent, each of the two later requests sent here starts with the input
  // of the request before it and still sends Persistent's effort first, and a
  // refusal before any output of a body naming that effort goes once more as Pi
  // built it, as do the requests after it; a refusal of Pi's own body is the reply.
  it("keeps the cached start on two later requests and falls back once to Pi's own body, over all 16 cases", async () => {
    const namesPersistent = (body: Record<string, unknown>) =>
      effortOf(body) === "disabled" || updatesOf(body).includes("disabled");
    const startsWith = (body: Record<string, unknown>, before: Record<string, unknown>) => {
      const start = (before.input as unknown[]) ?? [];
      return (
        JSON.stringify((body.input as unknown[]).slice(0, start.length)) === JSON.stringify(start)
      );
    };
    const wrong: string[] = [];
    let cases = 0;
    for (const ranBefore of [true, false])
      for (const later of ["persistent", "none", "past", "unoffered"] as const)
        for (const refusal of [false, true]) {
          cases++;
          const endpoint = await codex(
            refusal ? [answered, refused, answered, answered] : [answered, answered, answered],
          );
          let asking: "first" | "later" = "first";
          let clock = 1_000;
          const { runtime } = session(
            () =>
              asking === "first"
                ? ranBefore
                  ? { until: 5_000 }
                  : undefined
                : later === "none"
                  ? undefined
                  : { until: 5_000 },
            { offered: () => asking === "first" || later !== "unoffered", now: () => clock },
          );
          const model = astra(endpoint.baseUrl);
          await ask(runtime, model);
          asking = "later";
          clock = later === "past" ? 6_000 : 1_000;
          const second = laterStill(context);
          const reply = await ask(runtime, model, { on: second });
          const named = later === "persistent" || ranBefore;
          const tried = endpoint.bodies[1] ?? {};
          const sentBefore = endpoint.bodies.at(-1) ?? {};
          await ask(runtime, model, { on: laterStill(second) });
          const next = endpoint.bodies.at(-1) ?? {};
          const fellBack = refusal && named;
          const ok =
            namesPersistent(tried) === named &&
            endpoint.bodies.length === (fellBack ? 4 : 3) &&
            (!fellBack || !namesPersistent(sentBefore)) &&
            (named && !refusal
              ? effortOf(next) === "disabled" && startsWith(next, tried)
              : !namesPersistent(next)) &&
            reply.stopReason === (refusal && !named ? "error" : "stop");
          if (!ok)
            wrong.push(
              `ran ${ranBefore}, later ${later}, refused ${refusal}: sent ${effortOf(tried)} ${updatesOf(tried)}, then ${effortOf(next)} ${updatesOf(next)}, ${endpoint.bodies.length} requests, ${reply.stopReason}`,
            );
        }
    expect(cases).toBe(16);
    expect(wrong).toEqual([]);
  });
});
