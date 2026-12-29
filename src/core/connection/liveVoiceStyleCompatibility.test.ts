import { type LiveVoiceView, liveVoiceViewSchema } from "@shared/liveVoice";
import { expect, it } from "vitest";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import type { CoreDispatch } from "../dispatcher";

// How calls sound (`live-voice-style.md`): a view from before the change
// reads the Live voice list strictly, so it gets the list without `style`
// and still reads the pick, while a current view gets How it sounds.

/** The list as a view from before the change reads it: the same shape, strict, without `style`. */
const olderView = liveVoiceViewSchema.omit({ style: true });

const styled: LiveVoiceView = {
  pick: { source: "xai", model: "grok-voice-latest" },
  state: "ready",
  models: [{ source: "xai", model: "grok-voice-latest", name: "Grok Voice" }],
  geminiKey: "none",
  approvals: { xai: 1 },
  approvalVersion: 1,
  style: {
    pace: "slower",
    wait: "standard",
    pick: {
      source: "xai",
      model: "grok-voice-latest",
      speakers: [
        { id: "eve", name: "Eve", languages: ["en"] },
        { id: "ara", name: "Ara", languages: ["en"] },
      ],
      standard: "eve",
      speaker: "ara",
      pace: "field",
      wait: false,
    },
  },
};

it("leaves How it sounds out for an older view, which still reads the pick, and gives a current view the whole list", async () => {
  const at = await home({ dispatch: (async () => styled) as CoreDispatch });
  const grant = await at.join();
  const changes = ["live-voice-sources", "live-voice-check-tried"];
  const older = await connectClient(grant, { changes });
  const current = await connectClient(grant, { changes: [...changes, "live-voice-style"] });
  try {
    const asks = [
      ["inf:settings:live-voice", []],
      ["inf:settings:live-voice:set", [{ pick: styled.pick }]],
      ["inf:live-voice:key:remove", []],
    ] as const;
    for (const [channel, args] of asks) {
      const read = await older.invoke(channel, [...args] as never);
      expect(read).not.toHaveProperty("style");
      expect(olderView.parse(read).pick).toEqual(styled.pick);
      expect(liveVoiceViewSchema.parse(await current.invoke(channel, [...args] as never))).toEqual(
        styled,
      );
    }
    expect(
      liveVoiceViewSchema.parse(
        await current.invoke("inf:settings:live-voice:style", [{ pace: "slower" }] as never),
      ),
    ).toEqual(styled);
  } finally {
    await older.close();
    await current.close();
  }
});
