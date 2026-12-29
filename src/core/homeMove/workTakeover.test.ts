import { randomBytes } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { HOME_ARRIVE_ORDER, HOME_MOVE_MANIFEST, type HomeMoveOrderChannel } from "@shared/homeMove";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { WORK } from "../../../tests/helpers/handedOverCopy";
import {
  destination,
  filesUnder,
  finished,
  listensEverywhere,
  move,
  oldHome,
  VERSION,
} from "../../../tests/helpers/homeMoveHarness";
import {
  CLAUDE,
  CODEX,
  DEVICE,
  handOver,
  MOVE,
  reading,
  recordOf,
  row,
  world,
  writeJson,
} from "../../../tests/helpers/workTakeoverWorld";
import { FileReach, protectedPlaces } from "../files/fileReach";
import { HandOverEnd } from "../helper/handOverEnd";
import { AccountVault } from "../pi/accountVault";
import { STANDBY_DIR } from "../standby/keeper";
import {
  readTakeOverAsk,
  TAKE_OVER_ANSWER,
  TAKE_OVER_ASK,
  writeTakeOverAsk,
} from "../standby/takeOver";
import { type KeptJob, keptJobsFile, keptJobsText, readKeptJobs } from "../tasks/keptJobs";
import { readStops, stopsFile, taskStopsCommand } from "../tasks/taskStops";
import { git } from "../workspace/git";
import {
  HAND_OVER_STEPS_FILE,
  type HandOverHost,
  HOME_ARRIVING_DIR,
  IncomingHomeMove,
} from "./arriving";
import { HANDED_OVER_FILE, HANDED_OVER_OUTBOX, madeSinceOf, UNHEARD_FILE } from "./handOver";
import {
  type HandOverSave,
  type HandOverStep,
  HandOverStepLog,
  undoHandOver,
} from "./handOverJournal";
import { hashFile, listRecord } from "./record";
import { HOME_MOVE_WORDS } from "./words";

