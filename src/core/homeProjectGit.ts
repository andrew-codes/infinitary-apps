import { join, resolve } from "node:path";
import type { KnownForgeHost } from "@shared/forge";
import { branchWorkGoesInto } from "@shared/workingBranch";
import { homeCopyKeeper } from "./computers/computers";
import { type GitRouteHandle, isRepository, openGitRoute } from "./forge/gitEndpoint/openGitRoute";
import type { ForgeSignIns } from "./forge/signIns";
import type { HostAppInfo } from "./host";
import type { AppPaths } from "./paths";
import type { TaskService } from "./tasks/taskService";
import type { RepoRegistry } from "./workspace/repoRegistry";

export function homeProjectWorkspace(
  paths: AppPaths,
  knownHosts: () => KnownForgeHost[],
  tasks: () => TaskService,
  repos: () => RepoRegistry,
) {
  return homeCopyKeeper(
    paths,
    knownHosts,
    (repoDir, taskId) =>
      branchWorkGoesInto(
        taskId ? tasks().get(taskId) : undefined,
        repos()
          .list()
          .find((repo) => resolve(repo.path) === resolve(repoDir)),
      ),
    // Settled before the start makes its copy (`TaskPlacement.settleRunsIn`).
    (taskId) => Boolean(tasks().get(taskId)?.runsIn),
  );
}

export function openHomeProjectGit(app: HostAppInfo, paths: AppPaths, forgeSignIns: ForgeSignIns) {
  // Every child's git reaches a host the app signs in to through the app's
  // git endpoint, which alone adds the sign-in (docs/forge.md, "Crew git
  // through the app"); opened before any child starts.
  return openGitRoute({
    dir: paths.gitEndpointDir,
    helper: app.packaged
      ? join(app.resourcesDir, "git-credential-infinitary")
      : join(app.appDir, "resources", "git-credential-infinitary"),
    signIns: forgeSignIns,
    packaged: app.packaged,
    resetHosts: () => forgeSignIns.gitHosts(),
  });
}

export function attachHomeProjectGit(
  gitRoute: GitRouteHandle,
  tasks: TaskService,
  repos: RepoRegistry,
) {
  // What a task's push may move (docs/forge.md, "Crew git through the app"):
  // its recorded branch and each branch it named through the app by
  // opening a change from it; a closed task's key opens nothing.
  gitRoute.attach({
    ownedBranches: (taskId) => {
      const task = tasks.get(taskId);
      const declared = tasks
        .changesFor(taskId)
        .filter((change) => change.raisedBy.task === taskId)
        .map((change) => change.head.branch);
      return [...(task?.branch ? [task.branch] : []), ...declared];
    },
    workingBranches: (forgeHost, repository) =>
      repos
        .list()
        .flatMap((repo) =>
          repo.workingBranch && isRepository(repo.origin ?? undefined, forgeHost, repository)
            ? [repo.workingBranch]
            : [],
        ),
    // A task's project, its fork included, else the project at this
    // repository: its requests use that project's account alone.
    accountFor: (owner, forgeHost, repository) => {
      const of = (repo: { forgeAccount?: string | undefined }) =>
        repo.forgeAccount ? { account: repo.forgeAccount } : {};
      const repoId = owner.kind === "task" ? tasks.get(owner.taskId)?.repoId : undefined;
      const own = repoId ? repos.get(repoId) : undefined;
      if (own?.host?.name === forgeHost) return of(own);
      const named = repos
        .list()
        .find((repo) => isRepository(repo.origin ?? undefined, forgeHost, repository));
      return named ? of(named) : repos.cloningAccount(forgeHost, repository);
    },
  });
  tasks.onChange((change) => {
    for (const taskId of change.removed) gitRoute.endpoint.revoke(taskId);
    for (const taskId of change.taskIds) {
      const status = tasks.get(taskId)?.status;
      if (status === "done" || status === "dropped") gitRoute.endpoint.revoke(taskId);
    }
  });
}
