import { said } from "@shared/i18n/said";
import { TaskService } from "../tasks/taskService";
import { gitFailure } from "../workspace/git";
import type { CrewCore } from "./crewCore";
import type { TaskRuntime } from "./crewRuntime";
import type { PersonalLiveDelegate } from "./crewSupervisorOptions";

/**
 * The end of a live crewmate turn (Step 4): stamp, lint and commit. The
 * commit and the lint land on the task's timeline (never the feed). It
 * answers whether the turn's work is saved, so only a saved report routes;
 * a commit that fails tells the Firstmate instead (`commitFailed`).
 */
export async function commitLiveTurn(
  core: CrewCore,
  task: TaskRuntime,
  report: string,
  personal: PersonalLiveDelegate,
): Promise<boolean> {
  try {
    const commit = await personal.commitTurn(task.id, report);
    if (!core.options.tasks.get(task.id)) return false;
    if (commit.committed && commit.sha) {
      core.options.tasks.note(
        task.id,
        commit.touched.length > 0
          ? said("recordNoteCrewCommittedPersonalTouched", {
              sha: commit.sha.slice(0, 7),
              files: commit.touched.join(", "),
            })
          : said("recordNoteCrewCommittedPersonal", { sha: commit.sha.slice(0, 7) }),
        { news: true, data: { commit: commit.sha, touched: commit.touched } },
      );
    }
    if (commit.findings.length > 0) {
      const summary = commit.findings
        .slice(0, 8)
        .map((finding) => `${finding.severity} ${finding.file}:${finding.line} ${finding.rule}`)
        .join("; ");
      core.options.tasks.note(
        task.id,
        said("recordNoteCrewLintAtCommit", { count: commit.findings.length, summary }),
        { news: false, data: { findings: commit.findings } },
      );
    }
  } catch (caught) {
    commitFailed(core, task, caught);
    return false;
  }
  return true;
}

/**
 * A turn's commit failed (FI3-1218): what the crewmate changed is saved in
 * the workspace but not committed, so the task stays open - never done
 * and "built in place". Git's words go on the timeline (its whole error in
 * the note's data) and to the Firstmate, whose steer starts the crewmate's
 * next turn; that turn's report commits again. The idle ladder watches
 * the open task as any other.
 */
function commitFailed(core: CrewCore, task: TaskRuntime, caught: unknown): void {
  const record = core.options.tasks.get(task.id);
  if (!record) return;
  const reason = gitFailure(caught);
  core.options.tasks.note(task.id, said("recordNoteCrewPersonalCommitFailed", { reason }), {
    news: true,
    data: { commitFailed: caught instanceof Error ? caught.message : String(caught) },
  });
  if (TaskService.isClosed(record)) return;
  core.routeCrewEvent(
    task.id,
    {
      facts: {
        kind: "commit-failed",
        task: { id: task.id, title: task.title },
        crewmate: task.crewmate,
        error: reason,
      },
    },
    "agent",
  );
}
