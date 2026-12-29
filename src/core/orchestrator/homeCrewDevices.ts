import { type DeviceView, deviceLabel } from "@shared/devices";
import type { DevicesCrew, HomeDevices } from "../devices/homeDevices";
import type { HostCapabilities } from "../host";
import { startHomeAwake } from "../placed/homeAwake";
import type { WorkDevices } from "../placed/workDevices";
import type { CrewSupervisor } from "./crewSupervisor";

type Awake = Parameters<typeof startHomeAwake>[0];

/** Hands the devices the crew they read once it exists, with staying awake while that crew works. */
export function attachHomeCrewDevices({
  host,
  tasks,
  jobs,
  supervisor,
  decisions,
  knowledge,
  workDevices,
  homeName,
  deviceById,
  homeDevices,
  placed,
  keptRunning,
  repos,
  ticker,
  awakeStarted,
}: Pick<DevicesCrew, "placed" | "keptRunning" | "repos" | "ticker"> & {
  host: Pick<HostCapabilities, "awake">;
  tasks: Awake["tasks"];
  jobs: Awake["jobs"];
  supervisor: DevicesCrew["supervisor"] & Pick<CrewSupervisor, "facts">;
  decisions: Awake["models"];
  knowledge: { directions: Awake["directions"] };
  workDevices: WorkDevices;
  homeName: () => string;
  deviceById: (id: string) => DeviceView | undefined;
  homeDevices: Pick<HomeDevices, "attachCrew">;
  /** Runs before the devices read the crew, so background work they count is heard. */
  awakeStarted: (awake: ReturnType<typeof startHomeAwake>) => void;
}) {
  // Your devices, Remove and Update, and each computer's setup and update
  // cards (docs/devices.md), now that the supervisor holds the stack.
  // Staying awake while the crew works (docs/helper.md, "Staying awake while it works").
  let awakeComputers: { refresh(): void } | undefined;
  const awake = startHomeAwake({
    host,
    tasks,
    jobs,
    crew: supervisor.facts,
    models: decisions,
    directions: knowledge.directions,
    work: workDevices,
    nameOf: (computerId) => {
      if (computerId === null) return homeName();
      const device = deviceById(computerId);
      return device ? deviceLabel(device) : computerId;
    },
    changed: () => awakeComputers?.refresh(),
  });
  awakeStarted(awake);
  const { computers, deviceSetup, settingPress } = homeDevices.attachCrew({
    supervisor,
    placed,
    keptRunning,
    repos,
    ticker,
    awake,
  });
  awakeComputers = computers;
  return { awake, computers, deviceSetup, settingPress };
}
