import type { FmEvent } from "@shared/events";
import type { PersonalSnapshot } from "@shared/personal/manifest";
import {
  type OffPanel,
  type PanelRemoveAnswer,
  type RemovablePanelSource,
  sameOffPanel,
} from "@shared/personal/panelRemoval";
import { builtinSurface } from "@shared/surfaces";
import { panelRemovedLine, personalPanelRemovedLine } from "./panelLines";
import type { PersonalRemoval } from "./personalExtensions";

/**
 * Removing one of the captain's panels: the one owner behind every door -
 * the first mate's `personalize remove`, a Settings row and the main
 * window's remove zone (`inf:plugins:remove`) - so each takes away the
 * same things and leaves the same feed line (docs/personal-panels.md, "Fix
 * forward, remove").
 *
 * A panel built in the personal workspace leaves it in one commit with its
 * saved data (`PersonalExtensions.remove`); one added from elsewhere goes
 * with its files, its record and its saved data (`PluginInstaller.uninstallPanel`).
 * Shared data and layout records stay while another panel owns them. The app's own
 * panels and a runbook's are never removed here: the first mate hides the
 * one and points to Runbooks for the other, and the window offers neither.
 * Only an id the core serves as a panel now reaches the disk.
 */
export type PanelRemovalDeps = {
  personal: () => PersonalSnapshot;
  offPanel?: (id: string, source: RemovablePanelSource) => Promise<OffPanel | null>;
  removePersonal: (id: string, confirm?: OffPanel) => Promise<PersonalRemoval>;
  uninstallPlugin: (
    id: string,
    confirm?: OffPanel,
  ) => Promise<{ removed: boolean; keptSharedState?: boolean }>;
  clearPanel: (id: string) => void;
  /** Forgets the captain's press in the panel (`PersonalExtensions.forgetPressed`). */
  forgetPress: (source: RemovablePanelSource, id: string) => void;
  runbookOwnsLayout?: (id: string) => boolean;
  broadcastEvent: (event: FmEvent) => void;
  /** A task's key and title, to name the one building a panel. */
  task?: (id: string) => { key: string; title: string } | undefined;
};

export async function removePanel(
  deps: PanelRemovalDeps,
  id: string,
  confirmed?: OffPanel,
): Promise<PanelRemoveAnswer> {
  // General names the source as well as the id: an own panel can shadow an
  // added panel without giving either row authority over the other's files.
  const panel = confirmed
    ? await deps.offPanel?.(id, confirmed.source)
    : deps.personal().extensions.find((entry) => entry.id === id);
  if (!panel || (confirmed && (!("identity" in panel) || !sameOffPanel(panel, confirmed))))
    return { removed: false, why: "unknown" };
  if ("runbook" in panel && panel.runbook) return { removed: false, why: "runbook" };
  const keepsLayout = () => builtinSurface(id) || deps.runbookOwnsLayout?.(id);
  if (panel.source === "installed") {
    const taken = await deps.uninstallPlugin(id, confirmed);
    if (!taken.removed) return { removed: false, why: "unknown" };
    deps.forgetPress("installed", id);
    if (!taken.keptSharedState && !keepsLayout()) deps.clearPanel(id);
    deps.broadcastEvent({ type: "personalized", text: panelRemovedLine(panel.title, panel.by) });
    return {
      removed: true,
      title: panel.title,
      committed: false,
      ...(taken.keptSharedState ? { keptSharedState: true } : {}),
    };
  }
  const result = await deps.removePersonal(id, confirmed);
  if (result.building) {
    const task = deps.task?.(result.building);
    return {
      removed: false,
      why: "building",
      title: panel.title,
      task: { id: result.building, ...(task ? { key: task.key, title: task.title } : {}) },
    };
  }
  if (!result.removed) return { removed: false, why: "unknown" };
  deps.forgetPress("yours", id);
  if (!result.keptSharedState && !keepsLayout()) deps.clearPanel(id);
  deps.broadcastEvent({ type: "personalized", text: personalPanelRemovedLine(panel.title) });
  return {
    removed: true,
    title: panel.title,
    committed: result.committed,
    ...(result.keptSharedState ? { keptSharedState: true } : {}),
  };
}

/** The core's parts that `removePanel` reads and changes, as `createServices` holds them. */
export type PanelRemovalParts = {
  personal: {
    snapshot: () => PersonalSnapshot;
    offPanel: (id: string, source: RemovablePanelSource) => Promise<OffPanel | null>;
    remove: (id: string, confirm?: OffPanel) => Promise<PersonalRemoval>;
    forgetPressed: (source: RemovablePanelSource, id: string) => void;
  };
  pluginInstaller: {
    uninstallPanel: (
      id: string,
      confirm?: OffPanel,
    ) => Promise<{ removed: boolean; keptSharedState?: boolean }>;
  };
  runbooks?: { ownsPanelLayout: (id: string) => boolean };
  preferences: { clearPanel: (id: string) => unknown };
  broadcastEvent: (event: FmEvent) => void;
  tasks: { get: (id: string) => { key: string; title: string } | undefined | null };
};

export function bindPanelRemoval(parts: PanelRemovalParts) {
  return (id: string, confirmed?: OffPanel) => removePanel(panelRemovalDeps(parts), id, confirmed);
}

export function panelRemovalDeps(parts: PanelRemovalParts): PanelRemovalDeps {
  return {
    personal: () => parts.personal.snapshot(),
    removePersonal: (id, confirm) => parts.personal.remove(id, confirm),
    offPanel: (id, source) => parts.personal.offPanel(id, source),
    uninstallPlugin: (id, confirm) => parts.pluginInstaller.uninstallPanel(id, confirm),
    runbookOwnsLayout: (id) => parts.runbooks?.ownsPanelLayout(id) ?? false,
    clearPanel: (id) => {
      parts.preferences.clearPanel(id);
    },
    forgetPress: (source, id) => parts.personal.forgetPressed(source, id),
    broadcastEvent: parts.broadcastEvent,
    task: (id) => {
      const task = parts.tasks.get(id);
      return task ? { key: task.key, title: task.title } : undefined;
    },
  };
}
