import type { ComputerDirected } from "@shared/placement";
import type { ComputerSignIns } from "@shared/signIns";
import type { HomeDevices } from "../devices/homeDevices";
import type { HomeForges } from "../forge/homeForges";
import type { ForgeSignIns } from "../forge/signIns";
import type { startHomeKnowledge } from "../knowledge/homeKnowledge";
import type { CrewSupervisor } from "../orchestrator/crewSupervisor";
import type { HomeQuota } from "../quota/homeQuota";
import type { HomeRouting } from "../routing/homeRouting";
import type { TaskService } from "../tasks/taskService";
import type { RepoRegistry } from "../workspace/repoRegistry";
import { AutomaticPlacement } from "./automaticPlacement";
import { computerChooser } from "./computerChoice";

/**
 * Automatic placement across the home and paired computers that run work
 * (docs/devices.md), choosing a computer from resources, sign-ins, routing and
 * the captain's standing directions.
 */
export function startHomeAutomaticPlacement({
  homeDevices,
  tasks,
  router,
  repos,
  quotaCatalogModels,
  slots,
  laid,
  homeRouting,
  supervisor,
  forgeSignIns,
  projectReading,
  homeName,
  decisions,
  knowledge,
}: {
  homeDevices: Pick<
    HomeDevices,
    | "takesNoWorkUntilUpdated"
    | "reachOf"
    | "updatingOf"
    | "restartingOf"
    | "computerResourceFeed"
    | "work"
    | "pairing"
  >;
  tasks: TaskService;
  router: HomeRouting["router"];
  repos: Pick<RepoRegistry, "get">;
  quotaCatalogModels: HomeQuota["catalogModels"];
  slots: Pick<HomeRouting["slots"], "protectedIds">;
  laid: (signIns: ComputerSignIns | null) => ComputerSignIns | null;
  homeRouting: Pick<HomeRouting, "selectors">;
  supervisor: () => Pick<CrewSupervisor, "placement">;
  forgeSignIns: Pick<ForgeSignIns, "view" | "knownHosts">;
  projectReading: HomeForges["projectReading"];
  homeName: () => string;
  decisions: Parameters<typeof computerChooser>[0];
  knowledge: Pick<ReturnType<typeof startHomeKnowledge>, "directions">;
}): { placement: AutomaticPlacement; directed: () => ComputerDirected[] } {
  const chooser = computerChooser(decisions, knowledge.directions);
  const placement = new AutomaticPlacement({
    takesNoWorkUntilUpdated: homeDevices.takesNoWorkUntilUpdated,
    reachOf: homeDevices.reachOf,
    updatingOf: homeDevices.updatingOf,
    restartingOf: homeDevices.restartingOf,
    tasks,
    resources: homeDevices.computerResourceFeed,
    work: homeDevices.work,
    devices: () => homeDevices.pairing.list(),
    router,
    repo: (id) => repos.get(id),
    catalog: quotaCatalogModels,
    protectedIds: (providerId) => slots.protectedIds(providerId),
    laid,
    selectors: () => homeRouting.selectors,
    running: (record): boolean => supervisor().placement.placementRunning(record),
    eligible: (record): boolean => supervisor().placement.automaticFor(record),
    forgeSignIns: () => forgeSignIns.view().signIns,
    knownForgeHosts: () => forgeSignIns.knownHosts(),
    projectReading,
    homeName,
    hoursOf: (computerId) => homeDevices.pairing.hours.of(computerId),
    chooser,
  });
  return { placement, directed: chooser.directed };
}
