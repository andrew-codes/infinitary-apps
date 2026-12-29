import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { FmEvent } from "@shared/events";
import { said, saidLine } from "@shared/i18n/said";
import type { PanelRemoveAnswer } from "@shared/personal/panelRemoval";
import { BUILTIN_SURFACES } from "@shared/surfaces";
import type { ShareHost } from "../listings/shareCommand";
import type { CrewSupervisor } from "../orchestrator/crewSupervisor";
import type { Ticker } from "../orchestrator/ticker";
import type { AppPaths } from "../paths";
import { panelRemovedLine } from "../personal/panelLines";
import { bindPanelRemoval, type PanelRemovalParts } from "../personal/panelRemoval";
import type { PersonalExtensions } from "../personal/personalExtensions";
import type { PersonalStore } from "../personal/personalStore";
import type { ShellPreferencesService } from "../preferences/shellPreferences";
import { PROJECT_PANEL_CONSENT, type ProjectPanels } from "../projectFiles/projectPanels";
import {
  PROJECT_RUNBOOK_CONSENT,
  type ProjectRunbookCards,
  type ProjectRunbooks,
} from "../projectFiles/projectRunbooks";
import type { Runbooks } from "../runbooks/runbooks";
import { AddedListings, WITHDRAWN_CONSENT } from "./addedListings";
import { communityLists } from "./communityLists";
import { ListingIndex } from "./listingIndex";
import { PluginInstaller, readTitle } from "./pluginInstaller";
import type { PluginRecords } from "./pluginRecords";

/**
 * Reconcile staged installs before exposing the installer and binding removal
 * to the same workspace, plugin and runbook owners.
 */
