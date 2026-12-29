import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { ElectronApplication } from "@playwright/test";
import { scratchDir } from "../helpers/scratchDirs";
import { builtAppDir } from "./launch";

type MovedClock = typeof globalThis & { clockAhead?: number };

/**
 * A test-only main entry whose app reads a wall clock a journey can move
 * (`startQuarterHour`). Parts of the app keep `Date.now` itself as they are
 * built (`computerChooser`), so a `Date.now` replaced after the launch never
 * reaches them: this one is in place before the app's code loads.
 */
export function movableClockEntry(appDir = builtAppDir()): string {
  const entry = join(scratchDir("infinitary-movable-clock-entry-"), "entry.mjs");
  writeFileSync(
    entry,
    `
    import { app } from "electron";
    const real = Date.now;
    Date.now = () => real() + (globalThis.clockAhead ?? 0);
    app.setAppPath(${JSON.stringify(appDir)});
    await import(${JSON.stringify(pathToFileURL(join(appDir, "out/main/index.js")).href)});
  `,
  );
  return entry;
}

/**
 * Moves the wall clock of an app started from `movableClockEntry` on to the
 * start of its next quarter hour, from where it runs on at its usual pace.
 * Called first in a test, no quarter hour turns before that test ends: a
 * test's wall cap is 10 minutes (`waitCap`, `tests/helpers/loadClock.ts`).
 */
export function startQuarterHour(app: ElectronApplication): Promise<void> {
  return app.evaluate(() => {
    const quarter = 15 * 60_000;
    const scope = globalThis as MovedClock;
    scope.clockAhead = (scope.clockAhead ?? 0) + quarter - (Date.now() % quarter);
  });
}
