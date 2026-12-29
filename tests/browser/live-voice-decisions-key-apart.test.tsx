import {
  DECISION_MODEL_CATALOG,
  DEFAULT_DECISIONS,
  type DecisionRowState,
  type DecisionsView,
} from "@shared/decisions";
import { DECISION_APPROVAL_VERSION, decisionUsesView } from "@shared/decisionUses";
import * as m from "@shared/i18n/messages.generated";
import type { LiveVoiceView } from "@shared/liveVoice";
import type { ModelSlotsView } from "@shared/modelSlots";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { useShellStore } from "../../src/renderer/src/app/store";
import { ModelsSection } from "../../src/renderer/src/settings/ModelsSection";
import { type FakeBridge, fakeBridge } from "./bridge";
import { shown } from "./devicesTab";
import { freshHome } from "./freshHome";

/**
 * INF-16350's approved plan: "The Gemini keys for Decisions and Live voice
 * stay two keys, because each is spent only through its own broker in
 * Secrets. Google's row says so when the other is kept." Here the other is
 * the Decisions key, drawn through the Models board, which hands Live voice
 * what the Decisions view says it keeps (docs/live-voice.md, "The Gemini key").
 */

type KeyKept = { jev?: DecisionRowState; gemini?: DecisionRowState };

function decisionsKeeping(kept: KeyKept): DecisionsView {
  return {
    settings: DEFAULT_DECISIONS,
    stateVersion: 1,
    approvalVersion: DECISION_APPROVAL_VERSION,
    uses: decisionUsesView(DEFAULT_DECISIONS, {}),
    natives: DECISION_MODEL_CATALOG.map((row) => {
      const state = kept[row.id];
      return {
        id: row.id,
        name: row.name,
        vendor: row.vendor,
        keysUrl: row.keysUrl,
        state: state ?? "absent",
        keyStored: state !== undefined,
        consented: state !== undefined,
        last: null,
      };
    }),
  };
}

const GROK_SUBSCRIPTION_BOARD: ModelSlotsView = {
  models: [
    { provider: "xai", providerLabel: "Grok", id: "grok-4.7", label: "Grok 4.7", slots: ["high"] },
  ],
  byName: [],
  usingDefaults: false,
};
const NOTHING_TO_PLACE: ModelSlotsView = { models: [], byName: [], usingDefaults: false };

const GEMINI_LIVE = { model: "gemini-live-2.5-flash", name: "Gemini 2.5 Flash Live" };

/** A Grok subscription's Live voice view, Google's row as the home reads its own key. */
function liveVoiceWith(google: "no-key" | "key-rejected" | "ready"): LiveVoiceView {
  return {
    pick: null,
    state: "none",
    models: [
      { source: "xai", model: "grok-voice-latest", name: "Grok Voice" },
      ...(google === "ready" ? [{ source: "gemini" as const, ...GEMINI_LIVE }] : []),
    ],
    geminiKey: google === "ready" ? "kept" : google === "key-rejected" ? "rejected" : "none",
    approvals: { xai: 1 },
    approvalVersion: 1,
    sources: [
      {
        source: "xai",
        state: "ready",
        voices: [{ model: "grok-voice-latest", name: "Grok Voice", moves: "full" }],
      },
      google === "ready"
        ? { source: "gemini", state: "ready", voices: [{ ...GEMINI_LIVE, moves: "answers" }] }
        : { source: "gemini", state: "locked", reason: google, voices: [] },
      {
        source: "openai",
        state: "locked",
        reason: "no-account",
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
}

let bridge: FakeBridge;
let mount: HTMLDivElement;
let root: Root;

beforeEach(() => {
  bridge = fakeBridge(freshHome());
  Object.defineProperty(window, "infinitary", { value: bridge.api, configurable: true });
  mount = document.createElement("div");
  document.body.append(mount);
  root = createRoot(mount);
  useShellStore.setState({ callsShown: true });
});
afterEach(() => {
  root.unmount();
  mount.remove();
});

const APART = m.settingsLiveVoiceDecisionsKeyApart();

test.each([
  ["a kept key", GROK_SUBSCRIPTION_BOARD, { gemini: "ready" }, "no-key", true],
  ["a key Google refused", GROK_SUBSCRIPTION_BOARD, { gemini: "key-rejected" }, "no-key", true],
  [
    "a kept key and its own refused",
    GROK_SUBSCRIPTION_BOARD,
    { gemini: "ready" },
    "key-rejected",
    true,
  ],
  ["a kept key, nothing to place", NOTHING_TO_PLACE, { gemini: "ready" }, "no-key", true],
  ["Jev's key alone", GROK_SUBSCRIPTION_BOARD, { jev: "ready" }, "no-key", false],
  ["no key", GROK_SUBSCRIPTION_BOARD, {}, "no-key", false],
  [
    "a kept key, Live voice's own ready",
    GROK_SUBSCRIPTION_BOARD,
    { gemini: "ready" },
    "ready",
    false,
  ],
] as const)(
  "Decisions keeping %s: Google's row in Live voice says the keys stay apart only while locked",
  async (_case, slots, kept: KeyKept, google, says) => {
    bridge.answer("inf:settings:live-voice", liveVoiceWith(google));
    flushSync(() =>
      root.render(
        <ModelsSection
          slots={slots}
          routing={{ dynamicRouting: true, pins: [] }}
          decisions={decisionsKeeping(kept)}
          open={true}
          onToggle={() => {}}
          accountsKey=""
          focusAccountId={null}
          onFocused={() => {}}
          onSaveRouting={() => {}}
          onSetSlotMembership={() => Promise.resolve(true)}
          onResetSlots={() => {}}
          onSetDecisions={() => {}}
          onSetDecisionKey={() => Promise.resolve(true)}
          onRemoveDecisionKey={() => {}}
          onSetDecisionUse={() => {}}
        />,
      ),
    );
    const row = await shown('[data-live-voice-source="gemini"]');
    expect(row.dataset.state).toBe(google === "ready" ? "ready" : "locked");
    const lines = [...row.querySelectorAll("span")].map((span) => span.textContent);
    expect(lines.filter((line) => line === APART)).toEqual(says ? [APART] : []);
    // No other provider's row speaks of the Decisions key.
    expect(
      [
        ...document.querySelectorAll(
          '[data-live-voice-source]:not([data-live-voice-source="gemini"])',
        ),
      ]
        .map((section) => section.textContent)
        .filter((text) => text?.includes(APART)),
    ).toEqual([]);
  },
);
