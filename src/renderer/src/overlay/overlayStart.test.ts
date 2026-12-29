import { afterEach, expect, it, vi } from "vitest";
import { useShellStore } from "../app/store";
import { resetShell, settle } from "../app/storeTestKit";
import { startOverlayStore } from "./overlayStart";

// The project focus reads the task board, which this page's mark never shows.
vi.mock("../app/projectFocus", async (original) => {
  const real = await original<typeof import("../app/projectFocus")>();
  return { ...real, projectFocus: { ...real.projectFocus, subscribe: () => () => {} } };
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetShell();
});

// INF-17886, the captain's "why you stayed idle after my last message?": no
// page may assume the first mate rests, the card overlay's included.
it("shows the first mate working when the overlay opens during its turn", async () => {
  const quiet = () => () => {};
  vi.stubGlobal("window", {
    infinitary: {
      app: { onPresence: quiet, presence: async () => ({ away: false, watched: false }) },
      devices: { onThisMac: quiet, thisMac: async () => ({ role: "home", left: null }) },
      cards: { onCards: quiet, onThread: quiet, list: async () => [] },
      events: { on: quiet },
      conversation: { state: async () => ({ busy: true }), lastTurn: async () => null },
    },
  });

  await startOverlayStore();
  await settle();

  expect(useShellStore.getState().firstmateBusy).toBe(true);
});