/**
 * INF-13042 (INF-13035's approved plan, part 1): a first mate arriving on a
 * computer whose work service already ran its tasks takes that work over,
 * so the computer is one device with one set of sign-ins and one pool of
 * tasks. Real git and real folders laid out as a work service and a
 * just-placed record keep them; no sign-in is read or started.
 */

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const TIMEOUT_MS = 15_000;
describe("a first mate arriving over a computer's work service", () => {
  it(
    "takes its sign-ins, keeping one of each login and host both hold",
    async () => {
      const at = await world();
      const { result } = await handOver(at);
      expect(result.accounts).toEqual({ "svc-claude": "own-claude", "svc-codex": "svc-codex" });
      expect(result.forges).toEqual({ moved: ["gitlab.com"], kept: ["github.com"] });
      const vault = AccountVault.create({ accountsDir: join(at.homeData, "accounts") });
      expect(
        vault
          .list()
          .map((account) => `${account.providerId} ${account.id} ${account.login}`)
          .sort(),
      ).toEqual([`${CLAUDE} own-claude builder@example.com`, `${CODEX} svc-codex b@x`]);
      expect(vault.pinnedAccount(CODEX)).toBe("svc-codex");
      expect(existsSync(join(at.homeData, "accounts", CODEX, "svc-codex", "auth.json"))).toBe(true);
      expect(
        JSON.parse(readFileSync(join(at.homeData, "forges", "github.com", "sign-in.json"), "utf8")),
      ).toEqual({ from: "first mate" });
      expect(existsSync(join(at.homeData, "forges", "gitlab.com", "sign-in.json"))).toBe(true);
    },
    TIMEOUT_MS,
  );

  it(
    "re-links the task's working copy to the project folder, reading the same",
    async () => {
      const at = await world();
      const before = await reading(at.copy);
      const status = await git(at.copy, ["status", "--porcelain=v1", "--untracked-files=all"]);
      const { result } = await handOver(at);
      expect(result.tasks).toEqual([{ id: "t1", copy: "linked" }]);
      expect(await reading(at.copy)).toEqual(before);
      expect(
        realpathSync(
          await git(at.copy, ["rev-parse", "--path-format=absolute", "--git-common-dir"]),
        ),
      ).toBe(realpathSync(join(at.project, ".git")));
      expect(await git(at.copy, ["status", "--porcelain=v1", "--untracked-files=all"])).toBe(
        status,
      );
      expect(await git(at.project, ["rev-parse", "inf/fix-title"])).toBe(before.head);
      expect(await git(at.project, ["config", "branch.inf/fix-title.remote"])).toBe(
        "infinitary-inf/fix-title",
      );
      expect(await git(at.project, ["for-each-ref", "refs/infinitary-hand-over"])).toBe("");
      // The service's clone went aside with the rest of its folder.
      expect(existsSync(at.clone)).toBe(false);
      expect(existsSync(join(at.homeData, "moved-away", MOVE, "work", "repos", "project"))).toBe(
        true,
      );
    },
    TIMEOUT_MS,
  );

  // INF-14072: a conflict resolved before a move left git's cleanup failing in the project at
  // every commit and fetch, 3.88 GiB of partial packs in 28 hours.
  it(
    "brings all the copy's index and history log name, so git's cleanup finishes in the project folder",
    async () => {
      const at = await world();
      const replaced = await git(at.copy, ["rev-parse", "HEAD"]);
      await WORK.amend(at.copy, "Hello again");
      await WORK.rebase(at.copy, "Hello");
      await WORK.later(at.copy, "To do");
      // A person's own settings and tag: bringing objects deletes no ref the clone lacks.
      await git(at.project, ["config", "fetch.prune", "true"]);
      await git(at.project, ["config", "fetch.pruneTags", "true"]);
      await git(at.project, ["tag", "my-own"]);

      const { result } = await handOver(at);

      expect(result.tasks).toEqual([{ id: "t1", copy: "linked" }]);
      await git(at.project, ["gc", "--quiet"]);
      expect(
        readdirSync(join(at.project, ".git", "objects", "pack")).filter((name) =>
          name.startsWith("tmp_pack"),
        ),
      ).toEqual([]);
      // The history log's older version can still be restored.
      expect(await git(at.copy, ["show", `${replaced}:page.html`])).toBe("<h1>Hello there</h1>");
      expect(await git(at.project, ["tag"])).toBe("my-own");
    },
    TIMEOUT_MS,
  );

  it(
    "unpacks anew a copy whose clone lacks a file version its index names, so git's cleanup finishes in the project folder",
    async () => {
      const at = await world();
      await WORK.rebase(at.copy, "Hello");
      // As a cleanup by git before 2.38 leaves a clone: the version from before the conflict was
      // resolved is gone once no history log names its commit, while the index still names it.
      await git(at.copy, ["reflog", "expire", "--expire=now", "--all"]);
      const undo = await git(at.copy, ["ls-files", "--resolve-undo"]);
      const ours = /^\d+ ([0-9a-f]+) 3\t/m.exec(undo)?.[1] as string;
      expect(await git(at.copy, ["cat-file", "blob", ours])).toBe("Hello ours");
      rmSync(join(at.clone, ".git", "objects", ours.slice(0, 2), ours.slice(2)));

      const { result, lines } = await handOver(at);

      expect(result.tasks).toEqual([{ id: "t1", copy: "unpacked" }]);
      expect(lines.join("\n")).toContain(`its index names ${ours}`);
      await git(at.project, ["gc", "--quiet"]);
      expect(readFileSync(join(at.copy, "page.html"), "utf8")).toBe("Hello both\n");
    },
    TIMEOUT_MS,
  );

  it(
    "carries a copy a re-link cannot by packing and unpacking it, reading the same",
    async () => {
      const at = await world({ submodules: true });
      const before = await reading(at.copy);
      const { result, lines } = await handOver(at);
      expect(result.tasks).toEqual([{ id: "t1", copy: "unpacked" }]);
      expect(lines.join("\n")).toContain("it has submodules");
      expect(await reading(at.copy)).toEqual(before);
      expect(
        realpathSync(
          await git(at.copy, ["rev-parse", "--path-format=absolute", "--git-common-dir"]),
        ),
      ).toBe(realpathSync(join(at.project, ".git")));
    },
    TIMEOUT_MS,
  );

  it(
    "keeps a copy neither way carries on the service's clone, which stays",
    async () => {
      const at = await world({ submodules: true, detached: true });
      const before = await reading(at.copy);
      const { result } = await handOver(at);
      expect(result.tasks).toEqual([{ id: "t1", copy: "clone" }]);
      expect(result.clones).toEqual([at.clone]);
      expect(existsSync(at.clone)).toBe(true);
      expect(await reading(at.copy)).toEqual(before);
    },
    TIMEOUT_MS,
  );

  it(
    "places the task on this computer, its folders and account its own",
    async () => {
      const at = await world();
      await handOver(at);
      const record = recordOf(at.homeData);
      const own = join(at.homeData, "crewmates", "t1");
      expect(record?.deviceId).toBeNull();
      expect(record?.worktreeDir).toBe(at.copy);
      expect(record?.sessionFile).toBe(join(own, "sessions", "conv-1.jsonl"));
      expect(record?.accountId).toBe("own-claude");
      expect(record?.shape?.computer_move).toMatchObject({
        from: DEVICE,
        phase: "retiring",
        preparing: true,
        joined: true,
      });
      expect(record?.shape?.computer_move?.restartFrom).toBeUndefined();
      // What the old home never kept for good, each event once and in order.
      expect(
        readFileSync(join(own, "placed", HANDED_OVER_OUTBOX), "utf8")
          .trim()
          .split("\n")
          .map((line) => (JSON.parse(line) as { seq: number }).seq),
      ).toEqual([3, 4]);
      expect(readFileSync(join(own, "evidence", "after.png"), "utf8")).toBe("png bytes");
      expect(readFileSync(join(own, "sessions", "conv-1.jsonl"), "utf8")).toBe(
        '{"type":"session"}\n',
      );
    },
    TIMEOUT_MS,
  );

  it(
    "sets display key parts aside without letting the files command read them",
    async () => {
      // INF-15970: a start writes its key whole beside the display key and
      // links it into place; one that ended before removing that part file
      // left the live key under the part's name, and one that ended before
      // linking it left a key of its own.
      const at = await world();
      // An X authority entry as a start writes it: any display here, one MIT-MAGIC-COOKIE-1.
      const authority = () =>
        Buffer.concat([
          Buffer.from([0xff, 0xff, 0, 0, 0, 0, 0, 18]),
          Buffer.from("MIT-MAGIC-COOKIE-1"),
          Buffer.from([0, 16]),
          randomBytes(16),
        ]);
      const live = authority();
      writeFileSync(join(at.workDir, "display.auth.4101.part"), live, { mode: 0o600 });
      linkSync(join(at.workDir, "display.auth.4101.part"), join(at.workDir, "display.auth"));
      const own = authority();
      writeFileSync(join(at.workDir, "display.auth.4187.part"), own, { mode: 0o600 });
      await handOver(at);
      const aside = join(at.homeData, "moved-away", MOVE, "work");
      expect(readFileSync(join(aside, "display.auth.4101.part"))).toEqual(live);
      expect(readFileSync(join(aside, "display.auth.4187.part"))).toEqual(own);
      expect(readdirSync(at.workDir).filter((name) => name.endsWith(".part"))).toEqual([]);
      const files = new FileReach({
        home: at.root,
        protectedPlaces: protectedPlaces({ userData: at.homeData, home: at.root }),
        stagingDir: join(at.root, "file-reach"),
      });
      for (const name of ["display.auth.4101.part", "display.auth.4187.part"])
        await expect(files.snapshot(join(aside, name))).rejects.toThrow("never copies");
    },
    TIMEOUT_MS,
  );

  it(
    "sets the rest of the work folder aside, keeping what the first mate starts from",
    async () => {
      const at = await world();
      // A takeover hands the work over inside its own arrive: its ask, the
      // answer the window reads and the copy it started from stay.
      writeJson(join(at.workDir, TAKE_OVER_ASK), { version: 1, id: "take-1", at: 1 });
      writeJson(join(at.workDir, TAKE_OVER_ANSWER), {
        version: 1,
        id: "take-1",
        state: "running",
        text: "",
      });
      writeJson(join(at.workDir, STANDBY_DIR, "home.json"), {});
      await handOver(at);
      const aside = join(at.homeData, "moved-away", MOVE, "work");
      for (const name of ["accounts", "forges", "route.json", "tasks", "repos"])
        expect([name, existsSync(join(aside, name))]).toEqual([name, true]);
      for (const name of [
        "app",
        "installed.json",
        "worktrees",
        "home.json",
        TAKE_OVER_ASK,
        TAKE_OVER_ANSWER,
        STANDBY_DIR,
      ])
        expect([name, existsSync(join(at.workDir, name))]).toEqual([name, true]);
      // A login both held: the service's folder for it went aside, never dropped.
      expect(existsSync(join(aside, "accounts", CLAUDE, "svc-claude", "kept.json"))).toBe(true);
      expect(existsSync(join(aside, "forges", "github.com", "sign-in.json"))).toBe(true);
    },
    TIMEOUT_MS,
  );

  it(
    "keeps the running service's display key in the work folder, where the files command refuses it",
    async () => {
      // INF-15878: on Linux the running service's display reads this key, and
      // its later children find that display by the key's path.
      const at = await world();
      // An X authority entry as the display's start writes it: any display here, one MIT-MAGIC-COOKIE-1.
      const key = Buffer.concat([
        Buffer.from([0xff, 0xff, 0, 0, 0, 0, 0, 18]),
        Buffer.from("MIT-MAGIC-COOKIE-1"),
        Buffer.from([0, 16]),
        randomBytes(16),
      ]);
      writeFileSync(join(at.workDir, "display.auth"), key, { mode: 0o600 });
      await handOver(at);
      expect(readFileSync(join(at.workDir, "display.auth"))).toEqual(key);
      expect(readdirSync(join(at.homeData, "moved-away", MOVE, "work"))).not.toContain(
        "display.auth",
      );
      const files = new FileReach({
        home: at.root,
        protectedPlaces: protectedPlaces({ userData: at.homeData, home: at.root }),
        stagingDir: join(at.root, "file-reach"),
      });
      await expect(files.snapshot(join(at.workDir, "display.auth"))).rejects.toThrow(
        "never copies",
      );
    },
    TIMEOUT_MS,
  );
});

