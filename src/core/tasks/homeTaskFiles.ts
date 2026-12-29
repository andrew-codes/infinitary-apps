import { dirname, join } from "node:path";
import { type DeviceView, deviceRunsWork } from "@shared/devices";
import * as m from "@shared/i18n/messages.generated";
import { failureLine } from "@shared/i18n/saidError";
import {
  KEPT_FILES_LENGTHS,
  type KeptFilesComputers,
  type KeptFilesLength,
  type KeptFilesSaved,
  type KeptFilesView,
} from "@shared/keptFiles";
import type { WorkOrderResponse } from "@shared/work";
import type { OutsideReads } from "../integrations/outsideReads";
import type { Ticker } from "../orchestrator/ticker";
import type { AppPaths } from "../paths";
import type { PlacedSessions } from "../placed/placedSessions";
import type { WorkDevices } from "../placed/workDevices";
import type { SettingsStore } from "../storage/settingsStore";
import type { WorkspaceService } from "../workspace/workspaceService";
import { ClosedTaskFiles, type ClosedTaskFilesOptions } from "./closedTaskFiles";
import { KeptFilesElsewhere, type KeptFilesRefusal } from "./keptFilesElsewhere";
import { keptGoes } from "./keptFilesStore";
import { KeptWorkingFiles, type KeptWorkingFilesOptions } from "./keptWorkingFiles";
import type { LeftoverPrograms } from "./leftoverPrograms";
import { RESTING_PASS_MS, type RestingTask, RestingTaskFiles } from "./restingTaskFiles";
import type { TaskService } from "./taskService";
import {
  TaskTempFiles,
  type TaskTempFilesOptions,
  TEMP_DIR_NAME,
  type TempRemoval,
} from "./taskTemp";

/** Settings → General's Keep a closed task's working files, over its passes. */
export type KeptFilesControl = {
  view(): KeptFilesView;
  /**
   * Saves the length, then runs every pass, so a shorter time deletes what it
   * ends at once; the answer says what refused once the rest is gone.
   */
  setLength(length: KeptFilesLength): Promise<KeptFilesSaved>;
  /**
   * Deletes every kept file for good, here and on each computer in reach that
   * runs work now, and on the others at their next pass (Remove, and a purge);
   * throws what refused once the rest is gone.
   */
  removeAll(): Promise<KeptFilesView>;
  /** The Kept working files folder on this computer. */
  folder(): string;
  /** What each computer keeps, this one first, then each computer that runs work keeping any. */
  computers(): KeptFilesComputers;
};

/** A computer's answer to `inf:session:clean-temp`, as the temporary folder pass reads it. */
export function tempRemovalOf(result: WorkOrderResponse<"inf:session:clean-temp">): TempRemoval {
  if (result.status === "removed")
    return { status: result.kept ? "kept" : "removed", bytes: result.bytes };
  if (result.status === "pending")
    return { status: "pending", bytes: 0, reason: result.reason ?? "safe removal is uncertain" };
  return { status: "absent", bytes: 0 };
}

/**
 * The home's open tasks for `RestingTaskFiles`. A working copy counts only
 * when the app made it on this computer: a project's own folder never does,
 * and one elsewhere is that computer's to free (../helper/conversations.ts).
 */
export function homeRestingTasks(
  tasks: Pick<TaskService, "listLive">,
  paths: Pick<AppPaths, "worktreesDir" | "crewmatesDir">,
): RestingTask[] {
  return tasks.listLive().map(({ id, worktreeDir }) => ({
    id,
    work: worktreeDir && dirname(worktreeDir) === paths.worktreesDir ? worktreeDir : null,
    temp: join(paths.crewmatesDir, id, TEMP_DIR_NAME),
  }));
}

/** When a task last worked, by its saved conversations: each turn's end writes its own. */
export function homeLastWorked(tasks: Pick<TaskService, "archive">, id: string): number | null {
  const ended = tasks.archive.sessions(id).flatMap(({ last_at }) => last_at ?? []);
  return ended.length > 0 ? Math.max(...ended) : null;
}

/**
 * Home wiring for what a closed task leaves on disk (docs/task-retention.md);
 * each owner keeps its own passes. `pairing` is the home's list of devices,
 * for the computers that run work and their names, which `work` reaches; `homeName` names this one;
 * `supervisor` and `jobs` say which tasks work now.
 */
