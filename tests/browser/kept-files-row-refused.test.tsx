import * as m from "@shared/i18n/messages.generated";
import type { KeptFilesSaved } from "@shared/keptFiles";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { KeptFilesRow } from "../../src/renderer/src/settings/KeptFilesRow";
import { fakeBridge } from "./bridge";
import { button, shown } from "./devicesTab";

// INF-18986: a folder that still cannot be deleted "is said where the person asked for the delete".
// A shorter time is saved whatever its deletes did, so the row shows the new time and what stayed.

const KEPT: KeptFilesSaved = {
  length: "90-days",
  bytes: 6000,
  tasks: 1,
  goes: { week: 1, "30-days": 1, "90-days": 0, year: 0, forever: 0 },
};
const STAYED =
  "Studio could not delete some of the files: EACCES: permission denied, unlink 'rivet.js'";

test("a shorter time that could not delete a file shows as saved, with what stayed", async () => {
  const bridge = fakeBridge({
    "inf:retention:kept-files:get": KEPT,
    "inf:retention:kept-files:computers": [],
    "inf:retention:kept-files:set": {
      ...KEPT,
      length: "week",
      bytes: 0,
      tasks: 0,
      goes: { ...KEPT.goes, week: 0, "30-days": 0 },
      refused: STAYED,
    } satisfies KeptFilesSaved,
  });
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  root.render(<KeptFilesRow remote={false} />);
  try {
    await shown("[data-kept-files-held]");
    const select = mount.querySelector("select") as HTMLSelectElement;
    await userEvent.selectOptions(select, "week");
    await shown("[data-kept-files-question]");
    await userEvent.click(button(mount, m.settingsGeneralKeptFilesShorterConfirm()));

    await expect.poll(() => mount.querySelector('[role="alert"]')?.textContent).toBe(STAYED);
    expect(select.value).toBe("week");
    expect(mount.querySelector("[data-kept-files-question]")).toBeNull();
    expect(bridge.requests("inf:retention:kept-files:set")).toHaveLength(1);
  } finally {
    root.unmount();
    mount.remove();
  }
});
