import { join } from "node:path";
import type { CustomApiConnectInput } from "@shared/customApi";
import { Type } from "typebox";
import { afterEach, describe, expect, it } from "vitest";
import {
  cacheMarks,
  type LitellmGateway,
  type LitellmGatewayOptions,
  startLitellmGateway,
} from "../../../tests/helpers/litellmClaudeGateway";
import { boundTool } from "../session/tools";
import { input, vault } from "./customApiAccountsFixture";
import { type CustomConnectionCandidate, checkCustomApiModel } from "./customApiCheck";
import { customCapabilities, customStatedCapabilities } from "./customApiModels";
import { CustomApiError } from "./customApiPolicy";
import { createPiSessionFactory } from "./session";

/**
 * Outside issue #1945: a Chat Completions connection to a gateway in front of
 * Claude got no prompt caching, since Claude caches only what a request marks
 * and no Chat line without a catalog profile could ask for the marks.
 */

const gateways: LitellmGateway[] = [];
afterEach(async () => {
  await Promise.all(gateways.splice(0).map((gateway) => gateway.close()));
});
async function gateway(options: LitellmGatewayOptions = {}) {
  const started = await startLitellmGateway({ strict: true, ...options });
  gateways.push(started);
  return started;
}
const MODEL = "claude-opus-5-5";
function candidate(baseUrl: string, extra: Partial<CustomConnectionCandidate> = {}) {
  return {
    protocol: "openai-completions",
    model: MODEL,
    baseUrl,
    mode: "local",
    credential: { kind: "bearer", key: "lab-key-not-a-real-key-0123456789" },
    credentialRevision: "lab-revision",
    limits: { context: 200_000, output: 32_000 },
    storage: { kind: "no-store" },
    ...extra,
  } satisfies CustomConnectionCandidate;
}
/** The cache marks each Chat request carried, in order. */
const marks = (server: LitellmGateway) =>
  server.requests
    .filter(({ path }) => path === "/v1/chat/completions")
    .map(({ body }) => cacheMarks(body));
async function refusal(check: Promise<unknown>) {
  const error = await check.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(CustomApiError);
  return error as CustomApiError;
}

describe("Save's check of a Chat line with no catalog profile", () => {
  const effort = customStatedCapabilities("openai-completions", { discovered: "effort" });
  it.each([
    ["Model's own", {}],
    ["Find when checking", { findReasoning: true }],
    ["reasoning a file stated or Find found", { capabilities: effort }],
  ])(
    "marks the prompt, the tools and the last message of every request at Short: %s",
    async (_name, line) => {
      const short = await gateway();
      await checkCustomApiModel(candidate(short.baseUrl, { ...line, cacheRetention: "short" }));
      expect(marks(short).length).toBeGreaterThan(1);
      expect(new Set(marks(short))).toEqual(new Set([3]));

      const none = await gateway();
      await checkCustomApiModel(candidate(none.baseUrl, line));
      expect(marks(none).length).toBeGreaterThan(1);
      expect(new Set(marks(none))).toEqual(new Set([0]));
    },
  );

  it("keeps the check of a line saved before Chat offered Short", () => {
    // The snapshot is hashed into the line's check: another list here would ask
    // for a fresh check of every line whose reasoning a file stated or Find found.
    for (const stated of [{ discovered: "effort" as const }, { compat: {} }])
      expect(customStatedCapabilities("openai-completions", stated).cacheRetentions).toEqual([
        "none",
      ]);
  });
});

