import type { startHomeFiles } from "../files/homeFiles";
import type { ProjectSetups } from "../workspace/projectSetups";
import type { RepoRegistry } from "../workspace/repoRegistry";
import type { ComputerPort } from "./computers";
import { FOLDER_BUNDLE_CHANGE, folderComputersOf } from "./folders";

/** Lets projects and their setups read a folder on another of the person's computers. */
export function bindHomeFolders({
  computerPort,
  files,
  repos,
  projectSetups,
  homeName,
}: {
  computerPort: Pick<ComputerPort, "at">;
  files: Pick<ReturnType<typeof startHomeFiles>, "computers" | "fetchCopy">;
  repos: Pick<RepoRegistry, "bindFolders">;
  projectSetups: Pick<ProjectSetups, "bindFolders">;
  homeName: () => string;
}): void {
  // A folder on a computer that runs work, added as a project (docs/fleet.md, "A folder on another computer").
  const folderComputers = folderComputersOf(computerPort, () => files.computers());
  repos.bindFolders(folderComputers, (...args) => files.fetchCopy(...args));
  projectSetups.bindFolders({
    at: folderComputers,
    reachable: () =>
      files
        .computers()
        .filter(
          (computer) =>
            computer.inReach && computerPort.at(computer.id).supports(FOLDER_BUNDLE_CHANGE),
        ),
    homeName,
  });
}
