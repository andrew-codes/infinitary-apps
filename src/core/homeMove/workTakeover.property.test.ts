import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { HOME_ARRIVE_ORDER } from "@shared/homeMove";
import { describe, expect, it, vi } from "vitest";
import { listensEverywhere, VERSION } from "../../../tests/helpers/homeMoveHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { stopPoints } from "../../../tests/helpers/stopPoints";
import {
  CLAUDE,
  CODEX,
  DEVICE,
  handOver,
  listing,
  MOVE,
  world,
  writeJson,
} from "../../../tests/helpers/workTakeoverWorld";
import { HAND_OVER_STEPS_FILE, IncomingHomeMove } from "./arriving";
import { handOverWork, madeSinceOf } from "./handOver";
import {
  HandOverJournal,
  type HandOverSave,
  type HandOverStep,
  HandOverStepLog,
  undoHandOver,
} from "./handOverJournal";
import { handOverAccounts, handOverForges, REGISTRY_FILE } from "./handOverSignIns";
import { RECORD_ROOTS, removePlaced, restoreAside, setAsideRecord } from "./record";

/**
 * INF-13042 (INF-13035's approved plan, part 1). Two rules checked across
 * cases, with a fixed seed so every run tries the same ones:
 *
 * 1. Undo: a hand-over cut short at any step, or finished and then refused
 *    because the first mate did not start, is taken back by the arrive's own
 *    undo from its journal alone, as a restart reads it from its step log,
 *    leaving every file of the work service and the first mate's data folder
 *    as it was before the arrive.
 * 2. No sign-in lost or doubled: after a hand-over each login appears once
 *    in the first mate's accounts, every account either side held keeps its
 *    folder somewhere, every id the service used names a row that is there,
 *    and each host where projects live is signed in once, the first mate's
 *    own kept where both held one.
 *
 * INF-13332 adds a third, bounded by every step an undo can end at:
 *
 * 3. Undo run again: the arrive's own undo (`IncomingHomeMove`), ended at
 *    any step it takes back, or right after its last, before the move's
 *    folder says so, and run again by the service's next start and the old
 *    home's next ask, leaves every file as it was before the arrive, for
 *    each way a working copy goes; so does a working copy's own undo when
 *    its unpack anew fails and the app ends at any step of taking it back.
 */

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const TIMEOUT_MS = 100_000;
const SIGN_INS_TIMEOUT_MS = 20_000;
const SEED = 0x13042;
const CASES = 300;

/** A small seeded generator (mulberry32), so every run tries the same cases. */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const pick = <T>(next: () => number, items: readonly T[]): T =>
  items[Math.floor(next() * items.length)] as T;

/**
 * The arrive as the hand-over finds it: the first mate's own record set
 * aside under the move (`setAsideRecord`) and the arriving one placed, here
 * a copy of the one set aside.
 */
function placeRecord(homeData: string, move = MOVE): void {
  const aside = setAsideRecord(homeData, move);
  for (const each of RECORD_ROOTS) {
    const path = join(homeData, ...each.split("/"));
    for (const at of [path, `${path}-wal`, `${path}-shm`]) {
      const kept = join(aside, relative(homeData, at));
      if (existsSync(kept)) cpSync(kept, at, { recursive: true });
    }
  }
}

/** Each way a working copy is handed over: re-linked, packed and unpacked anew, or left on its clone. */
const WAYS = [
  { copy: "linked", world: {} },
  { copy: "unpacked", world: { submodules: true } },
  { copy: "clone", world: { submodules: true, detached: true } },
] as const;

