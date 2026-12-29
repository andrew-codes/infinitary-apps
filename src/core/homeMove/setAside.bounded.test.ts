import { chmodSync, existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as m from "@shared/i18n/messages.generated";
import { describe, expect, it } from "vitest";
import {
  accountRow,
  leftComputer,
  listing,
  MOVE,
  writeJson,
} from "../../../tests/helpers/leftComputer";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { createKeyIdentity } from "../devices/identity";
import { openDatabase } from "../storage/db";
import { keptRoot } from "../tasks/taskStops";
import { ARRIVED_FILE, ARRIVING_FILE } from "./arriving";
import { COPIES_CHECKED_FILE, repairHandedOver } from "./handOverRepair";
import {
  JOIN_FAILED_FILE,
  JOINING_FILE,
  JoinCutShort,
  type JoinWorkOptions,
  joinWorkHere,
} from "./joinHere";
import { SIGN_INS_LEFT_FILE } from "./leavingSignIns";
import { type PendingMove, writePendingMove } from "./pendingMove";
import { HOME_ARRIVING_DIR, HOME_MOVING, MOVED_AWAY_DIR } from "./record";
import { SetAsideFolders } from "./setAside";

/**
 * INF-17241's goal, "after a first mate's join or move has settled": a
 * folder a move set aside goes on the person's Remove, and never while a
 * join, a move or a hand-over that can still be undone or finished needs it.
 * What the person asked to keep stays whatever else goes: working files, and
 * the folders of background jobs, which a join has set aside with the work
 * (#2391) (docs/devices.md, "What a move set aside").
 */

const BOUNDED_TIMEOUT_MS = 60_000;

/** The folders of one computer, whose deletions run at once so a test can look right after. */
function foldersOf(
  homeData: string,
  homeKey: string | null = null,
  takeOver: string | null = null,
) {
  return new SetAsideFolders({
    homeData,
    trashDir: join(homeData, "worktree-trash"),
    deleteInBackground: async (dir) => {
      rmSync(dir, { recursive: true, force: true });
      return [];
    },
    takeOver: () => takeOver,
    homeKey: () => homeKey,
  });
}

const asideOf = (homeData: string, move: string) => join(homeData, MOVED_AWAY_DIR, move);

/** Every file outside the trash, which a removal makes and leaves empty. */
const filesOf = (homeData: string) =>
  listing(homeData).filter((line) => !line.startsWith("worktree-trash"));

/** Each folder and file under `dir`, by its place in it; none once `dir` is gone. */
const placesIn = (dir: string) =>
  existsSync(dir) ? listing(dir).map((line) => line.split(" ")[0] as string) : [];

/** Whether Remove was refused; any other failure is a failed test. */
async function refused(folders: SetAsideFolders, move: string): Promise<boolean> {
  try {
    await folders.remove(move);
    return false;
  } catch (caught) {
    if (caught instanceof Error && caught.message === m.settingsGeneralSetAsideNeededError())
      return true;
    throw caught;
  }
}

function put(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
}

const pending = (move: string): PendingMove => ({
  version: 1,
  move,
  to: "mac-mini",
  name: "Mac mini",
  homeNumber: 2,
  manifestSha256: "0".repeat(64),
  movedHome: { deviceId: "device-1", key: "key", cert: "cert" },
});

/** One thing the disk can say, and whether it alone means `MOVE`'s folder is still needed. */
type Fact = { says: string; needs: boolean; write: (at: Left) => void };
type Left = ReturnType<typeof leftComputer>;

const OTHER = "move-2";
const joining = (id: string, finished?: boolean) => ({
  id,
  deviceId: "service-device",
  paused: false,
  ...(finished ? { finished } : {}),
});
const nothing = (says: string): Fact => ({ says, needs: false, write: () => {} });

const JOIN: Fact[] = [
  nothing("no join"),
  {
    says: "this join under way",
    needs: true,
    write: (at) => put(join(at.homeData, JOINING_FILE), joining(MOVE)),
  },
  {
    says: "this join handed over, its last step left",
    needs: true,
    write: (at) => put(join(at.homeData, JOINING_FILE), joining(MOVE, true)),
  },
  {
    says: "another join under way",
    needs: false,
    write: (at) => put(join(at.homeData, JOINING_FILE), joining(OTHER)),
  },
  {
    says: "a join's journal cut short",
    needs: true,
    write: (at) => put(join(at.homeData, JOINING_FILE), '{"id":"mo'),
  },
];

const arrivals = (at: Left, move: string) => join(at.workDir, HOME_ARRIVING_DIR, move);
const ARRIVE: Fact[] = [
  nothing("no arrive"),
  {
    says: "this arrive under way",
    needs: true,
    write: (at) => put(join(arrivals(at, MOVE), ARRIVING_FILE), {}),
  },
  {
    says: "arrived, its first note not cleared",
    needs: false,
    write: (at) => {
      put(join(arrivals(at, MOVE), ARRIVING_FILE), {});
      put(join(arrivals(at, MOVE), ARRIVED_FILE), {});
    },
  },
  {
    says: "arrived",
    needs: false,
    write: (at) => put(join(arrivals(at, MOVE), ARRIVED_FILE), {}),
  },
  {
    says: "another arrive under way",
    needs: false,
    write: (at) => put(join(arrivals(at, OTHER), ARRIVING_FILE), {}),
  },
];

function sent(at: Left, move: string): void {
  const staging = join(at.homeData, HOME_MOVING);
  mkdirSync(staging, { recursive: true, mode: 0o700 });
  writePendingMove(staging, pending(move));
}
const PENDING: Fact[] = [
  nothing("no move sent"),
  {
    says: "this move sent, not answered",
    needs: true,
    write: (at) => sent(at, MOVE),
  },
  {
    says: "another move sent, not answered",
    needs: false,
    write: (at) => sent(at, OTHER),
  },
  {
    says: "a sent move's mark cut short",
    needs: true,
    write: (at) => put(join(at.homeData, HOME_MOVING, "pending.json"), '{"version":1,'),
  },
];

const clone = (at: Left) =>
  put(join(asideOf(at.homeData, MOVE), "work", "repos", "acme", "HEAD"), "ref: refs/heads/main\n");
const CLONES: Fact[] = [
  nothing("no clones set aside"),
  { says: "clones not looked at", needs: true, write: clone },
  {
    says: "clones looked at",
    needs: false,
    write: (at) => {
      clone(at);
      put(join(asideOf(at.homeData, MOVE), COPIES_CHECKED_FILE), {});
    },
  },
];

const CERT = createKeyIdentity("Home").cert;
const signedIn = (at: Left) =>
  put(join(at.homeData, "accounts", "registry.json"), { version: 1, accounts: [], pins: {} });
/** Asked by the work run of the computer the first mate left, for the home whose record went aside. */
const SIGN_INS: Fact[] = [
  nothing("no sign-ins left"),
  { says: "sign-ins left, not taken", needs: true, write: signedIn },
  {
    says: "a take of the sign-ins not settled",
    needs: true,
    write: (at) => put(join(at.workDir, SIGN_INS_LEFT_FILE), { steps: [] }),
  },
  {
    says: "sign-ins of a first mate that lives here",
    needs: false,
    write: (at) => {
      signedIn(at);
      put(join(at.homeData, "firstmate.db"), "SQLite format 3\0");
    },
  },
];

const SERVICE = "service-device";
const JOIN_ID = "joined-1000";

const joinHere = (homeData: string, more: Partial<JoinWorkOptions> = {}) =>
  joinWorkHere({
    homeData,
    version: "0.9.0",
    service: null,
    findService: () => SERVICE,
    log: () => {},
    now: () => 1_000,
    ...more,
  });

/** A first mate's record with a work service of its own beside it: its sign-ins, a clone, and what its start reads. */
function besideItsService(): string {
  const homeData = join(realpathSync(scratchDir("infinitary-set-aside-join-")), "userData");
  const workDir = join(homeData, "work");
  mkdirSync(homeData, { recursive: true });
  openDatabase(homeData).close();
  put(join(homeData, "devices", "devices.json"), { devices: [] });
  put(join(homeData, "crewmates", "t0", "evidence", "after.png"), "png bytes");
  writeJson(join(workDir, "accounts", "registry.json"), {
    version: 1,
    accounts: [accountRow("svc-codex", "openai-codex", "builder@example.com")],
    pins: { "openai-codex": "svc-codex" },
  });
  put(join(workDir, "accounts", "openai-codex", "svc-codex", "auth.json"), {});
  put(join(workDir, "forges", "github.com", "sign-in.json"), {});
  put(join(workDir, "home.json"), { grant: "kept until the join finishes" });
  put(join(workDir, "route.json"), {});
  // No HEAD, so the look finds no repository in it and runs no git.
  put(join(workDir, "repos", "acme", "objects", "pack", "pack-1.pack"), "objects");
  put(join(workDir, "crewmates", "t1", "sessions", "conv-1.jsonl"), "{}\n");
  // As the app makes it, and as an undone join makes it again.
  chmodSync(workDir, 0o700);
  return homeData;
}

describe("what a move set aside is removed only once nothing needs it", () => {
  it(
    "over every combination of what a join, an arrive, a sent move, the clones' look and the sign-ins left say on disk",
    async () => {
      const kinds = [JOIN, ARRIVE, PENDING, CLONES, SIGN_INS];
      const cases = kinds.reduce<Fact[][]>(
        (all, facts) => all.flatMap((before) => facts.map((fact) => [...before, fact])),
        [[]],
      );
      expect(cases).toHaveLength(5 * 5 * 4 * 3 * 4);
      let kept = 0;
      for (const facts of cases) {
        const at = leftComputer(CERT);
        for (const fact of facts) fact.write(at);
        const says = facts.map((fact) => fact.says).join(", ");
        const needs = facts.some((fact) => fact.needs);
        const before = filesOf(at.homeData);
        const outside = before.filter((line) => !line.startsWith(MOVED_AWAY_DIR));

        expect([says, await refused(foldersOf(at.homeData, at.homeKey), MOVE)]).toEqual([
          says,
          needs,
        ]);

        const after = filesOf(at.homeData);
        if (needs) {
          kept += 1;
          expect([says, after]).toEqual([says, before]);
        } else {
          expect([says, existsSync(asideOf(at.homeData, MOVE))]).toEqual([says, false]);
          expect([says, after.filter((line) => !line.startsWith(MOVED_AWAY_DIR))]).toEqual([
            says,
            outside,
          ]);
        }
        rmSync(dirname(at.homeData), { recursive: true, force: true });
      }
      // Nothing needs it in 2 of 5 joins, 4 of 5 arrives, 2 of 4 sent moves, 2 of 3 looks and 2 of 4 sign-in states.
      expect(cases.length - kept).toBe(2 * 4 * 2 * 2 * 2);
    },
    BOUNDED_TIMEOUT_MS,
  );

  it(
    "over a real join the app ends at each of its steps, and at each step of its undo",
    async () => {
      let steps = 0;
      expect(await joinHere(besideItsService(), { beforeStep: () => void steps++ })).toBe("joined");
      expect(steps).toBeGreaterThan(5);
      const homeData = besideItsService();
      const before = filesOf(homeData);
      const failure = new Error("the disk is full");
      let cuts = 0;
      /** Ends the join where `where` says, then removes at each start until the join has settled. */
      const endedAt = async (where: "forward" | "undo", cutAt: number): Promise<string> => {
        let undone = 0;
        const outcome = await joinHere(homeData, {
          beforeStep: (index) => {
            if (where === "forward" && index === cutAt) throw new JoinCutShort();
            // The last step the hand-over takes here: every one before it is undone.
            if (where === "undo" && index === steps - 1) throw failure;
          },
          beforeUndo: () => {
            if (where === "undo" && undone++ === cutAt) throw new JoinCutShort();
          },
        }).catch((caught: unknown) => {
          if (caught instanceof JoinCutShort) return "ended";
          throw caught;
        });
        if (outcome !== "ended") return outcome;
        cuts += 1;
        const cut = filesOf(homeData);
        const folders = foldersOf(homeData);
        expect([where, cutAt, await refused(folders, JOIN_ID)]).toEqual([where, cutAt, true]);
        expect([where, cutAt, filesOf(homeData)]).toEqual([where, cutAt, cut]);

        // The next start takes it back whole, and then what it left aside may go.
        expect([where, cutAt, await joinHere(homeData)]).toEqual([where, cutAt, "failed"]);
        expect([where, cutAt, await refused(folders, JOIN_ID)]).toEqual([where, cutAt, false]);
        rmSync(join(homeData, JOIN_FAILED_FILE), { force: true });
        rmSync(join(homeData, MOVED_AWAY_DIR), { recursive: true, force: true });
        expect([where, cutAt, filesOf(homeData)]).toEqual([where, cutAt, before]);
        return outcome;
      };

      for (let cutAt = 0; cutAt < steps; cutAt++)
        expect([cutAt, await endedAt("forward", cutAt)]).toEqual([cutAt, "ended"]);
      let undo = 0;
      while ((await endedAt("undo", undo)) === "ended") undo++;
      expect(undo).toBeGreaterThan(0);
      expect(cuts).toBe(steps + undo);

      // A join that finishes keeps its folder until the first start after it looked at the clones.
      rmSync(join(homeData, JOIN_FAILED_FILE), { force: true });
      expect(await joinHere(homeData)).toBe("joined");
      const folders = foldersOf(homeData);
      expect(await refused(folders, JOIN_ID)).toBe(true);
      await repairHandedOver(homeData, () => {});
      const live = filesOf(homeData).filter((line) => !line.startsWith(MOVED_AWAY_DIR));
      expect(await refused(folders, JOIN_ID)).toBe(false);
      expect(existsSync(asideOf(homeData, JOIN_ID))).toBe(false);
      expect(filesOf(homeData).filter((line) => !line.startsWith(MOVED_AWAY_DIR))).toEqual(live);
    },
    BOUNDED_TIMEOUT_MS,
  );
});

/**
 * Whether a set-aside work folder holds what a person asked to keep, and how.
 * A file in the folder's place stands in for one that cannot be read: a folder
 * without read permission that a failing test left would stop every later
 * run's sweep of the shared temp folder (`sweepAbandonedRoots`).
 */
const KEPT_STATES = ["none", "empty", "held", "unreadable"] as const;
/** The kept folder of a background job the captain asked to keep, named by its task and keep. */
const KEPT_JOB = "t1-s1";
const TOOK_OVER = [null, MOVE, OTHER];
const REST = [[], ["work"], ["handed-over"], ["work", "handed-over"]];

describe("a removal leaves what a person asked to keep and what this home still reads, and takes the rest", () => {
  it("over every combination of the files kept, the kept jobs, the takeover and the rest a folder holds", async () => {
    let asked = 0;
    for (const files of KEPT_STATES)
      for (const jobs of KEPT_STATES)
        for (const takeOver of TOOK_OVER)
          for (const rest of REST) {
            const says = `files ${files}, jobs ${jobs}, takeover ${takeOver}, rest ${rest.join("+")}`;
            const homeData = join(
              realpathSync(scratchDir("infinitary-set-aside-kept-")),
              "userData",
            );
            const aside = asideOf(homeData, MOVE);
            const stays: string[] = [];
            const keep = (state: (typeof KEPT_STATES)[number], dir: string, file: string) => {
              if (state === "none") return;
              const at = state === "unreadable" ? dir : join(dir, file);
              if (state === "empty") mkdirSync(dir, { recursive: true });
              else {
                put(at, "kept");
                stays.push(at);
              }
            };
            const keptFiles = join(aside, "work", "kept-files");
            const keptJobs = keptRoot(join(aside, "work", "tasks"));
            keep(files, keptFiles, join("INF-1", "after.png"));
            keep(jobs, keptJobs, join(KEPT_JOB, "backup.sh"));
            put(join(aside, "joined", "home.json"), "the way back");
            if (takeOver === MOVE) stays.push(join(aside, "joined", "home.json"));
            for (const place of rest)
              put(join(aside, place, "crewmates", "t9", "notes.md"), "old notes");
            const folders = foldersOf(homeData, null, takeOver);

            await folders.remove(MOVE);

            // Nothing in it can go any more, so it is no longer offered.
            expect([says, await folders.list()]).toEqual([says, []]);
            const left = placesIn(aside).filter((at) => !at.endsWith("/"));
            expect([says, left.map((at) => join(aside, at)).sort()]).toEqual([says, stays.sort()]);
            rmSync(dirname(homeData), { recursive: true, force: true });
            asked += 1;
          }
    expect(asked).toBe(4 * 4 * 3 * 4);
  });
});
