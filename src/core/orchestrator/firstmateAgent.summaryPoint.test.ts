import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import type { SummaryPoint } from "@shared/summaryPoint";
import { describe, expect, it } from "vitest";
import { setupWithFlagship } from "../../../tests/helpers/firstmateFlagship";
import { fakeClockEachTest } from "../../../tests/helpers/firstmateHarness";
import { seatCommandsNote } from "../axi/seatCommands";
import { compactionNow } from "../session/compaction";
import type { SessionSpec } from "../session/session";
import type { BoundTool } from "../session/tools";

// Intent: INF-15538's approved plan, part fm-summary-point: under Automatic the
// first mate summarizes after the same work as when its tools' schemas filled
// its context, its point lowered by the tool text it is no longer served, on
// Claude and on Pi alike; a number the person chose stays as set and a price
// step stays where it is.

fakeClockEachTest();

const BACKENDS = ["claude", "pi"] as const;

/** The seat the first mate on `backend` opens at the person's `point`. */
async function seat(
  backend: (typeof BACKENDS)[number],
  point?: SummaryPoint,
): Promise<SessionSpec> {
  const provider = backend === "claude" ? CLAUDE_PROVIDER_ID : "openai-codex";
  const model = backend === "claude" ? "claude-opus" : "gpt-5.5";
  const { agent, settings, specs } = setupWithFlagship({
    accounts: [{ id: "acct", providerId: provider, label: "One", enabled: true }],
    availableModels: [{ provider, id: model }],
    claudeSeat: true,
  });
  settings.setFirstmateModel({ provider, id: model });
  if (point !== undefined) settings.setSummaryPoint(point);
  await agent.converse("hello");
  const spec = specs[0] as SessionSpec;
  expect(spec.binding.backend).toBe(backend);
  return spec;
}

/** The tokens a tool takes as a provider is sent it, at four characters a token. */
const toolTokens = (tool: BoundTool) =>
  Math.ceil(
    JSON.stringify({
      name: tool.name,
      description: tool.description,
      input_schema: tool.parameters,
    }).length / 4,
  );
const sum = (tools: readonly BoundTool[]) => tools.reduce((all, tool) => all + toolTokens(tool), 0);

describe("the first mate's Automatic summary point", () => {
  it.each(BACKENDS)(
    "on %s comes sooner by the tool text it is not served, less what stands in for it",
    async (backend) => {
      const spec = await seat(backend);
      const commands = spec.appCommands ?? [];
      // The command list its prompt carries in place of the schemas.
      const list = seatCommandsNote(commands);
      expect(spec.instructions.base).toContain(list);
      const saved = sum(commands) - Math.ceil(list.length / 4) - sum(spec.tools);
      expect(saved).toBeGreaterThan(5_000);
      expect(compactionNow(spec.compaction)).toEqual({
        maxContextTokens: 300_000 - saved,
        belowPriceStep: true,
      });
    },
  );

  it.each(BACKENDS)("on %s leaves a point the person chose as set", async (backend) => {
    expect(compactionNow((await seat(backend, 200_000)).compaction)).toEqual({
      maxContextTokens: 200_000,
    });
    expect(compactionNow((await seat(backend, "model")).compaction)).toEqual({});
  });
});
