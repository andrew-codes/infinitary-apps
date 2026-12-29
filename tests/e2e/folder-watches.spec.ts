import { expect, test } from "@playwright/test";
import { launchApp } from "./launch";
import { readInMain } from "./mainProcess";
import { MAC_ONLY_TAG } from "./tags";

/**
 * INF-18705: a restart of a Mac's file change service held the app for 58
 * seconds, because macOS has a process register its folder watches again on
 * its main thread, whichever thread opened them. So on a Mac the app's own
 * process holds none (docs/fseventsd.md, "The app's own folder watches").
 * The service is never restarted here: every program on the Mac shares it.
 */
test("on a Mac the app's own process watches no folder", { tag: MAC_ONLY_TAG }, async () => {
  test.skip(process.platform !== "darwin", "only a Mac watches folders through the app's program");
  const { app, page, close } = await launchApp();
  try {
    // The personal workspace is watched by the time it lists what it holds.
    await page.evaluate(() => window.infinitary.plugins.personal.list());
    const read = () =>
      readInMain(() =>
        app.evaluate(() => {
          type Loop = { type: string; filename?: string }[];
          const report = process.report as unknown as {
            excludeNetwork: boolean;
            getReport(): { libuv: Loop; workers?: { libuv: Loop }[] };
          };
          // The network part looks names up, which can take seconds.
          report.excludeNetwork = true;
          const { libuv, workers = [] } = report.getReport();
          const { statSync } = process.getBuiltinModule("node:fs");
          return [libuv, ...workers.map((worker) => worker.libuv)]
            .flat()
            .filter((handle) => handle.type === "fs_event")
            .map((handle) => handle.filename ?? "unnamed")
            .filter((name) => statSync(name, { throwIfNoEntry: false })?.isDirectory() ?? true);
        }),
      );
    // With the program there to hold them, so an app that had opened none yet cannot pass.
    await expect
      .poll(() =>
        readInMain(() =>
          app.evaluate(() =>
            process
              .getBuiltinModule("node:child_process")
              .execFileSync("/bin/ps", ["-Ao", "ppid=,comm="], { encoding: "utf8" })
              .split("\n")
              .filter(
                (line) =>
                  Number.parseInt(line, 10) === process.pid &&
                  line.endsWith("/infinitary-folder-watch"),
              ),
          ),
        ),
      )
      .toHaveLength(1);
    expect(await read()).toEqual([]);
  } finally {
    await close();
  }
});
