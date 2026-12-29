import { COMMITS_UNDER_READ, type WorkOrderResponse } from "@shared/work";
import type { OwnEarlierAt } from "@shared/workCopies";
import type { CrewMachines } from "../placed/crewMachines";
import type { TaskRecord } from "../storage/taskRecords";
import type { TaskService } from "../tasks/taskService";
import type { ApprovedVersion } from "../workspace/stackedBase";
import type { ChangeLineCount, WorkspaceService } from "../workspace/workspaceService";

type Reading = WorkOrderResponse<"inf:working-copy:revision">;

/**
 * The lines a task's change adds and deletes at `head`, as the merge
 * card's Lines cell shows them (docs/card-authoring.md, "The host's settle
 * facts"). The work under the change is left out: every version there that a
 * merge approval of another task covers, since that work merges on its own,
 * the version the change's record says it started on, whether or not its
 * approval still stands, and the batch the change was rebuilt on, less
 * the change's own earlier versions that batch carried (`changeCountFrom`).
 * What is left is counted from the default branch as the change took it
 * (`stackedBase`), so taking in newer commits from it, or a rebase that
 * replays the work under the change, moves no line into the count.
 *
 * Only the home knows which versions are approved, so for a change on
 * another computer (`there`, with its reading at `head`) it names them, with
 * the commits their merges made, and that computer, which holds the change,
 * counts again. A count it could not take again is undefined, never the
 * first one, which would show the work under the change as its own. An older
 * computer names no commits and its first count stands.
 */
export async function ownChangeLines(
  options: {
    tasks: TaskService;
    workspace: Pick<WorkspaceService, "commitsUnder" | "changeLines">;
    machines?: Pick<CrewMachines, "revision" | "findsReplays">;
  },
  record: TaskRecord,
  read: {
    head: string;
    batchBases: readonly string[];
    /** Those of `batchBases` that carried the change's own earlier versions (`changeCountFrom`). */
    ownEarlier?: readonly OwnEarlierAt[];
    /** The branch counted from in place of the project's own (`WorkspaceService.taskReviewBase`). */
    defaultBranch?: string;
    there?: { machine: string; reading: Reading };
  },
): Promise<ChangeLineCount | Reading["changeLines"] | null> {
  const { tasks, workspace, machines } = options;
  const { head, batchBases, ownEarlier = [], defaultBranch, there } = read;
  const startedOn = tasks.graph.startedOn(record)?.head;
  const commits = there
    ? (there.reading.commitsUnder ?? [])
    : await workspace.commitsUnder(record.repoDir, head, defaultBranch);
  // A replay is a commit under the change, so a change with none there has nothing to look for.
  const seeksReplays =
    commits.length > 0 && (!there || Boolean(machines?.findsReplays?.(there.machine)));
  const versions = new Map<string, ApprovedVersion>();
  for (const version of [
    // An older computer is asked again only about a version it listed itself.
    ...(startedOn && (!there || seeksReplays || commits.includes(startedOn))
      ? [{ head: startedOn }]
      : []),
    ...tasks.graph.approvedAmong(record, commits),
    ...(seeksReplays ? tasks.graph.approvedBeside(record, COMMITS_UNDER_READ) : []),
  ])
    if (version.landed || !versions.has(version.head)) versions.set(version.head, version);
  const named = [...versions.values()].slice(0, COMMITS_UNDER_READ);
  if (!there)
    return workspace.changeLines(
      record.repoDir,
      head,
      named,
      defaultBranch,
      batchBases,
      ownEarlier,
    );
  const { machine, reading } = there;
  if (named.every((version) => version.head === reading.builtOn)) return reading.changeLines;
  const again = await machines
    ?.revision(
      machine,
      record.id,
      head,
      startedOn,
      batchBases,
      undefined,
      undefined,
      named,
      ownEarlier,
    )
    .catch(() => undefined);
  return again?.changeLines;
}
