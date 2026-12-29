import type { AccountView } from "@shared/accounts";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import type { DeviceSignIns } from "@shared/signIns";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { useShellStore } from "../../src/renderer/src/app/store";
import { HOME_GROUP } from "../../src/renderer/src/settings/accountArrival";
import { ComputerAccountGroups } from "../../src/renderer/src/settings/DeviceSignIns";
import { fakeBridge } from "./bridge";
import { shown } from "./devicesTab";

// INF-16373's plan, computer tabs: the captain found AI subscriptions too long
// with every computer's account list stacked, and asked for "tabs to organize
// different machines". Settings -> Intelligence shows one computer's accounts
// at a time on a tab strip: the first mate's computer first, then each
// computer that runs work in Devices order.

function claude(id: string, email: string, connected: boolean): AccountView {
  return {
    id,
    providerId: CLAUDE_PROVIDER_ID,
    kind: "subscription_oauth",
    label: email,
    identity: email,
    enabled: true,
    connected,
    pinned: false,
    createdAt: Date.now() - 86_400_000,
  };
}

/** Signed in on MacBook Pro, and lapsed there: its tab is marked. */
const THERE = claude("acct_claude_pro", "dev@example.com", false);
const PRO: DeviceSignIns = {
  deviceId: "pro",
  name: "MacBook Pro",
  onThisMac: false,
  reach: "in-reach",
  customApi: true,
  flows: [],
  signIns: { providers: [], accounts: [THERE], quota: null },
};
/** Out of reach since before Settings opened, with nothing it said kept. */
const STUDIO: DeviceSignIns = {
  deviceId: "studio",
  name: "Mac Studio",
  onThisMac: false,
  reach: "out-of-reach",
  flows: [],
  signIns: { providers: [], accounts: [], quota: null },
};

function mountTabs() {
  const bridge = fakeBridge({
    "inf:devices:shown": { shown: true },
    "inf:projects:list": [],
    "inf:devices:sign-ins": [PRO, STUDIO],
    "inf:accounts:sign-in": () => ({ signInId: "pro-sign-in" }),
  });
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  root.render(
    <ComputerAccountGroups
      home={{
        label: "Mac mini",
        why: null,
        panel: (tabbed) => (
          <div data-home-panel={tabbed ? "tabbed" : "alone"}>
            <input aria-label="A rename in progress" defaultValue="" />
          </div>
        ),
      }}
    />,
  );
  return {
    bridge,
    close: () => {
      root.unmount();
      mount.remove();
      useShellStore.setState({ accountArrival: null, subscriptionsComputer: null });
    },
  };
}

const tab = (name: string) => page.getByRole("tab", { name, exact: true });

test("each computer's accounts sit on a tab of their own, chosen by press, arrows, Home and End, and kept while Settings is open", async () => {
  const { bridge, close } = mountTabs();
  try {
    await shown('[data-home-panel="tabbed"]');
    // First mate's computer first, then Devices order; a marked tab says why in its name.
    const strip = page.getByRole("tablist", { name: "Computers" });
    await expect.element(strip).toBeVisible();
    expect(
      [...document.querySelectorAll('[role="tab"]')].map((each) =>
        each.getAttribute("data-computer-tab"),
      ),
    ).toEqual([HOME_GROUP, "pro", "studio"]);
    await expect.element(tab("Mac mini")).toHaveAttribute("aria-selected", "true");
    await expect.element(tab("MacBook Pro: 1 account · 1 needs a sign-in")).toBeVisible();
    await expect.element(tab("Mac Studio: out of reach")).toBeVisible();
    expect(document.querySelector('[data-computer-tab="home"]')?.hasAttribute("data-marked")).toBe(
      false,
    );

    // Only the chosen computer's panel shows; the others stay mounted, with what was typed in them.
    await userEvent.fill(page.getByRole("textbox", { name: "A rename in progress" }), "Personal");
    // A hidden panel leaves the accessibility tree, so the field is held by its node.
    const typed = page.elementLocator(
      document.querySelector('input[aria-label="A rename in progress"]') as HTMLElement,
    );
    const proRow = document.querySelector(`[data-account-row="${THERE.id}"]`) as HTMLElement;
    expect(proRow).not.toBeNull();
    await expect.element(page.elementLocator(proRow)).not.toBeVisible();

    await userEvent.click(tab("MacBook Pro: 1 account · 1 needs a sign-in"));
    await expect.element(page.elementLocator(proRow)).toBeVisible();
    await expect.element(typed).not.toBeVisible();
    expect(useShellStore.getState().subscriptionsComputer).toBe("pro");

    // One Tab stop; the arrows wrap, Home and End jump, and focus follows the shown tab.
    expect(
      [...document.querySelectorAll('[role="tab"]')].map((each) => each.getAttribute("tabindex")),
    ).toEqual(["-1", "0", "-1"]);
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(tab("Mac Studio: out of reach")).toHaveFocus();
    await expect.element(tab("Mac Studio: out of reach")).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(tab("Mac mini")).toHaveFocus();
    await userEvent.keyboard("{End}");
    await expect.element(tab("Mac Studio: out of reach")).toHaveFocus();
    await userEvent.keyboard("{Home}");
    await expect.element(tab("Mac mini")).toHaveAttribute("aria-selected", "true");
    await expect.element(typed).toHaveValue("Personal");

    // A card landing on MacBook Pro's row shows its tab first, then marks and focuses the row.
    useShellStore.setState({ accountArrival: { group: "pro", accountId: THERE.id } });
    await expect
      .element(tab("MacBook Pro: 1 account · 1 needs a sign-in"))
      .toHaveAttribute("aria-selected", "true");
    await expect
      .poll(
        () =>
          proRow.hasAttribute("data-arrived") || Boolean(proRow.querySelector("[data-arrived]")),
      )
      .toBe(true);
    await expect.poll(() => proRow.contains(document.activeElement)).toBe(true);
    await expect
      .poll(() => bridge.requests("inf:accounts:sign-in"))
      .toEqual([[THERE.id, { deviceId: "pro" }]]);
  } finally {
    close();
  }
});

test("with no computer that runs work there is no strip and the first mate's computer's panel draws alone", async () => {
  const bridge = fakeBridge({
    "inf:devices:shown": { shown: true },
    "inf:projects:list": [],
    "inf:devices:sign-ins": [],
  });
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  root.render(
    <ComputerAccountGroups
      home={{
        label: "Mac mini",
        why: null,
        panel: (tabbed) => <div data-home-panel={tabbed ? "tabbed" : "alone"} />,
      }}
    />,
  );
  try {
    await shown('[data-home-panel="alone"]');
    expect(document.querySelector('[role="tablist"]')).toBeNull();
    expect(document.querySelector('[role="tabpanel"]')).toBeNull();
  } finally {
    root.unmount();
    mount.remove();
  }
});

test("leaving Settings forgets the chosen computer, so Settings opens on the first mate's computer", () => {
  useShellStore.setState({ view: "settings", subscriptionsComputer: "pro" });
  useShellStore.setState({ view: "home" });
  expect(useShellStore.getState().subscriptionsComputer).toBeNull();
});