export async function startHomePlugins({
  pluginRecords,
  runbooks,
  projectRunbooks,
  projectPanels,
  paths,
  personalStore,
  supervisor,
  broadcastEvent,
  personal,
  preferences,
  tasks,
  ticker,
  sharing,
  addedChanged,
}: {
  pluginRecords: PluginRecords;
  runbooks: Runbooks;
  /** Runbooks from a project's own folder, whose add card is the host's as an added runbook's is. */
  projectRunbooks?: Pick<ProjectRunbooks, "bindCards" | "add" | "decline">;
  /** Panels from a project's own folder, whose add card is the host's as an added panel's is. */
  projectPanels?: Pick<ProjectPanels, "bindCards" | "add" | "decline">;
  paths: AppPaths;
  personalStore: PersonalStore;
  supervisor: Pick<CrewSupervisor, "cards" | "hostOps">;
  broadcastEvent: (event: FmEvent) => void;
  personal: Pick<
    PersonalExtensions,
    | "refresh"
    | "hasOwnFolder"
    | "offPanel"
    | "snapshot"
    | "remove"
    | "forgetPressed"
    | "forgetSlicePresses"
  >;
  preferences: Pick<ShellPreferencesService, "get" | "clearPanel">;
  tasks: PanelRemovalParts["tasks"];
  ticker: Pick<Ticker, "register" | "now">;
  sharing: {
    /** The stand-in public list an unpackaged run names (`StandIns.listingsUrl`). */
    listUrl: string | undefined;
    /** What the captain made, and their github.com sign-in. */
    made: Pick<ShareHost, "items" | "login">;
  };
  /** Tells every window its rows of added items read differently now. */
  addedChanged: () => void;
}) {
  const titleOf = (id: string) =>
    readTitle(join(paths.pluginsDir, id), id, pluginRecords.get(id)?.kind);
  const added = new AddedListings({
    records: pluginRecords,
    runbooks: {
      servingChanged: () => runbooks.servingChanged(),
      turnBackOn: (id) => {
        // One the policy keeps off or locks stays as the policy has it.
        if (!runbooks.locked(id) && !pluginRecords.blocked().has(id)) runbooks.set(id, true);
      },
    },
    titleOf,
    refresh: () => personal.refresh(),
    cards: {
      raise: (card) => supervisor.cards.hostCards.raiseHostCard(card),
      withdraw: (id, reason) => supervisor.cards.hostCards.withdrawHostCard(id, reason),
    },
    broadcast: broadcastEvent,
    changed: addedChanged,
  });
  const listings = new ListingIndex({
    file: paths.listingsFile,
    ...(sharing.listUrl ? { url: sharing.listUrl } : {}),
    now: ticker.now,
    read: (listed) => added.read(listed),
  });
  // Install by talking (Phase A, A2a): the installer stages a plugin and
  // asks on the host's consent card; the supervisor routes the captain's
  // click on it (a host effect only his click on the card's controls runs).
  const pluginInstaller = new PluginInstaller({
    records: pluginRecords,
    listings,
    ...(pluginRecords.policy ? { policy: pluginRecords.policy } : {}),
    runbooks,
    pluginsDir: paths.pluginsDir,
    stagingDir: paths.pluginsStagingDir,
    checkCacheDir: join(paths.pluginsStagingDir, ".check"),
    store: personalStore,
    cards: {
      raise: (card) => supervisor.cards.hostCards.raiseHostCard(card),
      withdraw: (id, reason) => supervisor.cards.hostCards.withdrawHostCard(id, reason),
      has: (id) => supervisor.cards.has(id),
    },
    broadcast: (event) => broadcastEvent(event),
    refresh: () => personal.refresh(),
    offPanel: (id) => personal.offPanel(id, "installed"),
    hasOwnPanel: (id) => personal.hasOwnFolder(id),
    forgetPresses: (which) => personal.forgetSlicePresses(which),
    // An added plugin may not take the id of an app panel or of one of the
    // captain's own, whether or not the switch has them mounted right now.
    reservedIds: async () => [
      ...BUILTIN_SURFACES.map((surface) => surface.id),
      ...runbooks
        .list()
        .filter((book) => book.path)
        .map((book) => book.id),
      ...(await readdir(paths.personalWorkspaceDir, { withFileTypes: true }).catch(() => []))
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name),
    ],
    panelsOn: () => preferences.get().panels.enabled,
    log: (message) => console.warn(`[infinitary] ${message}`),
  });
  const projectCards: ProjectRunbookCards = {
    raise: (card) => supervisor.cards.hostCards.raiseHostCard(card),
    withdraw: (id, reason) => supervisor.cards.hostCards.withdrawHostCard(id, reason),
    line: (text) => broadcastEvent({ type: "personalized", text }),
  };
  projectRunbooks?.bindCards(projectCards);
  projectPanels?.bindCards(projectCards);
  const removeRunbook = (id: string) =>
    pluginInstaller.install({ source: "path", spec: id, action: "remove" });
  const removePanel = bindPanelRemoval({
    personal,
    pluginInstaller,
    preferences,
    broadcastEvent,
    tasks,
    runbooks,
  });
  /** Removes an added panel by its record, on or off its rail, never one of the captain's own under the same id. */
  const removeAddedPanel = async (id: string): Promise<PanelRemoveAnswer> => {
    const off = await personal.offPanel(id, "installed");
    if (off) return removePanel(id, off);
    const shown = personal.snapshot().extensions.find((panel) => panel.id === id);
    if (shown?.source === "installed" && !shown.runbook) return removePanel(id);
    // Their own panel holds the id, so its place and saved data stay with it.
    const by = pluginRecords.get(id)?.name ?? null;
    const taken = await pluginInstaller.uninstallPanel(id);
    if (!taken.removed) return { removed: false, why: "unknown" };
    const title = taken.title ?? id;
    broadcastEvent({ type: "personalized", text: panelRemovedLine(title, by) });
    return { removed: true, title, committed: false };
  };
  const failed = (id: string) => async (error: unknown) => {
    const why = error instanceof Error ? error.message : String(error);
    const title = await titleOf(id);
    broadcastEvent({
      type: "firstmate_note",
      ...saidLine(said("feedAddedChangeFailed", { title, why })),
    });
  };
  supervisor.hostOps.setPluginConsent({
    add: (id) => {
      // A harmful withdrawal's card names the item it stopped (docs/personal-panels.md, "Updates and withdrawals").
      if (id.startsWith(WITHDRAWN_CONSENT)) {
        const item = id.slice(WITHDRAWN_CONSENT.length);
        void added.turnOn(item).catch(failed(item));
        return;
      }
      // A project runbook's card names its id and the commit it showed (docs/runbooks.md, "From a project").
      if (projectRunbooks && id.startsWith(PROJECT_RUNBOOK_CONSENT)) {
        void projectRunbooks.add(id);
        return;
      }
      // A project panel's card names its switch's id and the commit it showed (docs/project-files.md, "Panels").
      if (projectPanels && id.startsWith(PROJECT_PANEL_CONSENT)) {
        void projectPanels.add(id);
        return;
      }
      void pluginInstaller.add(id).catch((error: unknown) => {
        broadcastEvent({
          type: "firstmate_note",
          text: `Could not add the panel "${id}": ${error instanceof Error ? error.message : String(error)}`,
        });
      });
    },
    decline: (id) => {
      if (id.startsWith(WITHDRAWN_CONSENT)) {
        const item = id.slice(WITHDRAWN_CONSENT.length);
        const removal: Promise<unknown> =
          pluginRecords.get(item)?.kind === "runbook"
            ? removeRunbook(item)
            : removeAddedPanel(item);
        void removal.catch(failed(item));
        return;
      }
      if (projectRunbooks && id.startsWith(PROJECT_RUNBOOK_CONSENT)) projectRunbooks.decline(id);
      else if (projectPanels && id.startsWith(PROJECT_PANEL_CONSENT)) projectPanels.decline(id);
      else void pluginInstaller.decline(id);
    },
  });
  await pluginInstaller.reconcile();
  // Hourly, so a computer that slept or was offline reads within the hour; the reader itself asks once a day.
  // The kept answer is heard again first: a quit may have come between keeping it and acting on it.
  void listings
    .hearKept()
    .then(() => listings.refreshDaily())
    .catch((error: unknown) => console.warn("[infinitary] the shared list was not heard:", error));
  ticker.register("listed-items", 60 * 60 * 1000, () => listings.refreshDaily());
  return {
    listings: communityLists({
      listings,
      installer: pluginInstaller,
      records: pluginRecords,
      made: sharing.made,
      ...(pluginRecords.policy ? { policy: pluginRecords.policy } : {}),
    }),
    pluginInstaller,
    removeRunbook,
    removePanel,
    added: {
      panels: () => added.panels(),
      removePanel: removeAddedPanel,
      update: (id: string) => pluginInstaller.update(id),
      turnOn: (id: string) => added.turnOn(id),
    },
  };
}
