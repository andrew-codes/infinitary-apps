import type { PluginCapabilities } from "@shared/plugins/manifest";
import { PROJECT_PANELS_FOLDER, type ProjectFileFault } from "@shared/projectFiles";
import { projectPanelFolderNamed } from "@shared/projectPanels";
import { PERSONAL_ENTRY_FILES } from "../personal/compiler";
import { checkPluginTree } from "../plugins/installTree";
import { runbookPath } from "../runbooks/runbookFiles";
import { listFolders, type RunbookFolderListing } from "./runbookFolders";

/** The panel folders at a commit, those in `first` (the ones already added) first; any past the cap is a fault. */
export function listPanelFolders(
  repoDir: string,
  commit: string,
  first: ReadonlySet<string> = new Set(),
): Promise<RunbookFolderListing> {
  return listFolders(repoDir, commit, PROJECT_PANELS_FOLDER, first, projectPanelFolderNamed);
}

/**
 * A panel from a repository's own `.infinitary` folder checked as an added
 * panel is (docs/project-files.md, "Panels"): its manifest, the imports the
 * compiler admits, the lint's refusals, its card views, and no server code.
 * What it asks for is what its add card names.
 */
export type CheckedProjectPanel = { title: string; capabilities: PluginCapabilities };

/**
 * Checks one panel written out at `dir`, shown as `shownId`; `at` is its
 * folder's path in the repository, which a refusal's fault names. A tree
 * holding server.ts is refused by that file's name.
 */
export async function checkProjectPanel(
  dir: string,
  shownId: string,
  cacheRoot: string,
  at: string,
): Promise<{ panel: CheckedProjectPanel } | { faults: ProjectFileFault[]; error: string }> {
  const checked = await checkPluginTree(dir, shownId, cacheRoot, { inProject: true });
  if ("refusal" in checked) {
    // The installer words every refusal in English as a clause (pluginInstaller.ts); this only capitalizes it.
    const error = checked.refusal.charAt(0).toUpperCase() + checked.refusal.slice(1);
    const server = checked.refusal.includes(PERSONAL_ENTRY_FILES.server);
    return {
      faults: [
        server
          ? { kind: "unknown-file", path: `${at}/${PERSONAL_ENTRY_FILES.server}` }
          : { kind: "invalid", path: `${at}/manifest.json`, field: "(panel)" },
      ],
      error,
    };
  }
  return {
    panel: {
      title: (checked.manifest.title ?? shownId).slice(0, 100),
      capabilities: checked.capabilities,
    },
  };
}

/** The folder a runbook's manifest lists a panel at, inside the runbook's folder; throws for one outside it. */
export function runbookPanelDir(runbookDir: string, folder: string): string {
  return runbookPath(runbookDir, folder.replace(/^\.\//, "").replace(/\/+$/, ""));
}