/**
 * Outside request #2057: after a first mate moves to another computer, Kept
 * running still lists every recorded kept job under the computer it runs
 * on, each running job's kept folder stays at its path, and each task's
 * stops and keeps run or are decided on the computer that holds them. The
 * service's task registered a stop and kept a nightly backup here, a closed
 * task left a job running here, and the record names both computers' jobs.
 */
describe("the kept jobs and stops a hand-over finds", () => {
  const NOW = () => 1_700_000_000_000;
  const BACKUP = {
    label: "the nightly backup",
    check: "launchctl print gui/501/com.example.backup",
    remove: "launchctl bootout gui/501/com.example.backup",
  };

  async function kept() {
    const at = await world();
    const service = taskStopsCommand(join(at.workDir, "tasks", "t1"), NOW);
    service.add({ label: "the dev server", command: "kill 4242" });
    const keep = service.keep(BACKUP).kept;
    if (!keep) throw new Error("the keep was refused");
    writeFileSync(join(keep.folder, "backup.log"), "backed up 112 files\n");
    // A job a closed task left running on the service, and one on another computer.
    const left = join(at.workDir, "kept", "t0-s1");
    mkdirSync(left, { recursive: true });
    writeFileSync(join(left, "sync.log"), "synced\n");
    const job = (computer: string | null, folder: string, task: string): KeptJob => ({
      computer,
      account: "someone",
      ...BACKUP,
      folder,
      task,
      key: task.toUpperCase(),
      at: 1_000,
    });
    const jobs = [
      job(DEVICE, left, "t0"),
      job(
        "mac-studio",
        "/Users/someone/Library/Application Support/Infinitary/work/kept/t9-s1",
        "t9",
      ),
      job("old-home", "/Users/someone/Library/Application Support/Infinitary/kept/t8-s1", "t8"),
    ];
    const file = keptJobsFile(join(at.homeData, "crewmates"));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, keptJobsText(jobs));
    return { at, keep, left, jobs, file, stops: readStops(join(at.workDir, "tasks", "t1")) };
  }

  it(
    "keeps each kept folder at its path, lists the service's jobs as this computer's, and brings the task's stops",
    async () => {
      const { at, keep, left, jobs, file, stops } = await kept();
      await handOver(at);
      expect(readFileSync(join(keep.folder, "backup.log"), "utf8")).toBe("backed up 112 files\n");
      expect(readFileSync(join(left, "sync.log"), "utf8")).toBe("synced\n");
      expect(readKeptJobs(file)).toEqual([{ ...jobs[0], computer: null }, jobs[1], jobs[2]]);
      // The task's close here runs the stop and decides the keep, which names its folder as it was.
      expect(readStops(join(at.homeData, "crewmates", "t1"))).toEqual(stops);
      expect(stops.keeps).toEqual([expect.objectContaining({ folder: keep.folder })]);
    },
    TIMEOUT_MS,
  );

  it(
    "puts the service's stops after those the first mate holds for the task, and sets its file aside",
    async () => {
      const { at, stops } = await kept();
      const own = join(at.homeData, "crewmates", "t1");
      taskStopsCommand(own, NOW).add({ label: "the preview server", command: "kill 5151" });
      const first = readStops(own);
      await handOver(at);
      expect(readStops(own)).toEqual({
        next: 4,
        stops: [...first.stops, { ...stops.stops[0], id: "s2" }],
        keeps: [{ ...stops.keeps?.[0], id: "s3" }],
      });
      expect(
        readStops(join(at.homeData, "moved-away", MOVE, "handed-over", "crewmates", "t1")),
      ).toEqual(stops);
    },
    TIMEOUT_MS,
  );

  it(
    "takes all of it back when the arrive is undone",
    async () => {
      const { at, file } = await kept();
      const service = readFileSync(stopsFile(join(at.workDir, "tasks", "t1")), "utf8");
      const record = readFileSync(file, "utf8");
      const { journal } = await handOver(at);
      undoHandOver(journal.steps, madeSinceOf(at.homeData, MOVE), (line) => {
        throw new Error(line);
      });
      expect(readFileSync(stopsFile(join(at.workDir, "tasks", "t1")), "utf8")).toBe(service);
      expect(existsSync(stopsFile(join(at.homeData, "crewmates", "t1")))).toBe(false);
      expect(readFileSync(file, "utf8")).toBe(record);
      expect(existsSync(join(at.workDir, "kept", "t0-s1", "sync.log"))).toBe(true);
    },
    TIMEOUT_MS,
  );
});

