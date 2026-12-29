import * as m from "@shared/i18n/messages.generated";
import type { LiveVoiceView } from "@shared/liveVoice";
import type { ModelSlotsView } from "@shared/modelSlots";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { freshHome, subscribed } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * INF-17077, a defect the Linux and Mac journeys showed about one launch in
 * ten (live-voice-call.spec.ts, "with no voice picked, Call lands on the
 * first voice to pick"): Settings drew the Live voice list on its own while
 * the model slots were still being read, Call put focus on its first voice,
 * and the Models board then drew a list of its own in its place, so focus
 * fell to the page. Here the slots answer only once a list drawn before them
 * has taken that focus, the order those launches missed in, so the defect
 * fails this test every time rather than one launch in ten.
 */

const GROK = { source: "xai", model: "grok-voice-latest", name: "Grok Voice" } as const;

const NO_PICK: LiveVoiceView = {
  pick: null,
  state: "none",
  models: [GROK],
  geminiKey: "none",
  approvals: {},
  approvalVersion: 1,
  sources: [
    {
      source: "xai",
      state: "ready",
      voices: [{ model: GROK.model, name: GROK.name, moves: "full" }],
    },
  ],
};

const SLOTS: ModelSlotsView = {
  usingDefaults: false,
  byName: [],
  models: [
    {
      provider: "xai",
      providerLabel: "Grok",
      id: "grok-5",
      label: "Grok 5",
      slots: ["medium"],
    },
  ],
};

test("Call with no voice picked keeps focus on the first voice to pick once the Models board draws", async () => {
  const bridge = fakeBridge(subscribed(freshHome()));
  bridge.answer("inf:call:shown", { shown: true });
  bridge.answer("inf:call:start", { started: false, reason: "no-model" });
  bridge.answer("inf:settings:live-voice", NO_PICK);
  let landed: () => void = () => {};
  const firstLanding = new Promise<void>((resolve) => {
    landed = resolve;
  });
  document.addEventListener("focusin", (event) => {
    if (event.target instanceof Element && event.target.hasAttribute("data-live-voice-land"))
      landed();
  });
  // A window that asks for the list before the slots gets them once that list
  // took Call's focus; one that asks only after them, or no list at all, gets them at once.
  bridge.answer("inf:models:slots", async () => {
    if (bridge.requests("inf:settings:live-voice").length > 0) await firstLanding;
    return SLOTS;
  });
  await openSize();
  await openWindow(bridge);

  const call = page.getByRole("button", { name: m.uiCallStart(), exact: true });
  await expect.element(call).toBeVisible();
  (call.element() as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");

  const choice = page
    .getByRole("region", { name: m.settingsLiveVoiceHeading() })
    .getByRole("radio", {
      name: m.settingsLiveVoiceLine({ model: GROK.name, provider: "Grok" }),
      exact: true,
    });
  await expect.element(choice).toHaveFocus();
  expect(bridge.requests("inf:call:start")).toHaveLength(1);
});
