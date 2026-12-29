import type { DeviceView } from "@shared/devices";
import { setCurrentLanguage } from "@shared/i18n/current";
import { SOURCE_LANGUAGE } from "@shared/i18n/languages";
import { TRANSLATIONS } from "@shared/i18n/messages.generated";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it } from "vitest";
import { DeviceTopology } from "./DeviceTopology";
import { readTailnets } from "./deviceTailnet";

/**
 * The bug this holds fixed: in French, the Devices map gave a computer it was
 * still connecting to and one waiting for its Tailscale sign-in the same
 * words, and a line's words stand alone, with no sentence to tell them apart.
 */

afterEach(() => setCurrentLanguage(SOURCE_LANGUAGE));

const CONNECTING: DeviceView = {
  id: "studio",
  kind: "mac",
  name: "Mac Studio",
  pairedAt: 1,
  inReach: false,
  ssh: { state: "connecting" },
};
const SIGNING_IN: DeviceView = {
  id: "box",
  kind: "work",
  name: "Linux Box",
  pairedAt: 1,
  inReach: true,
};
const TAILNETS = readTailnets(null, true, {
  box: {
    deviceId: "box",
    status: {
      enabled: true,
      state: "needs-login",
      available: true,
      authUrl: "https://login.tailscale.com/a/abc123",
      ips: [],
    },
  },
});

/** What each tile says its line reads, as a screen reader hears it. */
function lineWords(language: string): string[] {
  setCurrentLanguage(language);
  const markup = renderToStaticMarkup(
    <DeviceTopology
      home="Mac mini"
      peers={[CONNECTING, SIGNING_IN]}
      selected={null}
      progressFor={() => null}
      onSelect={() => {}}
      tailnets={TAILNETS}
    />,
  );
  return [...markup.matchAll(/class="fm-topology-hidden">([^<]*)</g)].map(
    (found) => found[1] ?? "",
  );
}

it("reads a line that is connecting and one that is signing in differently in every language", () => {
  expect(lineWords(SOURCE_LANGUAGE)).toEqual(["Connecting", "Signing in"]);
  const same = Object.keys(TRANSLATIONS).filter((language) => {
    const [connecting, signingIn] = lineWords(language);
    return connecting === signingIn;
  });
  expect(same).toEqual([]);
});
