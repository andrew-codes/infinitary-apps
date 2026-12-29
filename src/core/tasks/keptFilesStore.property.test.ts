import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { PROTOCOL_VERSION } from "@shared/ipc";
import { KEPT_FILES_LENGTHS, KEPT_FILES_MS, type KeptFilesLength } from "@shared/keptFiles";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { PlacedTasks } from "../helper/placedTasks";
import { OutsideReads } from "../integrations/outsideReads";
import { appPathsFor } from "../paths";
import { openInMemoryDatabase } from "../storage/db";
import { WorkspaceService } from "../workspace/workspaceService";
import { ClosedTaskFiles } from "./closedTaskFiles";
import { HANDOVER_IN_DIR_NAME } from "./handoverFiles";
import { tempRemovalOf } from "./homeTaskFiles";
import { KEPT_FILES_THERE, KeptFilesElsewhere } from "./keptFilesElsewhere";
import { KeptWorkingFiles } from "./keptWorkingFiles";
import { seedTask } from "./seedTask";
import { TaskService } from "./taskService";
import { TaskTempFiles, TEMP_DIR_NAME } from "./taskTemp";

/**
 * The keep rules of INF-8658's approved plan, part 2 (docs/task-retention.md,
 * "Keeping working files longer"), for a task on a computer that runs work
 * and lists `kept-files-there`, checked over seeded random histories of
 * closes, passing time, changed choices and Remove. Each step runs the
 * home's real passes, whose orders reach the computer's real `PlacedTasks`
 * and `KeptFilesStore` over scratch folders on both sides:
 *
 * 1. A closed task's working file there is never deleted before its close
 *    plus the length the person had chosen at some pass since (a week at
 *    least for evidence; for the temporary folder, whenever the length at
 *    its close was longer than a week), unless the person pressed Remove.
 * 2. A file the outside-data ledger names, and a long tool answer, goes at
 *    the close whatever the setting: after that close's pass it is in
 *    neither the task's folder there nor that computer's kept files.
 * 3. The task folder's own parts there never move, and the files the app
 *    derives there are never kept.
 * 4. After a pass, the computer keeps no task's files whose close plus the
 *    chosen length has passed, and none it kept before the last Remove.
 */

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const SEED = 8667;
const CASES = 40;
const STEPS = 16;
const COMPUTER = "mini";
/** The task folder's own parts there, named as docs/helper.md names them rather than read from the code under test. */
const OWN_PARTS = ["state.json", "orders.jsonl", "outbox.jsonl", "sessions"];
/** What the app derives there, named as the plan names it. */
const DERIVED = ["completions.sqlite", "browser.json", "stops.json", "jobs.json", "command-output"];

function random(seed: number) {
  let state = seed;
  return (n: number) => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    // The high bits: the low bits of this generator repeat with a short period.
    return (state >>> 16) % n;
  };
}

/** Every file under a folder, by its path inside it. */
function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(path).map((inner) => join(entry.name, inner)));
    else out.push(entry.name);
  }
  return out;
}

type Planted = {
  id: string;
  key: string;
  closedAt: number;
  evidence: string;
  temp: string | null;
  mayGo: boolean;
  tempMayGo: boolean;
  closeGoes: string[];
};

