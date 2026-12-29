import type { CommandNotice } from "@shared/commandNotice";
import * as m from "@shared/i18n/messages.generated";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import { CommandStopped } from "../../src/renderer/src/devices/CommandStopped";

// Issue #2940: once the background start did not last on a Mac, the notice
// names the macOS setting in a line of its own, read out with the first line.

let root: Root | null = null;
afterEach(() => {
  root?.unmount();
  root = null;
});

function draw(notice: CommandNotice): void {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  flushSync(() =>
    root?.render(
      <CommandStopped
        notice={notice}
        onStartHere={() => {}}
        onRestart={() => {}}
        onQuit={() => {}}
      />,
    ),
  );
}

const ENDED: CommandNotice = { state: "stopped", ending: "signal", byWindow: true };

test("on a Mac the notice names the background setting, and a screen reader hears it", async () => {
  draw({ ...ENDED, background: "mac" });
  const notice = page.getByRole("alertdialog");
  await expect.element(notice.getByText(m.commandNoticeMacSetting())).toBeVisible();
  await expect
    .element(notice)
    .toHaveAccessibleDescription(
      `${m.commandNoticeWindowBackground()} ${m.commandNoticeMacSetting()}`,
    );
});

test("on another system the notice names no macOS setting", async () => {
  draw({ ...ENDED, background: "other" });
  await expect
    .element(page.getByRole("alertdialog"))
    .toHaveAccessibleDescription(m.commandNoticeWindowBackground());
});
