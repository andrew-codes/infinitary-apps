import { COMMAND_NOTICE_WORDS } from "@shared/commandNotice";
import * as m from "@shared/i18n/messages.generated";
import { describe, expect, it, vi } from "vitest";
import { besideShell, commandRun, stopped } from "../../tests/helpers/besideShell";
import { stopEachTest } from "../../tests/helpers/shellStandIns";

/**
 * The window's one direct start of a run that ended and was not started again in its wait
 * (INF-7402's fix sketch, step 8, the captain's Start the fix now): on a Mac whose launchd holds
 * the start it owes the job, as in its on-demand-only mode, the window asks it once before it says
 * the first mate stopped, and says so when macOS ran nothing.
 */

stopEachTest();

describe("the window beside the command it started, when no start follows its end", () => {
  it("asks launchd once to start the run after an update, and waits for the run that comes", async () => {
    const command = commandRun();
    await command.open().settled();
    const kick = vi.fn(async () => "started" as const);
    const at = besideShell(command.doorDir, { starts: true, readyMs: 400, kick });
    await at.start();
    at.command.records = stopped("updated", 75);
    await command.stop();
    await expect.poll(() => kick.mock.calls.length, { timeout: 5_000 }).toBe(1);
    // Waiting for the run the direct start began, with no stopped notice.
    await expect
      .poll(() => at.shell.thisMac(), { timeout: 5_000 })
      .toEqual({ role: "home", left: null, byCommand: true });
    expect(at.relaunch).not.toHaveBeenCalled();
  });

  it("says macOS never ran the first mate when the direct start runs nothing, and asks once", async () => {
    const command = commandRun();
    await command.open().settled();
    const kick = vi.fn(async () => "never-ran" as const);
    const at = besideShell(command.doorDir, { starts: true, readyMs: 400, kick });
    await at.start();
    at.command.records = stopped("updated", 75);
    await command.stop();
    const notice = {
      state: "stopped",
      ending: "updated",
      byWindow: true,
      macStartDiagnostic: { kind: "never-ran" },
    } as const;
    await expect
      .poll(() => at.shell.thisMac(), { timeout: 5_000 })
      .toEqual({ role: "home", left: null, byCommand: true, command: notice });
    expect(COMMAND_NOTICE_WORDS.line(notice)).toBe(m.commandNoticeMacNeverRan());
    expect(kick).toHaveBeenCalledTimes(1);
  });

  // The spec of a stop signal nobody asked for: "A window beside the run waits for the new start."
  it("asks launchd to start the run after a stop signal nobody asked for", async () => {
    const command = commandRun();
    await command.open().settled();
    const kick = vi.fn(async () => "started" as const);
    const at = besideShell(command.doorDir, { starts: true, readyMs: 400, kick });
    await at.start();
    at.command.records = stopped("signal", 143);
    await command.stop();
    await expect.poll(() => kick.mock.calls.length, { timeout: 5_000 }).toBe(1);
    await expect
      .poll(() => at.shell.thisMac(), { timeout: 5_000 })
      .toEqual({ role: "home", left: null, byCommand: true });
  });

  it.each(["quit", "signal"] as const)(
    "asks nothing after a clean stop, which the person asked for, by %s",
    async (ending) => {
      const command = commandRun();
      await command.open().settled();
      const kick = vi.fn(async () => "started" as const);
      const at = besideShell(command.doorDir, { starts: true, kick });
      await at.start();
      at.command.records = stopped(ending, 0);
      await command.stop();
      await expect
        .poll(() => at.shell.thisMac(), { timeout: 5_000 })
        .toEqual({
          role: "home",
          left: null,
          byCommand: true,
          command: { state: "stopped", ending, byWindow: true },
        });
      expect(kick).not.toHaveBeenCalled();
    },
  );
});
