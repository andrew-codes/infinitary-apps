import { runsNoCommand } from "@shared/load";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { type ComputerResourcesView, memoryHeld } from "@shared/resources";
import { disksUnderPressure } from "../placed/diskWarning";

/**
 * The computers read as the first mate gets it: one line for each computer and one for each task on
 * it. Whole, two busy computers take about 21,000 characters, most of it spelled-out field names
 * and the ids of heavy runs. The first line is the key to the short words, and names
 * what only a computer's whole reading holds and the args that answer it. A line of many heavy runs
 * is mostly runs far from the front, so a task's waiting runs share one phrase: how many, the place
 * and reason of the first, the longest wait and the largest ask.
 */

type Computer = ComputerResourcesView["computers"][number];
type Reading = Extract<Computer["reading"], { status: "fresh" }>;
type Share = {
  processCount: number;
  residentBytes: number;
  heldBytes?: number;
  cpuCores?: number;
  graphicsFraction?: number;
};
type Run = NonNullable<Computer["load"]>["runs"][number];

const gb = (bytes: number): string => (bytes / 1024 ** 3).toFixed(1);
const percent = (fraction: number): string => `${Math.round(fraction * 100)}%`;

function age(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return `${Math.round(ms / 1000)}s`;
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h${minutes % 60}m`;
}

function shareWords({ cpuCores, graphicsFraction, ...share }: Share): string {
  // i18n-exempt: served to the first mate, a model, never shown
  return [
    ...(cpuCores === undefined
      ? ["p unknown"]
      : cpuCores >= 0.05
        ? [`${cpuCores.toFixed(1)}p`]
        : []),
    `${gb(memoryHeld(share))} GB`,
    ...(graphicsFraction === undefined ? [] : [`graphics ${percent(graphicsFraction)}`]),
  ].join(" ");
}

// i18n-exempt: units, served to the first mate, a model
const askWords = (cpu: number, memoryBytes: number): string => `${cpu}p ${gb(memoryBytes)} GB`;

function runningWords(run: Run): string {
  const lasting = run.runningMs === undefined ? "" : ` ${age(run.runningMs)}`;
  const room = askWords(run.demand.cpu, run.demand.memoryBytes);
  const open = runsNoCommand(run);
  // i18n-exempt: served to the first mate, a model, never shown
  return [
    open ? `container open${lasting} holds ${room}` : `running${lasting} asks ${room}`,
    ...(!open && run.quietMs && run.quietMs >= 60_000 ? [`quiet ${age(run.quietMs)}`] : []),
    ...(run.processesLeft ? [`its program ended, ${run.processesLeft} processes left`] : []),
    ...(run.overAsk ? ["over its ask"] : []),
    ...(run.fillsGraphics ? ["fills the graphics chip"] : []),
  ].join(", ");
}

function waitingWords(runs: readonly Run[]): string[] {
  const [first, ...others] = runs.toSorted((a, b) => a.ahead - b.ahead);
  if (!first) return [];
  const longest = Math.max(...runs.map((run) => run.ageMs ?? 0));
  const ask = askWords(
    Math.max(...runs.map((run) => run.demand.cpu)),
    Math.max(...runs.map((run) => run.demand.memoryBytes)),
  );
  const many = others.length > 0;
  // i18n-exempt: served to the first mate, a model, never shown
  return [
    [
      `${many ? `${runs.length} wait, first ` : "waits "}${first.ahead} ahead ${many ? "longest " : ""}${age(longest)} asks ${many ? "up to " : ""}${ask}`,
      ...(first.reason && first.reason !== "line" ? [first.reason] : []),
      // The rebuild, not the task's own priority, is what ranks such a run (`loadRunWords`).
      ...(first.rebuild
        ? ["rebuilds an approved change, ranked after priority 0"]
        : first.priority === undefined
          ? []
          : [`priority ${first.priority}`]),
      ...(first.free ? [`the line has ${askWords(first.free.cpu, first.free.memoryBytes)}`] : []),
      ...(first.diskFreeBytes === undefined
        ? []
        : [`held for disk space, ${gb(first.diskFreeBytes)} GB free`]),
    ].join(", "),
  ];
}

function readingWords({ observation, memoryUsedBytes, disks, ageMs }: Reading): string[] {
  const { cpu, memory, graphics, disk, processes, someoneUsing } = observation;
  const warned = disksUnderPressure(disk?.volumes ?? []);
  const growing = disk?.volumes.flatMap((volume) => volume.growth).length ?? 0;
  // i18n-exempt: served to the first mate, a model, never shown
  return [
    `read ${age(ageMs)} ago`,
    `processors ${percent(1 - cpu.idleFraction)} busy of ${cpu.logicalCpus}`,
    `memory ${memoryUsedBytes === undefined ? "use unknown" : `${gb(memoryUsedBytes)} GB used`} of ${gb(memory.totalBytes)} GB${memory.memoryPressure ? `, pressure ${memory.memoryPressure}` : ""}${memory.swapUsedBytes === undefined ? "" : `, ${gb(memory.swapUsedBytes)} GB swapped`}`,
    ...(graphics ? [`graphics ${percent(graphics.busyFraction)} busy`] : []),
    ...(disks ?? []).map(
      ({ name, freeBytes, totalBytes }) =>
        `disk ${name} ${gb(freeBytes)} GB free of ${gb(totalBytes)} GB`,
    ),
    ...warned.map(({ state, freeBytes }) => `a disk with ${gb(freeBytes)} GB free is ${state}`),
    ...(disk?.incomplete ? ["a disk could not be read"] : []),
    ...(growing ? [`${growing} fast-growing files or folders`] : []),
    ...(disk?.paused?.length
      ? [`${disk.paused.length} programs lately paused for disk space`]
      : []),
    ...(someoneUsing === undefined ? [] : [someoneUsing ? "someone is using it" : "nobody at it"]),
    ...(processes?.status === "sampled"
      ? [`outside tasks ${shareWords(processes.other)}`]
      : ["use by task unknown"]),
  ];
}

function lineWords(load: NonNullable<Computer["load"]>): string[] {
  const waiting = load.runs.filter((run) => run.state === "waiting").length;
  const containers = load.runs.filter(runsNoCommand).length;
  // The list also keeps waits that ended in the last ten minutes.
  const held = load.privacyWaits?.filter((wait) => wait.state === "waiting").length ?? 0;
  // i18n-exempt: served to the first mate, a model, never shown
  return [
    `heavy-run line ${load.runs.length - waiting - containers} let in, ${waiting} waiting${containers ? `, ${containers} open container${containers === 1 ? "" : "s"} holding room` : ""}${load.status === "unknown" ? ", as last known, not now" : ""}`,
    ...(load.scheduler === "off" ? ["its scheduler is off"] : []),
    ...(load.stopped ? [`the line is stopped (${load.stopped.cause})`] : []),
    ...(load.captureStops?.length
      ? [`${load.captureStops.length} programs stopped in the last 10m for opening a device`]
      : []),
    ...(held ? [`${held} programs held by macOS`] : []),
    ...(load.crew?.events.length
      ? [`${load.crew.events.length} crew memory events in the last 10m`]
      : []),
  ];
}

function computerLines({ computerId, label, reading, load }: Computer): string[] {
  const processes = reading.status === "fresh" ? reading.observation.processes : undefined;
  const sampled = processes?.status === "sampled" ? processes : undefined;
  const shares = new Map(sampled?.tasks.map((task) => [task.taskId, task]));
  const runs = new Map<string, Run[]>();
  for (const run of load?.runs ?? []) runs.set(run.taskId, [...(runs.get(run.taskId) ?? []), run]);
  // i18n-exempt: served to the first mate, a model, never shown
  const facts = [
    ...(reading.status === "fresh"
      ? readingWords(reading)
      : [`no reading now (${reading.reason})`]),
    ...(load ? lineWords(load) : []),
  ];
  // i18n-exempt: served to the first mate, a model, never shown
  return [
    `${label} (${computerId ?? `${RUNS_ON_THIS_MAC}, the first mate's own`}): ${facts.join("; ")}`,
    ...(sampled?.machines ?? []).map(
      ({ kind, name, taskIds, ...share }) =>
        `- machine ${kind}${name ? ` ${name}` : ""} of ${taskIds.join(", ")}: ${shareWords(share)}`,
    ),
    ...[...new Set([...shares.keys(), ...runs.keys()])].map((taskId) => {
      const share = shares.get(taskId);
      const own = runs.get(taskId) ?? [];
      const words = [
        ...(share ? [shareWords(share)] : []),
        ...own.filter((run) => run.state !== "waiting").map(runningWords),
        ...waitingWords(own.filter((run) => run.state === "waiting")),
      ];
      return `- ${taskId}: ${words.join("; ")}`;
    }),
  ];
}

/**
 * The computers a name or id means: `this-mac` is the first mate's own, as in every other command
 * that takes a computer.
 */
export function computersNamed(view: ComputerResourcesView, computer: string): Computer[] {
  const wanted = computer.trim().toLowerCase();
  return view.computers.filter(
    ({ computerId, label }) =>
      (computerId ?? RUNS_ON_THIS_MAC).toLowerCase() === wanted || label.toLowerCase() === wanted,
  );
}

/** Every computer's reading in lines; `one` says how to read one computer whole. */
export function computersInLines(view: ComputerResourcesView, one: string): string {
  // i18n-exempt: served to the first mate, a model, never shown
  return [
    `Computers: ${view.computers.length}. Under each, its tasks by id: processors in use (p, left out near 0, unknown where not read), memory held, heavy runs with what they ask. ${one} answers one whole, with what these lines leave out: counts of programs, memory by kind, each heavy run by its id with its own wait and ask, each disk's growth and pauses, the macOS file change service.`,
    ...view.computers.flatMap(computerLines),
  ].join("\n");
}
