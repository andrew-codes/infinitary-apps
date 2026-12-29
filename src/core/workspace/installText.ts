import { type Said, said } from "@shared/i18n/said";
import { NODE_MODULES_LEADS_OUT } from "./linkOut";
import type { DependencyInstall } from "./workspaceService";

/**
 * The timeline line for a dependency install: a commission's (WI-7), or a moved task's where it
 * runs now, as a fact the record words in the reader's language.
 */
export function installSaid(install: Exclude<DependencyInstall, { outcome: "skipped" }>): Said {
  const seconds = `${Math.max(1, Math.round(install.ms / 1000))}s`;
  switch (install.outcome) {
    case "offline":
      return said("recordNoteCrewDependenciesInstalled", { seconds });
    case "online":
      return said("recordNoteCrewDependenciesFetched", { seconds });
    case "failed":
      if (install.error === NODE_MODULES_LEADS_OUT)
        return said("recordNoteCrewDependenciesLeadOut");
      return said("recordNoteCrewDependenciesFailed", { error: install.error });
  }
}
