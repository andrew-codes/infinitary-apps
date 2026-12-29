import { sep } from "node:path";
import { pathFold } from "./workingFolders";

/**
 * Which open task a machine counts as (docs/helper.md, "A task's machines"). A
 * machine is a program that runs a whole guest system, such as a Linux
 * container's or virtual machine's, which the system's own launcher starts, so
 * it sits outside every task's process tree. What ties it to a task is read
 * from the files it holds open, never from its arguments or environment.
 */

/**
 * A runtime's folder of machines: the folder named after `parent` is one
 * machine's, and its name is that machine's name. A runtime that keeps one
 * machine for every user of it, such as Docker Desktop's, has no entry, so its
 * machine is tied only by a task's folder.
 *
 * Every match of `parent` ends at a `/` and holds one of `marks`. A machine
 * can hold 130,000 files open, and running each pattern over every one held
 * the main thread for 400 ms, so a file holding no mark is passed over
 * without the patterns, and a folder's files are read as one.
 */
export type MachineFolder = { kind: string; parent: RegExp; marks: readonly string[] };

export const MACHINE_FOLDERS: readonly MachineFolder[] = [
  {
    kind: "apple-container",
    parent: /\/com\.apple\.container\/containers\/([^/]+)\//,
    marks: ["/com.apple.container/containers/"],
  },
  { kind: "tart", parent: /\/\.tart\/vms\/([^/]+)\//, marks: ["/.tart/vms/"] },
  {
    kind: "lima",
    parent: /\/(?:\.lima|\.colima\/_lima)\/([^/]+)\//,
    marks: ["/.lima/", "/.colima/_lima/"],
  },
  { kind: "utm", parent: /\/([^/]+)\.utm\//, marks: [".utm/"] },
  {
    kind: "ios-simulator",
    parent: /\/com\.apple\.CoreSimulator\.SimDevice\.([0-9A-Fa-f-]{36})\//,
    marks: ["/com.apple.CoreSimulator.SimDevice."],
  },
  { kind: "android-avd", parent: /\/([^/]+)\.avd\//, marks: [".avd/"] },
];

const markPatterns = new WeakMap<readonly MachineFolder[], RegExp>();

/**
 * One pattern finding any of `places`' marks. One search for all of them
 * costs a tenth of searching for each mark in turn.
 */
function markPattern(places: readonly MachineFolder[]): RegExp {
  let pattern = markPatterns.get(places);
  if (!pattern) {
    const marks = places.flatMap((place) => place.marks);
    pattern = marks.length
      ? new RegExp(marks.map((mark) => mark.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")).join("|"))
      : /(?!)/;
    markPatterns.set(places, pattern);
  }
  return pattern;
}

/** The machine one runtime's folder names in `file`, if any. */
function machineName(file: string, { parent }: MachineFolder): string | undefined {
  const name = parent.exec(file)?.[1];
  return name && name !== "." && name !== ".." ? name : undefined;
}

/** The machines whose own folders hold `file`, by runtime and name. */
export function machineNames(
  file: string,
  places: readonly MachineFolder[] = MACHINE_FOLDERS,
): string[] {
  if (!markPattern(places).test(file)) return [];
  return places.flatMap((place) => {
    const name = machineName(file, place);
    return name ? [name] : [];
  });
}

/**
 * The machines whose own folders hold any of `files`. Every `parent` match
 * ends at a `/`, so the files of one folder name the same machines, and the
 * patterns run once for each folder holding a mark, however many files it has.
 */
export function heldMachineNames(
  files: readonly string[],
  places: readonly MachineFolder[] = MACHINE_FOLDERS,
): Set<string> {
  const marked = markPattern(places);
  const names = new Set<string>();
  const read = new Set<string>();
  for (const file of files) {
    if (!marked.test(file)) continue;
    const folder = file.slice(0, file.lastIndexOf("/") + 1);
    if (read.has(folder)) continue;
    read.add(folder);
    for (const name of machineNames(folder, places)) names.add(name);
  }
  return names;
}

/** One open task here and what can tie a machine to it. */
export type TaskTies = {
  taskId: string;
  /** Its key, such as INF-1361, where this computer knows it. */
  key?: string;
  /** Its working copy and temporary folder, in their own spellings and real paths. */
  prefixes: readonly string[];
  /** Its registered stops' commands (docs/leftover-programs.md, "Registering a stop"). */
  stops: readonly string[];
};

export type MachineTie =
  | { status: "task"; taskId: string }
  /** Several tasks tie it: it counts as no task's, as a shared program does. */
  | { status: "shared"; taskIds: string[] }
  | { status: "none" };

/**
 * `word` stands in `text` with no letter or digit beside it, and for a machine
 * name no character a name can hold either, so `proof` is not found in `proof-2`.
 */
function holdsWord(text: string, word: string, nameCharacters: RegExp): boolean {
  if (!word) return false;
  const folded = text.toLowerCase();
  const wanted = word.toLowerCase();
  for (let at = folded.indexOf(wanted); at >= 0; at = folded.indexOf(wanted, at + 1)) {
    const before = folded[at - 1];
    const after = folded[at + wanted.length];
    if (
      (before === undefined || !nameCharacters.test(before)) &&
      (after === undefined || !nameCharacters.test(after))
    )
      return true;
  }
  return false;
}

const NAME_CHARACTER = /[a-z0-9._-]/;
const WORD_CHARACTER = /[a-z0-9]/;

/**
 * Each task folder, folded as `under` compares it, and the tasks it is a folder
 * of, with every length those folders have, shortest first. Built once a
 * reading, so each open file is looked up only at the lengths a task folder
 * has, instead of being tested against every task's folders or cut at every
 * separator; either cost about 3 microseconds a file, 400 ms at 130,000 files.
 */
export type FolderIndex = {
  separator: string;
  tasks: ReadonlyMap<string, readonly TaskTies[]>;
  lengths: readonly number[];
};

export function folderIndex(tasks: readonly TaskTies[], separator: string = sep): FolderIndex {
  const fold = pathFold(separator);
  const index = new Map<string, TaskTies[]>();
  for (const task of tasks)
    for (const prefix of task.prefixes) {
      const at = fold(prefix);
      const holders = index.get(at);
      if (!holders) index.set(at, [task]);
      else if (!holders.includes(task)) holders.push(task);
    }
  const lengths = [...new Set([...index.keys()].map((folder) => folder.length))].sort(
    (a, b) => a - b,
  );
  return { separator, tasks: index, lengths };
}

/**
 * The tasks one of whose folders holds one of `files`: the file itself or the
 * text before a separator in it, the cases where `under` finds a folder equal
 * to the file or the file starting with the folder and a separator.
 */
export function tasksHoldingFiles(files: readonly string[], index: FolderIndex): Set<TaskTies> {
  const held = new Set<TaskTies>();
  if (index.tasks.size === 0) return held;
  const { separator, lengths } = index;
  const fold = pathFold(separator);
  // The folder last looked up at each length: the next file most often lies in
  // the same one, and comparing with it is cheaper than cutting and hashing it.
  // The comparison is `lastIndexOf(folder, 0) === 0`, which measured five times
  // faster than `startsWith(folder)` over lsof's paths in Node 24.
  const last: (string | undefined)[] = lengths.map(() => undefined);
  for (const file of files) {
    const folded = fold(file);
    for (let at = 0; at < lengths.length; at++) {
      const length = lengths[at] as number;
      if (length > folded.length) break;
      if (length < folded.length && !folded.startsWith(separator, length)) continue;
      const before = last[at];
      if (before !== undefined && folded.lastIndexOf(before, 0) === 0) continue;
      const folder = folded.slice(0, length);
      last[at] = folder;
      for (const task of index.tasks.get(folder) ?? []) held.add(task);
    }
  }
  return held;
}

/** Whether one task ties the machine by its registered stop or its name, whose machine names are `names`. */
function tiesByName(task: TaskTies, names: readonly string[]): boolean {
  // Its registered stop names the machine, which that stop shuts down at the close.
  if (names.some((name) => task.stops.some((stop) => holdsWord(stop, name, NAME_CHARACTER))))
    return true;
  // Its name holds the task's key or code.
  const marks = [task.key, task.taskId].filter((mark): mark is string => Boolean(mark));
  return names.some((name) => marks.some((mark) => holdsWord(name, mark, WORD_CHARACTER)));
}

/**
 * The task a machine counts as: the one open task that ties it, by its task
 * folder, its registered stop or its name. A machine more than one task ties
 * is shared and counts as no task's; one no task ties stays unclaimed.
 */
export function tieMachine(
  files: readonly string[],
  tasks: readonly TaskTies[],
  places: readonly MachineFolder[] = MACHINE_FOLDERS,
  folders: FolderIndex = folderIndex(tasks),
): MachineTie {
  const names = [...heldMachineNames(files, places)];
  // Its task folder: a disk, a shared folder or any file it holds lies in one.
  const held = tasksHoldingFiles(files, folders);
  const taskIds = [
    ...new Set(
      tasks.filter((task) => held.has(task) || tiesByName(task, names)).map((task) => task.taskId),
    ),
  ];
  if (taskIds.length === 1 && taskIds[0]) return { status: "task", taskId: taskIds[0] };
  if (taskIds.length > 1) return { status: "shared", taskIds };
  return { status: "none" };
}

/** The runtime and name of the machine whose own folder one of `files` lies in; a bare machine when none does. */
export function machineIdentity(
  files: readonly string[],
  places: readonly MachineFolder[] = MACHINE_FOLDERS,
): { kind: string; name?: string } {
  const marked = markPattern(places);
  for (const file of files) {
    if (!marked.test(file)) continue;
    for (const place of places) {
      const name = machineName(file, place);
      if (name) return { kind: place.kind, name };
    }
  }
  return { kind: "machine" };
}

/**
 * A machine program some open task ties: its runtime, its name where its
 * folder gives one, and the tasks that tie it. One task means it counts as
 * that task's; two or more mean it is shared and counts as no task's.
 */
export type MachineHolding = { pid: number; kind: string; name?: string; taskIds: string[] };

/** Each machine program one or more open tasks tie; unclaimed ones are left out. */
export function tiedMachines(
  machines: ReadonlyMap<number, readonly string[]>,
  tasks: readonly TaskTies[],
  places: readonly MachineFolder[] = MACHINE_FOLDERS,
  separator: string = sep,
): MachineHolding[] {
  if (tasks.length === 0) return [];
  const folders = folderIndex(tasks, separator);
  return [...machines].flatMap(([pid, files]) => {
    const tie = tieMachine(files, tasks, places, folders);
    if (tie.status === "none") return [];
    const taskIds = tie.status === "task" ? [tie.taskId] : tie.taskIds;
    return [{ pid, ...machineIdentity(files, places), taskIds }];
  });
}

/** Each machine program's number and the task it counts as; shared and unclaimed ones are left out. */
export function machineOwners(
  machines: ReadonlyMap<number, readonly string[]>,
  tasks: readonly TaskTies[],
  places: readonly MachineFolder[] = MACHINE_FOLDERS,
): Map<number, string> {
  return new Map(
    tiedMachines(machines, tasks, places).flatMap(({ pid, taskIds: [taskId, ...rest] }) =>
      taskId && rest.length === 0 ? [[pid, taskId] as const] : [],
    ),
  );
}
