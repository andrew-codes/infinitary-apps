import type { ComputerLoads } from "../placed/computerLoads";
import type { PlacedSessions } from "../placed/placedSessions";
import type { WorkDevices } from "../placed/workDevices";
import type { HomeQuota } from "../quota/homeQuota";
import type { WorkCapacityHost } from "./workCapacity";

/** Each account's allowance and each computer's line, for the heartbeat's rows (docs/automation.md, "What work can run on"). */
export function homeWorkCapacity({
  homeQuota,
  placed,
  computerLoads,
  homeName,
  workDevices,
}: {
  homeQuota: Pick<HomeQuota, "allowances">;
  placed: Pick<PlacedSessions, "computers" | "nameOf" | "takesNewWork">;
  computerLoads: Pick<ComputerLoads, "read">;
  homeName: () => string;
  workDevices: Pick<WorkDevices, "inReach">;
}): WorkCapacityHost {
  return {
    plans: homeQuota.allowances,
    computers: () =>
      [null, ...placed.computers()].map((id) => {
        const load = computerLoads.read(id);
        return {
          id,
          name: id === null ? homeName() : placed.nameOf(id),
          inReach: id === null || workDevices.inReach(id),
          takesNewWork: id === null || placed.takesNewWork?.(id) !== false,
          ...(load?.status === "fresh" ? { runs: load.runs } : {}),
        };
      }),
  };
}
