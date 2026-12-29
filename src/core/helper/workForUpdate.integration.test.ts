import { execFile } from "node:child_process";
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { workLaunchd } from "../../../tests/helpers/workLaunchd";
import { STOPPED_FOR_UPDATE_FILE, startedAfterUpdate, startLaterCommand } from "./workForUpdate";

/**
 * The start left for later when a Mac's work stops for its app's update
 * (docs/view.md, "Its work while its app updates"), run by a real shell.
 */
describe("the later start of a Mac's work after its app's update", () => {
  // The command itself, as the system's shell runs it, with a script in launchctl's place.
  it("loads the agent later from outside the app, unless a run started, a newer stop came or the computer was removed", async () => {
    const mac = workLaunchd();
    const folder = scratchDir("infinitary-later-");
    const program = join(folder, "launchctl");
    const said = join(folder, "said");
    writeFileSync(program, `#!/bin/sh\necho "$@" >> '${said}'\n`);
    chmodSync(program, 0o755);
    const file = join(mac.dataDir, STOPPED_FOR_UPDATE_FILE);
    const run = async () => {
      rmSync(said, { force: true });
      const [shell, ...args] = startLaterCommand(program, mac.context, mac.service, "this-stop", 0);
      await promisify(execFile)(shell, args).catch(() => undefined);
      return existsSync(said) ? readFileSync(said, "utf8") : null;
    };
    const stopped = (id: string) => writeFileSync(file, JSON.stringify({ version: 1, id }));
    writeFileSync(join(mac.dataDir, "home.json"), "{}\n");
    stopped("this-stop");
    expect(await run()).toBe(`bootstrap gui/502 ${mac.service.file}\n`);
    stopped("a-newer-stop");
    expect(await run()).toBeNull();
    await startedAfterUpdate(mac.dataDir);
    expect(await run()).toBeNull();
    stopped("this-stop");
    rmSync(join(mac.dataDir, "home.json"));
    expect(await run()).toBeNull();
  });
});
