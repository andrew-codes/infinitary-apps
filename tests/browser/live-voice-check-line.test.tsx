import * as m from "@shared/i18n/messages.generated";
import type { LiveVoiceView } from "@shared/liveVoice";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { useShellStore } from "../../src/renderer/src/app/store";
import { LiveVoiceGroup } from "../../src/renderer/src/settings/LiveVoiceGroup";
import { fakeBridge } from "./bridge";
import { shown } from "./devicesTab";
import { freshHome } from "./freshHome";

/**
 * A Gemini model that refuses a pick's test call is marked, and Settings says
 * it cannot hold a call (docs/live-voice.md, "Settings"). The pick that
 * failed keeps the earlier one, so the line under the row names the model
 * the test call tried: naming the earlier pick, as it once did, says the
 * model the person kept cannot hold a call. The home keeps that model with
 * the check, so Settings opened again names it too, where it once showed no
 * line.
 */

const EARLIER = { source: "gemini", model: "gemini-3.8-live", name: "Gemini 3.8 Live" } as const;
const TRANSCRIBE = {
  source: "gemini",
  model: "gemini-3.5-transcribe-live",
  name: "Gemini 3.5 Transcribe Live",
} as const;

const KEPT: LiveVoiceView = {
  pick: { source: EARLIER.source, model: EARLIER.model },
  state: "ready",
  models: [EARLIER, TRANSCRIBE],
  geminiKey: "kept",
  approvals: { gemini: 1 },
  approvalVersion: 1,
};
const REFUSED: LiveVoiceView = {
  ...KEPT,
  models: [EARLIER, { ...TRANSCRIBE, refused: true }],
  check: { outcome: "refused" },
};

test("a refused pick's line names the model its test call tried, not the earlier pick", async () => {
  const bridge = fakeBridge(freshHome());
  bridge.answer("inf:settings:live-voice", KEPT);
  bridge.answer("inf:settings:live-voice:set", REFUSED);
  Object.defineProperty(window, "infinitary", { value: bridge.api, configurable: true });
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  const line = () =>
    document
      .querySelector(`[data-live-voice-voice="gemini/${TRANSCRIBE.model}"]`)
      ?.parentElement?.querySelector('[role="status"]');
  try {
    useShellStore.setState({ callsShown: true });
    flushSync(() => root.render(<LiveVoiceGroup />));
    (await shown(`[data-live-voice-voice="gemini/${TRANSCRIBE.model}"]`)).click();

    await expect
      .poll(() => line()?.textContent)
      .toBe(m.settingsLiveVoiceCheckRefused({ model: TRANSCRIBE.name }));
    expect(bridge.requests("inf:settings:live-voice:set")).toEqual([
      [{ pick: { source: TRANSCRIBE.source, model: TRANSCRIBE.model } }],
    ]);
  } finally {
    root.unmount();
    mount.remove();
  }
});

test("Settings opened again names the model the home says the refused test call tried", async () => {
  const bridge = fakeBridge(freshHome());
  bridge.answer("inf:settings:live-voice", {
    ...REFUSED,
    tried: { source: TRANSCRIBE.source, model: TRANSCRIBE.model },
  });
  Object.defineProperty(window, "infinitary", { value: bridge.api, configurable: true });
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  const line = () =>
    document
      .querySelector(`[data-live-voice-voice="gemini/${TRANSCRIBE.model}"]`)
      ?.parentElement?.querySelector('[role="status"]');
  try {
    useShellStore.setState({ callsShown: true });
    flushSync(() => root.render(<LiveVoiceGroup />));

    await expect
      .poll(() => line()?.textContent)
      .toBe(m.settingsLiveVoiceCheckRefused({ model: TRANSCRIBE.name }));
    expect(bridge.requests("inf:settings:live-voice:set")).toEqual([]);
  } finally {
    root.unmount();
    mount.remove();
  }
});
