import { DEFAULT_DECISIONS, type DecisionsSettings, type DecisionsView } from "@shared/decisions";
import * as m from "@shared/i18n/messages.generated";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { useShellStore } from "../../src/renderer/src/app/store";
import { DecisionsGroup } from "../../src/renderer/src/settings/DecisionsGroup";
import { ModelsSection } from "../../src/renderer/src/settings/ModelsSection";
import { DECISION_USES_WORDS } from "../../src/renderer/src/settings/modelsWords";
import { type FakeBridge, fakeBridge } from "./bridge";
import { shown } from "./devicesTab";
import { freshHome } from "./freshHome";

/**
 * INF-16365, from the captain's words: "audit our decision model selection
 * flow to see if there are similar problems as well" - the live voice list
 * hid every provider not signed in. With a Codex subscription alone,
 * Decisions lists every choice in the open, each locked one saying what it
 * needs with one step to it (docs/decision-models.md, "Every provider in
 * the list").
 */

const native = (id: "jev" | "gemini", name: string, vendor: string, keyStored = false) => ({
  id,
  name,
  vendor,
  keysUrl: "https://example.test/keys",
  state: keyStored ? ("off" as const) : ("absent" as const),
  keyStored,
  consented: false,
  last: null,
});

const CODEX_ONLY: DecisionsView = {
  settings: DEFAULT_DECISIONS,
  stateVersion: 1,
  providers: [],
  catalog: [
    { provider: "openrouter", state: "locked", reason: "no-account", models: 48 },
    { provider: "opencode-go", state: "locked", reason: "no-account", models: 3 },
  ],
  natives: [native("jev", "Jev", "TypeSafe"), native("gemini", "Gemini Decision 1", "Google")],
};

let bridge: FakeBridge;
let mount: HTMLDivElement;
let root: Root;
let writes: DecisionsSettings[];
let keys: [string, string][];
let keySaved: boolean;

function draw(view: DecisionsView, props: { error?: string | null; saving?: boolean } = {}) {
  flushSync(() =>
    root.render(
      <DecisionsGroup
        decisions={view}
        slots={{ models: [], byName: [] }}
        {...props}
        onSetDecisions={(next) => {
          writes.push(next);
        }}
        onSetDecisionKey={async (id, key) => {
          keys.push([id, key]);
          return keySaved;
        }}
        onRemoveDecisionKey={() => {}}
        onSetDecisionUse={() => {}}
      />,
    ),
  );
}

beforeEach(() => {
  bridge = fakeBridge(freshHome());
  Object.defineProperty(window, "infinitary", { value: bridge.api, configurable: true });
  mount = document.createElement("div");
  document.body.append(mount);
  root = createRoot(mount);
  writes = [];
  keys = [];
  keySaved = true;
  useShellStore.setState({ accountArrival: null });
});
afterEach(() => {
  root.unmount();
  mount.remove();
});

const text = (selector: string) => document.querySelector(selector)?.textContent ?? "";

test("a Codex subscription alone lists every decision choice, each locked one with what it needs and one step", async () => {
  draw(CODEX_ONLY);
  await shown("[data-decisions-list]");
  expect(
    [...document.querySelectorAll<HTMLElement>("[data-decision-choice]")].map(
      (row) => row.dataset.decisionChoice,
    ),
  ).toEqual(["auto", "specific"]);
  expect(
    [...document.querySelectorAll<HTMLElement>("[data-decision-provider]")].map((section) => [
      section.dataset.decisionProvider,
      section.dataset.state ?? "native",
    ]),
  ).toEqual([
    ["jev", "native"],
    ["gemini", "native"],
    ["openrouter", "locked"],
    ["opencode-go", "locked"],
  ]);
  expect(
    [...document.querySelectorAll<HTMLElement>("[data-decision-unlock]")].map((button) => [
      button.dataset.decisionUnlock,
      button.textContent,
    ]),
  ).toEqual([
    ["jev", m.settingsDecisionsAddKey({ vendor: "TypeSafe" })],
    ["gemini", m.settingsDecisionsAddKey({ vendor: "Google" })],
    ["openrouter", m.settingsDecisionsConnect({ provider: "OpenRouter" })],
    ["opencode-go", m.settingsDecisionsConnect({ provider: "OpenCode Go" })],
  ]);
  const openrouter = text('[data-decision-provider="openrouter"]');
  expect(openrouter).toContain(m.settingsDecisionsModelCount({ count: 48 }));
  // What each needs is its step's own description, shown on rest (INF-17677, candidate 23).
  const needOf = (id: string) =>
    document.querySelector(`[data-decision-unlock="${id}"]`)?.getAttribute("aria-description");
  expect(needOf("openrouter")).toBe(m.settingsDecisionsNeedSignIn({ provider: "OpenRouter" }));
  expect(text('[data-decision-provider="opencode-go"]')).toContain(
    m.settingsDecisionsModelCount({ count: 3 }),
  );
  expect(needOf("jev")).toBe(m.settingsDecisionsNeedKey({ vendor: "TypeSafe" }));
  // Nothing locked can be picked: only Auto and A specific model are radios.
  expect(
    [...document.querySelectorAll('[role="radio"]')].map((radio) =>
      radio.getAttribute("aria-checked"),
    ),
  ).toEqual(["true", "false"]);
});

