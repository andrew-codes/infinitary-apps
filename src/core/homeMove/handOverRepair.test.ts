import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { seedKeptFiles } from "../../../tests/e2e/keptFilesFixtures";
import { leaveAsBefore, WORK } from "../../../tests/helpers/handedOverCopy";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { handOver, MOVE, world } from "../../../tests/helpers/workTakeoverWorld";
import { KeptFilesStore } from "../tasks/keptFilesStore";
import { git } from "../workspace/git";
import { ARRIVING_FILE } from "./arriving";
import { bringKeptAside, repairHandedOver } from "./handOverRepair";
import { JOINING_FILE } from "./joinHere";
import { HOME_ARRIVING_DIR } from "./record";
import { SetAsideFolders, setAsideOnWork } from "./setAside";

/**
 * INF-14072: a computer whose work an earlier version handed over, leaving
 * behind what a working copy's index and history log name, is repaired from
 * the clone the hand-over set aside.
 * INF-17241: the clones go once that is done, also on a computer the first
 * mate left before its own look (the review's finding
 * left-computer-copy-never-freed).
 * INF-17255: the working files a person chose to keep, which an earlier
 * version's hand-over set aside with the work, come back to the folder
 * Settings lists.
 */

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const TIMEOUT_MS = 10_000;

describe("the repair of an earlier version's hand-over", () => {
  it(
    "brings what it left behind, so git's cleanup finishes again, trying again at the next start when the clone could not be read",
    async () => {
      const at = await world();
      const replaced = await git(at.copy, ["rev-parse", "HEAD"]);
      await WORK.amend(at.copy, "Hello again");
      await WORK.rebase(at.copy, "Hello");
      await handOver(at);
      await leaveAsBefore(at.copy, at.project);
      const cleanUp = () => git(at.project, ["gc", "--quiet"]);
      await expect(cleanUp()).rejects.toThrow("unable to read");

      const config = join(at.homeData, "moved-away", MOVE, "work/repos/project/.git/config");
      const whole = readFileSync(config, "utf8");
      writeFileSync(config, "not a git config\n");
      const lines: string[] = [];
      await repairHandedOver(at.homeData, (line) => lines.push(line));
      expect(lines.at(-1)).toContain("could not check what the working copy of t1 names");
      await expect(cleanUp()).rejects.toThrow("unable to read");

      writeFileSync(config, whole);
      await repairHandedOver(at.homeData, () => {});
      await cleanUp();
      expect(await git(at.copy, ["show", `${replaced}:page.html`])).toBe("<h1>Hello there</h1>");
    },
    TIMEOUT_MS,
  );

  it(
    "is made by the work run where the first mate has left, so the clones can go, and never while one lives or is arriving there",
    async () => {
      const at = await world();
      const replaced = await git(at.copy, ["rev-parse", "HEAD"]);
      await WORK.amend(at.copy, "Hello again");
      await handOver(at);
      await leaveAsBefore(at.copy, at.project);
      const early: string[] = [];
      const start = (log: string[]) =>
        setAsideOnWork({
          dataDir: at.workDir,
          homeKey: "home-key",
          deleteInBackground: async (dir) => {
            rmSync(dir, { recursive: true, force: true });
            return [];
          },
          log: (line) => log.push(line),
        });
      const needed = async (ask: ReturnType<typeof start>) =>
        (await ask([{}])).folders.find(({ move }) => move === MOVE)?.needed;

      // The first mate lives here, then left, then another is arriving.
      await start(early)([{}]);
      const left = join(at.homeData, "moved-away", "move-2");
      mkdirSync(left);
      renameSync(join(at.homeData, "firstmate.db"), join(left, "firstmate.db"));
      const arriving = join(at.workDir, HOME_ARRIVING_DIR, "move-3");
      mkdirSync(arriving, { recursive: true });
      writeFileSync(join(arriving, ARRIVING_FILE), "{}");
      expect(await needed(start(early))).toBe(true);

      rmSync(arriving, { recursive: true });
      const lines: string[] = [];
      const ask = start(lines);
      await vi.waitFor(async () => expect(await needed(ask)).toBe(false), TIMEOUT_MS / 2);
      expect(lines).toEqual([expect.stringContaining("its project lacked")]);
      expect(early).toEqual([]);

      await ask([{ remove: MOVE }]);
      expect(existsSync(join(at.homeData, "moved-away", MOVE))).toBe(false);
      await git(at.project, ["gc", "--quiet"]);
      expect(await git(at.copy, ["show", `${replaced}:page.html`])).toBe("<h1>Hello there</h1>");
    },
    TIMEOUT_MS,
  );
});