describe("a hand-over taken back", () => {
  it.each(WAYS)(
    "leaves every file as it was, cut short at any step or refused once done, with a copy $copy",
    async (way) => {
      const at = await world(way.world);
      const before = listing(at.root);
      const journalFile = join(
        scratchDir("infinitary-work-takeover-journal-"),
        HAND_OVER_STEPS_FILE,
      );
      /** A step log of its own for each hand-over, as the arrive starts one. */
      const save = () => {
        rmSync(journalFile, { force: true });
        return new HandOverStepLog(journalFile);
      };
      /** The arrive's undo from what a restart reads, in `IncomingHomeMove.undo`'s order. */
      const undoFromFile = () => {
        const steps = new HandOverStepLog(journalFile).read();
        if (!steps) throw new Error("the step log could not be read");
        undoHandOver(steps, madeSinceOf(at.homeData, MOVE), (line) => {
          throw new Error(line);
        });
        removePlaced(at.homeData);
        restoreAside(at.homeData, MOVE);
        rmSync(journalFile, { force: true });
      };

      // Finished, then refused: the first mate did not start.
      placeRecord(at.homeData);
      const done = await handOver(at, undefined, save());
      expect(done.result.tasks).toEqual([{ id: "t1", copy: way.copy }]);
      const stops = stopPoints(done.journal.steps);
      undoFromFile();
      expect(listing(at.root)).toEqual(before);

      for (const { index: step, cut } of stops) {
        placeRecord(at.homeData);
        await cut((before) => handOver(at, before, save()));
        undoFromFile();
        expect([step, listing(at.root)]).toEqual([step, before]);
      }
      // Taken back each time, the hand-over still runs whole.
      placeRecord(at.homeData);
      expect((await handOver(at)).result.tasks).toEqual([{ id: "t1", copy: way.copy }]);
    },
    TIMEOUT_MS,
  );
});

/** A move's id, as the old home's orders name it. */
const ARRIVE = "6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c";

type World = Awaited<ReturnType<typeof world>>;

