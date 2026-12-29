import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import { Type } from "typebox";
import { expect, it } from "vitest";
import { customChatCall, customChatText } from "../../../tests/helpers/customApiDialect";
import { customPiModel, customStatedCapabilities } from "./customApiModels";
import { type CustomGeneration, generateCustomApi } from "./customApiProtocol";
import { piCardWriter } from "./piCardWriter";

// The card-header plan distinguishes an applied level on a custom connection from a model-managed one.
it("reads the effort actually sent for a custom card call and ignores the selected level on a fallback", async () => {
  const protocol = "openai-completions";
  const configured = customStatedCapabilities(protocol, { thinkingLevelMap: { medium: "low" } });
  for (const capabilities of [configured, undefined]) {
    const input: CustomGeneration = {
      protocol,
      model: "qwen3:4b",
      limits: { context: 32_768, output: 4096 },
      storage: { kind: "no-store" },
      reasoning: "medium",
      capabilities,
      context: normalizeContext({
        messages: [{ role: "user", content: "Which repo holds the panels plan?", timestamp: 0 }],
        tools: [
          {
            name: "emit_card",
            description: "Show a card",
            parameters: Type.Object({ title: Type.String() }),
          },
        ],
      }),
    };
    const sent: unknown[] = [];
    const reply = await generateCustomApi(
      {
        async request(_, body) {
          if (!body) throw new Error("No generation body");
          sent.push(JSON.parse(body).reasoning_effort);
          return new Response(
            customChatCall("emit_card", '{"title":"The panels plan is already in your project"}'),
            { headers: { "Content-Type": "text/event-stream" } },
          );
        },
        assertSafeOutput() {},
        close() {},
      },
      input,
    );
    const model = customPiModel(input);
    const catalog = {
      getModel: (_provider: string, id: string) => (id === model.id ? model : undefined),
    };
    expect(sent).toEqual([capabilities ? "low" : undefined]);
    expect(piCardWriter(reply, catalog, undefined, false)).toEqual({
      model: "qwen3:4b",
      modelEffort: capabilities ? "low" : "default",
    });
    expect(
      piCardWriter(
        { ...reply, responseModel: "qwen3:8b" },
        catalog,
        { provider: reply.provider, model: reply.model, level: "medium" },
        false,
      ),
    ).toEqual({ model: "qwen3:8b" });
    expect(
      piCardWriter({ ...reply, providerThinkingLevel: "high" }, catalog, undefined, false)
        ?.modelEffort,
    ).toBe("high");
    expect(
      piCardWriter(
        reply,
        { getModel: () => ({ ...model, baseUrl: "http://127.0.0.1:11434/v1" }) },
        undefined,
        true,
      )?.modelEffort,
    ).toBe(capabilities ? "low" : undefined);
  }
});

// A gateway that refuses reasoning_effort takes the level in a per-level field (docs/custom-api.md,
// "Request fields"); the usage report names that level, and none Pi did not send.
it("reads a custom model's per-level fields as the level only when Pi sent that level", async () => {
  const protocol = "openai-completions";
  const thinkingLevel = (level: string) => ({ thinking_config: { thinking_level: level } });
  const configured = customStatedCapabilities(protocol, {
    thinkingLevelMap: { off: null, minimal: null, low: "low", medium: "medium", high: "high" },
    compat: { supportsReasoningEffort: false },
  });
  for (const capabilities of [configured, undefined]) {
    const input: CustomGeneration = {
      protocol,
      model: "gemini-model",
      limits: { context: 32_768, output: 4096 },
      storage: { kind: "no-store" },
      reasoning: "medium",
      capabilities,
      requestFields: {
        samplingParamsByThinkingLevel: {
          off: thinkingLevel("none"),
          medium: thinkingLevel("medium"),
        },
      },
      context: normalizeContext({
        messages: [{ role: "user", content: "Which repo holds the panels plan?", timestamp: 0 }],
      }),
    };
    const sent: unknown[] = [];
    const reply = await generateCustomApi(
      {
        async request(_, body) {
          if (!body) throw new Error("No generation body");
          const { reasoning_effort, thinking_config } = JSON.parse(body);
          sent.push({ reasoning_effort, thinking_config });
          return new Response(customChatText("The panels plan is already in your project"), {
            headers: { "Content-Type": "text/event-stream" },
          });
        },
        assertSafeOutput() {},
        close() {},
      },
      input,
    );
    const model = customPiModel(input);
    const catalog = {
      getModel: (_provider: string, id: string) => (id === model.id ? model : undefined),
    };
    // With no reasoning setting Pi sends no level, so it merges the off level's fields.
    expect(sent).toEqual([
      {
        reasoning_effort: undefined,
        thinking_config: { thinking_level: capabilities ? "medium" : "none" },
      },
    ]);
    expect(piCardWriter(reply, catalog, undefined, false)?.modelEffort).toBe(
      capabilities ? "medium" : "default",
    );
  }
});