export function startHomeTaskFiles(
  {
    pairing: devices,
    work: workDevices,
  }: {
    pairing: { list(): readonly Pick<DeviceView, "id" | "kind" | "name">[]; readable(): boolean };
    work: Pick<WorkDevices, "onWorkDevice" | "inReach" | "ask" | "version">;
  },
  homeName: () => string,
  supervisor: { sessions: { conversationBusy(taskId: string): boolean } },
  jobs: { hasRunningJobs(taskId: string): boolean },
  {
    paths,
    tasks,
    placed,
    workspace,
    leftoverPrograms,
    ticker,
    settings,
    outsideReads,
    holds,
  }: {
    paths: ClosedTaskFilesOptions["paths"] &
      KeptWorkingFilesOptions["paths"] &
      Pick<AppPaths, "worktreesDir">;
    tasks: ClosedTaskFilesOptions["tasks"] &
      TaskTempFilesOptions["tasks"] &
      Pick<TaskService, "listLive" | "archive">;
    placed: Pick<PlacedSessions, "removeClosedTaskFiles" | "removeClosedTaskTemp">;
    workspace: Pick<WorkspaceService, "deleteInBackground" | "cleanCheckout">;
    leftoverPrograms: Pick<LeftoverPrograms, "settled">;
    ticker: Pick<Ticker, "now" | "register">;
    settings: Pick<
      SettingsStore,
      | "getKeptFilesLength"
      | "setKeptFilesLength"
      | "getKeptFilesRemovedAt"
      | "setKeptFilesRemovedAt"
      | "getKeptFilesThere"
      | "setKeptFilesThere"
    >;
    outsideReads: Pick<OutsideReads, "filesOf" | "removed">;
    holds?: ClosedTaskFilesOptions["holds"];
  },
): KeptFilesControl {
  const removals = {
    last: () => settings.getKeptFilesRemovedAt(),
    record: (at: number) => settings.setKeptFilesRemovedAt(at),
  };
  // Kept working files: while the person keeps them longer than a week the
  // two passes below move them apart instead of deleting them, and this
  // pass deletes them once the chosen time after each close ends.
  const kept = new KeptWorkingFiles({
    paths,
    tasks,
    length: () => settings.getKeptFilesLength(),
    outside: outsideReads,
    removals,
    deleteInBackground: (dir) => workspace.deleteInBackground(dir),
    now: ticker.now,
  });
  void kept.sweep();
  ticker.register("kept-working-files", 60 * 60 * 1000, () => kept.sweep());
  // The same files kept on each computer that runs work end on this
  // computer's clock too: pass now, at each renewed contact and hourly.
  const elsewhere = new KeptFilesElsewhere({
    work: workDevices,
    computers: () =>
      devices.readable()
        ? devices
            .list()
            .filter((device) => deviceRunsWork(device.kind))
            .map((device) => device.id)
        : null,
    length: () => settings.getKeptFilesLength(),
    removals,
    saved: {
      read: () => settings.getKeptFilesThere(),
      write: (held) => settings.setKeptFilesThere(held),
    },
    tasks,
    now: ticker.now,
  });
  void elsewhere.sweep();
  workDevices.onWorkDevice((contact) => {
    if (contact.contact === "in-reach") void elsewhere.sweep();
  });
  ticker.register("kept-working-files-elsewhere", 60 * 60 * 1000, () => elsewhere.sweep());
  const keepsThere = (deviceId: string) => elsewhere.keepsThere(deviceId);
  // A closed task's leftover files go a week after its close, unless a live
  // task builds on it, was filed from it or waits on it
  // (docs/task-retention.md): pass now, at each close or renewed contact,
  // and hourly so a running app crosses the week without another close.
  const closedTaskFiles = new ClosedTaskFiles({
    paths,
    tasks,
    holds,
    placed: {
      inReach: (deviceId) => workDevices.inReach(deviceId),
      keepsThere,
      remove: async (record, keep) => {
        const result = await placed.removeClosedTaskFiles(record, keep);
        // The row counts what that computer keeps from its answer to the next pass.
        if (keep && result.keptFiles?.length) void elsewhere.sweep();
        return result;
      },
    },
    deleteInBackground: (dir) => workspace.deleteInBackground(dir),
    now: ticker.now,
    keep: kept,
  });
  closedTaskFiles.watch();
  void closedTaskFiles.sweep();
  workDevices.onWorkDevice((contact) => {
    if (contact.contact === "in-reach") void closedTaskFiles.sweep();
  });
  ticker.register("closed-task-files", 60 * 60 * 1000, () => closedTaskFiles.sweep());
  // A provisioned temporary folder goes at the close, not after a week, and
  // a removal that could not finish is tried again on the same clocks.
  const taskTempFiles = new TaskTempFiles({
    paths,
    tasks,
    keepsThere,
    removePlaced: async (record, keep) => {
      const result = tempRemovalOf(await placed.removeClosedTaskTemp(record, keep));
      if (result.status === "kept") void elsewhere.sweep();
      return result;
    },
    leftoversSettled: (taskId) => leftoverPrograms.settled(taskId),
    deleteInBackground: (dir) => workspace.deleteInBackground(dir),
    now: ticker.now,
    keep: kept,
  });
  taskTempFiles.watch();
  void taskTempFiles.sweep();
  workDevices.onWorkDevice((contact) => {
    if (contact.contact === "in-reach") void taskTempFiles.sweep();
  });
  ticker.register("task-temp-files", 60 * 60 * 1000, () => taskTempFiles.sweep());
  const restingTaskFiles = new RestingTaskFiles({
    tasks: () => homeRestingTasks(tasks, paths),
    lastWorked: (id) => homeLastWorked(tasks, id),
    working: (id) => supervisor.sessions.conversationBusy(id) || jobs.hasRunningJobs(id),
    cleanCheckout: (work) => workspace.cleanCheckout(work),
    trashDir: paths.worktreeTrashDir,
    deleteInBackground: (dir) => workspace.deleteInBackground(dir),
    now: ticker.now,
  });
  void restingTaskFiles.settle();
  ticker.register("resting-task-files", RESTING_PASS_MS, () => restingTaskFiles.sweep());
  // The row's counts of what each length would delete include the files
  // kept on other computers, so a shorter choice says all that goes.
  const view = (): KeptFilesView => {
    const here = kept.view();
    const there = [...elsewhere.heldBy().values()].flat();
    const goes = keptGoes(there, ticker.now());
    for (const length of KEPT_FILES_LENGTHS) goes[length] += here.goes[length];
    return { ...here, goes };
  };
  // The first refusal in the person's words, naming its computer; this one's leads.
  const refusedWords = (
    here: readonly unknown[],
    there: readonly KeptFilesRefusal[],
  ): string | undefined => {
    const names = new Map(devices.list().map((device) => [device.id, device.name]));
    const [refused] = [
      ...here.map((caught) => ({ computer: homeName(), reason: failureLine(caught).text })),
      ...there.map(({ deviceId, reason }) => ({
        computer: names.get(deviceId) ?? deviceId,
        reason,
      })),
    ];
    return refused && m.settingsGeneralKeptFilesRefusedOn(refused);
  };
  return {
    view,
    setLength: async (length) => {
      settings.setKeptFilesLength(length);
      const [here, there] = await Promise.all([
        kept.sweep(),
        elsewhere.sweep(),
        closedTaskFiles.sweep(),
        taskTempFiles.sweep(),
      ]);
      const refused = refusedWords(here, there);
      return { ...view(), ...(refused === undefined ? {} : { refused }) };
    },
    removeAll: async () => {
      const here = await kept.removeAll().then(
        () => [],
        (refused: NodeJS.ErrnoException) => [refused],
      );
      // Whatever refused here, each other computer hears the Remove now.
      const refused = refusedWords(here, await elsewhere.sweep());
      if (refused !== undefined)
        throw Object.assign(new Error(refused, { cause: here[0] }), { code: here[0]?.code });
      return view();
    },
    folder: () => kept.folder(),
    computers: () => {
      const here = kept.view();
      const names = new Map(devices.list().map((device) => [device.id, device.name]));
      const others = [...elsewhere.heldBy()]
        .filter(([, tasks]) => tasks.length > 0)
        .map(([deviceId, tasks]) => ({
          computer: names.get(deviceId) ?? deviceId,
          here: false,
          bytes: Math.round(tasks.reduce((sum, task) => sum + task.bytes, 0)),
          tasks: tasks.length,
        }))
        .sort((a, b) => a.computer.localeCompare(b.computer));
      return [
        { computer: homeName(), here: true, bytes: here.bytes, tasks: here.tasks },
        ...others,
      ];
    },
  };
}