/** A work service's sign-ins and grant in the destination's work folder, as `world` lays them, with no git. */
function serviceFolder(workDir: string): void {
  writeJson(join(workDir, "accounts", "registry.json"), {
    version: 1,
    accounts: [row("svc-codex", CODEX, "b@x")],
    pins: {},
  });
  writeJson(join(workDir, "accounts", CODEX, "svc-codex", "auth.json"), {});
  writeJson(join(workDir, "forges", "gitlab.com", "sign-in.json"), { from: "service" });
  writeJson(join(workDir, "home.json"), { grant: "kept until the first mate starts" });
}

/** The work service as the arrive asks it, noting each ask and what its folder held then. */
function serviceHost(calls: string[]) {
  return (homeData: string): HandOverHost => {
    const workDir = join(homeData, "work");
    const holds = () => existsSync(join(workDir, "accounts", "registry.json"));
    return {
      workDir,
      deviceId: () => DEVICE,
      stop: async () => {
        calls.push(`stop, its sign-ins ${holds() ? "there" : "gone"}`);
      },
      resume: () => calls.push(`resume, its sign-ins ${holds() ? "there" : "gone"}`),
      finished: () => calls.push("finished"),
      beforeStep: (index) => {
        if (index === 0) calls.push("first step");
      },
    };
  };
}

