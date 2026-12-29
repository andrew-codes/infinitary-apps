import * as m from "@shared/i18n/messages.generated";
import { type ContainerRuntime, RUNTIME_NAMES, savedRunsIn } from "@shared/runsIn";
import { ComputerBehindError, contractChange, listsChange } from "../connection/contractChanges";
import type { PlacedCopiesOptions } from "./placedCopies";
import { PROJECT_RUNS_IN } from "./placedSpecs";

/** A placed start uses the project's working branch (`working-branch-prepare.md`). */
const WORKING_BRANCH_PREPARE = contractChange("working-branch-prepare");
/** A placed start carries the project's code-host account (docs/forge.md, "Several accounts on one host"). */
const FORGE_ACCOUNTS = contractChange("forge-accounts");

type VersionReach = Pick<PlacedCopiesOptions, "devices" | "deviceName" | "projectAccount">;

export function takesWorkingBranch(options: VersionReach, deviceId: string): boolean {
  return listsChange(options.devices.version(deviceId)?.changes, WORKING_BRANCH_PREPARE);
}

/**
 * A working branch a computer too old to use it is asked to start on waits
 * for that computer's update; `wanted` ends the wait once the branch is cleared.
 */
export function needWorkingBranch(
  options: VersionReach,
  deviceId: string,
  branch: string | undefined,
  name: string,
  wanted?: () => boolean,
): void {
  if (branch && !takesWorkingBranch(options, deviceId))
    throw new ComputerBehindError(
      m.projectsWorkingBranchUpdate({ name, branch }),
      deviceId,
      WORKING_BRANCH_PREPARE,
      wanted,
    );
}

/**
 * A project's account for its working copy there, as the start's project
 * field carries it: an older computer is waited for, never run with
 * another account.
 */
export function workingCopyAccount(
  options: VersionReach,
  deviceId: string,
  repoId: string | null | undefined,
): { account?: string } {
  if (!repoId) return {};
  const project = repoId;
  const account = options.projectAccount?.(project);
  if (!account) return {};
  if (!listsChange(options.devices.version(deviceId)?.changes, FORGE_ACCOUNTS))
    throw new ComputerBehindError(
      m.projectsForgeAccountUpdate({ name: options.deviceName(deviceId) }),
      deviceId,
      FORGE_ACCOUNTS,
      () => !!options.projectAccount?.(project),
    );
  return { account };
}

/**
 * The container runtime of a task's commands, as an order that makes its
 * working copy there carries it: an older computer would make a worktree and
 * run every command on itself, so it is waited for.
 */
export function workingCopyRunsIn(
  options: VersionReach & Pick<PlacedCopiesOptions, "tasks">,
  deviceId: string,
  taskId: string,
): { runsIn?: ContainerRuntime } {
  const runsIn = savedRunsIn(options.tasks.get(taskId)?.runsIn);
  if (!runsIn) return {};
  if (!listsChange(options.devices.version(deviceId)?.changes, PROJECT_RUNS_IN))
    throw new ComputerBehindError(
      // i18n-exempt: served to the first mate, which words it for the captain.
      `${options.deviceName(deviceId)} must be updated before it can run this task's commands in ${RUNTIME_NAMES[runsIn]}.`,
      deviceId,
      PROJECT_RUNS_IN,
    );
  return { runsIn };
}
