import { type LiveVoiceCatalog, type LiveVoiceView, liveVoiceViewSchema } from "@shared/liveVoice";
import { expect, it } from "vitest";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import type { CoreDispatch } from "../dispatcher";

// What Google's list came to (`live-voice-gemini-list.md`): a view from
// before the change reads the Live voice list strictly, so it gets Google's
// row as it knew it, ready with no voice, while a current view gets the voices
// left out or the reason no list could be read.

const GROK: LiveVoiceCatalog = {
  source: "xai",
  state: "locked",
  reason: "signed-out",
  voices: [{ model: "grok-voice-latest", name: "Grok Voice", moves: "full" }],
};
const KNOWN_ROW: LiveVoiceCatalog = { source: "gemini", state: "ready", voices: [] };

const view = (google: LiveVoiceCatalog): LiveVoiceView => ({
  pick: null,
  state: "none",
  models: [],
  geminiKey: "kept",
  approvals: {},
  approvalVersion: 1,
  sources: [GROK, google],
});
const unread = (reason: "list-region" | "list-limited" | "list-unreachable" | "list-failed") =>
  view({ source: "gemini", state: "locked", reason, voices: [] });

it.each<[string, LiveVoiceView]>([
  [
    "every voice left out",
    {
      ...view(KNOWN_ROW),
      geminiLeftOut: {
        names: ["Gemini 3.1 Flash Live Preview"],
        supported: ["Gemini 3.8 Live", "Gemini 4 Live"],
      },
    },
  ],
  ["a refused region", unread("list-region")],
  ["a reached limit", unread("list-limited")],
  ["no way to Google", unread("list-unreachable")],
  ["another failure", unread("list-failed")],
])(
  "gives an older view the row it knows for %s, and a current view the whole answer",
  async (_case, answer) => {
    const at = await home({ dispatch: (async () => answer) as CoreDispatch });
    const grant = await at.join();
    const before = ["live-voice-sources", "live-voice-catalog"];
    const older = await connectClient(grant, { changes: before });
    const current = await connectClient(grant, { changes: [...before, "live-voice-gemini-list"] });
    try {
      const asks = [
        ["inf:settings:live-voice", []],
        ["inf:settings:live-voice:set", [{ pick: null }]],
        ["inf:live-voice:key:set", ["made-up-key"]],
        ["inf:live-voice:key:remove", []],
      ] as const;
      for (const [channel, args] of asks) {
        expect(await older.invoke(channel, [...args] as never)).toEqual(view(KNOWN_ROW));
        expect(
          liveVoiceViewSchema.parse(await current.invoke(channel, [...args] as never)),
        ).toEqual(answer);
      }
    } finally {
      await older.close();
      await current.close();
    }
  },
);
