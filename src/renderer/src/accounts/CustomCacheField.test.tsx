// Intent: outside issue #352, claim 6 (INF-9929's plan, part cache-reasons): the
// line under Cache retention names why its off options are off.
import type { CustomApiView } from "@shared/customApi";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CustomCacheField } from "./CustomCacheField";

const field = (protocol: CustomApiView["protocol"], reasoningProfile?: string) =>
  renderToStaticMarkup(
    <CustomCacheField
      name="gateway-model"
      value={undefined}
      reasoningProfile={reasoningProfile}
      profiles={[
        {
          id: "cerebras/gpt-oss-120b",
          label: "GPT OSS 120B",
          protocol: "openai-completions",
          cacheRetentions: ["none", "long"],
        },
        {
          id: "anthropic/claude-opus-5-5",
          label: "Claude Opus 5.5",
          protocol: "anthropic-messages",
          cacheRetentions: ["none", "short", "long"],
        },
      ]}
      protocol={protocol}
      locked={false}
      onChange={() => {}}
    />,
  );

describe("the Cache retention field's reason line", () => {
  it("names the profile that would turn the off options on", () => {
    expect(field("openai-responses")).toContain(
      "Short and Long need a profile that caches on Responses. The server may still cache on its own.",
    );
    expect(field("anthropic-messages")).toContain("Long needs a profile with a one-hour cache.");
    expect(field("openai-completions", "cerebras/gpt-oss-120b")).toContain(
      "This profile does not offer Short.",
    );
  });
  // Outside issue #1945: a Chat line in front of Claude may ask for the short cache.
  it("offers Short on Chat with no profile, starts at None and says what Short does", () => {
    const chat = field("openai-completions");
    expect(chat).toContain('<option value="none" selected="">None</option>');
    expect(chat).toContain('<option value="short">Short</option>');
    expect(chat).toContain('<option value="long" disabled="">Long</option>');
    expect(chat).toContain(
      "Short marks prompts for caching, which Claude behind a gateway needs. Save checks that the server accepts the marks. Long needs a profile with a one-hour cache.",
    );
    expect(field("openai-responses")).toContain('<option value="short" disabled="">Short</option>');
  });
  it("shows no line when the picked profile offers every option", () => {
    expect(field("anthropic-messages", "anthropic/claude-opus-5-5")).not.toContain(
      "data-custom-cache-reason",
    );
  });
});
