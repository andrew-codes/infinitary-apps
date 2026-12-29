import { isPullRepair } from "@shared/routingPolicy";
import type { TaskRecord } from "../storage/taskRecords";
import type { RepoRegistry } from "../workspace/repoRegistry";
import { deliverableOf } from "./workShape";

/**
 * Whether a task's crewmate is given `github_read` and `github_write`, read
 * by the session that hands them out (`forgeToolHooks`) and by the gateway
 * before it names one of them. A task on the personal workspace, or one that
 * repairs its project's folder in place, has neither.
 */
export function holdsGithubPair(
  record: TaskRecord | undefined,
  repos: Pick<RepoRegistry, "get">,
): boolean {
  if (record?.repoId && repos.get(record.repoId)?.kind === "personal") return false;
  const shape = record?.shape;
  if (shape?.unsafe_data_reader === true || shape?.in_place === undefined) return true;
  return deliverableOf(record) === "operation" || isPullRepair(shape.in_place);
}
