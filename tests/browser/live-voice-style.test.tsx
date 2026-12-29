import * as m from "@shared/i18n/messages.generated";
import { type LiveVoiceView, liveVoiceSourceName } from "@shared/liveVoice";
import { liveVoiceStyleAbilities } from "@shared/liveVoiceStyle";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { useShellStore } from "../../src/renderer/src/app/store";
import { LiveVoiceGroup } from "../../src/renderer/src/settings/LiveVoiceGroup";
import { type FakeBridge, fakeBridge } from "./bridge";
import { shown } from "./devicesTab";
import { freshHome } from "./freshHome";

/**
 * INF-16688's approved plan, from the captain's ask that people set "how fast
 * it talks and which voice it uses": How it sounds sits under the picked
 * voice with that model's own voices, a pace and a wait, and says where the
 * model takes a setting only in words, not at all, or refused it
 * (docs/live-voice/how-it-sounds.md). The home's view carries the model's
 * own speaker list, as `LiveVoiceModels.view` sends it.
 */

const GROK = { source: "xai", model: "grok-voice-latest", name: "Grok Voice" } as const;
const abilities = liveVoiceStyleAbilities(GROK);

const PICKED: LiveVoiceView = {
  pick: { source: GROK.source, model: GROK.model },
  state: "ready",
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
  ],
  style: {
    pace: "standard",
    wait: "standard",
    pick: {
      source: GROK.source,
      model: GROK.model,
      speakers: [...abilities.speakers],
      standard: abilities.standard,
      speaker: null,
      pace: abilities.pace,
      wait: abilities.wait,
    },
  },
};

const styled = (change: Partial<NonNullable<LiveVoiceView["style"]>>): LiveVoiceView => ({
  ...PICKED,
  style: { ...(PICKED.style as NonNullable<LiveVoiceView["style"]>), ...change },
});

let bridge: FakeBridge;
let mount: HTMLDivElement;
let root: Root;

const render = (view: LiveVoiceView) => {
  bridge = fakeBridge(freshHome());
  bridge.answer("inf:settings:live-voice", view);
  Object.defineProperty(window, "infinitary", { value: bridge.api, configurable: true });
  useShellStore.setState({ callsShown: true, accountArrival: null });
  flushSync(() => root.render(<LiveVoiceGroup />));
};
const notes = () =>
  [...document.querySelectorAll("[data-live-voice-style-note]")].map((note) => note.textContent);

beforeEach(() => {
  mount = document.createElement("div");
  document.body.append(mount);
  root = createRoot(mount);
});
afterEach(() => {
  root.unmount();
  mount.remove();
});

test("shows How it sounds under the picked voice, opening on the voice calls used before", async () => {
  render(PICKED);
  const group = await shown("[data-live-voice-style]");
  expect(group.querySelector("legend")?.textContent).toBe(m.settingsLiveVoiceStyleHeading());
  const select = group.querySelector<HTMLSelectElement>("[data-live-voice-speaker]");
  expect(select?.value).toBe("");
  expect(select?.options[0]?.textContent).toContain(
    m.settingsLiveVoiceSpeakerStandard({ name: "Eve" }),
  );
  expect(select?.options).toHaveLength(abilities.speakers.length);
  const checked = (name: string) =>
    group.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value;
  expect(checked("live-voice-pace")).toBe("standard");
  expect(checked("live-voice-wait")).toBe("standard");
  // Grok Voice takes a speed field and a wait field, so neither gets a note.
  expect(notes()).toEqual([]);
});

// Clean UI practices 1 and 5: an explanation waits behind the info mark, and no dot joins two facts.
test("keeps when a change takes effect on the info mark, and lists voices without a dot", async () => {
  render(PICKED);
  const group = await shown("[data-live-voice-style]");
  expect(group.textContent).not.toContain(m.settingsLiveVoiceStyleNote());
  const marks = [...group.querySelectorAll("[data-info-mark]")];
  expect(marks.map((mark) => mark.getAttribute("aria-label"))).toEqual([
    m.settingsLiveVoiceStyleNote(),
  ]);
  const listed = [...group.querySelectorAll("[data-live-voice-speaker] option")];
  expect(listed.map((option) => option.textContent)).toContain("Eve (standard)\u2003English");
  expect(listed.filter((option) => option.textContent?.includes("·"))).toEqual([]);
});

test("sends each choice as it is made: a voice, a pace and a wait", async () => {
  render(PICKED);
  bridge.answer("inf:settings:live-voice:style", styled({ pace: "slower" }));
  const group = await shown("[data-live-voice-style]");
  group.querySelector<HTMLInputElement>('input[name="live-voice-pace"][value="slower"]')?.click();
  await expect
    .poll(() => bridge.requests("inf:settings:live-voice:style"))
    .toEqual([[{ pace: "slower" }]]);
  group.querySelector<HTMLInputElement>('input[name="live-voice-wait"][value="longer"]')?.click();
  const select = group.querySelector<HTMLSelectElement>("[data-live-voice-speaker]");
  if (!select) throw new Error("no voice chooser");
  select.value = "ara";
  select.dispatchEvent(new Event("change", { bubbles: true }));
  await expect
    .poll(() => bridge.requests("inf:settings:live-voice:style"))
    .toEqual([
      [{ pace: "slower" }],
      [{ wait: "longer" }],
      [{ speaker: { source: "xai", model: "grok-voice-latest", speaker: "ara" } }],
    ]);
  expect(bridge.requests("inf:settings:live-voice:set")).toEqual([]);
});

test("names the setting a provider refused, and says a pace without a field is only asked for", async () => {
  const router = { source: "openai", model: "gpt-live-1.2", name: "GPT-Live 1.2" } as const;
  const routed = liveVoiceStyleAbilities(router);
  render({
    ...PICKED,
    pick: { source: router.source, model: router.model },
    models: [router],
    approvals: { openai: 1 },
    sources: [
      {
        source: "openai",
        state: "ready",
        voices: [{ model: router.model, name: router.name, moves: "full" }],
      },
    ],
    style: {
      pace: "slower",
      wait: "standard",
      pick: {
        source: router.source,
        model: router.model,
        speakers: [...routed.speakers],
        standard: routed.standard,
        speaker: routed.speakers[1]?.id ?? null,
        pace: routed.pace,
        wait: routed.wait,
        refused: ["speaker"],
      },
    },
  });
  await shown("[data-live-voice-style]");
  expect(notes()).toEqual([
    m.settingsLiveVoiceStyleRefused({
      provider: liveVoiceSourceName("openai"),
      settings: m.settingsLiveVoiceStyleVoice(),
      model: router.name,
    }),
    m.settingsLiveVoicePaceWords({ model: router.name }),
    m.settingsLiveVoiceWaitNone({ model: router.name }),
  ]);
});

test("shows no How it sounds for a first mate from before it, whose view carries none", async () => {
  const { style: _style, ...older } = PICKED;
  render(older);
  await shown(`[data-live-voice-voice="xai/${GROK.model}"]`);
  expect(document.querySelector("[data-live-voice-style]")).toBeNull();
});
