import { type ManagedPolicy, NO_POLICY } from "@shared/managedPolicy";
import type { ThisMac } from "@shared/thisMac";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { afterNextFrame, held } from "./devicesTab";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * Once an organization's policy lifts, Settings > Intelligence shows the
 * saved Global instructions and skills switch, in whatever order the opening
 * tab hears of it, and also when the window's link was down as it lifted
 * (INF-17793; docs/managed-policy.md, "In Settings"). The home reads the
 * switch as off while the policy holds, Electron keeps no order between an
 * answer and a push (docs/connection.md, "Pacing and liveness"), and a push
 * missed in a drop never comes (docs/view.md, "A drop").
 */

const HELD: ManagedPolicy = {
  sources: [
    {
      kind: "file",
      location: "/Library/Application Support/Infinitary/managed-policy.json",
      state: "read",
      values: { disablePersonalResources: true },
      unknownKeys: [],
      unknownValues: [],
    },
  ],
  effective: { ...NO_POLICY, disablePersonalResources: true },
};
const LIFTED: ManagedPolicy = { sources: [], effective: { ...NO_POLICY } };

/** The row with its switch usable and on, and no organization's value in its place. */
const SAVED_ON = { locked: false, checked: "true", disabled: false };

type Heard = "policy" | "switch" | "push";
const ARRIVALS: Heard[][] = [
  ["policy", "switch", "push"],
  ["policy", "push", "switch"],
  ["switch", "policy", "push"],
  ["switch", "push", "policy"],
  ["push", "policy", "switch"],
  ["push", "switch", "policy"],
];
const EITHER = [false, true];

/** Every arrival order, each answer read before or after the lift, with or without a drawing between arrivals. */
const ORDERS = ARRIVALS.flatMap((arrivals) =>
  EITHER.flatMap((policyReadAfter) =>
    EITHER.flatMap((switchReadAfter) =>
      EITHER.map((drawn) => ({ arrivals, policyReadAfter, switchReadAfter, drawn })),
    ),
  ),
);

test("the saved switch comes back once a policy lifts, however the window hears of it", async () => {
  expect(ORDERS).toHaveLength(48);
  const bridge = fakeBridge(freshHome());
  let lifted = false;
  let opening = false;
  let policyReads: ReturnType<typeof held<ManagedPolicy>>[] = [];
  let switchReads: ReturnType<typeof held<boolean>>[] = [];
  const hold = <T,>(reads: ReturnType<typeof held<T>>[]) => {
    const read = held<T>();
    reads.push(read);
    return read.promise;
  };
  bridge.answer("inf:policy:get", () => (opening ? hold(policyReads) : lifted ? LIFTED : HELD));
  // The home's own rule (src/core/settingsChannels.ts), with the switch saved on.
  bridge.answer("inf:settings:personal-resources:get", () =>
    opening ? hold(switchReads) : lifted,
  );
  await openSize();
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));

  await expect.element(page.getByRole("tab", { name: "Intelligence", exact: true })).toBeVisible();
  const tab = (name: string) =>
    page.getByRole("tab", { name, exact: true }).element() as HTMLButtonElement;
  const row = () => document.querySelector('[data-setting="personal-resources"]');
  const shown = () => {
    const toggle = row()?.querySelector<HTMLButtonElement>('[role="switch"]');
    return {
      locked: row()?.querySelector("[data-policy-locked-value]") != null,
      checked: toggle?.getAttribute("aria-checked") ?? null,
      disabled: toggle?.disabled ?? null,
    };
  };

  for (const { arrivals, policyReadAfter, switchReadAfter, drawn } of ORDERS) {
    tab("General").click();
    await expect.poll(row, { interval: 5 }).toBeNull();
    lifted = false;
    policyReads = [];
    switchReads = [];
    opening = true;
    tab("Intelligence").click();
    await expect
      .poll(() => policyReads.length > 0 && switchReads.length > 0, { interval: 5 })
      .toBe(true);
    opening = false;

    for (const heard of arrivals) {
      if (heard === "policy") {
        if (policyReadAfter) lifted = true;
        for (const read of policyReads) read.resolve(policyReadAfter ? LIFTED : HELD);
      } else if (heard === "switch") {
        if (switchReadAfter) lifted = true;
        for (const read of switchReads) read.resolve(switchReadAfter);
      } else {
        lifted = true;
        bridge.push("inf:policy", LIFTED);
      }
      // An answer reaches the tab over a few promise turns, a drawing only over a frame.
      if (drawn) await afterNextFrame();
      else for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
    }
    await afterNextFrame();
    const order = `${arrivals.join(", ")}; policy read ${policyReadAfter ? "after" : "before"} the lift, switch read ${switchReadAfter ? "after" : "before"}; ${drawn ? "drawn between" : "in one drawing"}`;
    await expect.poll(shown, { interval: 5, message: order }).toEqual(SAVED_ON);
    // Nothing still on its way takes it back.
    await afterNextFrame();
    expect(shown(), order).toEqual(SAVED_ON);
  }

  // Section: a lift no push told of shows once the link comes back, with the
  // tab left open: whether or not the welcome says what was missed is gone.
  const locked = { locked: true, checked: null, disabled: null };
  const back: ThisMac[] = [
    { role: "home", left: null, linkBack: 1 },
    { role: "home", left: null, linkBack: 2, caughtUp: 1 },
  ];
  for (const welcome of back) {
    lifted = false;
    bridge.push("inf:policy", HELD);
    await expect.poll(shown).toEqual(locked);
    lifted = true;
    await afterNextFrame();
    expect(shown()).toEqual(locked);
    bridge.push("inf:devices:this-mac", welcome);
    await expect.poll(shown, { message: JSON.stringify(welcome) }).toEqual(SAVED_ON);
  }
});
