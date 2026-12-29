import { spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  CODEX,
  DEVICE,
  KEPT,
  listing,
  reading,
  recordOf,
  world,
  writeJson,
} from "../../../tests/helpers/workTakeoverWorld";
import { AccountVault } from "../pi/accountVault";
import { removeUnlocking } from "../removePastRefusals";
import { dropLeftCopy } from "../standby/leftCopy";
import { KeptFilesStore } from "../tasks/keptFilesStore";
import { keptJobsAt } from "../tasks/keptJobs";
import { KeptRunning, keptJobId } from "../tasks/keptRunning";
import {
  JOIN_FAILED_FILE,
  JOINING_FILE,
  JOINING_STEPS_FILE,
  JoinCutShort,
  type JoinWorkOptions,
  joinedToTell,
  joinWorkHere,
  type ServiceControl,
} from "./joinHere";
import { MOVED_AWAY_DIR } from "./record";

/**
 * INF-13043 (INF-13035's approved plan, part 2): a first mate a move put
 * beside its own computer's work service, before moves took that work
 * over, takes it over at its start, before its record opens. Real folders,
 * real git and a real record database; the service manager is stood in, and
 * no sign-in is read or started.
 */

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/** The hand-over's last step, which a test makes fail as a full disk would. */
const lastStep = vi.hoisted(() => ({ fails: null as Error | null }));
vi.mock("./handOver", async (importOriginal) => {
  const real = await importOriginal<typeof import("./handOver")>();
  return {
    ...real,
    finishHandOver: (...args: Parameters<typeof real.finishHandOver>) => {
      if (lastStep.fails) throw lastStep.fails;
      real.finishHandOver(...args);
    },
  };
});

/** Where a join keeps the record's database and device files for its undo. */
const KEPT_COPIES = "record-before";
const TIMEOUT_MS = 10_000;
const BOUNDED_TIMEOUT_MS = 60_000;
const VERSION = "0.9.0";

/**
 * A work service set up in the background, as `startInBackground` records
 * it, with its start file, in a folder only its user reads, as its run
 * keeps it (`lockFolder`).
 */
function withBackground(workDir: string): string {
  chmodSync(workDir, 0o700);
  const file = join(workDir, "..", "LaunchAgents", "com.example.work.plist");
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, "<plist/>\n");
  writeJson(join(workDir, "installed.json"), {
    version: 1,
    service: { label: "com.example.work", file },
    app: "app/1",
  });
  return file;
}

/** The service manager stood in: what it was asked, in order. */
function serviceManager(): ServiceControl & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    pause: async () => {
      asked.push("pause");
    },
    resume: async () => {
      asked.push("resume");
    },
  };
}

function join_(at: Awaited<ReturnType<typeof world>>, more: Partial<JoinWorkOptions> = {}) {
  return joinWorkHere({
    homeData: at.homeData,
    version: VERSION,
    service: null,
    findService: () => DEVICE,
    stopWaitMs: 2_000,
    log: () => {},
    now: () => 1_000,
    ...more,
  });
}

/** Every file of the data and work folders, leaving out the failure's own note. */
function filesOf(root: string): string[] {
  return listing(root).filter((line) => !line.includes(JOIN_FAILED_FILE));
}

