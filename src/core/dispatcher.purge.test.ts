import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { giveToAnother, takeBack } from "../../tests/helpers/anothersFolders";
import { fakeHost } from "../../tests/helpers/bootedCore";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { type Core, startCore } from "./index";
import { appendOverflow, capWithOverflow, overflowFilePath, withPastedFiles } from "./overflow";
import { type AppPaths, appPathsFor } from "./paths";
import { catalogRefreshesSettled } from "./pi/modelRuntime";
import { removeUnlocking } from "./removePastRefusals";
import { removeAll } from "./removeWhole";
import { KNOWLEDGE_DB_FILE } from "./storage/knowledgeStore";
import { KeptFilesStore } from "./tasks/keptFilesStore";
import { seedTask } from "./tasks/seedTask";

// A purge waits for the trash's deletes, and this file is not about the utility-QoS clamp, so
// they run at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("./utilityQos", async (importOriginal) =>
  (await import("../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * The ask (INF-15303): the retention purge, Settings' Purge task data,
 * finishes every task. A task folder that refused removal threw out of the
 * purge's first loop, so every task after it, every task row and the rest
 * of the purge stayed. A folder that refuses now leaves the rest to go, and
 * the purge answers that refusal once they have.
 */
it("purges every other task, every row and the first mate's transcripts past a folder that refuses removal, then answers its refusal", async () => {
  vi.stubEnv("PI_OFFLINE", "1");
  const userData = scratchDir("dispatcher-purge-");
  const paths = appPathsFor(userData);
  // A crewmate's evidence folder that another account owns: its picture cannot be unlinked.
  const evidence = join(paths.crewmatesDir, "t-footer", "evidence");
  const core = await startCore(fakeHost(userData).host);
  try {
    for (const [id, title] of [
      ["t-footer", "Photograph the footer"],
      ["t-rivets", "Count the rivets"],
    ] as const)
      seedTask(core.services.tasks, { id, title, status: "cancelled" });
    mkdirSync(evidence, { recursive: true });
    writeFileSync(join(evidence, "footer.png"), Buffer.from("89504e470d0a1a0a", "hex"));
    giveToAnother(evidence);
    const rivets = join(paths.crewmatesDir, "t-rivets", "sessions");
    mkdirSync(rivets, { recursive: true });
    writeFileSync(join(rivets, "s1.jsonl"), `${JSON.stringify({ type: "user", uuid: "a" })}\n`);
    mkdirSync(paths.firstmateSessionsDir, { recursive: true });
    const firstmate = join(paths.firstmateSessionsDir, "seat.jsonl");
    writeFileSync(firstmate, `${JSON.stringify({ type: "session", id: "seat" })}\n`);
    // INF-17536: the full copies of long texts go too, whatever wrote them.
    const report = "Row 12 of the hull has 48 rivets.\n".repeat(400);
    withPastedFiles("Count these", [{ text: report }]);
    capWithOverflow(report, "task-report");
    capWithOverflow(report, "crew-status-report", { byContent: true });
    capWithOverflow(report, "job-exit-tail", { keep: "tail" });
    appendOverflow(overflowFilePath("job-output", "30d411a0"), report);
    expect(readdirSync(paths.overflowDir)).toHaveLength(5);

    await expect(core.dispatch("inf:retention:purge", [])).rejects.toMatchObject({
      code: "EACCES",
    });
    expect(core.services.tasks.list()).toEqual([]);
    expect(existsSync(join(paths.crewmatesDir, "t-rivets"))).toBe(false);
    expect(existsSync(firstmate)).toBe(false);
    expect(readdirSync(paths.overflowDir)).toEqual([]);
    expect(existsSync(join(evidence, "footer.png"))).toBe(true);
  } finally {
    takeBack(userData);
    await core.dispose();
    await catalogRefreshesSettled();
    vi.unstubAllEnvs();
    rmSync(userData, { recursive: true, force: true });
  }
}, 30_000);

/*
 * The follow-up ask (INF-18844): a folder of the first mate's own that refused
 * removal threw out of the purge right there, so the messages still on their
 * way to the first mate, the activity feed, knowledge, the panels' files, kept
 * files and card links all stayed. The knowledge, panels' files or kept files
 * folder that refused did the same to the parts after it (INF-18864).
 *
 * Rule: whichever of these folders refuse removal, the purge deletes everything
 * else, then answers with what refused; once they can be removed, the next
 * purge deletes them too and answers no refusal, except a task's folder, which
 * the next start removes (`purgedFolders.ts`).
 *
 * A bounded check on a started core: every set of nine places the purge
 * removes files from - a task's folder, each of the first mate's four, the
 * long texts, the knowledge, the panels' files and the kept working files -
 * with each place in the set another account's. The panels' compiled code and what stands beside a stuck folder are checked where
 * they are removed (`personalExtensionsKeptFiles.test.ts`,
 * `keptWorkingFiles.test.ts`, `removePastRefusals.test.ts`).
 */

/** A file in each place; the folder that holds it is the one that refuses. */
const PLACES = {
  "a task's folder": (paths) => join(paths.crewmatesDir, "t-footer", "evidence", "footer.png"),
  "the Pi record": (paths) => join(paths.firstmateSessionsDir, "seat.jsonl"),
  "the Claude copies": (paths) => join(paths.firstmateClaudeDir, "seat.jsonl"),
  "the Antigravity record": (paths) => join(paths.firstmateAntigravityDir, "seat.jsonl"),
  "the supervision record": (paths) => join(paths.supervisionSessionsDir, "seat.jsonl"),
  "a long text": (paths) => join(paths.overflowDir, "job-output-30d411a0", "output.txt"),
  "the knowledge": (paths) => join(paths.knowledgeDir, KNOWLEDGE_DB_FILE),
  "a panel's file": (paths) => join(paths.panelFilesDir, "rivets", "count.csv"),
  "the kept files": (paths) => join(paths.keptFilesDir, "HUL-1", "build.log"),
} satisfies Record<string, (paths: AppPaths) => string>;
type Place = keyof typeof PLACES;
const NAMES = Object.keys(PLACES) as Place[];
const SETS = Array.from({ length: 2 ** NAMES.length }, (_, set) =>
  NAMES.filter((_, place) => set & (1 << place)),
);

/**
 * A file some folders down beside each place's, which goes though the place
 * refuses. A task's folder is left out: it removes what is beside a refusal
 * too, but may answer first (`purgedFolders.ts`).
 */
const BESIDE = join("rounds", "1", "pictures", "after.png");
const WITH_BESIDE = NAMES.filter((place) => place !== "a task's folder");

/** The places whose files the app itself writes in `fill`. */
const WRITTEN_BY_THE_APP: readonly Place[] = ["the knowledge", "the kept files"];

const DIRECTION = "Count rivets by row.";
/** A command that left the turn which ran it, saved so a restart can tell what became of it. */
const LEFT_COMMAND = {
  id: "left-1",
  key: "infinitary-task-axi tasks --key HUL-1",
  command: "infinitary-task-axi tasks",
  given: "--key HUL-1",
  asks: [],
  startedAt: 1,
};

/** Keeps one of a closed task's working files or folders as HUL-1's, as the app does. */
const keep = (paths: AppPaths, folder: string, name: string) =>
  new KeptFilesStore(paths.keptFilesDir, paths.worktreeTrashDir, removeUnlocking).keepLeftovers(
    "t-hull",
    folder,
    [name],
    { key: "HUL-1", title: "Rivet the hull", closedAt: 1, until: null, at: 1 },
  );

describe("a purge past every set of folders that refuse removal", () => {
  let userData: string;
  let paths: AppPaths;
  let core: Core;
  beforeAll(async () => {
    vi.stubEnv("PI_OFFLINE", "1");
    userData = scratchDir("dispatcher-purge-refusals-");
    paths = appPathsFor(userData);
    core = await startCore(fakeHost(userData).host);
  }, 60_000);
  afterAll(async () => {
    await core?.dispose();
    await catalogRefreshesSettled();
    vi.unstubAllEnvs();
    rmSync(userData, { recursive: true, force: true });
  });

  const fileOf = (place: Place) => PLACES[place](paths);
  const besideOf = (place: Place) => join(dirname(fileOf(place)), BESIDE);

  async function fill() {
    seedTask(core.services.tasks, {
      id: "t-footer",
      title: "Photograph the footer",
      status: "cancelled",
    });
    for (const place of NAMES.filter((name) => !WRITTEN_BY_THE_APP.includes(name))) {
      mkdirSync(dirname(fileOf(place)), { recursive: true });
      writeFileSync(fileOf(place), "Row 12 of the hull has 48 rivets.\n");
    }
    // No model is signed in here, so the message waits on its way to the first mate.
    await core.dispatch("inf:converse", ["Count the rivets by row"]);
    core.services.settings.setFirstmateLeftCommands([LEFT_COMMAND]);
    core.services.activity.record({ kind: "info", text: "Counted 48 rivets" });
    await core.dispatch("inf:knowledge:direction:set", [
      { op: "add", text: DIRECTION, scope: "everywhere", reason: "The captain asked" },
    ]);
    const leftovers = join(paths.crewmatesDir, "t-hull");
    mkdirSync(leftovers, { recursive: true });
    writeFileSync(join(leftovers, "build.log"), "48 rivets\n");
    await keep(paths, leftovers, "build.log");
    for (const place of WITH_BESIDE) {
      mkdirSync(dirname(besideOf(place)), { recursive: true });
      writeFileSync(besideOf(place), "Row 12 of the hull, photographed.\n");
    }
  }

  /**
   * What `fill` put there besides those files, each read as itself: a purge
   * that goes through files its own row and activity line, "task data purged".
   */
  const REST: Record<string, () => boolean | undefined> = {
    "the task": () => core.services.tasks.get("t-footer") !== undefined,
    "the message": () =>
      core.services.tasks.capture.listAsks().some((ask) => ask.text === "Count the rivets by row"),
    "its way to the first mate": () =>
      core.services.recordDatabase
        .prepare("SELECT 1 FROM inbox WHERE payload LIKE '%Count the rivets by row%'")
        .get() !== undefined,
    "the saved command": () => core.services.settings.getFirstmateLeftCommands().length > 0,
    "the activity line": () =>
      core.services.activity.recent(100).some((line) => line.text === "Counted 48 rivets"),
  };

  const beside = (place: Place) => `a file beside ${place}`;

  /** Read as the crew reads it: whatever reads the collection makes its file again. */
  const directionStays = () => {
    // A read made while the folder refused is answered the same way until the collection closes.
    core.services.knowledge?.close();
    return core.services.knowledge?.directions.every().includes(DIRECTION);
  };
  const left = () => [
    ...NAMES.filter((place) =>
      place === "the knowledge" ? directionStays() : existsSync(fileOf(place)),
    ),
    ...Object.keys(REST).filter((name) => REST[name]?.()),
    ...WITH_BESIDE.filter((place) => existsSync(besideOf(place))).map(beside),
  ];

  it.each(SETS.map((refusing) => ({ name: refusing.join(", ") || "none", refusing })))(
    "refusing: $name",
    async ({ refusing }) => {
      await fill();
      expect(left()).toEqual([...NAMES, ...Object.keys(REST), ...WITH_BESIDE.map(beside)]);
      const folders = refusing.map((place) => dirname(fileOf(place)));
      const linksEnded = vi.spyOn(core.services.cardLinks, "endWhereCardGone");
      const purge = () =>
        core.dispatch("inf:retention:purge", []).then(
          () => undefined,
          (caught: NodeJS.ErrnoException) => caught,
        );
      for (const folder of folders) giveToAnother(folder);
      const refusal = await purge();
      const ended = linksEnded.mock.calls.length;
      linksEnded.mockRestore();
      takeBack(userData);
      const stayed = left();
      // Before any check, so a set that fails leaves nothing for the next one.
      const again = await purge();

      expect(stayed).toEqual(refusing);
      expect(ended).toBe(1);
      // Settings shows these words, which name a folder that stayed.
      expect(refusal?.code).toBe(refusing.length > 0 ? "EACCES" : undefined);
      expect(folders.filter((folder) => refusal?.message.includes(folder))).toHaveLength(
        refusing.length > 0 ? 1 : 0,
      );
      expect(again).toBeUndefined();
      expect(left()).toEqual(refusing.filter((place) => place === "a task's folder"));
    },
  );
});

/*
 * The ask (INF-18986): "a folder left read-only inside a task's working copy
 * or files is deleted when Infinitary deletes them, by a purge ...; one that
 * still cannot be deleted is said where the person asked for the delete." A
 * working copy or kept files with one stayed in the trash for good while the
 * purge said it had finished.
 *
 * Rule: once a purge answers, what a task left is on the disk only where
 * another account owns its folder, wherever the purge moved it, and the purge
 * says one such file; the person's own read-only folders are gone.
 *
 * A bounded check on a started core with real git: every way four places can
 * each hold a folder read-only or another account's.
 */
describe("a purge past every read-only folder a task left", () => {
  const FILES = {
    "the task's folder": "hull.png",
    "its working copy": "rivet.go",
    "its kept files": "bundle.js",
    "an earlier delete's leftovers": "rivet.zip",
  };
  type Left = keyof typeof FILES;
  const LEFT = Object.keys(FILES) as Left[];
  let paths: AppPaths;
  let core: Core;
  beforeAll(async () => {
    vi.stubEnv("PI_OFFLINE", "1");
    paths = appPathsFor(scratchDir("dispatcher-purge-read-only-"));
    core = await startCore(fakeHost(paths.userData).host);
  }, 60_000);
  afterAll(async () => {
    await core?.dispose();
    await catalogRefreshesSettled();
    vi.unstubAllEnvs();
    removeAll(paths.userData);
  });

  const purge = () =>
    core.dispatch("inf:retention:purge", []).then(
      () => undefined,
      (caught: Error) => caught.message,
    );
  const left = () => {
    const there = [
      paths.crewmatesDir,
      paths.worktreesDir,
      paths.worktreePoolDir,
      paths.keptFilesDir,
      paths.worktreeTrashDir,
    ].flatMap((dir) =>
      existsSync(dir)
        ? (readdirSync(dir, { recursive: true }) as string[]).map((path) => basename(path))
        : [],
    );
    return LEFT.filter((place) => there.includes(FILES[place]));
  };

  it.each(
    Array.from({ length: 2 ** LEFT.length }, (_, set) => {
      const anothers = LEFT.filter((_, place) => set & (1 << place));
      return { name: anothers.join(", ") || "nothing", anothers };
    }),
  )("another account's: $name", { timeout: 30_000 }, async ({ anothers }) => {
    const { workspace, tasks } = core.services;
    const copy = await workspace.createTaskWorktree("t-hull");
    seedTask(tasks, {
      id: "t-hull",
      title: "Rivet the hull",
      status: "cancelled",
      worktreeDir: copy.cwd,
      branch: copy.branch,
      repoDir: copy.repoDir,
    });
    const folders: Record<Left, string> = {
      "the task's folder": join(paths.crewmatesDir, "t-hull", "evidence", "rounds"),
      "its working copy": join(copy.cwd, "go", "rivet@v1.2.0"),
      "its kept files": join(paths.keptFilesDir, "HUL-1", "dist", "assets"),
      "an earlier delete's leftovers": join(paths.worktreeTrashDir, "copy-1-0a1b2c3d", "go"),
    };
    const kept = join(scratchDir("purge-kept-"), "t-hull");
    mkdirSync(join(kept, "dist"), { recursive: true });
    await keep(paths, kept, "dist");
    for (const place of LEFT) {
      mkdirSync(folders[place], { recursive: true });
      writeFileSync(join(folders[place], FILES[place]), "48 rivets\n");
      if (anothers.includes(place)) giveToAnother(folders[place]);
      else chmodSync(folders[place], 0o555);
    }
    expect(left()).toEqual(LEFT);

    const said = await purge();
    const stayed = left();
    // Before any check, so a set that fails leaves nothing for the next one.
    takeBack(paths.userData);
    const again = await purge();

    expect(stayed).toEqual(anothers);
    expect(anothers.filter((place) => said?.includes(FILES[place]))).toHaveLength(
      anothers.length > 0 ? 1 : 0,
    );
    expect(said === undefined).toBe(anothers.length === 0);
    expect(again).toBeUndefined();
    // Its row went with the first purge, so the next start removes it (`purgedFolders.ts`).
    expect(left()).toEqual(anothers.filter((place) => place === "the task's folder"));
  });

  // "Purge task data ends the links of the cards it removes" (docs/card-links.md): a quit while the
  // purge waits for its deletes would leave them open, so they end first, and whatever one of them
  // answers, the deletes still run.
  it("ends the removed cards' links before it waits for its deletes", async () => {
    const { cardLinks, keptFiles, workspace } = core.services;
    const steps: string[] = [];
    const spies = [
      vi.spyOn(cardLinks, "endWhereCardGone").mockImplementation(async () => {
        await new Promise(setImmediate);
        steps.push("links ended");
        throw new Error("The links could not be read.");
      }),
      vi.spyOn(keptFiles, "removeAll").mockImplementation(async () => {
        steps.push("kept files");
        return keptFiles.view();
      }),
      vi.spyOn(workspace, "emptyTrash").mockImplementation(async () => {
        steps.push("trash");
        return [];
      }),
    ];
    const said = await purge();
    for (const spy of spies) spy.mockRestore();

    expect(steps).toEqual(["links ended", "kept files", "trash"]);
    expect(said).toBe("The links could not be read.");
  });
});