describe("a server that refuses the marks", () => {
  it.each([
    ["Model's own", {}],
    ["Find when checking", { findReasoning: true }],
  ])("asks once more without them and names them: %s", async (_name, line) => {
    const server = await gateway({ refusesMarks: "any" });
    const error = await refusal(
      checkCustomApiModel(candidate(server.baseUrl, { ...line, cacheRetention: "short" })),
    );
    expect(error).toMatchObject({
      category: "server",
      status: 400,
      reason: "messages.0.content.0.cache_control: Extra inputs are not permitted",
      cacheRefused: true,
    });
    expect(error.settingsRefused).toBeUndefined();
    expect(marks(server)).toEqual([3, 0]);
  });

  it("names them when only a tool's result may not carry one", async () => {
    const server = await gateway({ refusesMarks: "tool-result" });
    const error = await refusal(
      checkCustomApiModel(candidate(server.baseUrl, { cacheRetention: "short" })),
    );
    expect(error).toMatchObject({ category: "server", cacheRefused: true });
    expect(marks(server)).toEqual([3, 3, 0]);
  });

  it("does not blame the marks when the server refuses the request without them too", async () => {
    const server = await gateway({ refuses: ["messages"] });
    const error = await refusal(
      checkCustomApiModel(candidate(server.baseUrl, { cacheRetention: "short" })),
    );
    expect(error).toMatchObject({ category: "server", status: 400 });
    expect(error.cacheRefused).toBeUndefined();
    expect(marks(server)).toEqual([3, 0]);
  });

  it("leaves a catalog profile's refusal to the profile", async () => {
    const server = await gateway({ refusesMarks: "any" });
    const profile = "openrouter/anthropic/claude-opus-5.5:batch";
    const error = await refusal(
      checkCustomApiModel(
        candidate(server.baseUrl, {
          cacheRetention: "short",
          capabilities: customCapabilities(
            "openai-completions",
            profile,
            undefined,
            server.baseUrl,
          ),
        }),
      ),
    );
    expect(error).toMatchObject({ settingsRefused: true });
    expect(error.cacheRefused).toBeUndefined();
  });
});

describe("through the account owner", () => {
  const connect = (
    baseUrl: string,
    line: Partial<CustomApiConnectInput["models"][number]>,
  ): CustomApiConnectInput => {
    const { mode: _mode, ...rest } = input(baseUrl, "openai-completions");
    return { ...rest, models: [{ id: MODEL, context: 200_000, output: 32_000, ...line }] };
  };

  it("sends the marks on every request of a saved line's turns at Short, and none at None", async () => {
    for (const [cacheRetention, sent] of [
      ["short", 3],
      ["none", 0],
    ] as const) {
      const server = await gateway({
        reply: (body) =>
          JSON.stringify(body.messages).includes('"role":"tool"')
            ? { text: "Done." }
            : { call: { name: "lab_echo", args: '{"text":"hello"}' } },
      });
      const world = vault();
      const draft = await world.vault.customConnect(
        connect(server.baseUrl, { reasoningChoice: "own", cacheRetention }),
      );
      const draftId = draft.view?.draftId ?? "";
      expect((await world.vault.customCheck(draftId, MODEL)).models[0]).toMatchObject({
        checked: true,
      });
      const account = await world.vault.customSave(draftId, false);
      const runtime = await world.vault.runtimeFor(account.id);
      const factory = createPiSessionFactory({ agentDir: join(world.paths.userData, "agent") });
      const session = await factory.open({
        machine: "local",
        owner: "synthetic-session",
        cwd: world.paths.userData,
        binding: { backend: "pi", accountId: account.id, runtime },
        model: { provider: account.providerId, id: MODEL },
        thinking: { level: "high" },
        instructions: { base: "Synthetic session instruction" },
        builtins: "none",
        tools: [
          boundTool({
            name: "lab_echo",
            label: "Synthetic echo",
            description: "Echo a synthetic value in memory",
            parameters: Type.Object({ text: Type.String() }),
            run: ({ text }) => ({ text }),
          }),
        ],
        shape: { turns: "rolling", record: { dir: join(world.paths.userData, "sessions") } },
      });
      const before = marks(server).length;
      try {
        await session.prompt("Synthetic tool work");
      } finally {
        session.dispose();
        await session.closed();
      }
      // The tool call, then the answer after its result.
      expect(marks(server).slice(before)).toEqual([sent, sent]);
    }
  });

  it("tells the form the marks were refused, and saves the line at None", async () => {
    const server = await gateway({ refusesMarks: "any" });
    const world = vault();
    const draft = await world.vault.customConnect(
      connect(server.baseUrl, { reasoningChoice: "own", cacheRetention: "short" }),
    );
    const refused = (await world.vault.customCheck(draft.view?.draftId ?? "", MODEL)).models[0];
    expect(refused).toMatchObject({ checked: false, category: "server", cacheRefused: true });

    const none = await world.vault.customConnect({
      ...connect(server.baseUrl, { reasoningChoice: "own", cacheRetention: "none" }),
      sourceDraftId: draft.view?.draftId,
    });
    const kept = (await world.vault.customCheck(none.view?.draftId ?? "", MODEL)).models[0];
    expect(kept).toMatchObject({ checked: true });
    expect(kept?.cacheRefused).toBeUndefined();
  });
});