describe("a first mate joining the work service beside it at its start", () => {
  it(
    "stops the service, takes its sign-ins and tasks over and sets its start aside",
    async () => {
      const at = await world();
      const plist = withBackground(at.workDir);
      const service = serviceManager();
      const before = await reading(at.copy);

      expect(await join_(at, { service })).toBe("joined");

      expect(service.asked).toEqual(["pause"]);
      const record = recordOf(at.homeData);
      expect(record?.deviceId ?? null).toBeNull();
      expect(record?.worktreeDir).toBe(at.copy);
      expect(record?.sessionFile).toBe(
        join(at.homeData, "crewmates", "t1", "sessions", "conv-1.jsonl"),
      );
      expect(record?.accountId).toBe("own-claude");
      expect(await reading(at.copy)).toEqual(before);
      const vault = AccountVault.create({ accountsDir: join(at.homeData, "accounts") });
      expect(vault.pinnedAccount(CODEX)).toBe("svc-codex");
      // Its grant and the file that starts it went aside, so nothing starts it again.
      expect(existsSync(join(at.workDir, "home.json"))).toBe(false);
      expect(existsSync(plist)).toBe(false);
      expect(JSON.parse(readFileSync(join(at.workDir, "installed.json"), "utf8"))).toEqual({
        version: 1,
        service: null,
        app: "app/1",
      });
      expect(existsSync(join(at.homeData, JOINING_FILE))).toBe(false);
      expect(existsSync(join(at.workDir, "running.lock"))).toBe(false);
      // The record's copies served only an undo: none is left once it joined.
      expect(listing(at.root).filter((line) => line.includes(KEPT_COPIES))).toEqual([]);
    },
    TIMEOUT_MS,
  );

  // Outside report #2391: after an update joined the service beside the first mate, the jobs its
  // person had asked to keep failed, and Settings could neither check nor remove them.
  it(
    "keeps each job the service was asked to keep in its folder, checked and removed on this computer",
    async () => {
      const at = await world();
      const jobs = keptJobsAt(join(at.homeData, "crewmates"));
      const folders = ["t8", "t9"].map((task) => {
        const folder = join(at.workDir, "kept", `${task}-s1`);
        mkdirSync(folder, { recursive: true });
        const script = join(folder, "job.sh");
        writeFileSync(script, "echo backed up\n");
        const keep = { id: "s1", label: `${task}'s backup`, folder, account: "someone" };
        jobs.record([{ ...keep, check: `sh '${script}'`, remove: `rm '${script}'` }], {
          computer: DEVICE,
          task,
          key: task.toUpperCase(),
        });
        return folder;
      });

      expect(await join_(at)).toBe("joined");

      expect(folders.map((folder) => existsSync(join(folder, "job.sh")))).toEqual([true, true]);
      const after = keptJobsAt(join(at.homeData, "crewmates"));
      const kept = new KeptRunning({
        jobs: after,
        work: {
          inReach: () => false,
          takesCurrentWork: () => false,
          version: () => undefined,
          ask: () => Promise.reject(new Error("no computer is asked for a job this one runs")),
        },
        computerName: () => undefined,
        homeName: () => "Mac mini",
      });
      const [first = "", second = ""] = after.list().map(keptJobId);
      expect(await kept.check(first)).toMatchObject({
        computerName: "Mac mini",
        checked: { outcome: "running" },
      });
      expect(await kept.remove(second)).toMatchObject({ removed: true });
      expect(folders.map((folder) => existsSync(folder))).toEqual([true, false]);
    },
    TIMEOUT_MS,
  );

  // INF-17255: the files a person chose to keep went aside with the work, where no row listed them.
  it(
    "keeps the working files kept there listed and removable beside the first mate's own",
    async () => {
      const at = await world();
      const dir = join(at.homeData, "kept-files");
      const kept = new KeptFilesStore(dir, join(at.homeData, "worktree-trash"), removeUnlocking);

      expect(await join_(at)).toBe("joined");

      const bytes = [...KEPT.home, ...KEPT.service].map((each) => each.evidenceBytes);
      expect(kept.list().map((each) => each.bytes)).toEqual(bytes);
      expect(
        kept.list().map((each) => statSync(join(dir, each.key, "evidence", "after.png")).size),
      ).toEqual(bytes);

      await kept.pass([{ closedBy: null, keptBy: 1_000 }]);
      expect(kept.list()).toEqual([]);
      expect(readdirSync(dir)).toEqual(["index.json"]);
    },
    TIMEOUT_MS,
  );

  it(
    "finishes a join whose last step failed at a later start, stopping the service a login started again first",
    async () => {
      const at = await world();
      const plist = withBackground(at.workDir);
      lastStep.fails = new Error("the disk is full");
      onTestFinished(() => {
        lastStep.fails = null;
      });
      expect(await join_(at, { service: serviceManager() })).toBe("joined");
      expect(existsSync(join(at.workDir, "home.json"))).toBe(true);

      // Failing again at the next start, it still opens the record and keeps the step for the start after.
      const again = serviceManager();
      expect(await join_(at, { service: again })).toBe("joined");
      expect(again.asked).toEqual(["pause"]);
      expect(existsSync(join(at.homeData, JOINING_FILE))).toBe(true);

      lastStep.fails = null;
      const service = serviceManager();
      expect(await join_(at, { service })).toBe("joined");
      expect(service.asked).toEqual(["pause"]);
      expect(existsSync(join(at.workDir, "home.json"))).toBe(false);
      expect(existsSync(plist)).toBe(false);
      expect(existsSync(join(at.homeData, JOINING_FILE))).toBe(false);
      expect(listing(at.root).filter((line) => line.includes(KEPT_COPIES))).toEqual([]);
      expect(joinedToTell(at.homeData)).not.toBeNull();
    },
    TIMEOUT_MS,
  );

  it(
    "keeps no failure and leaves the service stopped while a step cannot be taken back, and takes it back at the next start",
    async () => {
      const at = await world();
      withBackground(at.workDir);
      const before = filesOf(at.root);
      const held = serviceManager();
      let databaseCopy: string | null = null;
      let mode = 0;
      const readable = () => {
        if (databaseCopy && existsSync(databaseCopy)) chmodSync(databaseCopy, mode);
      };
      onTestFinished(readable);
      const outcome = await join_(at, {
        service: held,
        beforeStep: (_index, step) => {
          if (databaseCopy) {
            // The copy the undo puts the record's database back from cannot be read, as after a lost permission.
            mode = statSync(databaseCopy).mode & 0o777;
            chmodSync(databaseCopy, 0o000);
            throw new Error("cut here");
          }
          if (step.kind === "kept" && step.path.endsWith("firstmate.db")) databaseCopy = step.copy;
        },
      });

      expect(outcome).toBe("held");
      expect(held.asked).toEqual(["pause"]);
      expect(existsSync(join(at.homeData, JOINING_FILE))).toBe(true);
      expect(existsSync(join(at.homeData, JOIN_FAILED_FILE))).toBe(false);

      readable();
      const service = serviceManager();
      expect(await join_(at, { service })).toBe("failed");
      expect(service.asked.at(-1)).toBe("resume");
      expect(filesOf(at.root)).toEqual(before);
      expect(existsSync(join(at.homeData, JOIN_FAILED_FILE))).toBe(true);
    },
    TIMEOUT_MS,
  );

  it(
    "notes each step as one more line of its step log, never rewriting the steps before it",
    async () => {
      // On a real computer a move left beside its own service, the join took over 10,000 tasks in
      // over 100,000 steps; a journal rewritten whole for each step held the start for hours.
      const at = await world();
      const sizes = new Set<number>();
      const lines: [number, number][] = [];
      // A rewrite through a new file and a rename gives the log a new inode; appending keeps its one.
      const inodes = new Set<number>();
      expect(
        await join_(at, {
          beforeStep: (index) => {
            sizes.add(statSync(join(at.homeData, JOINING_FILE)).size);
            const log = join(at.homeData, JOINING_STEPS_FILE);
            const text = existsSync(log) ? readFileSync(log, "utf8") : "";
            lines.push([index, text.split("\n").length - 1]);
            if (existsSync(log)) inodes.add(statSync(log).ino);
          },
        }),
      ).toBe("joined");
      expect(lines.length).toBeGreaterThan(10);
      expect(lines.filter(([index, count]) => index !== count)).toEqual([]);
      expect(sizes.size).toBe(1);
      expect(inodes.size).toBe(1);
      expect(existsSync(join(at.homeData, JOINING_STEPS_FILE))).toBe(false);
    },
    TIMEOUT_MS,
  );

  it(
    "takes a join back whole at the next start when the app ended part way through noting a step",
    async () => {
      const at = await world();
      withBackground(at.workDir);
      const before = filesOf(at.root);
      const cut = new JoinCutShort("ended here");
      await expect(
        join_(at, {
          service: serviceManager(),
          beforeStep: (index) => {
            if (index === 12) throw cut;
          },
        }),
      ).rejects.toBe(cut);
      // The step being noted when the app ended: half a line, its change never made.
      const log = join(at.homeData, JOINING_STEPS_FILE);
      writeFileSync(log, `${readFileSync(log, "utf8")}{"kind":"rename","from":"/`);

      // The next start's undo ends part way too, once it marked a step back after that half line.
      let undone = 0;
      const again = new JoinCutShort("ended again");
      await expect(
        join_(at, {
          service: serviceManager(),
          beforeUndo: () => {
            if (undone++ === 2) throw again;
          },
        }),
      ).rejects.toBe(again);

      const service = serviceManager();
      expect(await join_(at, { service })).toBe("failed");
      expect(service.asked.at(-1)).toBe("resume");
      expect(filesOf(at.root)).toEqual(before);
    },
    TIMEOUT_MS,
  );

  it(
    "takes a join back whole when the app ended part way through its undo, never taking a step back twice",
    async () => {
      // The forward steps a test cuts at each place (above) only end the join; here the undo of a
      // failure is cut at each of its steps, and the next start takes back only what is left. A
      // working copy with submodules cannot be re-linked, so it is set aside and unpacked anew,
      // and taking that back twice would remove the copy the first undo put back.
      const at = await world({ submodules: true });
      withBackground(at.workDir);
      const before = filesOf(at.root);
      const failure = new Error("the disk is full");
      for (let cutAt = 0; ; cutAt++) {
        let undone = 0;
        let lateStep = false;
        const cut = new JoinCutShort("ended here");
        const outcome = await join_(at, {
          service: serviceManager(),
          // Fails once the tasks and working copies were handed over, as the service's folder goes aside.
          beforeStep: (_index, step) => {
            if (lateStep) throw failure;
            if (step.kind === "rename" && step.from === join(at.workDir, "accounts"))
              lateStep = true;
          },
          beforeUndo: () => {
            if (undone++ === cutAt) throw cut;
          },
        }).catch((caught: unknown) => {
          if (caught !== cut) throw caught;
          return "ended" as const;
        });
        if (outcome === "failed") break;
        expect([cutAt, outcome]).toEqual([cutAt, "ended"]);
        const service = serviceManager();
        expect([cutAt, await join_(at, { service })]).toEqual([cutAt, "failed"]);
        expect([cutAt, service.asked.at(-1), filesOf(at.root)]).toEqual([cutAt, "resume", before]);
        rmSync(join(at.homeData, JOIN_FAILED_FILE), { force: true });
      }
      expect(filesOf(at.root)).toEqual(before);
    },
    BOUNDED_TIMEOUT_MS,
  );

  it(
    "says it joined once, on that start or the next",
    async () => {
      const at = await world();
      await join_(at);
      const toTell = joinedToTell(at.homeData);
      expect(toTell).not.toBeNull();
      toTell?.told();
      expect(joinedToTell(at.homeData)).toBeNull();
      // The service is gone from beside it: a later start joins nothing and says nothing.
      expect(await join_(at, { findService: () => undefined })).toBe("none");
      expect(joinedToTell(at.homeData)).toBeNull();
    },
    TIMEOUT_MS,
  );

  it(
    "changes nothing where no service of its own runs beside it",
    async () => {
      const at = await world();
      const before = listing(at.root);
      const service = serviceManager();
      expect(await join_(at, { service, findService: () => undefined })).toBe("none");
      expect(service.asked).toEqual([]);
      expect(listing(at.root)).toEqual(before);
    },
    TIMEOUT_MS,
  );

  it(
    "puts everything back and starts the service again when the service does not stop in time",
    async () => {
      const at = await world();
      withBackground(at.workDir);
      // A run that keeps the folder: a live process named in its lock.
      const holder = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60_000)"]);
      onTestFinished(() => {
        holder.kill();
      });
      writeFileSync(join(at.workDir, "running.lock"), `${holder.pid}\n`);
      const before = filesOf(at.root);
      const service = serviceManager();

      expect(await join_(at, { service, stopWaitMs: 300 })).toBe("failed");

      expect(service.asked).toEqual(["pause", "resume"]);
      expect(filesOf(at.root)).toEqual(before);
      expect(JSON.parse(readFileSync(join(at.homeData, JOIN_FAILED_FILE), "utf8"))).toMatchObject({
        version: VERSION,
        deviceId: DEVICE,
      });
    },
    TIMEOUT_MS,
  );

  it(
    "tries again only on a later version once a join failed",
    async () => {
      const at = await world();
      writeJson(join(at.homeData, JOIN_FAILED_FILE), { version: VERSION, deviceId: DEVICE, at: 1 });
      const before = listing(at.root);
      const service = serviceManager();
      expect(await join_(at, { service })).toBe("failed");
      expect(service.asked).toEqual([]);
      expect(listing(at.root)).toEqual(before);

      expect(await join_(at, { version: "0.9.1" })).toBe("joined");
      expect(existsSync(join(at.homeData, JOIN_FAILED_FILE))).toBe(false);
    },
    TIMEOUT_MS,
  );
});

