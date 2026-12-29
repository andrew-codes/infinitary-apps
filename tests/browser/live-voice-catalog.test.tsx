import * as m from "@shared/i18n/messages.generated";
import { type LiveVoiceView, OPENAI_VOICE_ADDRESS } from "@shared/liveVoice";
import { BEDROCK_PROVIDER_ID } from "@shared/providers";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { useShellStore } from "../../src/renderer/src/app/store";
import { LiveVoiceGroup } from "../../src/renderer/src/settings/LiveVoiceGroup";
import { type FakeBridge, fakeBridge } from "./bridge";
import { shown } from "./devicesTab";
import { freshHome } from "./freshHome";

/**
 * INF-16350, from the captain's words: "the selection UX doesn't even tell
 * them what providers we can work with, so it's a dead end. they thought we
 * only support grok bot". With only a Grok subscription, Live voice lists
 * every other provider with what it needs and one step to connect it
 * (docs/live-voice.md, "Settings").
 */

const GROK = { source: "xai", model: "grok-voice-latest", name: "Grok Voice" } as const;

const GROK_ONLY: LiveVoiceView = {
  pick: null,
  state: "none",
  models: [GROK],
  geminiKey: "none",
  approvals: { xai: 1 },
  approvalVersion: 1,
  sources: [
    {
      source: "xai",
      state: "ready",
      voices: [{ model: GROK.model, name: GROK.name, moves: "full" }],
    },
    { source: "gemini", state: "locked", reason: "no-key", voices: [] },
    {
      source: "openai",
      state: "locked",
      reason: "other-plan",
      voices: [
        { model: "gpt-live-1.2", name: "GPT-Live 1.2", moves: "talks" },
        { model: "gpt-realtime-2.1", name: "GPT-Realtime-2.1", moves: "full" },
      ],
    },
    {
      source: "bedrock",
      state: "locked",
      reason: "no-account",
      voices: [
        { model: "amazon.nova-2-5-sonic", name: "Nova 2.5 Sonic", moves: "answers" },
        { model: "amazon.nova-2-sonic-v1:0", name: "Nova 2 Sonic", moves: "answers" },
      ],
    },
    {
      source: "openrouter",
      state: "locked",
      reason: "no-account",
      voices: [{ model: "x-ai/grok-voice", name: "Grok Voice", moves: "full" }],
    },
  ],
};

let bridge: FakeBridge;
let mount: HTMLDivElement;
let root: Root;

beforeEach(() => {
  bridge = fakeBridge(freshHome());
  bridge.answer("inf:settings:live-voice", GROK_ONLY);
  Object.defineProperty(window, "infinitary", { value: bridge.api, configurable: true });
  mount = document.createElement("div");
  document.body.append(mount);
  root = createRoot(mount);
  useShellStore.setState({ callsShown: true, accountArrival: null });
  flushSync(() => root.render(<LiveVoiceGroup />));
});
afterEach(() => {
  root.unmount();
  mount.remove();
});

const unlock = (source: string) => shown(`[data-live-voice-unlock="${source}"]`);
const text = (selector: string) => document.querySelector(selector)?.textContent ?? "";

test("a Grok subscription alone lists four more providers, each saying what it needs with one step", async () => {
  await shown('[data-live-voice-voice="xai/grok-voice-latest"]');
  expect(
    [...document.querySelectorAll<HTMLElement>("[data-live-voice-source]")].map((section) => [
      section.dataset.liveVoiceSource,
      section.dataset.state,
    ]),
  ).toEqual([
    ["xai", "ready"],
    ["gemini", "locked"],
    ["openai", "locked"],
    ["bedrock", "locked"],
    ["openrouter", "locked"],
  ]);
  expect(
    [...document.querySelectorAll<HTMLElement>("[data-live-voice-unlock]")].map((button) => [
      button.dataset.liveVoiceUnlock,
      button.textContent,
    ]),
  ).toEqual([
    ["gemini", m.settingsLiveVoiceAddKey()],
    ["openai", m.settingsLiveVoiceUnlockOpenai()],
    ["bedrock", m.settingsLiveVoiceUnlockBedrock()],
    ["openrouter", m.settingsLiveVoiceUnlockOpenrouter()],
  ]);
  const openai = text('[data-live-voice-source="openai"]');
  expect(openai).toContain("GPT-Live 1.2");
  // What it needs is its step's own description, shown on rest (INF-17677, candidate 23).
  expect((await unlock("openai")).getAttribute("aria-description")).toBe(
    m.settingsLiveVoiceNeedOpenai({ address: OPENAI_VOICE_ADDRESS }),
  );
  expect(openai).toContain(m.settingsLiveVoiceWhyOtherPlan());
  expect(text('[data-live-voice-voice="xai/grok-voice-latest"]')).toContain(
    m.settingsLiveVoiceAbout({
      moves: m.settingsLiveVoiceMovesFull(),
      price: m.settingsLiveVoicePriceGrok(),
    }),
  );
  // Nothing locked can be picked.
  expect(
    [...document.querySelectorAll('[role="radio"]')].map((radio) =>
      radio.getAttribute("aria-checked"),
    ),
  ).toEqual(["true", "false"]);
});

