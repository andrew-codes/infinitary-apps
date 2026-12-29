import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parsePairingLink } from "@shared/devices";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fakeHost, quotaFixture, waitFor } from "../../tests/helpers/bootedCore";
import { shown } from "../../tests/helpers/pairingFixtures";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { createKeyIdentity } from "./devices/identity";
import { DevicePairing } from "./devices/pairing";
import { type Core, startCore } from "./index";
import { appPathsFor } from "./paths";
import { catalogRefreshesSettled } from "./pi/modelRuntime";
import { beginRunNote } from "./runNote";
import { openDatabase } from "./storage/db";
import { FIRSTMATE_RECIPIENT, InboxStore } from "./storage/inboxStore";
import { keptJobsAt } from "./tasks/keptJobs";
import { seedTask } from "./tasks/seedTask";
import { TaskService } from "./tasks/taskService";

// This file is not about the utility-QoS clamp, so what the product spawns runs
// at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("./utilityQos", async (importOriginal) =>
  (await import("../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * What a start does with what the last run left, held through the whole
 * booted core. Each owner's own tests hold its rule; these hold that a start
 * asks it, with the facts of this home.
 */
describe("a start after a run that ended without its quit", () => {
  const HOUR = 60 * 60_000;
  /** The tasks this start ends a hold of, so their crewmates open on their own. */
  const holding = ["update-task", "timed-task"];
  let userDataDir: string;
  let quotaDir: string;
  let core: Core;
  let rows: Record<"away" | "here" | "firstmate" | "welcome", number>;
  let trashed: string;
  let unexplained: string;
  let strayInPool: string;

  /** The computer that runs work this home knows, which is out of reach. */
  const pairBuildBox = (): string => {
    const pairing = new DevicePairing({
      dir: join(userDataDir, "devices"),
      onProblem: () => {},
      interfaces: () => ({}),
      ownUid: 501,
    });
    const joined = pairing.claim(
      {
        code: parsePairingLink(pairing.invite({ kind: "work" }).link).code,
        kind: "work",
        name: "Build box",
        user: { name: "builder", uid: 502 },
      },
      shown(createKeyIdentity("Build box")),
    );
    pairing.dispose();
    if (!joined.ok) throw new Error(joined.reason);
    return joined.grant.deviceId;
  };

  beforeAll(async () => {
    process.env.PI_OFFLINE = "1";
    userDataDir = scratchDir("infinitary-core-last-run-");
    quotaDir = quotaFixture("infinitary-core-last-run-quota-");
    const paths = appPathsFor(userDataDir);
    const buildBox = pairBuildBox();
    const db = openDatabase(userDataDir);
    const tasks = new TaskService({ db });
    // A start that recorded no conversation goes back in line on open, its
    // gate cleared, so each of these holds one.
    const started = (id: string) => {
      const worktreeDir = join(paths.worktreesDir, id);
      const sessions = join(paths.crewmatesDir, id, "sessions");
      for (const dir of [worktreeDir, sessions]) mkdirSync(dir, { recursive: true });
      const sessionFile = join(sessions, `${id}.jsonl`);
      writeFileSync(sessionFile, "");
      return { id, worktreeDir, sessionFile, branch: `inf/${id}`, status: "idle" } as const;
    };
    seedTask(tasks, { ...started("away-task"), title: "Run the checks", deviceId: buildBox });
    seedTask(tasks, { ...started("here-task"), title: "Tidy the docs" });
    // Their crewmates held them once started, as a start clears a hold.
    seedTask(tasks, { ...started("update-task"), title: "Use the new card" });
    tasks.placement.setGate("update-task", {
      kind: "at-time",
      until: Date.now() + 24 * HOUR,
      reason: "the app build that draws the new card",
      // The fake host runs version 9.9.9.
      update: { device: null, from: "9.9.8" },
    });
    seedTask(tasks, { ...started("timed-task"), title: "Read the night's results" });
    tasks.placement.setGate("timed-task", {
      kind: "at-time",
      until: Date.now() - HOUR,
      reason: "the night's results",
    });
    seedTask(tasks, { id: "backup-task", title: "Back up the notes folder", status: "idle" });
    tasks.close("backup-task", { status: "done", reason: "merged", actor: "host" });
    // It moved off the build box while open, which left its job running there;
    // the quit came between its merge and the decision on that job.
    keptJobsAt(paths.crewmatesDir).record(
      [
        {
          id: "s1",
          label: "the nightly backup",
          check: "launchctl print gui/502/com.example.nightly-backup",
          remove: "launchctl bootout gui/502/com.example.nightly-backup",
          folder: "/Users/builder/Library/Application Support/infinitary/work/kept/backup-task-s1",
          account: "builder",
        },
      ],
      { computer: buildBox, task: "backup-task", key: "T-5", untilClose: true },
    );
    const inbox = new InboxStore(db);
    rows = {
      away: inbox.enqueue("away-task", "Run them on the new branch too."),
      here: inbox.enqueue("here-task", "Keep the old headings."),
      firstmate: inbox.enqueue(FIRSTMATE_RECIPIENT, "The nightly checks passed."),
      welcome: inbox.enqueue(FIRSTMATE_RECIPIENT, { facts: { kind: "welcome" } }),
    };
    inbox.markDelivered([rows.away, rows.here, rows.firstmate]);
    db.close();
    beginRunNote(userDataDir);

    trashed = join(paths.worktreeTrashDir, "old-task-1a2b3c4d");
    unexplained = join(paths.worktreesDir, "purged-task");
    strayInPool = join(paths.worktreePoolDir, "0123456789abcdef", "not-a-slot");
    for (const dir of [trashed, unexplained, strayInPool]) mkdirSync(dir, { recursive: true });
    writeFileSync(join(trashed, "half-deleted.txt"), "left by a quit\n");

    core = await startCore(fakeHost(userDataDir).host);
  }, 120_000);

  afterAll(async () => {
    // A stop does not wait for a conversation still opening, which would make its folders again
    // after they are removed here. A task whose hold ended keeps no gate until its crewmate's
    // first turn is refused, as nothing is signed in, and that waits on the captain.
    if (core) await waitFor(() => holding.every((id) => core.services.tasks.get(id)?.gate), 10_000);
    await core?.dispose();
    await core?.services.workspace.poolSettled();
    await core?.services.workspace.deletionsSettled();
    await catalogRefreshesSettled();
    delete process.env.INFINITARY_QUOTA_FIXTURE_DIR;
    rmSync(userDataDir, { recursive: true, force: true });
    rmSync(quotaDir, { recursive: true, force: true });
  }, 30_000);

  const saved = (id: number) => {
    const db = openDatabase(userDataDir);
    try {
      return new InboxStore(db).get(id);
    } finally {
      db.close();
    }
  };

  // docs/inbox.md, "A turn the app stops under twice": an end without a quit
  // counts against the lane whose turn it cut, and docs/helper.md: a turn on
  // a computer that runs work went on without this app.
  it("gives a cut turn's message back, and leaves one served on another computer in flight there", () => {
    expect(saved(rows.here)).toMatchObject({ cuts: 1, crashes: 1 });
    expect(saved(rows.firstmate)).toMatchObject({ cuts: 1 });
    expect(saved(rows.away)).toMatchObject({ cuts: 0, crashes: 0, attempts: 1 });
    expect(saved(rows.away)?.deliveredAt).not.toBeNull();
  });

  it("drops the welcome an earlier version asked the first mate for, and keeps its other mail", () => {
    expect(saved(rows.welcome)).toBeUndefined();
    expect(saved(rows.firstmate)).toBeDefined();
  });

  // INF-5578 finding 4: a hold that waited for this app's update ends once it is installed.
  it("ends a hold this version's install answers, and one whose time passed while the app was closed", async () => {
    const held = () =>
      holding.filter((id) => core.services.tasks.get(id)?.gate?.kind === "at-time");
    await vi.waitFor(() => expect(held()).toEqual([]), 10_000);
  }, 20_000);

  // docs/leftover-programs.md, "A job the captain asked to keep": a merged close keeps it.
  it("decides a kept job the last run's merged task left undecided on another computer", async () => {
    await waitFor(() => core.services.leftovers.keptJobs.untilClose("backup-task").length === 0);
    expect(core.services.leftovers.keptJobs.list()).toMatchObject([
      { task: "backup-task", label: "the nightly backup" },
    ]);
  });

  it("clears the working copies no task explains, the half-deleted ones and a stray one in the pool", async () => {
    const left = () => [trashed, unexplained, strayInPool].filter((dir) => existsSync(dir));
    await vi.waitFor(() => expect(left()).toEqual([]), 10_000);
  }, 20_000);
});
