import type { MachineShare } from "@shared/resources";
import { addProgram, type MemorySize } from "./heldMemory";
import type { MachineHolding } from "./machineTies";
import type { ProcessReading } from "./processResources";

/**
 * Each program in a machine's tree and the machine program it belongs to
 * (docs/helper.md, "A task's machines"). A booted iOS or iPadOS simulator's
 * memory sits in the hundreds of programs its `launchd_sim` starts, not in
 * `launchd_sim` itself, so a tie that named only the launcher would leave the
 * simulator counted as no task's. A machine another owner holds is left out,
 * since it is not that tie's; one an owner that ties it holds, such as an
 * emulator started from its task's shell, is kept, so it is still named. A
 * program joins a machine only when it has no owner or the machine's, and a
 * walk stops at a program another owner holds, since that tree is not the
 * machine's.
 */
export function machineMembers(
  rows: readonly ProcessReading[],
  owners: ReadonlyMap<number, string>,
  machines: ReadonlyMap<number, readonly string[]>,
): Map<number, number> {
  const listed = new Map<number, string | undefined>();
  for (const [pid, taskIds] of machines) {
    const owner = owners.get(pid);
    if (owner === undefined || taskIds.includes(owner)) listed.set(pid, owner);
  }
  const members = new Map([...listed.keys()].map((pid) => [pid, pid] as const));
  if (listed.size === 0) return members;
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  for (const row of rows) {
    if (members.has(row.pid)) continue;
    const own = owners.get(row.pid);
    const seen = new Set<number>([row.pid]);
    let parent = byPid.get(row.parent);
    while (parent && parent.pid > 1 && !seen.has(parent.pid)) {
      seen.add(parent.pid);
      if (listed.has(parent.pid)) {
        if (own === undefined || own === listed.get(parent.pid)) members.set(row.pid, parent.pid);
        break;
      }
      const above = owners.get(parent.pid);
      if (above !== undefined && above !== own) break;
      parent = byPid.get(parent.parent);
    }
  }
  return members;
}

/**
 * The memory reading's owners and each tied machine's size: a machine one
 * task ties counts as that task's, with its tree; a shared one stays in
 * everything else, and both are listed by kind and size so a memory warning
 * can name what each task holds and what several share.
 */
export function machineHoldings(
  rows: readonly ProcessReading[],
  owners: ReadonlyMap<number, string>,
  holdings: readonly MachineHolding[],
): { owners: Map<number, string>; machines: MachineShare[] } {
  const members = machineMembers(
    rows,
    owners,
    new Map(holdings.map((holding) => [holding.pid, holding.taskIds])),
  );
  const byMachine = new Map(holdings.map((holding) => [holding.pid, holding]));
  const widened = new Map(owners);
  const sizes = new Map<number, MemorySize & { processCount: number }>();
  for (const row of rows) {
    const machine = members.get(row.pid);
    const holding = machine === undefined ? undefined : byMachine.get(machine);
    if (!holding || machine === undefined) continue;
    const [taskId, ...others] = holding.taskIds;
    if (taskId && others.length === 0 && !owners.has(row.pid)) widened.set(row.pid, taskId);
    const size = sizes.get(machine) ?? { processCount: 0, residentBytes: 0 };
    size.processCount++;
    addProgram(size, row);
    sizes.set(machine, size);
  }
  const machines = holdings.flatMap(({ pid, kind, name, taskIds }) => {
    const size = sizes.get(pid);
    return size ? [{ kind, ...(name ? { name } : {}), taskIds, ...size }] : [];
  });
  return { owners: widened, machines };
}