test("Connect opens Add account for its provider in Intelligence", async () => {
  draw(CODEX_ONLY);
  (await shown('[data-decision-unlock="openrouter"]')).click();
  expect(useShellStore.getState().accountArrival).toMatchObject({ providerId: "openrouter" });
});

test("every row and step is reached and pressed from the keyboard, in the order it is drawn", async () => {
  draw(CODEX_ONLY);
  const auto = (await shown('[data-decision-choice="auto"]')) as HTMLElement;
  auto.focus();
  const order: string[] = [];
  for (let step = 0; step < 6; step += 1) {
    const at = document.activeElement as HTMLElement | null;
    order.push(at?.dataset.decisionChoice ?? at?.dataset.decisionUnlock ?? at?.tagName ?? "");
    await userEvent.tab();
  }
  expect(order).toEqual(["auto", "specific", "jev", "gemini", "openrouter", "opencode-go"]);
  (document.querySelector('[data-decision-unlock="opencode-go"]') as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");
  expect(useShellStore.getState().accountArrival).toMatchObject({ providerId: "opencode-go" });
});

// INF-12346: a choice saved without its approval, as a configuration command can save it.
test("a saved choice that does not answer yet says so, who answers instead and until when", async () => {
  draw({
    ...CODEX_ONLY,
    settings: { ...DEFAULT_DECISIONS, answerer: { kind: "native", id: "jev" } },
    natives: [
      native("jev", "Jev", "TypeSafe", true),
      native("gemini", "Gemini Decision 1", "Google"),
    ],
  });
  await shown("[data-decisions-list]");
  expect(text('[data-slot-group="decisions"]')).toContain(
    m.settingsDecisionsWaitsApproval({ model: "Jev" }),
  );
  expect(text('[data-slot-group="decisions"]')).not.toContain(m.settingsDecisionsAuto());
  (await shown('[data-decision-choice="native-jev"]')).click();
  await shown('[role="dialog"]');
  expect(writes).toEqual([]);
});

// INF-10279: the key dialog holds until the save answers and says a refusal in place.
test("the key dialog stays open with the refusal until the key is kept, and only then picks the model", async () => {
  keySaved = false;
  draw(CODEX_ONLY);
  (await shown('[data-decision-unlock="jev"]')).click();
  const field = (await shown('[role="dialog"] input[type="password"]')) as HTMLInputElement;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  set?.call(field, "made-up-jev-key");
  field.dispatchEvent(new Event("input", { bubbles: true }));
  const act = () =>
    [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
      (button) => button.textContent === DECISION_USES_WORDS.turnOn,
    );
  await expect.poll(() => act()?.disabled).toBe(false);
  act()?.click();
  await expect
    .poll(() => text("[data-decision-key-problem]"))
    .toBe(m.settingsDecisionsKeyNotKept());
  expect(field.isConnected).toBe(true);
  expect(writes).toEqual([]);

  keySaved = true;
  act()?.click();
  await expect.poll(() => field.isConnected).toBe(false);
  expect(keys).toEqual([
    ["jev", "made-up-jev-key"],
    ["jev", "made-up-jev-key"],
  ]);
  expect(writes.map((next) => next.answerer)).toEqual([{ kind: "native", id: "jev" }]);
});

test("a refused decisions write is said inside the group", async () => {
  draw(CODEX_ONLY, { error: "The first mate's computer refused the change." });
  await shown("[data-decisions-list]");
  expect(text('[data-slot-group="decisions"]')).toContain(
    "The first mate's computer refused the change.",
  );
});

/**
 * INF-16350's approved plan: "The Gemini keys for Decisions and Live voice stay two keys, because
 * each is spent only through its own broker in Secrets. Google's row says so when the other is
 * kept." Drawn through the Models board, which hears Live voice's key from Live voice's own view.
 */
test.each([
  ["kept", [m.settingsDecisionsLiveVoiceKeyApart()]],
  ["rejected", [m.settingsDecisionsLiveVoiceKeyApart()]],
  ["none", []],
] as const)(
  "with Live voice's Gemini key %s, Gemini Decision 1's locked row says so",
  async (geminiKey, said) => {
    useShellStore.setState({ callsShown: true });
    bridge.answer("inf:settings:live-voice", {
      pick: null,
      state: "none",
      models: [],
      geminiKey,
      approvals: {},
      approvalVersion: 1,
      sources: [],
    });
    flushSync(() =>
      root.render(
        <ModelsSection
          saving={false}
          slots={{
            models: [
              {
                provider: "openai-codex",
                providerLabel: "Codex",
                id: "gpt-5.6-sol",
                label: "GPT 5.6 Sol",
                slots: ["high"],
              },
            ],
            byName: [],
            usingDefaults: false,
          }}
          routing={{ dynamicRouting: true, pins: [] }}
          decisions={CODEX_ONLY}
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
    await shown("[data-live-voice-list]");
    const apart = m.settingsDecisionsLiveVoiceKeyApart();
    const says = (provider: string) =>
      text(`[data-decision-provider="${provider}"]`).includes(apart) ? [apart] : [];
    await expect.poll(() => says("gemini")).toEqual(said);
    expect(says("jev")).toEqual([]);
  },
);
