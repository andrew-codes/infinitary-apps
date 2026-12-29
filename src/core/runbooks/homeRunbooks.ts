import { join } from "node:path";
import type { KnownForgeHost } from "@shared/forge";
import { desktopConventions } from "@shared/platform";
import { BATCHED_PULL_REQUESTS_OFFER, FSEVENTSD_WATCH_OFFER } from "@shared/runbooks";
import type { HostCapabilities } from "../host";
import type { AppPaths } from "../paths";
import { PluginRecords } from "../plugins/pluginRecords";
import type { ManagedPolicyOwner } from "../policy/managedPolicy";
import { ProjectPanels } from "../projectFiles/projectPanels";
import { ProjectRunbooks } from "../projectFiles/projectRunbooks";
import type { StartTimings } from "../startTimings";
import type { AppDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";
import { RepoRegistry } from "../workspace/repoRegistry";
import { readProjectSshHosts, readSshHostNames } from "../workspace/sshHostName";
import { Runbooks } from "./runbooks";

/**
 * The home's settings, plugin records, runbooks and project registry
 * (docs/runbooks.md, docs/forge.md), wired in boot order so SSH host aliases
 * and active batch offers are ready before forges stamp the projects.
 */
export async function startHomeRunbooks({
  db,
  host,
  paths,
  runbookSource,
  policy,
  knownHosts,
  startTimings,
}: {
  db: AppDatabase;
  host: Pick<HostCapabilities, "app">;
  paths: Pick<
    AppPaths,
    "pluginsDir" | "personalWorkspaceDir" | "fleetDir" | "userData" | "installedCacheDir"
  >;
  runbookSource: string;
  policy: Pick<ManagedPolicyOwner, "current" | "subscribe">;
  knownHosts: () => KnownForgeHost[];
  startTimings: Pick<StartTimings, "mark">;
}) {
  const settings = new SettingsStore(db, desktopConventions(host.app.platform).dictationKey);
  const pluginRecords = new PluginRecords(db, Date.now, () => policy.current());
  const runbooks = new Runbooks(
    join(runbookSource, "resources/runbooks"),
    settings,
    () => pluginRecords.installedDirs("runbook", paths.pluginsDir),
    join(paths.personalWorkspaceDir, "runbooks"),
    // Batched pull requests stay offered while a project still uses them (docs/runbooks.md, "Built-ins").
    (offer) =>
      offer === BATCHED_PULL_REQUESTS_OFFER
        ? repos
            .list()
            .filter((repo) => repo.kind !== "personal" && repo.delivery === "queue-pr")
            .map((repo) => repo.name)
        : [],
    () => !policy.current().effective.disablePersonalResources,
    () => policy.current().effective.runbooks,
    (computer) => pluginRecords.blocked(computer),
    { stopped: () => pluginRecords.stopped(), view: (id) => pluginRecords.view(id) },
  );
  // Runbooks from a project's own folder (docs/runbooks.md, "From a project"); the project files' reader reads them.
  const projectRunbooks = new ProjectRunbooks({
    root: join(paths.userData, "project-runbooks"),
    repository: (repoId) => {
      const repo = repos.get(repoId);
      return repo && repo.kind !== "personal"
        ? { id: repo.id, name: repo.name, path: repo.path }
        : undefined;
    },
    projectOf: (repoId) => {
      const project = repos.projectOf(repoId);
      return project && { id: project.id, name: project.name };
    },
    cacheRoot: paths.installedCacheDir,
    now: Date.now,
  });
  // Panels from a project's own folder (docs/project-files.md, "Panels"), read beside its runbooks.
  const projectPanels = new ProjectPanels({
    root: join(paths.userData, "project-panels"),
    cacheRoot: paths.installedCacheDir,
    repository: (repoId) => {
      const repo = repos.get(repoId);
      return repo && repo.kind !== "personal"
        ? { id: repo.id, name: repo.name, path: repo.path }
        : undefined;
    },
    projectOf: (repoId) => {
      const project = repos.projectOf(repoId);
      return project && { id: project.id, name: project.name };
    },
    now: Date.now,
  });
  projectRunbooks.bindBuiltins(
    runbooks.builtins().map(({ id, name }) => ({ id, name })),
    (id) => runbooks.projectMayReplace(id),
  );
  runbooks.bindProjects(projectRunbooks, () => !policy.current().effective.disableRepositorySkills);
  policy.subscribe(() => runbooks.policyChanged());
  startTimings.mark("settings-runbooks");
  const repos = new RepoRegistry(db, paths.fleetDir, {
    settings,
    appDataDir: paths.userData,
    knownHosts,
    readSshHosts: readSshHostNames,
    batchesOffered: () => runbooks.offers().has(BATCHED_PULL_REQUESTS_OFFER),
  });
  // Before the forges below stamp the projects already here.
  await readProjectSshHosts(repos.list());
  // Before the runbook is kept on below: that start reads the project list,
  // and the registry would keep the answer it read before the runbook went on.
  runbooks.subscribe(() => repos.runbooksChanged());
  // Every resource refresh asks this; offers() answers from the runbooks' kept scan.
  let fseventsdWatched = runbooks.offers().has(FSEVENTSD_WATCH_OFFER);
  runbooks.subscribe(() => {
    fseventsdWatched = runbooks.offers().has(FSEVENTSD_WATCH_OFFER);
  });
  // Someone already batching keeps the runbook on after the update that started it off.
  runbooks.keepOffersInUse();
  startTimings.mark("projects");
  return {
    settingsAndRunbooks: {
      settings,
      dictation: await settings.openDictation(paths.userData),
      runbooks,
    },
    pluginRecords,
    projectRunbooks,
    projectPanels,
    repos,
    fseventsdWatched: () => fseventsdWatched,
  };
}