test("a sign-in step opens Add account for its provider in Intelligence", async () => {
  (await unlock("bedrock")).click();
  expect(useShellStore.getState().accountArrival).toMatchObject({
    providerId: BEDROCK_PROVIDER_ID,
  });
});

test("the OpenAI step opens a custom API form filled in with OpenAI's name and address", async () => {
  (await unlock("openai")).click();
  const name = (await shown('input[id$="-label"]')) as HTMLInputElement;
  const address = (await shown('input[id$="-address"]')) as HTMLInputElement;
  expect([name.value, address.value]).toEqual(["OpenAI", OPENAI_VOICE_ADDRESS]);
  await expect.poll(() => document.activeElement?.id.endsWith("-key")).toBe(true);
});

test("the Gemini key dialog stays open with what went wrong until the key is kept", async () => {
  let refuse = true;
  bridge.answer("inf:live-voice:key:set", () => {
    if (refuse) throw new Error("not kept");
    return { ...GROK_ONLY, geminiKey: "kept" };
  });
  (await unlock("gemini")).click();
  const field = (await shown(
    `input[aria-label="${m.settingsLiveVoiceKeyLabel()}"]`,
  )) as HTMLInputElement;
  const type = (value: string) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  type("made-up-gemini-key");
  const save = () =>
    [...document.querySelectorAll("button")].find(
      (button) => button.textContent === m.settingsLiveVoiceKeySave(),
    );
  await expect.poll(() => save()?.disabled).toBe(false);
  save()?.click();
  await expect
    .poll(() => text("[data-live-voice-key-problem]"))
    .toBe(m.settingsLiveVoiceKeyNotKept());
  expect(field.isConnected).toBe(true);

  refuse = false;
  save()?.click();
  await expect.poll(() => field.isConnected).toBe(false);
  expect(bridge.requests("inf:live-voice:key:set")).toEqual([
    ["made-up-gemini-key"],
    ["made-up-gemini-key"],
  ]);
});

test("a pick the first mate's computer refuses says so beside its row", async () => {
  bridge.answer("inf:settings:live-voice:set", () => {
    throw new Error("refused");
  });
  (await shown('[data-live-voice-voice="xai/grok-voice-latest"]')).click();
  const status = () =>
    document
      .querySelector('[data-live-voice-voice="xai/grok-voice-latest"]')
      ?.parentElement?.querySelector('[role="status"]')?.textContent;
  await expect.poll(status).toBe(m.settingsLiveVoicePickFailed({ model: GROK.name }));
  expect(text("[data-live-voice-off]")).not.toContain(
    m.settingsLiveVoicePickFailed({ model: GROK.name }),
  );
});