/**
 * Formal verification, bounded check. Rule: a join cut short at any step,
 * by a failure or by the app ending there and starting again, and taken
 * back leaves every file of the first mate's data folder and the service's
 * work folder as it was, the record's database and device list included,
 * and starts the service again.
 */
describe("a join taken back", () => {
  it(
    "leaves every file as it was, cut short at any step by a failure or by the app ending",
    async () => {
      const at = await world();
      withBackground(at.workDir);
      // The copy of the record it kept, which a look for a left one never takes from a join cut short (#2384).
      const standby = join(at.workDir, "standby");
      writeJson(join(standby, "copy", "devices", "devices.json"), {});
      const before = filesOf(at.root);

      // A cut keeps failing every later step, as a full disk or a lost permission does: part 1 absorbs a
      // one-off failure of a working copy's re-link by keeping its clone, and forgets the steps it took back.
      // The cut moves one step on each round until a whole join never reaches it; a join's step count
      // varies by a folder the project's objects already have from an earlier round (`listing`).
      let step = 0;
      for (; ; step++) {
        let reached = false;
        for (const how of ["failure", "end"] as const) {
          const service = serviceManager();
          const cut = how === "failure" ? new Error("cut here") : new JoinCutShort("ended here");
          let failing = false;
          const outcome = await join_(at, {
            service,
            beforeStep: (index) => {
              if (index === step) failing = reached = true;
              if (failing) throw cut;
            },
          }).catch((caught: unknown) => {
            if (caught !== cut) throw caught;
            return "ended" as const;
          });
          if (!reached) {
            // Taken back each time, the join still runs whole.
            expect(outcome).toBe("joined");
            break;
          }
          if (how === "end") {
            expect(outcome).toBe("ended");
            expect(existsSync(join(at.homeData, JOINING_FILE))).toBe(true);
            await dropLeftCopy(at.homeData, () => {});
            // The next start takes it back before anything else.
            expect(await join_(at, { service })).toBe("failed");
          } else expect([step, outcome]).toEqual([step, "failed"]);
          expect([step, how, service.asked.at(-1), filesOf(at.root)]).toEqual([
            step,
            how,
            "resume",
            before,
          ]);
          expect(existsSync(join(at.homeData, JOINING_FILE))).toBe(false);
          rmSync(join(at.homeData, JOIN_FAILED_FILE), { force: true });
        }
        if (!reached) break;
      }
      expect(step).toBeGreaterThan(10);
      expect(existsSync(standby)).toBe(true);
      await dropLeftCopy(at.homeData, () => {});
      expect(existsSync(standby)).toBe(false);
      expect(readdirSync(join(at.homeData, MOVED_AWAY_DIR)).length).toBe(1);
    },
    BOUNDED_TIMEOUT_MS,
  );
});
