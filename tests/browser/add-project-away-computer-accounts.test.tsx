import type { DeviceSignIns } from "@shared/signIns";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { ProjectAccountChoices } from "../../src/renderer/src/settings/ProjectAccountChoices";
import { fakeBridge } from "./bridge";
import { shown } from "./devicesTab";

// The task's ask (INF-17005): a computer out of reach says it is out of
// reach, never to update Infinitary there. Add project offers its accounts
// with a Use on limit, and adding a project to one asks that computer.
const computer = (
  deviceId: string,
  name: string,
  state: Pick<DeviceSignIns, "reach" | "allowNewProject">,
): DeviceSignIns => ({
  deviceId,
  name,
  onThisMac: false,
  ...state,
  flows: [],
  signIns: {
    providers: [],
    accounts: [
      {
        id: `acct_${deviceId}`,
        providerId: "anthropic-claude",
        kind: "subscription_oauth",
        label: "Studio",
        enabled: true,
        connected: true,
        pinned: false,
        createdAt: 1_700_000_000_000,
        useOn: ["project_studio"],
      },
    ],
    quota: null,
  },
});

test("Add project offers a limited account on a computer in reach, and says why one on an away or older computer cannot be picked", async () => {
  const bridge = fakeBridge({
    "inf:accounts:list": [],
    "inf:devices:shown": { shown: true },
    "inf:devices:sign-ins": [
      computer("mini", "Mac mini", { reach: "in-reach", allowNewProject: true }),
      computer("mbp", "MacBook Pro", { reach: "out-of-reach", allowNewProject: true }),
      computer("studio", "Mac Studio", { reach: "in-reach" }),
    ],
  });
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  root.render(<ProjectAccountChoices chosen={[]} onChoose={() => {}} busy={false} />);
  try {
    const choices = await shown("[data-project-account-choices]");
    const rows = [...choices.querySelectorAll("label")].map((label) => ({
      computer: ["Mac mini", "MacBook Pro", "Mac Studio"].find((name) =>
        label.textContent?.includes(name),
      ),
      offered: !label.querySelector("input")?.disabled,
      // The dimmed note is the label's own second line of words.
      why: label.querySelector("span > span")?.textContent ?? null,
    }));
    expect(rows).toEqual([
      { computer: "Mac mini", offered: true, why: null },
      { computer: "MacBook Pro", offered: false, why: "out of reach" },
      { computer: "Mac Studio", offered: false, why: "Update Infinitary there first" },
    ]);
  } finally {
    root.unmount();
    mount.remove();
  }
});