/** Copies `from` whole, each folder with its mode, which `cpSync` keeps on Linux but not on a Mac. */
function copyWhole(from: string, to: string) {
  cpSync(from, to, { recursive: true, verbatimSymlinks: true });
  for (const entry of readdirSync(from, { recursive: true, withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const folder = join(entry.parentPath, entry.name);
    chmodSync(join(to, relative(from, folder)), statSync(folder).mode & 0o777);
  }
}

/** A copy of the world's folders, put back whole over them by `restore`, so each case starts from the same files. */
function kept(at: World) {
  const copy = join(scratchDir("infinitary-work-takeover-kept-"), "root");
  copyWhole(at.root, copy);
  return {
    restore: () => {
      rmSync(at.root, { recursive: true, force: true });
      copyWhole(copy, at.root);
    },
  };
}

/**
 * Where a hand-over's steps are noted: the move's step log, as the arrive
 * notes them, or `arriving.json`, as an earlier version noted them, which a
 * move under way across an update still holds.
 */
const NOTED = ["step log", "arriving.json"] as const;

/**
 * The hand-over inside an arrive whose record was placed: every step noted
 * where `noted` says before it is taken.
 */
async function handOverArriving(
  at: World,
  arrivingDir: string,
  hooks: {
    beforeStep?: (index: number, step: HandOverStep) => void;
    /** Before each step or mark is noted; a throw stands in for the app ending there, before it is. */
    beforeSave?: () => void;
  } = {},
  noted: (typeof NOTED)[number] = "step log",
) {
  const arriving = (steps: readonly HandOverStep[]) =>
    writeJson(join(arrivingDir, ARRIVE, "arriving.json"), {
      aside: true,
      homeNumber: null,
      clones: [],
      addresses: ["192.168.1.30:47213"],
      handOver: { steps },
    });
  let save: HandOverSave = (steps) => {
    hooks.beforeSave?.();
    arriving(steps);
  };
  if (noted === "step log") {
    arriving([]);
    const log = new HandOverStepLog(join(arrivingDir, ARRIVE, HAND_OVER_STEPS_FILE));
    save = {
      append: (step) => {
        hooks.beforeSave?.();
        log.append(step);
      },
      undone: (step) => {
        hooks.beforeSave?.();
        log.undone(step);
      },
    };
  }
  const journal = new HandOverJournal([], save, madeSinceOf(at.homeData, ARRIVE), hooks.beforeStep);
  const handed = await handOverWork({
    workDir: at.workDir,
    homeData: at.homeData,
    deviceId: DEVICE,
    move: ARRIVE,
    journal,
    log: () => {},
    now: () => 1_000,
  });
  return { tasks: handed.tasks, steps: journal.steps.length };
}

/** The destination after a start, over the world's folders; `hooks` stand in for the app ending in its undo. */
function destinationOf(
  at: World,
  arrivingDir: string,
  hooks: { beforeUndo?: (step: HandOverStep) => void; resume?: () => void } = {},
) {
  return new IncomingHomeMove({
    homeData: at.homeData,
    arrivingDir,
    homeDir: at.root,
    claudeDir: null,
    appVersion: VERSION,
    addresses: () => [],
    reach: listensEverywhere(() => []),
    background: true,
    startHome: async () => false,
    handOver: {
      workDir: at.workDir,
      deviceId: () => DEVICE,
      stop: async () => {},
      resume: hooks.resume ?? (() => {}),
      finished: () => {},
      ...(hooks.beforeUndo ? { beforeUndo: hooks.beforeUndo } : {}),
    },
    log: () => {},
  });
}

/** The old home asking the arrive again, which undoes what is left of it. */
function askAgain(destination: IncomingHomeMove): Promise<unknown> {
  return destination.answer(HOME_ARRIVE_ORDER, [
    { move: ARRIVE, homeNumber: 2, manifestSha256: "0".repeat(64) },
  ]);
}

/** After an undo the app ended part way: the service's next start, then the old home's next ask. */
async function startAndAskAgain(at: World, arrivingDir: string): Promise<void> {
  expect(destinationOf(at, arrivingDir).holdsHandOver()).toBe(false);
  await expect(askAgain(destinationOf(at, arrivingDir))).rejects.toThrow(
    "The move was cut short here and is undone.",
  );
}

describe("a hand-over's undo run again", () => {
  it.each(WAYS.flatMap((way) => NOTED.map((noted) => ({ ...way, noted }))))(
    "leaves every file as it was, ended at any step of the undo or right after it, with a copy $copy and its steps in $noted",
    async (way) => {
      const at = await world(way.world);
      const before = listing(at.root);
      const arrivingDir = scratchDir("infinitary-work-takeover-arriving-");
      const moveDir = join(arrivingDir, ARRIVE);
      placeRecord(at.homeData, ARRIVE);
      const done = await handOverArriving(at, arrivingDir, {}, way.noted);
      expect(done.tasks).toEqual([{ id: "t1", copy: way.copy }]);
      const handedOver = kept(at);
      const noted = readdirSync(moveDir).map(
        (name) => [name, readFileSync(join(moveDir, name))] as const,
      );
      const ended = new Error("ended here");
      // Ended before each step it takes back, and once more right after the last, as it resumes the service.
      for (let end = 0; end <= done.steps; end++) {
        handedOver.restore();
        rmSync(moveDir, { recursive: true, force: true });
        mkdirSync(moveDir, { recursive: true });
        for (const [name, bytes] of noted) writeFileSync(join(moveDir, name), bytes);
        let taken = 0;
        const first = destinationOf(at, arrivingDir, {
          beforeUndo: () => {
            if (taken++ === end) throw ended;
          },
          resume: () => {
            throw ended;
          },
        });
        await expect(askAgain(first)).rejects.toBe(ended);
        await startAndAskAgain(at, arrivingDir);
        expect([end, listing(at.root)]).toEqual([end, before]);
      }
    },
    TIMEOUT_MS,
  );

  it(
    "leaves every file as it was when a copy's unpack anew fails and the app ends at any step of taking it back",
    async () => {
      // A copy with submodules is packed and unpacked anew, since a re-link cannot carry it.
      const at = await world({ submodules: true });
      const before = listing(at.root);
      const fresh = kept(at);
      const arrivingDir = scratchDir("infinitary-work-takeover-arriving-");
      const ended = new Error("ended here");
      let ends = 0;
      for (let end = 1; ; end++) {
        fresh.restore();
        rmSync(join(arrivingDir, ARRIVE), { recursive: true, force: true });
        placeRecord(at.homeData, ARRIVE);
        let phase: "before" | "copy made" | "undoing" | "after" = "before";
        let saves = 0;
        const tasks = await handOverArriving(at, arrivingDir, {
          // The unpack fails at the step after the copy's own path was noted as made anew.
          beforeStep: (_index, step) => {
            if (phase === "copy made") {
              phase = "undoing";
              throw new Error("the copy could not be unpacked here");
            }
            if (phase === "undoing") phase = "after";
            if (step.kind === "made" && step.path === at.copy) phase = "copy made";
          },
          beforeSave: () => {
            if (phase === "undoing" && ++saves === end) throw ended;
          },
        }).then(
          (done) => done.tasks,
          (caught: unknown) => {
            if (caught !== ended) throw caught;
            return null;
          },
        );
        await startAndAskAgain(at, arrivingDir);
        expect([end, listing(at.root)]).toEqual([end, before]);
        if (tasks) {
          // No step of the copy's own undo was left to end at: it kept its clone.
          expect(tasks).toEqual([{ id: "t1", copy: "clone" }]);
          break;
        }
        ends += 1;
      }
      // The copy's undo took back its move aside and its path made anew, each a step to end at.
      expect(ends).toBeGreaterThanOrEqual(2);
    },
    TIMEOUT_MS,
  );
});

type Row = {
  id: string;
  providerId: string;
  kind: string;
  label: string;
  enabled: boolean;
  createdAt: number;
  login?: string;
};

const PROVIDERS = [CLAUDE, CODEX, "google-gemini-cli"];
const LOGINS = ["builder@example.com", "kun@example.com", "team@example.com", undefined];
const HOSTS = ["github.com", "gitlab.com", "bitbucket.org", "git.example.com"];

/** One store's accounts, each provider and login at most once, as a vault's sign-ins leave it. */
function accounts(next: () => number, prefix: string, count: number): Row[] {
  const rows: Row[] = [];
  for (let n = 0; n < count; n++) {
    const providerId = pick(next, PROVIDERS);
    const login = pick(next, LOGINS);
    if (login && rows.some((row) => row.providerId === providerId && row.login === login)) continue;
    rows.push({
      id: `${prefix}-${n}`,
      providerId,
      kind: "oauth",
      label: login ?? "Account",
      enabled: true,
      createdAt: n,
      ...(login ? { login } : {}),
    });
  }
  return rows;
}

function lay(dir: string, rows: Row[], pins: Record<string, string>): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, REGISTRY_FILE), JSON.stringify({ version: 1, accounts: rows, pins }));
  for (const row of rows) {
    mkdirSync(join(dir, row.providerId, row.id), { recursive: true });
    writeFileSync(join(dir, row.providerId, row.id, "marker"), `${dir} ${row.id}`);
  }
}

