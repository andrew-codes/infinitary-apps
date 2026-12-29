import type { ThisMac } from "@shared/devices";
import type { InvokeResponse } from "@shared/ipc";
import { PLATFORM_ATTRIBUTE } from "@shared/platform";
import { expect, test } from "vitest";
import { useShellStore } from "../../src/renderer/src/app/store";
import { fakeBridge } from "./bridge";
import { ADDRESSES, shown } from "./devicesTab";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * INF-17566: Settings, Devices said in English, whatever language the window
 * spoke, what another user on the computer can read of the person's home
 * folder. The goal: that sentence "is worded from the catalog in every
 * language, on macOS, Linux and Windows". A computer that controls the first
 * mate shows a sentence of its own there, which names the first mate's
 * computer.
 */

const VIEW: ThisMac = {
  role: "view",
  name: "Mac mini",
  address: "192.168.1.20",
  joinedAt: Date.now() - 3_600_000,
  contact: "in-reach",
  readOnly: null,
  heardAt: Date.now(),
  caughtUp: 0,
};

const FRENCH = {
  darwin:
    "Comme tout utilisateur ici, cet utilisateur peut lire des fichiers de votre dossier personnel.",
  linux:
    "Comme tout utilisateur ici, cet utilisateur peut lire les fichiers que votre dossier personnel laisse lire aux autres utilisateurs.",
  win32:
    "Windows empêche cet utilisateur d’accéder à votre dossier utilisateur, sauf s’il est administrateur.",
};
const FRENCH_ON_A_VIEW =
  "Comme tout utilisateur de Mac mini, cet utilisateur peut lire les fichiers que votre dossier personnel laisse lire aux autres utilisateurs.";

test("Settings, Devices says in the window's language what another user can read of the home folder", async () => {
  const home = freshHome();
  const prefs = home["inf:shell:preferences"] as InvokeResponse<"inf:shell:preferences">;
  const bridge = fakeBridge({
    ...home,
    "inf:shell:preferences": {
      ...prefs,
      appearance: { ...prefs.appearance, language: "fr" },
    },
  });
  bridge.answer("inf:devices:addresses", ADDRESSES);
  bridge.answer("inf:devices:list", []);
  bridge.answer("inf:devices:sign-ins", []);
  await openSize();
  await openWindow(bridge);
  await expect.poll(() => document.documentElement.lang).toBe("fr");

  /** The paragraph above the list, drawn anew by leaving the tab and coming back. */
  const intro = async () => {
    useShellStore.setState({ view: "settings", settingsSection: "keyboard" });
    await expect.poll(() => document.querySelector("[data-devices-intro]")).toBeNull();
    useShellStore.setState({ settingsSection: "devices" });
    return (await shown("[data-devices-intro]")).textContent ?? "";
  };

  const root = document.documentElement;
  const platform = root.getAttribute(PLATFORM_ATTRIBUTE);
  try {
    for (const [system, sentence] of Object.entries(FRENCH)) {
      root.setAttribute(PLATFORM_ATTRIBUTE, system);
      expect((await intro()).slice(-sentence.length), system).toBe(sentence);
    }
  } finally {
    if (platform === null) root.removeAttribute(PLATFORM_ATTRIBUTE);
    else root.setAttribute(PLATFORM_ATTRIBUTE, platform);
  }

  useShellStore.setState({ thisMac: VIEW });
  expect((await intro()).slice(-FRENCH_ON_A_VIEW.length)).toBe(FRENCH_ON_A_VIEW);
});