// The captain, on "Calls need a newer one, such as Gemini 3.8 Live.": "this should exhaustively list the ones we do
// support". The names come from the first mate's computer, which decides what is offered.
test("Google's row names the live voices left out and every one supported, and keeps its words with none named", async () => {
  const drawn = async (geminiLeftOut?: LiveVoiceView["geminiLeftOut"]) => {
    bridge.answer("inf:settings:live-voice", {
      ...GROK_ONLY,
      geminiKey: "kept",
      sources: GROK_ONLY.sources?.map((entry) =>
        entry.source === "gemini" ? { source: "gemini", state: "ready", voices: [] } : entry,
      ),
      ...(geminiLeftOut ? { geminiLeftOut } : {}),
    } satisfies LiveVoiceView);
    root.unmount();
    root = createRoot(mount);
    flushSync(() => root.render(<LiveVoiceGroup />));
    return (await shown('[data-live-voice-source="gemini"][data-state="ready"]')).textContent;
  };
  expect(
    await drawn({
      names: ["Gemini 3.1 Flash Live Preview"],
      supported: ["Gemini 3.8 Live", "Gemini 4 Live"],
    }),
  ).toContain(
    "Google lists only live voices that Infinitary can’t use for calls with this key: Gemini 3.1 Flash Live Preview. For calls, Infinitary supports Gemini 3.8 Live and Gemini 4 Live.",
  );
  expect(await drawn()).toContain("Google lists no live voice for this key");
});

// The captain's words for each way Google's list cannot be read, in place of "Google lists no live voice for this
// key" (INF-18903's card). The key stays kept, so its menu stays and no button asks for one.
test.each([
  [
    "list-region",
    "Google does not offer Gemini on the network your first mate’s computer uses. Check that computer’s region and its VPN or proxy settings, then open Settings again.",
  ],
  [
    "list-limited",
    "Google’s request limit for this key is reached. Open Settings again in a few minutes to list its voices.",
  ],
  [
    "list-unreachable",
    "Your first mate’s computer could not reach Google. Check its connection, then open Settings again.",
  ],
  ["list-failed", "Google did not send its list of voices. Open Settings again to retry."],
] as const)("Google's row says why its list could not be read: %s", async (reason, words) => {
  bridge.answer("inf:settings:live-voice", {
    ...GROK_ONLY,
    pick: { source: "gemini", model: "gemini-4-live" },
    state: "unavailable",
    geminiKey: "kept",
    sources: GROK_ONLY.sources?.map((entry) =>
      entry.source === "gemini" ? { source: "gemini", state: "locked", reason, voices: [] } : entry,
    ),
  } satisfies LiveVoiceView);
  root.unmount();
  root = createRoot(mount);
  flushSync(() => root.render(<LiveVoiceGroup decisionsGeminiKept />));
  const line = await shown(`[data-live-voice-locked="${reason}"]`);
  expect(line.textContent).toBe(words);
  const google = line.closest<HTMLElement>("[data-live-voice-source]");
  expect(google?.textContent).toBe(`Googlenot connected${words}`);
  expect(document.querySelector('[data-live-voice-unlock="gemini"]')).toBeNull();
  // Its key is not gone, so the pick is named as it is when a list no longer holds it.
  expect(text("[data-live-voice-pick-gone]")).toBe(
    "gemini-4-live · unavailable. Pick another voice.",
  );
  google?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')?.click();
  await expect
    .poll(() => [...document.querySelectorAll("[data-menu-item]")].map((item) => item.textContent))
    .toEqual(["Replace the Gemini key", "Remove the Gemini key"]);
});

// Review of INF-16364: a saved pick no row carries is still named, as it was before the list.
test("a pick its ready provider no longer lists is named as unavailable", async () => {
  const kept = {
    source: "gemini",
    model: "gemini-3.8-live",
    name: "Gemini 3.8 Live",
  } as const;
  bridge.answer("inf:settings:live-voice", {
    ...GROK_ONLY,
    pick: { source: "gemini", model: "gemini-2.5-flash-native-audio-latest" },
    state: "none",
    models: [GROK, kept],
    geminiKey: "kept",
    sources: GROK_ONLY.sources?.map((entry) =>
      entry.source === "gemini"
        ? {
            source: "gemini",
            state: "ready",
            voices: [{ model: kept.model, name: kept.name, moves: "answers" }],
          }
        : entry,
    ),
  } satisfies LiveVoiceView);
  root.unmount();
  root = createRoot(mount);
  flushSync(() => root.render(<LiveVoiceGroup />));
  await expect
    .poll(() => text("[data-live-voice-pick-gone]"))
    .toBe(m.settingsLiveVoiceUnavailable({ model: "gemini-2.5-flash-native-audio-latest" }));
  expect(
    [...document.querySelectorAll('[role="radio"]')].map((radio) =>
      radio.getAttribute("aria-checked"),
    ),
  ).toEqual(["false", "false", "false"]);
});
