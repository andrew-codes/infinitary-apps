import { type LiveVoiceView, liveVoiceViewSchema } from "@shared/liveVoice";
import { expect, it } from "vitest";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import type { CoreDispatch } from "../dispatcher";

// Every live voice source beside the reachable list (`live-voice-catalog.md`):
// a view from before the change reads the Live voice list strictly, so it gets
// the list without `sources` and still reads its pick and voices, while a
// current view gets every source.

/** The list as a view from before the change reads it: the same shape, strict, without `sources`. */
const olderView = liveVoiceViewSchema.omit({ sources: true });

const grok = { source: "xai", model: "grok-voice-latest", name: "Grok Voice" } as const;

const listed: LiveVoiceView = {
  pick: { source: grok.source, model: grok.model },
  state: "ready",
  models: [grok],
  geminiKey: "none",
  approvals: { xai: 1 },
  approvalVersion: 1,
  check: { outcome: "passed" },
  tried: { source: grok.source, model: grok.model },
  sources: [
    {
      source: "xai",
      state: "ready",
      voices: [{ model: grok.model, name: grok.name, moves: "full" }],
    },
    { source: "gemini", state: "locked", reason: "no-key", voices: [] },
    {
      source: "openai",
      state: "locked",
      reason: "other-plan",
      voices: [{ model: "gpt-live-1.2", name: "GPT-Live 1.2", moves: "talks" }],
    },
    {
      source: "bedrock",
      state: "locked",
      reason: "no-profile",
      voices: [{ model: "amazon.nova-2-5-sonic", name: "Nova 2.5 Sonic", moves: "answers" }],
    },
    {
      source: "openrouter",
      state: "locked",
      reason: "no-account",
      voices: [{ model: "x-ai/grok-voice", name: "Grok Voice", moves: "full" }],
    },
  ],
};

it("leaves every source out for an older view, which still reads its pick, and gives a current view the whole list", async () => {
  const at = await home({ dispatch: (async () => listed) as CoreDispatch });
  const grant = await at.join();
  const older = await connectClient(grant, {
    changes: ["live-voice-sources", "live-voice-check-tried"],
  });
  const current = await connectClient(grant, {
    changes: ["live-voice-sources", "live-voice-check-tried", "live-voice-catalog"],
  });
  try {
    const asks = [
      ["inf:settings:live-voice", []],
      ["inf:settings:live-voice:set", [{ pick: listed.pick }]],
      ["inf:live-voice:key:set", ["made-up-key"]],
      ["inf:live-voice:key:remove", []],
    ] as const;
    for (const [channel, args] of asks) {
      const read = await older.invoke(channel, [...args] as never);
      expect(read).not.toHaveProperty("sources");
      expect(olderView.strict().parse(read).pick).toEqual(listed.pick);
      expect(liveVoiceViewSchema.parse(await current.invoke(channel, [...args] as never))).toEqual(
        listed,
      );
    }
  } finally {
    await older.close();
    await current.close();
  }
});