describe("the hand-over inside the arrive", () => {
  it(
    "stops the service before anything moves, and a first mate that does not start takes it all back and resumes the service",
    async () => {
      const calls: string[] = [];
      const to = destination(async () => false, undefined, undefined, serviceHost(calls));
      const workDir = join(to.homeData, "work");
      serviceFolder(workDir);
      const before = filesUnder(workDir);
      const { outgoing, progress } = move(oldHome(), to);
      await outgoing.start("mini");
      expect(await finished(progress)).toMatchObject({ stage: "failed" });
      expect(calls).toEqual([
        "stop, its sign-ins there",
        "first step",
        "resume, its sign-ins there",
      ]);
      expect(filesUnder(workDir)).toEqual(before);
      expect(existsSync(join(to.homeData, "accounts", "registry.json"))).toBe(false);
    },
    TIMEOUT_MS,
  );

  it(
    "notes each step of the hand-over as one more line of the move's step log, never rewriting the steps before it",
    async () => {
      // A service that ran over 10,000 tasks hands over more than 100,000 steps; noted by rewriting
      // every step before it in arriving.json, the arrive held the move for hours.
      const sizes = new Set<number>();
      const lines: [number, number][] = [];
      // A rewrite through a new file and a rename gives the log a new inode; appending keeps its one.
      const inodes = new Set<number>();
      let dir = "";
      let atStart: unknown;
      const startHome = async () => {
        atStart = (
          JSON.parse(readFileSync(join(dir, "arriving.json"), "utf8")) as { handOver?: unknown }
        ).handOver;
        return true;
      };
      const to = destination(startHome, undefined, undefined, (homeData) => ({
        ...serviceHost([])(homeData),
        beforeStep: (index) => {
          const arriving = join(homeData, "work", HOME_ARRIVING_DIR);
          dir ||= join(arriving, readdirSync(arriving)[0] as string);
          sizes.add(statSync(join(dir, "arriving.json")).size);
          const log = join(dir, HAND_OVER_STEPS_FILE);
          const text = existsSync(log) ? readFileSync(log, "utf8") : "";
          lines.push([index, text.split("\n").length - 1]);
          if (existsSync(log)) inodes.add(statSync(log).ino);
        },
      }));
      serviceFolder(join(to.homeData, "work"));
      const { outgoing, progress } = move(oldHome(), to);
      await outgoing.start("mini");
      expect(await finished(progress)).toMatchObject({ stage: "moved" });
      expect(lines.length).toBeGreaterThan(5);
      expect(lines.filter(([index, count]) => index !== count)).toEqual([]);
      expect(sizes.size).toBe(1);
      expect(inodes.size).toBe(1);
      // Written again as the first mate starts, arriving.json still holds none of the steps.
      expect(atStart).toEqual({ steps: [] });
      expect(existsSync(join(dir, HAND_OVER_STEPS_FILE))).toBe(false);
    },
    TIMEOUT_MS,
  );

  it(
    "keeps a step it could not take back, and the record it placed, while the old home asks again, then takes it all back",
    async () => {
      const calls: string[] = [];
      let workDir = "";
      // While the first mate fails to start, the first mate's forges folder stops letting anything out.
      let forges = "";
      const blocked = async () => {
        if (forges) return false;
        forges = join(workDir, "..", "forges");
        chmodSync(forges, 0o500);
        onTestFinished(() => chmodSync(forges, 0o700));
        return false;
      };
      const to = destination(blocked, undefined, undefined, serviceHost(calls));
      workDir = join(to.homeData, "work");
      serviceFolder(workDir);
      const before = filesUnder(workDir);
      const { outgoing, progress } = move(oldHome(), to);
      await outgoing.start("mini");
      await vi.waitFor(
        () => expect(progress.at(-1)?.text).toBe(HOME_MOVE_WORDS.waitingFor("Mac mini")),
        { timeout: TIMEOUT_MS },
      );
      expect(calls).toEqual(["stop, its sign-ins there", "first step"]);
      const [moveId] = readdirSync(join(workDir, HOME_ARRIVING_DIR));
      const arrivingFile = join(workDir, HOME_ARRIVING_DIR, moveId as string, "arriving.json");
      expect(
        (JSON.parse(readFileSync(arrivingFile, "utf8")) as { handOver?: { steps: HandOverStep[] } })
          .handOver?.steps,
      ).toEqual([
        {
          kind: "rename",
          from: join(workDir, "forges", "gitlab.com"),
          to: join(to.homeData, "forges", "gitlab.com"),
        },
      ]);
      expect(existsSync(join(to.homeData, "forges", "gitlab.com", "sign-in.json"))).toBe(true);
      expect(existsSync(join(to.homeData, "firstmate.db"))).toBe(true);
      // Asked to arrive again meanwhile, it says the move is not undone yet.
      await expect(
        to.incoming.answer(HOME_ARRIVE_ORDER, [
          { move: moveId, homeNumber: 2, manifestSha256: "0".repeat(64) },
        ]),
      ).rejects.toThrow(
        "This computer is still putting back the work it took over, and tries again when asked.",
      );
      expect(existsSync(arrivingFile)).toBe(true);

      chmodSync(forges, 0o700);
      expect(await finished(progress)).toMatchObject({ stage: "failed" });
      expect(calls.at(-1)).toBe("resume, its sign-ins there");
      expect(filesUnder(workDir)).toEqual(before);
      expect(existsSync(join(to.homeData, "forges", "gitlab.com"))).toBe(false);
    },
    TIMEOUT_MS,
  );

  it(
    "keeps the service and its grant until the old home heard the arrival, then lets it go, and takes that last step again after a restart cut it short",
    async () => {
      const calls: string[] = [];
      const to = destination(undefined, undefined, undefined, serviceHost(calls));
      const workDir = join(to.homeData, "work");
      serviceFolder(workDir);
      // The old home's `inf:home:moved` reaches nothing here, as while that computer sleeps (#2066).
      const { outgoing, progress } = move(oldHome(), to);
      await outgoing.start("mini");
      expect(await finished(progress)).toMatchObject({ stage: "moved" });
      expect(calls).toEqual(["stop, its sign-ins there", "first step"]);
      const [moveId] = readdirSync(join(workDir, HOME_ARRIVING_DIR));
      const aside = join(to.homeData, "moved-away", moveId as string, "work");
      expect(existsSync(join(workDir, "home.json"))).toBe(true);
      expect(existsSync(join(to.homeData, "accounts", CODEX, "svc-codex", "auth.json"))).toBe(true);
      // Started again meanwhile, the service holds its work and keeps the grant.
      expect(to.incomingAt().holdsHandOver()).toBe(true);
      expect(to.incomingAt().finishHandOvers()).toBe(false);
      // The old home's own number before the move says nothing of the arrival.
      expect(to.incoming.oldHomeHeard(1)).toBe(false);
      expect(existsSync(join(workDir, "home.json"))).toBe(true);

      // The move's own number, as `inf:home:moved` tells it.
      expect(to.incoming.oldHomeHeard(2)).toBe(true);
      expect(calls.at(-1)).toBe("finished");
      expect(existsSync(join(workDir, "home.json"))).toBe(false);
      expect(existsSync(join(aside, "home.json"))).toBe(true);
      expect(to.incomingAt().holdsHandOver()).toBe(false);
      expect(to.incomingAt().finishHandOvers()).toBe(false);

      // A restart between the arrival and its last step: the grant is still there.
      renameSync(join(aside, "home.json"), join(workDir, "home.json"));
      writeJson(join(workDir, HOME_ARRIVING_DIR, moveId as string, HANDED_OVER_FILE), {});
      expect(to.incomingAt().finishHandOvers()).toBe(true);
      expect(existsSync(join(aside, "home.json"))).toBe(true);
      expect(calls.at(-1)).toBe("finished");
    },
    TIMEOUT_MS,
  );

  it(
    "starts the first mate again when the old home asks the arrive again after a restart here, still holding the grant until it heard (#2066)",
    async () => {
      const calls: string[] = [];
      const to = destination(undefined, undefined, undefined, serviceHost(calls));
      const workDir = join(to.homeData, "work");
      serviceFolder(workDir);
      let order: unknown;
      const { outgoing } = move(oldHome(), to, {
        ask: async (_id, channel, args) => {
          const sent = JSON.parse(JSON.stringify(args));
          const answer = await to.incoming.answer(channel as HomeMoveOrderChannel, sent);
          if (channel !== HOME_ARRIVE_ORDER) return JSON.parse(JSON.stringify(answer));
          // The old home sleeps before the arrival reaches it.
          order = sent;
          return new Promise(() => {});
        },
      });
      await outgoing.start("mini");
      await vi.waitFor(() => expect(to.started).toHaveLength(1), { timeout: TIMEOUT_MS });
      const [moveId] = readdirSync(join(workDir, HOME_ARRIVING_DIR));
      await vi.waitFor(() =>
        expect(existsSync(join(workDir, HOME_ARRIVING_DIR, moveId as string, UNHEARD_FILE))).toBe(
          true,
        ),
      );

      // This computer restarts: its first mate is not running when the old home wakes and asks again.
      to.firstMate.stop();
      to.incoming = to.incomingAt();
      expect(to.incoming.holdsHandOver()).toBe(true);
      expect(await to.incoming.firstMateRunning()).toBe(false);
      const again = await to.incoming.answer(HOME_ARRIVE_ORDER, order);
      expect(again).toEqual({ addresses: ["192.168.1.30:47213"], started: true });
      expect(to.started).toHaveLength(2);
      expect(await to.incoming.firstMateRunning()).toBe(true);
      expect(existsSync(join(workDir, "home.json"))).toBe(true);
      expect(calls).not.toContain("finished");

      // Asked once more while it runs, it starts nothing.
      expect(await to.incoming.answer(HOME_ARRIVE_ORDER, order)).toEqual(again);
      expect(to.started).toHaveLength(2);
    },
    TIMEOUT_MS,
  );

  it(
    "hands the service's work over in a takeover too, and the service ends only once that takeover started",
    async () => {
      const calls: string[] = [];
      const ended: string[] = [];
      const to = destination(undefined, undefined, undefined, (homeData) => ({
        ...serviceHost(calls)(homeData),
        finished: () => {
          calls.push("finished");
          service.finished();
        },
      }));
      const workDir = join(to.homeData, "work");
      // As the service's run wires it: its end waits on the takeover it is answering.
      const service = new HandOverEnd({
        workDir,
        inReach: () => false,
        end: () => ended.push("ended"),
        lingerMs: 60_000,
      });
      serviceFolder(workDir);
      const move = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
      writeTakeOverAsk(workDir, { version: 1, id: move, at: Date.now() });

      // The copy's files, laid out as a takeover lays them before it arrives.
      const old = oldHome();
      const files = to.incoming.filesOf(move);
      const listed: { path: string; size: number; sha256: string }[] = [];
      for (const entry of listRecord(old.userData, null)) {
        const at = join(files, ...entry.path.split("/"));
        mkdirSync(dirname(at), { recursive: true });
        copyFileSync(entry.abs, at);
        listed.push({ path: entry.path, size: entry.size, sha256: await hashFile(at) });
      }
      writeFileSync(
        join(files, HOME_MOVE_MANIFEST),
        `${JSON.stringify({
          version: 1,
          files: listed,
          projects: [],
          from: { userData: old.userData, homeDir: old.homeDir },
          name: "MacBook Pro",
        })}\n`,
      );
      const manifestSha256 = await hashFile(join(files, HOME_MOVE_MANIFEST));

      const arrived = await service.takeOver(() =>
        to.incoming.takeOver({ move, homeNumber: 2, manifestSha256 }),
      );
      expect(arrived.addresses).toEqual(["192.168.1.30:47213"]);
      expect(calls).toEqual(["stop, its sign-ins there", "first step", "finished"]);
      expect(existsSync(join(to.homeData, "accounts", CODEX, "svc-codex", "auth.json"))).toBe(true);
      expect(existsSync(join(to.homeData, "forges", "gitlab.com", "sign-in.json"))).toBe(true);
      expect(existsSync(join(to.homeData, "crewmates", "task-1", "sessions", "one.jsonl"))).toBe(
        true,
      );
      // The takeover's ask stays where its window reads the answer.
      expect(readTakeOverAsk(workDir)?.id).toBe(move);
      service.letGo();
      expect(ended).toEqual([]);
      service.takeOverStarted();
      await new Promise((resolve) => setImmediate(resolve));
      expect(ended).toEqual(["ended"]);
    },
    TIMEOUT_MS,
  );

  it.each([
    "its step log, as the arrive notes them",
    "arriving.json, as an earlier version noted them",
  ])(
    "takes back at the service's start a hand-over a restart cut short, or holds the service's work once the first mate began to start, with its steps in %s",
    async (noted) => {
      const at = await world();
      const arrivingFile = join(at.workDir, HOME_ARRIVING_DIR, MOVE, "arriving.json");
      const stepLog = join(dirname(arrivingFile), HAND_OVER_STEPS_FILE);
      const state: Record<string, unknown> = {
        aside: true,
        homeNumber: null,
        clones: [],
        addresses: ["192.168.1.30:47213"],
      };
      let save: HandOverSave = (steps) =>
        writeJson(arrivingFile, { ...state, handOver: { steps } });
      if (noted.startsWith("its step log")) {
        writeJson(arrivingFile, { ...state, handOver: { steps: [] } });
        save = new HandOverStepLog(stepLog);
      }
      const cut = new Error("restarted here");
      let registryWent = false;
      await handOver(
        at,
        (_index, step) => {
          if (registryWent) throw cut;
          registryWent = step.kind === "rename" && step.from === join(at.workDir, "accounts");
        },
        save,
      ).catch((caught: unknown) => {
        if (caught !== cut) throw caught;
      });
      // The service's own registry went over before the restart.
      expect(existsSync(join(at.workDir, "accounts", "registry.json"))).toBe(false);
      const incoming = () =>
        new IncomingHomeMove({
          homeData: at.homeData,
          arrivingDir: join(at.workDir, HOME_ARRIVING_DIR),
          homeDir: at.root,
          claudeDir: null,
          appVersion: VERSION,
          addresses: () => [],
          reach: listensEverywhere(() => []),
          background: true,
          startHome: async () => true,
          log: () => {},
        });

      // Once the first mate began to start, it may run on what was handed over.
      writeJson(arrivingFile, {
        ...JSON.parse(readFileSync(arrivingFile, "utf8")),
        starting: true,
      });
      expect(incoming().holdsHandOver()).toBe(true);
      expect(existsSync(join(at.workDir, "accounts", "registry.json"))).toBe(false);

      // Before it, the hand-over is taken back and the service loads its own.
      const { starting: _starting, ...notStarting } = JSON.parse(
        readFileSync(arrivingFile, "utf8"),
      ) as Record<string, unknown>;
      writeJson(arrivingFile, notStarting);
      // A step it cannot take back yet is kept, and the service's work stays handed over.
      const forges = join(at.homeData, "forges");
      chmodSync(forges, 0o500);
      onTestFinished(() => chmodSync(forges, 0o700));
      expect(incoming().holdsHandOver()).toBe(true);
      expect(
        (JSON.parse(readFileSync(arrivingFile, "utf8")) as { handOver?: { steps: HandOverStep[] } })
          .handOver?.steps,
      ).toEqual([
        {
          kind: "rename",
          from: join(at.workDir, "forges", "gitlab.com"),
          to: join(forges, "gitlab.com"),
        },
      ]);
      chmodSync(forges, 0o700);
      expect(incoming().holdsHandOver()).toBe(false);
      expect(
        JSON.parse(readFileSync(join(at.workDir, "accounts", "registry.json"), "utf8")),
      ).toMatchObject({
        accounts: [{ id: "svc-claude" }, { id: "svc-codex" }],
      });
      expect(JSON.parse(readFileSync(arrivingFile, "utf8"))).toEqual(state);
      expect(existsSync(stepLog)).toBe(false);
      expect(incoming().holdsHandOver()).toBe(false);
    },
    TIMEOUT_MS,
  );
});
