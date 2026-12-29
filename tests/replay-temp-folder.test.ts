import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { replaySession } from "../scripts/replay/engine.ts";
import { FirstmateAgent } from "../src/core/orchestrator/firstmateAgent.ts";
import { scratchDir } from "./helpers/scratchDirs.ts";

/**
 * A replay works in its own `infinitary-replay-` folder under the system
 * temp directory, and the unit run's clean-up check fails a part that
 * leaves one behind, however its tests went. These replays run with TMPDIR
 * on a private folder, so only this file's replay folders are counted.
 */
describe("a replay's temporary folder", () => {
  let temp: string;
  let previous: string | undefined;

  beforeEach(() => {
    temp = scratchDir("replay-temp-folder-");
    previous = process.env.TMPDIR;
    process.env.TMPDIR = temp;
  });

  afterEach(() => {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
    vi.restoreAllMocks();
  });

  const replayFolders = () =>
    readdirSync(temp).filter((name) => name.startsWith("infinitary-replay-"));

  it("is gone after a replay whose first mate is still opening its folders as the run ends", async () => {
    // The first mate's quit settles only once an attach already past its
    // quit check has made the seat's folders, as FirstmateSeat.dispose does.
    const dispose = FirstmateAgent.prototype.dispose;
    const quits: Promise<void>[] = [];
    vi.spyOn(FirstmateAgent.prototype, "dispose").mockImplementation(function (
      this: FirstmateAgent,
    ) {
      const [folder] = replayFolders();
      const quit = dispose.call(this).then(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        if (folder) mkdirSync(join(temp, folder, "firstmate", "sessions"), { recursive: true });
      });
      quits.push(quit);
      return quit;
    });

    await replaySession({
      name: "empty",
      orchestratorFiles: [],
      crewmateFiles: {},
      supervisionFiles: [],
      tablesPath: null,
    });
    // The clean-up check reads the temp folder only after every write has landed.
    await Promise.all(quits);

    expect(quits).toHaveLength(1);
    expect(replayFolders()).toEqual([]);
  });

  it("is gone after a replay whose recording cannot be read", async () => {
    const tables = join(scratchDir("replay-temp-folder-tables-"), "tables.json");
    writeFileSync(tables, "{ not json");

    await expect(
      replaySession({
        name: "unreadable",
        orchestratorFiles: [],
        crewmateFiles: {},
        supervisionFiles: [],
        tablesPath: tables,
      }),
    ).rejects.toThrow();

    expect(replayFolders()).toEqual([]);
  });
});
