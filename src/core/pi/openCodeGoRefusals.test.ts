import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { questionSessionSpec } from "../session/questionSession";
import type { SessionEvent } from "../session/session";
import { catalogRefreshesSettled, createModelRuntime } from "./modelRuntime";
import { createPiSessionFactory } from "./session";

/**
 * OpenCode Go's refusals of a spent allowance, as a session meets them (the
 * approved plan for its credits): the bodies OpenCode publishes in its own
 * repository (packages/console's provider-error tests), answered over HTTP
 * to a real session on a model of each request style Pi speaks to OpenCode
 * Go, so each is read from what Pi keeps of it.
 */

const STYLES = [
  { style: "anthropic-messages", model: "claude-haiku-5-5" },
  { style: "openai-completions", model: "kimi-k3" },
  { style: "openai-responses", model: "grok-4.7" },
  { style: "google-generative-ai", model: "gemini-4-argon" },
] as const;

const BUDGET_METADATA = { coverage: "models", resetsAt: "2026-11-01T00:00:00.000Z" };

const REFUSALS = [
  {
    says: "Use balance is off",
    status: 429,
    type: "GoUsageLimitError",
    message: "Go usage limit exceeded",
    metadata: { workspace: "wrk_go_limit", limitName: "5 hour" },
    creditsState: "off",
  },
  {
    says: "the balance is spent",
    status: 402,
    type: "CreditsError",
    message: "Your OpenCode Go limit is used up.",
    metadata: {
      workspace: "wrk_go",
      source: "go_balance",
      action: { kind: "add_balance", url: "https://opencode.ai/console/wrk_go/billing?credits=1" },
    },
    creditsState: "spent",
  },
  {
    says: "the budget is spent",
    status: 429,
    type: "BudgetLimitError",
    message: "A budget policy for this model has been reached.",
    metadata: BUDGET_METADATA,
    creditsState: "spent",
  },
] as const;

/** OpenCode answers a Google-style request in Google's own envelope, the type as an ErrorInfo's reason. */
function bodyOf(style: string, refusal: (typeof REFUSALS)[number]): unknown {
  const { status, type, message, metadata } = refusal;
  if (style !== "google-generative-ai")
    return { type: "error", error: { type, message }, metadata };
  return {
    error: {
      code: status,
      status: "RESOURCE_EXHAUSTED",
      message,
      details: [
        {
          "@type": "type.googleapis.com/google.rpc.ErrorInfo",
          reason: type,
          domain: "opencode.ai",
          metadata,
        },
      ],
    },
  };
}

const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const close of closers.splice(0)) await close();
  await catalogRefreshesSettled();
});

/** One turn on `model`, as a question or as the crew's rolling work, while OpenCode answers every request with this refusal. */
async function refusedTurn(
  model: string,
  status: number,
  body: unknown,
  turns: "one" | "rolling" = "rolling",
) {
  let requests = 0;
  const server = createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      if (request.method !== "POST") {
        response.writeHead(503);
        response.end();
        return;
      }
      requests += 1;
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closers.push(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const dir = scratchDir("infinitary-opencode-go-refusals-");
  mkdirSync(dir, { recursive: true });
  const authPath = join(dir, "auth.json");
  writeFileSync(authPath, JSON.stringify({ "opencode-go": { type: "api_key", key: "sk-go" } }), {
    mode: 0o600,
  });
  const modelsPath = join(dir, "models.json");
  writeFileSync(modelsPath, JSON.stringify({ providers: { "opencode-go": { baseUrl: base } } }));
  const runtime = await createModelRuntime({ authPath, modelsPath, catalogBaseUrl: base });
  const api = runtime.getModel("opencode-go", model)?.api;
  const events: SessionEvent[] = [];
  const spec = questionSessionSpec({
    homeDir: dir,
    binding: { backend: "pi", runtime },
    model: { provider: "opencode-go", id: model },
    instruction: "Answer with one word.",
  });
  const session = await createPiSessionFactory({ agentDir: join(dir, "agent") }).open(
    turns === "one" ? spec : { ...spec, shape: { turns, record: { dir: join(dir, "sessions") } } },
  );
  session.subscribe((event) => events.push(event));
  try {
    await session.prompt("What kind?").catch(() => {});
  } finally {
    session.dispose();
  }
  return {
    api,
    requests,
    cutOffs: events.flatMap((event) =>
      event.type === "turn_failed" ? [event.cutOff ?? "none"] : [],
    ),
  };
}

it("is asked once by a one-question session too", async () => {
  const budget = REFUSALS[2];
  const turn = await refusedTurn(
    "kimi-k3",
    budget.status,
    bodyOf("openai-completions", budget),
    "one",
  );
  expect(turn.requests).toBe(1);
});

describe.each(STYLES)("an OpenCode Go refusal of a $style request", ({ style, model }) => {
  it.each(REFUSALS)("says $says, and is asked once", async (refusal) => {
    const turn = await refusedTurn(model, refusal.status, bodyOf(style, refusal));
    expect(turn).toEqual({
      api: style,
      requests: 1,
      cutOffs: [{ class: "no_headroom", creditsState: refusal.creditsState }],
    });
  });

  // As a question, which sends a busy provider's request again only once.
  it("stays an ordinary failure when it is a plain rate limit", async () => {
    const turn = await refusedTurn(
      model,
      429,
      bodyOf(style, {
        ...REFUSALS[0],
        type: "RateLimitError",
        message: "Rate limit exceeded. Please try again later.",
      } as never),
      "one",
    );
    expect(turn).toEqual({ api: style, requests: 2, cutOffs: ["none"] });
  });
});
