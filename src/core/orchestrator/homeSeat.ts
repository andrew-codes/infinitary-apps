import type { HostCapabilities } from "../host";
import type { SettingsStore } from "../storage/settingsStore";
import type { FirstmateAgent } from "./firstmateAgent";
import { Flagship, type FlagshipOptions } from "./flagship";
import {
  type LocalOrchestratorSeat,
  LocalOrchestratorService,
  type LocalOrchestratorServiceOptions,
} from "./localOrchestrator";

/**
 * What the first mate's seat stands on: the account it binds to, and the
 * dev-only local seat (roadmap 1.7, docs/local-orchestrator.md): an
 * unpackaged checkout may point the Firstmate - only the Firstmate - at a
 * local OpenAI-compatible endpoint. The resolver answers nothing for a
 * packaged build whatever the environment says, so the release carries
 * no way to re-point its orchestrator.
 * The row (Settings -> General, dev only) and the environment make the
 * same choice; a later write hands the Firstmate its new seat, and it
 * binds at an idle boundary like an explicit pin.
 */
export async function startHomeSeat({
  host,
  paths,
  settings,
  vault,
  quota,
  baseRuntime,
  ledger,
  broadcastEvent,
  firstmate,
}: {
  host: Pick<HostCapabilities, "app">;
  paths: LocalOrchestratorServiceOptions["paths"];
  settings: SettingsStore;
  vault: FlagshipOptions["vault"];
  quota: FlagshipOptions["quota"];
  baseRuntime: FlagshipOptions["baseRuntime"];
  /** Every seat-binding decision is an account row on the one ledger. */
  ledger: NonNullable<FlagshipOptions["decisions"]>;
  broadcastEvent: LocalOrchestratorServiceOptions["broadcastEvent"];
  /** The first mate, once it is built on this seat. */
  firstmate: () => Pick<FirstmateAgent, "setLocalOrchestrator"> | undefined;
}): Promise<{
  flagship: Flagship;
  localOrchestrator: LocalOrchestratorService;
  localSeat: LocalOrchestratorSeat | undefined;
}> {
  const flagship = new Flagship({ vault, settings, quota, baseRuntime, decisions: ledger });
  const localOrchestrator = new LocalOrchestratorService({
    isPackaged: host.app.packaged,
    env: process.env,
    paths,
    settings,
    broadcastEvent,
    onSeat: (seat) => firstmate()?.setLocalOrchestrator(seat),
  });
  const localSeat = await localOrchestrator.boot();
  return { flagship, localOrchestrator, localSeat };
}