async function runCase(seed: number) {
  const pick = random(seed);
  const paths = appPathsFor(scratchDir("infinitary-kept-there-home-"));
  const dataDir = scratchDir("infinitary-kept-there-computer-");
  const there = new PlacedTasks(dataDir);
  let now = 1000 * DAY;
  let length = KEPT_FILES_LENGTHS[pick(KEPT_FILES_LENGTHS.length)] as KeptFilesLength;
  let removedAt: number | undefined;
  const tasks = new TaskService({ db: openInMemoryDatabase(), now: () => now, strict: true });
  const workspace = new WorkspaceService(paths, {
    pool: false,
    deleteTree: (dir) => rm(dir, { recursive: true, force: true }),
  });
  const reads = new OutsideReads(paths.integrationsDir);
  const deleteInBackground = (dir: string) => workspace.deleteInBackground(dir);
  const removals = {
    last: () => removedAt,
    record: (at: number) => {
      removedAt = at;
    },
  };
  const kept = new KeptWorkingFiles({
    paths,
    tasks,
    length: () => length,
    outside: reads,
    removals,
    deleteInBackground,
    now: () => now,
  });
  const elsewhere = new KeptFilesElsewhere({
    work: {
      inReach: () => true,
      version: () => ({ contract: PROTOCOL_VERSION, takesWork: true, changes: [KEPT_FILES_THERE] }),
      ask: async (_deviceId, _channel, args) => there.kept.pass(args),
    },
    computers: () => [COMPUTER],
    length: () => length,
    removals,
    saved: { read: () => ({}), write: () => {} },
    tasks,
    now: () => now,
  });
  const keepsThere = (deviceId: string) => elsewhere.keepsThere(deviceId);
  const leftovers = new ClosedTaskFiles({
    paths,
    tasks,
    deleteInBackground,
    now: () => now,
    keep: kept,
    placed: {
      inReach: () => true,
      keepsThere,
      remove: (record, keep) => there.removeLeftovers(record.id, keep),
    },
  });
  const temps = new TaskTempFiles({
    paths,
    tasks,
    deleteInBackground,
    now: () => now,
    keep: kept,
    keepsThere,
    removePlaced: async (record, keep) =>
      tempRemovalOf(await there.removeOwnedTemp(record.id, keep)),
  });
  const planted: Planted[] = [];
  let keptMost = 0;
  let removes = 0;

  const close = () => {
    const id = `t-${planted.length}`;
    seedTask(tasks, { id, title: id, status: "idle", deviceId: COMPUTER });
    const folder = there.ensure(id).root;
    writeFileSync(
      join(folder, "state.json"),
      `${JSON.stringify({ turn: 1, seq: 0, kept: 0, closed: true })}\n`,
    );
    writeFileSync(join(folder, "orders.jsonl"), "orders.jsonl");
    writeFileSync(join(folder, "outbox.jsonl"), "outbox.jsonl");
    writeFileSync(join(folder, "sessions", "app.txt"), "sessions");
    for (const part of DERIVED) if (pick(2) === 0) writeFileSync(join(folder, part), part);
    writeFileSync(join(folder, "evidence", `after-${id}.png`), "x".repeat(1 + pick(4000)));
    if (pick(2) === 0) writeFileSync(join(folder, "scratch.log"), "s");
    const closeGoes: string[] = [];
    let tempFile: string | null = null;
    const temp = join(folder, TEMP_DIR_NAME);
    if (pick(3) > 0) {
      tempFile = `download-${id}.zip`;
      writeFileSync(join(temp, tempFile), "d".repeat(pick(2000)));
      mkdirSync(join(temp, HANDOVER_IN_DIR_NAME), { recursive: true });
      writeFileSync(join(temp, HANDOVER_IN_DIR_NAME, `mine-${id}.txt`), "own");
      for (let n = pick(3); n > 0; n -= 1) {
        const name = `outside-${id}-${n}.csv`;
        writeFileSync(join(temp, HANDOVER_IN_DIR_NAME, name), "from outside");
        reads.saved(id, name, "Google Sheets", now);
        closeGoes.push(name);
      }
      if (pick(2) === 0) {
        mkdirSync(join(temp, "answers"), { recursive: true });
        writeFileSync(join(temp, "answers", `answer-${id}.txt`), "a long tool answer");
        closeGoes.push(`answer-${id}.txt`);
      }
    }
    tasks.close(id, { status: "dropped", reason: "cancelled", actor: "captain" });
    const record = tasks.get(id) as { key: string; closedAt: number };
    planted.push({
      id,
      key: record.key,
      closedAt: record.closedAt,
      evidence: `after-${id}.png`,
      temp: tempFile,
      mayGo: false,
      tempMayGo: length === "week",
      closeGoes,
    });
  };

  const passes = async () => {
    const allowed = Math.max(KEPT_FILES_MS.week, KEPT_FILES_MS[length]);
    for (const task of planted) if (task.closedAt + allowed <= now) task.mayGo = true;
    await temps.sweep();
    await leftovers.sweep();
    await kept.sweep();
    await elsewhere.sweep();
    await workspace.deletionsSettled();
  };

  const keptDir = join(dataDir, "kept-files");
  const keptNow = () => walk(keptDir).filter((file) => file.includes("/"));
  const check = (removedNow: boolean) => {
    const keptFiles = keptNow();
    keptMost = Math.max(keptMost, keptFiles.length);
    if (removedNow) expect(keptFiles, `kept files outlived a Remove (seed ${seed})`).toEqual([]);
    for (const task of planted) {
      const inFolder = walk(there.folders(task.id).root);
      const present = (name: string) =>
        [...inFolder, ...keptFiles].some((file) => file.split("/").pop() === name);
      // Rule 1.
      if (!present(task.evidence))
        expect(task.mayGo, `${task.id} evidence went early (seed ${seed})`).toBe(true);
      if (task.temp && !present(task.temp))
        expect(
          task.mayGo || task.tempMayGo,
          `${task.id} temporary folder went early (seed ${seed})`,
        ).toBe(true);
      // Rule 2.
      for (const name of task.closeGoes)
        expect(present(name), `${task.id} still holds ${name} (seed ${seed})`).toBe(false);
      // Rule 3: the folder's own parts stay where they are, as they were.
      const root = there.folders(task.id).root;
      expect(readFileSync(join(root, "orders.jsonl"), "utf8")).toBe("orders.jsonl");
      expect(readFileSync(join(root, "sessions", "app.txt"), "utf8")).toBe("sessions");
      // Rule 4: what the chosen time no longer keeps is gone after this pass.
      const keepsIt = task.closedAt + KEPT_FILES_MS[length] > now;
      if (!keepsIt)
        expect(
          keptFiles.some((file) => file.startsWith(`${task.key}/`)),
          `${task.id} kept past its time (seed ${seed})`,
        ).toBe(false);
    }
    for (const file of keptFiles) {
      const top = file.split("/")[1] ?? "";
      // Rule 3: nothing the folder keeps for itself or the app derives is ever moved apart.
      expect(OWN_PARTS.includes(top) || DERIVED.includes(top), `${file} (seed ${seed})`).toBe(
        false,
      );
    }
  };

  for (let step = 0; step < STEPS; step += 1) {
    const move = pick(12);
    let removedNow = false;
    if (move < 4) close();
    else if (move < 6)
      length = KEPT_FILES_LENGTHS[pick(KEPT_FILES_LENGTHS.length)] as KeptFilesLength;
    else if (move < 7) {
      // Remove: every kept file goes, on this computer and that one.
      await kept.removeAll();
      for (const task of planted) {
        task.mayGo = true;
        task.tempMayGo = true;
      }
      removedNow = true;
      removes += 1;
      now += HOUR;
    } else now += [HOUR, DAY, 6 * DAY, 7 * DAY, 25 * DAY, 60 * DAY, 300 * DAY][pick(7)] as number;
    await passes();
    check(removedNow);
  }
  return {
    closes: planted.length,
    kept: keptMost,
    gone: planted.filter((task) => task.mayGo).length,
    removes,
  };
}

describe("the keep rules on a computer that runs work, over random histories", () => {
  it(`hold for ${CASES} seeded histories of closes, time, changed choices and Remove`, async () => {
    const total = { closes: 0, kept: 0, gone: 0, removes: 0 };
    for (let index = 0; index < CASES; index += 1) {
      const result = await runCase(SEED + index);
      total.closes += result.closes;
      total.kept += result.kept;
      total.gone += result.gone;
      total.removes += result.removes;
    }
    console.info(JSON.stringify({ intent: "INF-8667 keep rules there", cases: CASES, ...total }));
    // The histories reach every rule: files were kept apart there, went, and were removed.
    expect(total.kept).toBeGreaterThan(0);
    expect(total.gone).toBeGreaterThan(0);
    expect(total.removes).toBeGreaterThan(0);
  }, 120_000);
});
