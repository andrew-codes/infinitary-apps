import type { OwnAccounts } from "../accounts/ownAccounts";
import { providerViewsOf } from "../accounts/providerViews";
import type { ClaudeAuthBackend } from "../claude/claudeAuth";
import type { HomeDevices } from "../devices/homeDevices";
import type { CoreEventSink } from "../events";
import type { FileReach } from "../files/fileReach";
import type { FirstRunService } from "../firstRun";
import type { ForgeSignIns } from "../forge/signIns";
import type { CrewSupervisor } from "../orchestrator/crewSupervisor";
import type { FirstmateAgent } from "../orchestrator/firstmateAgent";
import type { PiAuthService } from "../pi/piAuth";
import type { PlacedSessions } from "../placed/placedSessions";
import type { SaidPolicies } from "../policy/computerPolicies";
import type { ManagedPolicyOwner } from "../policy/managedPolicy";
import type { HomeQuota } from "../quota/homeQuota";
import type { HomeRouting } from "../routing/homeRouting";
import type { SettingsStore } from "../storage/settingsStore";
import type { TaskService } from "../tasks/taskService";
import type { WorkspaceService } from "../workspace/workspaceService";
import { computerPortOf, homeCopiesOf } from "./computers";
import type { DeviceComputerOptions } from "./deviceComputer";
import { homeFolders } from "./folders";

/**
 * The home's computer port over this computer and paired computers that run
 * work (docs/helper.md), reading providers, allowances, working copies and
 * policies through one shape.
 */
export function startHomeComputerPort({
  own,
  auth,
  claudeBackend,
  forgeSignIns,
  homeQuota,
  settings,
  slots,
  firstmate,
  supervisor,
  emit,
  firstRun,
  now,
  tasks,
  workspace,
  policy,
  homeDevices,
  placedCopies,
  saidPolicies,
  ownFiles,
  newModels,
}: {
  own: Pick<OwnAccounts, "vault" | "served" | "antigravity" | "allowance" | "checkAccount">;
  auth: PiAuthService;
  claudeBackend: ClaudeAuthBackend;
  forgeSignIns: ForgeSignIns;
  homeQuota: HomeQuota;
  settings: SettingsStore;
  slots: HomeRouting["slots"];
  firstmate: FirstmateAgent;
  supervisor: Pick<CrewSupervisor, "sessions">;
  emit: CoreEventSink;
  firstRun: () => FirstRunService;
  now: () => number;
  tasks: TaskService;
  workspace: WorkspaceService;
  policy: ManagedPolicyOwner;
  homeDevices: Pick<HomeDevices, "signIns" | "reachOf" | "work">;
  placedCopies: PlacedSessions["copies"];
  saidPolicies: SaidPolicies;
  /** The home's own files reach, which reads and bundles its folders. */
  ownFiles: () => FileReach;
  /** The models the home's board marks new for a provider, once the news took every list in. */
  newModels: NonNullable<DeviceComputerOptions["newModels"]>;
}) {
  const { vault, served, antigravity } = own;
  const { quota } = homeQuota;
  const providerViews = () => providerViewsOf(vault, auth, [claudeBackend, antigravity.backend]);
  const computerPort = computerPortOf(
    {
      providers: providerViews,
      forges: forgeSignIns,
      vault,
      homeQuota: {
        ...homeQuota,
        setKeepGoingOnCredits: (accountId, on) => {
          own.allowance.setKeepGoingOnCredits(accountId, on, quota.latest());
          quota.restamp();
        },
      },
      upkeep: { served, settings, slots, firstmate, sessions: supervisor.sessions, emit },
      checkModels: own.checkAccount,
      firstRun,
      now,
      copies: homeCopiesOf(tasks, workspace),
      folders: homeFolders(ownFiles),
      policy,
      antigravityMoved: () => antigravity.moved(),
    },
    {
      signIns: homeDevices.signIns,
      reachOf: homeDevices.reachOf,
      versions: homeDevices.work,
      copies: placedCopies,
      policies: saidPolicies,
      orders: homeDevices.work,
      newModels,
    },
  );
  return { providerViews, computerPort };
}