describe("the kept working files an earlier version's hand-over set aside", () => {
  it("come to the folder Settings lists once that hand-over can no longer be taken back, and leave no old copy that holds nothing else", async () => {
    const homeData = scratchDir("infinitary-kept-aside-");
    const kept = (key: string) => ({ key, closedAt: 100, evidenceBytes: 40, keptAt: 110 });
    const aside = (move: string) => join(homeData, "moved-away", move, "work");
    seedKeptFiles(aside("joined-1"), [kept("INF-1")]);
    seedKeptFiles(aside("move-2"), [kept("INF-2")]);
    seedKeptFiles(aside("move-3"), [kept("INF-3")]);
    // Only this old copy holds something else; a Remove took the rest of the other two.
    writeFileSync(join(aside("joined-1"), "helper.json"), "{}");
    // A join not settled yet and an arrive not answered yet still put back what they set aside.
    const joining = join(homeData, JOINING_FILE);
    writeFileSync(joining, JSON.stringify({ id: "joined-1", deviceId: "d", paused: false }));
    const arriving = join(homeData, "work", HOME_ARRIVING_DIR, "move-2");
    mkdirSync(arriving, { recursive: true });
    writeFileSync(join(arriving, ARRIVING_FILE), "{}");
    const store = new KeptFilesStore(join(homeData, "kept-files"), "", async () => []);
    const listed = () =>
      store
        .list()
        .map((each) => each.key)
        .sort();
    const lines: string[] = [];
    // The tasks the pass over words from outside reads again: none of its passes read these files aside.
    const readAgain: string[] = [];
    const start = () =>
      bringKeptAside(
        homeData,
        (taskId) => readAgain.push(taskId),
        (line) => lines.push(line),
      );

    await start();
    expect(listed()).toEqual(["INF-3"]);
    expect(readAgain).toEqual(["task-INF-3"]);
    expect(existsSync(join(aside("joined-1"), "kept-files", "INF-1", "evidence"))).toBe(true);
    expect(existsSync(join(aside("move-2"), "kept-files", "INF-2", "evidence"))).toBe(true);

    rmSync(joining);
    rmSync(arriving, { recursive: true });
    await start();
    expect(listed()).toEqual(["INF-1", "INF-2", "INF-3"]);
    expect(readAgain.sort()).toEqual(["task-INF-1", "task-INF-2", "task-INF-3"]);
    for (const key of listed())
      expect(existsSync(join(homeData, "kept-files", key, "evidence", "after.png"))).toBe(true);
    expect(lines).toHaveLength(3);

    const oldCopies = await new SetAsideFolders({
      homeData,
      trashDir: join(homeData, "worktree-trash"),
      deleteInBackground: async (dir) => {
        rmSync(dir, { recursive: true, force: true });
        return [];
      },
      takeOver: () => null,
      homeKey: () => null,
    }).list();
    expect(oldCopies.map(({ move }) => move)).toEqual(["joined-1"]);
    expect(readdirSync(join(homeData, "moved-away"))).toEqual(["joined-1"]);
    expect(
      readdirSync(join(homeData, "moved-away", "joined-1"), { recursive: true }).sort(),
    ).toEqual(["work", join("work", "helper.json")]);
  });
});
