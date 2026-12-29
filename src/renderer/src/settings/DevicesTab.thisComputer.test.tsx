import type { DeviceAddresses, DeviceView } from "@shared/devices";
import { inLanguage } from "@shared/i18n/current";
import { isPseudoLanguage } from "@shared/i18n/languages";
import { TRANSLATIONS } from "@shared/i18n/messages.generated";
import { NEARBY_OFF } from "@shared/nearbyMacs";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { DevicesTabView } from "./DevicesTab";

/**
 * The bug this holds fixed: Settings, Devices called the first mate's own
 * computer "This computer" in English on its map tile, its row and the
 * sentences that name it, whatever language the window spoke.
 */

type TabState = Partial<ComponentProps<typeof DevicesTabView>>;

const NOW = new Date(2026, 9, 3, 15, 20, 0).getTime();
const MINI: DeviceView = {
  id: "mini",
  kind: "work",
  name: "Mac mini",
  pairedAt: NOW - 86_400_000,
  user: "sam",
  onThisMac: false,
  inReach: false,
  seenAt: NOW - 3_600_000,
  tasks: 0,
  carriesOn: 2,
  runs: ["website"],
};
const LINK = `infinitary://join?as=view&at=192.168.1.20%3A47623&key=${"K".repeat(43)}&code=${"C".repeat(43)}`;
const ADDRESSES: DeviceAddresses = {
  addresses: [{ address: "192.168.1.20", network: "local" }],
  chosen: null,
  current: "192.168.1.20",
  added: [{ address: "home.example.com:47623", by: "air", byName: "Air", at: NOW }],
};
const noop = () => {};

function drawn(language: string, overrides: TabState = {}): string {
  return inLanguage(language, () =>
    renderToStaticMarkup(
      <DevicesTabView
        selection={null}
        devices={[MINI]}
        addresses={ADDRESSES}
        signIns={[]}
        panel={null}
        now={NOW}
        removing={null}
        changing={null}
        moving={[]}
        askingAddress={false}
        nearby={NEARBY_OFF}
        confirming={null}
        passwording={null}
        addressDraft=""
        portDraft=""
        addressRefusal={null}
        onAddressDraft={noop}
        onPortDraft={noop}
        leaving={null}
        adding={[]}
        updating={[]}
        busy={null}
        problem={null}
        onAddMac={noop}
        onCancelAddress={noop}
        onAddAt={noop}
        onConfirm={noop}
        onCancelConfirm={noop}
        onPassword={noop}
        onCancelPassword={noop}
        onLeaveAndAdd={noop}
        onCancelLeave={noop}
        onMake={noop}
        onPhoneStep={noop}
        onStop={noop}
        onDone={noop}
        onAskRemove={noop}
        onUpdate={noop}
        onRemove={noop}
        onKeep={noop}
        onTryAgain={noop}
        onFixWork={noop}
        onAskChangeAddress={noop}
        onChangeAddress={noop}
        onCopyWay={noop}
        {...overrides}
      />,
    ),
  );
}

const onMini = (over: Partial<DeviceView>): TabState => ({
  selection: "mini",
  devices: [{ ...MINI, inReach: true, ...over }],
});
const at = (port: number) => ({ name: "ufw" as const, port });
const opened = (make: "link" | "phone"): TabState => ({
  addresses: { ...ADDRESSES, firewall: at(47623) },
  panel: {
    state: "open",
    make,
    invite: { id: make, link: LINK, kind: "view", expiresAt: NOW + 581_000 },
  },
});

/** Each state of the tab, by a sentence only it shows that names this computer. */
const STATES: [string, TabState][] = [
  ["This computer can take work", {}],
  [">This computer<", { carrying: { row: "mini", from: "mini" } }],
  [
    "Its 2 tasks continue on this computer",
    { carrying: { row: "mini", from: "mini", to: RUNS_ON_THIS_MAC } },
  ],
  ["Moving its tasks to this computer", onMini({ carrying: RUNS_ON_THIS_MAC })],
  [
    "Has Infinitary 0.8.3, older than this computer",
    onMini({
      otherVersion: { app: "0.8.3", than: "older", takesWork: true, updateBy: "connection" },
    }),
  ],
  [
    "Has Infinitary 0.8.9, newer than this computer",
    onMini({
      otherVersion: { app: "0.8.9", than: "newer", takesWork: false, updateBy: "connection" },
    }),
  ],
  [
    "Has Infinitary 0.8.9, another version than this computer",
    onMini({ otherVersion: { app: "0.8.9", takesWork: true, updateBy: "connection" } }),
  ],
  [
    "Has an older Infinitary than this computer",
    onMini({ otherVersion: { than: "older", takesWork: true, updateBy: "command" } }),
  ],
  [
    "Has a newer Infinitary than this computer",
    onMini({ otherVersion: { than: "newer", takesWork: true, updateBy: "command" } }),
  ],
  [
    "Has another version of Infinitary than this computer",
    onMini({ otherVersion: { takesWork: true, updateBy: "command" } }),
  ],
  [
    "Its app has Infinitary 0.8.3, older than this computer",
    onMini({ appVersion: { app: "0.8.3", than: "older" } }),
  ],
  [
    "Its app has Infinitary 0.8.9, newer than this computer",
    onMini({ appVersion: { app: "0.8.9", than: "newer" } }),
  ],
  [
    "Its work runs Infinitary 0.8.5, as this computer does",
    onMini({ appVersion: { app: "0.8.4", same: true }, workVersion: "0.8.5" }),
  ],
  ["Your first mate stays on this computer. Your other computer", opened("link")],
  ["Your phone needs to share this computer’s network", opened("phone")],
  ["The firewall on this computer", opened("phone")],
  [
    "The firewall on this computer may keep out your other computers, and browsers on your other devices",
    { addresses: { ...ADDRESSES, firewall: at(47623), browserFirewall: at(47624) } },
  ],
  [
    "The firewall on this computer may keep out browsers on your other devices",
    { addresses: { ...ADDRESSES, browserFirewall: at(47624) } },
  ],
];

it("says this computer in French on the tile, the row and each sentence that names it", () => {
  const home = drawn("fr");
  expect(home).toMatch(/class="fm-topology-name"[^>]*>Cet ordinateur</);
  expect(home).toMatch(/class="fm-devices-name"[^>]*>Cet ordinateur</);
  expect(home).toContain('aria-label="Cet ordinateur peut prendre du travail"');
  expect(home).toContain("après les adresses de cet ordinateur, qui n’écoute pas");
  const asked = drawn("fr", { carrying: { row: "mini", from: "mini", to: RUNS_ON_THIS_MAC } });
  expect(asked).toContain("Ses 2 tâches continuent sur cet ordinateur,");
  expect(asked).toContain("ses projets tournent sur cet ordinateur.");
  expect(drawn("fr", onMini({ carrying: RUNS_ON_THIS_MAC }))).toContain(
    "Déplacement de ses tâches vers cet ordinateur…",
  );
  expect(drawn("fr", opened("link"))).toContain("Votre second reste sur cet ordinateur.");
});

it.each(STATES)("says it in every shipped language where English says %s", (english, props) => {
  expect(drawn("en", props)).toContain(english);
  // A pseudo-language is English on purpose, turned right to left or marked.
  const shipped = Object.keys(TRANSLATIONS).filter((language) => !isPseudoLanguage(language));
  const left = shipped.flatMap((language) =>
    [...drawn(language, props).matchAll(/[^<>]*this computer[^<>]*/gi)].map(
      (found) => `${language}: ${found[0]}`,
    ),
  );
  expect(left).toEqual([]);
});