/** Every account folder under `dir`, as `provider/id: marker`. */
function folders(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name !== REGISTRY_FILE)
    .flatMap((provider) =>
      readdirSync(join(dir, provider)).map(
        (id) => `${provider}/${id}: ${readFileSync(join(dir, provider, id, "marker"), "utf8")}`,
      ),
    )
    .sort();
}

describe("sign-ins handed over", () => {
  it(
    "are never lost or doubled, whatever both stores held",
    () => {
      const next = random(SEED);
      for (let n = 0; n < CASES; n++) {
        const root = scratchDir("infinitary-sign-ins-handed-");
        const work = join(root, "work", "accounts");
        const own = join(root, "accounts");
        const ownRows = accounts(next, "own", Math.floor(next() * 4));
        const theirRows = accounts(next, "svc", Math.floor(next() * 5));
        // Now and then the service holds a row the first mate's store holds too, by its id.
        if (ownRows.length && next() < 0.2) {
          const copied = pick(next, ownRows);
          if (
            !theirRows.some(
              (row) => row.providerId === copied.providerId && row.login === copied.login,
            )
          )
            theirRows.push({ ...copied });
        }
        const pinsOf = (rows: Row[]) =>
          Object.fromEntries(
            rows.filter(() => next() < 0.4).map((row) => [row.providerId, row.id]),
          );
        const ownPins = pinsOf(ownRows);
        const theirPins = pinsOf(theirRows);
        lay(work, theirRows, theirPins);
        if (ownRows.length || next() < 0.5) lay(own, ownRows, ownPins);
        const foldersBefore = [...folders(work), ...folders(own)].sort();
        const hostsOwn = HOSTS.filter(() => next() < 0.4);
        const hostsTheirs = HOSTS.filter(() => next() < 0.5);
        for (const [dir, hosts] of [
          [join(root, "forges"), hostsOwn],
          [join(root, "work", "forges"), hostsTheirs],
        ] as const)
          for (const host of hosts) {
            mkdirSync(join(dir, host), { recursive: true });
            writeFileSync(join(dir, host, "sign-in.json"), dir);
          }

        const journal = new HandOverJournal([], () => {}, join(root, "made-since"));
        const ids = handOverAccounts(work, own, journal);
        handOverForges(join(root, "work", "forges"), join(root, "forges"), journal);
        const merged = existsSync(join(own, REGISTRY_FILE))
          ? (JSON.parse(readFileSync(join(own, REGISTRY_FILE), "utf8")) as {
              accounts: Row[];
              pins: Record<string, string>;
            })
          : { accounts: [], pins: {} };
        const where = `case ${n}`;

        const logins = merged.accounts.flatMap((row) =>
          row.login ? [`${row.providerId} ${row.login}`] : [],
        );
        expect([where, logins.length]).toEqual([where, new Set(logins).size]);
        for (const row of [...ownRows, ...theirRows].filter((each) => each.login))
          expect([where, logins]).toEqual([
            where,
            expect.arrayContaining([`${row.providerId} ${row.login}`]),
          ]);
        for (const row of ownRows)
          expect([where, merged.accounts.find((each) => each.id === row.id)]).toEqual([where, row]);
        for (const row of theirRows) {
          const kept = merged.accounts.find((each) => each.id === ids[row.id]);
          expect([where, row.id, kept?.providerId]).toEqual([where, row.id, row.providerId]);
          if (row.login) expect([where, kept?.login]).toEqual([where, row.login]);
        }
        expect([where, new Set(merged.accounts.map((row) => row.id)).size]).toEqual([
          where,
          merged.accounts.length,
        ]);
        for (const row of merged.accounts)
          expect([where, existsSync(join(own, row.providerId, row.id, "marker"))]).toEqual([
            where,
            true,
          ]);
        expect([where, [...folders(work), ...folders(own)].sort()]).toEqual([where, foldersBefore]);
        for (const [provider, id] of Object.entries(ownPins))
          expect([where, merged.pins[provider]]).toEqual([where, id]);
        for (const [provider, id] of Object.entries(theirPins))
          if (!(provider in ownPins))
            expect([where, merged.pins[provider]]).toEqual([where, ids[id]]);

        const hosts = existsSync(join(root, "forges"))
          ? readdirSync(join(root, "forges")).sort()
          : [];
        expect([where, hosts]).toEqual([where, [...new Set([...hostsOwn, ...hostsTheirs])].sort()]);
        for (const host of hostsOwn)
          expect([where, readFileSync(join(root, "forges", host, "sign-in.json"), "utf8")]).toEqual(
            [where, join(root, "forges")],
          );
        const left = existsSync(join(root, "work", "forges"))
          ? readdirSync(join(root, "work", "forges")).sort()
          : [];
        expect([where, left]).toEqual([
          where,
          hostsTheirs.filter((host) => hostsOwn.includes(host)).sort(),
        ]);
        rmSync(root, { recursive: true, force: true });
      }
    },
    SIGN_INS_TIMEOUT_MS,
  );
});
