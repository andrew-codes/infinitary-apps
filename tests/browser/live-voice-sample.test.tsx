import * as m from "@shared/i18n/messages.generated";
import {
  LIVE_VOICE_APPROVAL_VERSION,
  type LiveVoiceView,
  liveVoiceSourceName,
} from "@shared/liveVoice";
import type { LiveVoiceSample } from "@shared/liveVoiceSample";
import { liveVoiceStyleAbilities } from "@shared/liveVoiceStyle";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { useShellStore } from "../../src/renderer/src/app/store";
import { LiveVoiceGroup } from "../../src/renderer/src/settings/LiveVoiceGroup";
import { type FakeBridge, fakeBridge } from "./bridge";
import { afterNextFrame, shown } from "./devicesTab";
import { freshHome } from "./freshHome";

/**
 * Hear it, from INF-16688's approved plan and the captain's ask to choose
 * "which voice it uses": beside Voice it plays the sample the first mate's
 * computer answers with, asks for approval first where the source has none,
 * and says in a line why nothing played (docs/live-voice/hear-it.md). The
 * speakers are stood in for, since a test computer may have none; the journey
 * `live-voice-sample.spec.ts` plays through real ones.
 */

const GROK = { source: "xai", model: "grok-voice-latest", name: "Grok Voice" } as const;
const PICK = { source: GROK.source, model: GROK.model };
const abilities = liveVoiceStyleAbilities(GROK);

const view = (change: { approved?: boolean; sample?: boolean; pace?: "slower" } = {}) => {
  const { approved = true, sample = true, pace = "standard" } = change;
  return {
    pick: PICK,
    state: approved ? "ready" : "unavailable",
    models: [GROK],
    geminiKey: "none",
    approvals: approved ? { xai: LIVE_VOICE_APPROVAL_VERSION } : {},
    approvalVersion: LIVE_VOICE_APPROVAL_VERSION,
    sources: [
      {
        source: "xai",
        state: "ready",
        voices: [{ model: GROK.model, name: GROK.name, moves: "full" }],
      },
    ],
    style: {
      pace,
      wait: "standard",
      pick: {
        ...PICK,
        speakers: [...abilities.speakers],
        standard: abilities.standard,
        speaker: null,
        pace: abilities.pace,
        wait: abilities.wait,
        ...(sample ? { sample: true } : {}),
      },
    },
  } as LiveVoiceView;
};

/** Two seconds of 24 kHz 16-bit speech. */
const HEARD: LiveVoiceSample = { outcome: "heard", audio: btoa("\u0001".repeat(96_000)) };

/** The speech the window put through its speakers, in seconds, and how to let the newest play to its end. */
const speakers = { played: [] as number[], open: 0, end: () => {} };

class Speakers {
  currentTime = 0;
  destination = {};
  state = "running";
  constructor() {
    speakers.open += 1;
  }
  private node = () => ({
    connect() {},
    start() {},
    stop() {},
    fftSize: 0,
    type: "",
    frequency: { value: 0 },
    gain: { value: 0 },
  });
  createAnalyser = this.node;
  createOscillator = this.node;
  createGain = this.node;
  createBuffer = (_channels: number, length: number, rate: number) => ({
    duration: length / rate,
    copyToChannel() {},
  });
  createBufferSource = () => {
    const source = {
      ...this.node(),
      buffer: null as { duration: number } | null,
      onended: null as (() => void) | null,
      start() {
        speakers.played.push(source.buffer?.duration ?? 0);
        speakers.end = () => source.onended?.();
      },
    };
    return source;
  };
  getOutputTimestamp = () => ({ contextTime: 0.004, performanceTime: 1 });
  resume = async () => {};
  close = async () => {
    speakers.open -= 1;
  };
}

let bridge: FakeBridge;
let mount: HTMLDivElement;
let root: Root;

const render = (drawn: LiveVoiceView, sample?: LiveVoiceSample) => {
  bridge = fakeBridge(freshHome());
  bridge.answer("inf:settings:live-voice", drawn);
  if (sample) bridge.answer("inf:live-voice:sample", sample);
  Object.defineProperty(window, "infinitary", { value: bridge.api, configurable: true });
  useShellStore.setState({ callsShown: true, accountArrival: null });
  flushSync(() => root.render(<LiveVoiceGroup />));
};
const button = () => shown("[data-live-voice-hear]") as Promise<HTMLButtonElement>;
const state = () =>
  document.querySelector("[data-live-voice-hear]")?.getAttribute("data-live-voice-hear");
const line = () => document.querySelector("[data-live-voice-heard]")?.textContent;
const asked = () => bridge.requests("inf:live-voice:sample");

beforeEach(() => {
  Object.assign(speakers, { played: [], open: 0, end: () => {} });
  vi.stubGlobal("AudioContext", Speakers);
  mount = document.createElement("div");
  document.body.append(mount);
  root = createRoot(mount);
});
afterEach(() => {
  root.unmount();
  mount.remove();
  vi.unstubAllGlobals();
});

