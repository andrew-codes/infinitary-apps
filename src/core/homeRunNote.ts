import type { CoreServiceOptions } from "./coreServices";
import { bootedAt } from "./helper/lock";
import type { HostCapabilities } from "./host";
import { UnaskedStopNotice } from "./orchestrator/unaskedStopNotice";
import type { AppPaths } from "./paths";
import type { AccountVault } from "./pi/accountVault";
import type { ManagedPolicyOwner } from "./policy/managedPolicy";
import { beginRunNote } from "./runNote";
import type { StandIns } from "./standIns";
import type { AppDatabase } from "./storage/db";
import type { InboxStore } from "./storage/inboxStore";
import { JobStore } from "./storage/jobStore";
import type { TaskService } from "./tasks/taskService";
import { homeOrgTelemetry } from "./usageReport/homeUsageReport";

/**
 * This run's note and what reads how the run before it ended: the
 * organization's report, and the notice for a stop nobody asked for
 * (docs/run.md, "A stop nobody asked for").
 */
export function startHomeRunNote({
  paths,
  host,
  policy,
  tasks,
  standIns,
  vault,
  options,
  inbox,
  db,
}: {
  paths: AppPaths;
  host: HostCapabilities;
  policy: ManagedPolicyOwner;
  tasks: TaskService;
  standIns: StandIns;
  vault: AccountVault;
  options: Pick<CoreServiceOptions, "unaskedStop" | "paused">;
  inbox: InboxStore;
  db: AppDatabase;
}) {
  // A lane whose turn was running when this app last stopped without its
  // quit counts that end, and two in a row hold it (docs/inbox.md, "A turn
  // the app stops under twice").
  const runNote = beginRunNote(paths.userData, {
    log: (line) => console.warn(`[inbox] ${line}`),
  });
  const org = homeOrgTelemetry({
    paths,
    host,
    policy,
    runNote,
    tasks,
    standIns,
    backendOf: (accountId) => vault.backendIdOf(accountId),
  });
  const unaskedStop =
    options.unaskedStop && !options.paused
      ? new UnaskedStopNotice(options.unaskedStop, {
          inbox,
          tasks,
          jobs: new JobStore(db).rows(),
          booted: bootedAt(),
        })
      : undefined;
  return { runNote, org, unaskedStop };
}
