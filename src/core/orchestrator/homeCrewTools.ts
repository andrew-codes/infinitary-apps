import type { Computer } from "../computers/computers";
import type { DeviceSignIns } from "../devices/deviceSignIns";
import type { HostCapabilities } from "../host";
import { HomeImages, type HomeImagesOptions } from "../image/homeImages";
import type { AppPaths } from "../paths";
import type { AccountVault } from "../pi/accountVault";
import type { PlacedSessions } from "../placed/placedSessions";
import type { QuotaService } from "../quota/quotaService";
import type { HomeRouting } from "../routing/homeRouting";
import { openHomeWebSearch } from "../search/openHomeWebSearch";
import type { SessionBinder } from "../session/binding";
import type { SessionFactories } from "../session/session";
import { grokVideoStandIns, type StandIns } from "../standIns";
import type { SettingsStore } from "../storage/settingsStore";
import { HomeVideos, type HomeVideosOptions } from "../video/homeVideos";
import { VideoRequests } from "../video/videoRequests";

/**
 * The tools the home serves its crew on the person's own accounts and keys:
 * web search, pictures and short videos.
 */
export function openHomeCrewTools({
  host,
  paths,
  standIns,
  integrationKeys,
  settings,
  vault,
  sessionFactories,
  crewBinder,
  homeRouting,
  quota,
  placed,
  deviceSignIns,
  recordUsage,
}: {
  host: Pick<HostCapabilities, "app" | "mediaProbe">;
  paths: Pick<AppPaths, "userData">;
  standIns: StandIns;
  integrationKeys: Parameters<typeof openHomeWebSearch>[0]["keys"];
  settings: Pick<SettingsStore, "getImageGeneration" | "getVideoGeneration"> &
    Parameters<typeof openHomeWebSearch>[0]["settings"];
  vault: Pick<AccountVault, "list">;
  sessionFactories: SessionFactories;
  crewBinder: Pick<SessionBinder, "bindAccount">;
  homeRouting: Pick<HomeRouting, "accounts" | "routableModels" | "selectors" | "slots">;
  quota: Pick<QuotaService, "latestModels">;
  placed: Pick<PlacedSessions, "served">;
  deviceSignIns: Pick<DeviceSignIns, "deviceIds">;
  recordUsage: HomeImagesOptions["recordUsage"] &
    HomeVideosOptions["recordUsage"] &
    Parameters<typeof openHomeWebSearch>[0]["recordUsage"];
}) {
  const { routableModels, slots } = homeRouting;
  // The search services the person adds with their own keys and the routed search (docs/web-search.md).
  const { webSearchKeys, webSearch } = openHomeWebSearch({
    keys: integrationKeys,
    settings,
    packaged: host.app.packaged,
    accounts: (providerId) => vault.list(providerId),
    sessions: sessionFactories,
    bindAccount: (accountId, providerId) => crewBinder.bindAccount(accountId, providerId),
    selectAccount: (taskId, providerId) => homeRouting.accounts.selectForSpawn(taskId, providerId),
    availableModels: () => routableModels(),
    catalog: () => quota.latestModels()?.models ?? [],
    // A task on a computer that runs work searches with a model its sign-ins serve.
    poolThere: async (deviceId, taskId) => {
      const pool = await placed.served(deviceId, false, taskId);
      return {
        available: slots.routable(pool.available, pool.leftOut).models,
        catalog: pool.catalog,
      };
    },
    recordUsage,
  });
  // The crew's pictures from a Codex plan or Grok subscription, from the Image generation
  // list (docs/image-generation.md), reading each computer's accounts through the port once
  // `attachComputers` hands it over.
  let computerOf: (machineId: string) => Pick<Computer, "id" | "signIns"> | undefined = () =>
    undefined;
  const signIns = (machineId: string) => computerOf(machineId)?.signIns.now() ?? null;
  // Use on, read by the computer's own selector as a crewmate's pick there reads it.
  const allows = (machineId: string, accountId: string, taskId: string) => {
    const computer = computerOf(machineId);
    if (!computer) return false;
    const there = homeRouting.selectors.at(computer.id);
    return there.allows(accountId, there.projectOf(taskId));
  };
  const images = new HomeImages({
    choice: () => settings.getImageGeneration(),
    signIns,
    allows,
    workComputers: () => deviceSignIns.deviceIds(),
    sessions: sessionFactories,
    bindAccount: (accountId, providerId) => crewBinder.bindAccount(accountId, providerId),
    availableModels: () => routableModels(),
    catalog: () => quota.latestModels()?.models ?? [],
    recordUsage,
  });
  // Its videos from a Grok subscription, from the Video generation list (docs/video-generation.md).
  const videos = new HomeVideos({
    choice: () => settings.getVideoGeneration(),
    signIns,
    allows,
    workComputers: () => deviceSignIns.deviceIds(),
    bindAccount: (accountId, providerId) => crewBinder.bindAccount(accountId, providerId),
    requests: new VideoRequests(paths.userData),
    probe: host.mediaProbe,
    ...grokVideoStandIns(standIns),
    recordUsage,
  });
  return {
    webSearchKeys,
    webSearch,
    images,
    videos,
    attachComputers(atMachine: typeof computerOf): void {
      computerOf = atMachine;
    },
  };
}