test("plays the picked voice's sample from the keyboard, right after Voice, and is Stop while it plays", async () => {
  render(view(), HEARD);
  const hear = await button();
  expect(hear.textContent).toBe(m.settingsLiveVoiceHear());
  (await shown("[data-live-voice-speaker]")).focus();
  await userEvent.keyboard("{Tab}");
  expect(document.activeElement).toBe(hear);
  await userEvent.keyboard("{Enter}");
  await expect.poll(state).toBe("playing");
  expect(asked()).toEqual([[PICK]]);
  expect(speakers.played).toEqual([2]);
  expect(hear.textContent).toBe(m.settingsLiveVoiceHearStop());
  expect(document.activeElement).toBe(hear);
  speakers.end();
  await expect.poll(state).toBe("idle");
  expect(speakers.open).toBe(0);

  await userEvent.keyboard("{Enter}");
  await expect.poll(state).toBe("playing");
  await userEvent.keyboard("{Enter}");
  await expect.poll(state).toBe("idle");
  expect(speakers.open).toBe(0);
  expect(asked()).toHaveLength(2);
});

test("says it is asking, and takes no second press until the voice answers", async () => {
  render(view());
  let answer: (sample: LiveVoiceSample) => void = () => {};
  bridge.answer(
    "inf:live-voice:sample",
    () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
  );
  const hear = await button();
  hear.click();
  await expect
    .poll(line)
    .toBe(m.settingsLiveVoiceHearAsking({ provider: liveVoiceSourceName("xai") }));
  hear.click();
  await afterNextFrame();
  expect(asked()).toHaveLength(1);
  answer(HEARD);
  await expect.poll(state).toBe("playing");
  expect(line()).toBe("");
});

test("shows a source's approval screen before anything is asked of it, and asks nothing when it is closed", async () => {
  render(view({ approved: false }), HEARD);
  bridge.answer("inf:settings:live-voice:set", view());
  (await button()).click();
  await shown('[role="dialog"]');
  expect(asked()).toEqual([]);
  await userEvent.keyboard("{Escape}");
  await expect.poll(state).toBe("idle");
  expect(asked()).toEqual([]);
  expect(bridge.requests("inf:settings:live-voice:set")).toEqual([]);
  expect(line()).toBe("");

  (await button()).click();
  const dialog = await shown('[role="dialog"]');
  [...dialog.querySelectorAll("button")]
    .find((act) => act.textContent === m.settingsLiveVoiceTurnOn())
    ?.click();
  await expect.poll(state).toBe("playing");
  expect(bridge.requests("inf:settings:live-voice:set")).toEqual([
    [{ pick: PICK, approve: LIVE_VOICE_APPROVAL_VERSION }],
  ]);
  expect(asked()).toEqual([[PICK]]);
  expect(speakers.played).toEqual([2]);
});

test("says in one line why no sample played", async () => {
  const model = GROK.name;
  const lines: [LiveVoiceSample, string][] = [
    [{ outcome: "busy" }, m.settingsLiveVoiceHearBusy()],
    [{ outcome: "refused" }, m.settingsLiveVoiceHearRefused({ model })],
    [{ outcome: "unreachable", reason: "timeout" }, m.settingsLiveVoiceHearTimeout({ model })],
    [{ outcome: "unreachable", reason: "sign-in" }, m.settingsLiveVoiceHearSignIn({ model })],
    [{ outcome: "unreachable", reason: "limited" }, m.settingsLiveVoiceHearLimited({ model })],
    [{ outcome: "unreachable", reason: "network" }, m.settingsLiveVoiceHearNetwork({ model })],
    [{ outcome: "unreachable", reason: "no-account" }, m.settingsLiveVoiceHearNoAccount({ model })],
  ];
  render(view());
  const hear = await button();
  for (const [sample, words] of lines) {
    bridge.answer("inf:live-voice:sample", sample);
    hear.click();
    await expect.poll(line).toBe(words);
    expect(state()).toBe("idle");
  }
  expect(speakers.played).toEqual([]);
  expect(speakers.open).toBe(0);
});

test("stops a sample when another pace is chosen, so what plays is always the choice shown", async () => {
  render(view(), HEARD);
  bridge.answer("inf:settings:live-voice:style", view({ pace: "slower" }));
  (await button()).click();
  await expect.poll(state).toBe("playing");
  document
    .querySelector<HTMLInputElement>('input[name="live-voice-pace"][value="slower"]')
    ?.click();
  await expect.poll(state).toBe("idle");
  expect(speakers.open).toBe(0);
});

test("offers no Hear it on a first mate from before it, whose view does not say it answers one", async () => {
  render(view({ sample: false }));
  await shown("[data-live-voice-speaker]");
  expect(document.querySelector("[data-live-voice-hear]")).toBeNull();
});
