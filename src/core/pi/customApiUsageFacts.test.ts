import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Type } from "typebox";
import { afterEach, describe, expect, it } from "vitest";
import {
  type LitellmGateway,
  startLitellmGateway,
} from "../../../tests/helpers/litellmClaudeGateway";
import type { SessionEvent } from "../session/session";
import { boundTool } from "../session/tools";
import { fixture, input, vault } from "./customApiAccountsFixture";
import { createPiSessionFactory } from "./session";

/**
 * Claude Code OTLP parity: each request's usage names the reasoning level it
 * was sent, and a custom connection's model names the provider the usage
 * report gives it, the one stated on its line, else its protocol's.
 */

const servers: LitellmGateway[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

describe("a custom connection session's usage", () => {
  it("names each request's sent level and the model's stated or protocol provider", async () => {
    // A Chat gateway that streams reasoning as reasoning_content, as vLLM-style servers do.
    const server = await startLitellmGateway({ noThinkingBlocks: true });
    servers.push(server);
    const world = vault();
    const line = { context: 131_072, output: 16_384, cacheRetention: "none" as const };
    const pro = "deepseek/deepseek-v4-pro";
    // A LiteLLM proxy in front of Vertex AI that refuses reasoning_effort for a Gemini model
    // takes the level in a per-level thinking_config block (docs/custom-api.md, "Request fields").
    const thinkingLevel = (level: string) => ({ thinking_config: { thinking_level: level } });
    const draft = world.vault.customPrepare({
      ...input(server.baseUrl, "openai-completions"),
      models: [
        {
          id: pro,
          // As a connection file states it: the server's top level answers to "max".
          statedReasoning: {
            thinkingLevelMap: { low: "low", medium: "medium", high: "max" },
            compat: { supportsReasoningEffort: true },
          },
          providerName: "baseten",
          ...line,
        },
        {
          id: "gemini-model",
          statedReasoning: {
            thinkingLevelMap: {
              off: null,
              minimal: null,
              low: "low",
              medium: "medium",
              high: "high",
            },
            compat: { supportsReasoningEffort: false },
          },
          requestFields: {
            samplingParamsByThinkingLevel: {
              low: thinkingLevel("low"),
              medium: thinkingLevel("medium"),
              high: thinkingLevel("high"),
            },
          },
          ...line,
        },
        { id: "qwen3:4b", ...line },
      ],
    });
    for (const id of [pro, "gemini-model", "qwen3:4b"])
      expect((await world.vault.customCheck(draft.draftId ?? "", id)).models).toEqual(
        expect.arrayContaining([expect.objectContaining({ id, checked: true })]),
      );
    const account = await world.vault.customSave(draft.draftId ?? "", false);
    const runtime = await world.vault.runtimeFor(account.id);
    const factory = createPiSessionFactory({ agentDir: join(world.paths.userData, "agent") });
    const usageOf = async (model: string, level: "high", turns: "rolling" | "one" = "rolling") => {
      const session = await factory.open({
        machine: "local",
        owner: "synthetic-session",
        cwd: world.paths.userData,
        binding: { backend: "pi", accountId: account.id, runtime },
        model: { provider: account.providerId, id: model },
        thinking: { level },
        instructions: { base: "Synthetic session instruction" },
        builtins: "none",
        tools: [
          boundTool({
            name: "firstmate_echo",
            label: "Synthetic echo",
            description: "Echo a synthetic value in memory",
            parameters: Type.Object({ text: Type.String() }),
            run: ({ text }) => ({ text }),
          }),
        ],
        shape:
          turns === "one"
            ? { turns: "one" }
            : { turns: "rolling", record: { dir: join(world.paths.userData, "sessions") } },
      });
      const events: SessionEvent[] = [];
      session.subscribe((event) => events.push(event));
      const sentBefore = server.requests.length;
      try {
        await session.prompt("Synthetic tool work");
      } finally {
        session.dispose();
        await session.closed();
      }
      const sent = server.requests
        .slice(sentBefore)
        .map(({ body }) =>
          Object.fromEntries(
            ["reasoning_effort", "thinking_config"].flatMap((key) =>
              body[key] === undefined ? [] : [[key, body[key]]],
            ),
          ),
        );
      const usage = events.flatMap((event) =>
        event.type === "turn_end" && event.usage
          ? [{ effort: event.usage.effort, providerName: event.usage.providerName }]
          : [],
      );
      return { sent, usage };
    };

    // The tool call, then the answer after it: two requests, each its own usage.
    expect(await usageOf(pro, "high")).toEqual({
      sent: [{ reasoning_effort: "max" }, { reasoning_effort: "max" }],
      usage: [
        { effort: "max", providerName: "baseten" },
        { effort: "max", providerName: "baseten" },
      ],
    });
    // A one-shot session, as a decision check or a model question opens, names the same.
    expect(await usageOf(pro, "high", "one")).toEqual({
      sent: [{ reasoning_effort: "max" }, { reasoning_effort: "max" }],
      usage: [
        { effort: "max", providerName: "baseten" },
        { effort: "max", providerName: "baseten" },
      ],
    });
    // A model that takes its level in its own field reports that level.
    expect(await usageOf("gemini-model", "high")).toEqual({
      sent: [thinkingLevel("high"), thinkingLevel("high")],
      usage: [
        { effort: "high", providerName: "openai" },
        { effort: "high", providerName: "openai" },
      ],
    });
    // A model with no reasoning setting keeps its own level, and names its protocol's provider.
    expect(await usageOf("qwen3:4b", "high")).toEqual({
      sent: [{}, {}],
      usage: [
        { effort: "default", providerName: "openai" },
        { effort: "default", providerName: "openai" },
      ],
    });
    expect(server.refusals).toEqual([]);
  });

  it("names the provider on a compaction's usage too, which no reply carries", async () => {
    // A small window on a server that counts tokens compacts within a dozen long turns.
    const api = await fixture();
    const world = vault();
    const draft = world.vault.customPrepare({
      ...input(api.baseUrl, "openai-completions"),
      models: [{ id: "operator-model", context: 20_000, output: 4_000, providerName: "baseten" }],
    });
    await world.vault.customCheck(draft.draftId ?? "", "operator-model");
    const account = await world.vault.customSave(draft.draftId ?? "", false);
    const runtime = await world.vault.runtimeFor(account.id);
    const factory = createPiSessionFactory({ agentDir: join(world.paths.userData, "agent") });
    const session = await factory.open({
      machine: "local",
      owner: "synthetic-session",
      cwd: world.paths.userData,
      binding: { backend: "pi", accountId: account.id, runtime },
      model: { provider: account.providerId, id: "operator-model" },
      thinking: { level: "off" },
      instructions: { base: "Synthetic session instruction" },
      builtins: "none",
      tools: [],
      shape: { turns: "rolling", record: { dir: join(world.paths.userData, "sessions") } },
    });
    const events: SessionEvent[] = [];
    session.subscribe((event) => events.push(event));
    api.count();
    const paste = readFileSync(join(__dirname, "../../../docs/usage-report.md"), "utf8").slice(
      0,
      6_000,
    );
    const compaction = () =>
      events.find(
        (event) => event.type === "tool_end" && event.callId === "synthetic-session:compaction",
      );
    try {
      for (let turn = 1; turn <= 12 && !compaction(); turn++)
        await session.prompt(`Turn ${turn}:\n${paste}`);
    } finally {
      session.dispose();
      await session.closed();
    }
    expect(compaction()).toMatchObject({
      isError: false,
      usage: { providerName: "baseten" },
    });
    const named = events.flatMap((event) =>
      (event.type === "turn_end" || event.type === "tool_end") && event.usage
        ? [event.usage.providerName]
        : [],
    );
    expect(new Set(named)).toEqual(new Set(["baseten"]));
  });
});
