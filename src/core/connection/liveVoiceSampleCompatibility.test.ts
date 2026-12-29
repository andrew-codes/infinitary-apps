import { type LiveVoiceView, liveVoiceViewSchema } from "@shared/liveVoice";
import {
  LIVE_VOICE_SAMPLE_BYTES,
  type LiveVoiceSample,
  liveVoiceSampleSchema,
} from "@shared/liveVoiceSample";
import { expect, it } from "vitest";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import type { CoreDispatch } from "../dispatcher";

// The captain's "Hear it" on INF-16688's plan, from another computer's window
// (`live-voice-sample.md`): a view from before the change reads the picked
// voice's settings strictly, so it gets them without `sample`, and the longest
// sample reaches the window that asked whole.

const pick = { source: "xai", model: "grok-voice-latest" } as const;

const hearable: LiveVoiceView = {
  pick,
  state: "ready",
  models: [{ ...pick, name: "Grok Voice" }],
  geminiKey: "none",
  approvals: { xai: 1 },
  approvalVersion: 1,
  style: {
    pace: "slower",
    wait: "standard",
    pick: {
      ...pick,
      speakers: [{ id: "eve", name: "Eve", languages: ["en"] }],
      standard: "eve",
      speaker: null,
      pace: "field",
      wait: true,
      sample: true,
    },
  },
};

const longest: LiveVoiceSample = {
  outcome: "heard",
  audio: Buffer.alloc(LIVE_VOICE_SAMPLE_BYTES, 7).toString("base64"),
};

const before = ["live-voice-sources", "live-voice-check-tried", "live-voice-style"];

it("leaves Hear it out for an older view, which still reads How it sounds, and offers a current one it", async () => {
  const at = await home({ dispatch: (async () => hearable) as CoreDispatch });
  const grant = await at.join();
  const older = await connectClient(grant, { changes: before });
  const current = await connectClient(grant, { changes: [...before, "live-voice-sample"] });
  try {
    const read = liveVoiceViewSchema.parse(await older.invoke("inf:settings:live-voice", []));
    expect(read.style?.pick).not.toHaveProperty("sample");
    expect(read.style?.pick?.speakers).toEqual(hearable.style?.pick?.speakers);
    expect(liveVoiceViewSchema.parse(await current.invoke("inf:settings:live-voice", []))).toEqual(
      hearable,
    );
  } finally {
    await older.close();
    await current.close();
  }
});

it("gives the longest sample whole to a window controlling the first mate from another computer", async () => {
  const at = await home({ dispatch: (async () => longest) as CoreDispatch });
  const far = await connectClient(await at.join(), { changes: [...before, "live-voice-sample"] });
  try {
    expect(
      liveVoiceSampleSchema.parse(await far.invoke("inf:live-voice:sample", [pick] as never)),
    ).toEqual(longest);
  } finally {
    await far.close();
  }
});
