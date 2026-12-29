import { mkdirSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CrewSupervisor } from "@core/orchestrator/crewSupervisor";
import { type AppPaths, appPathsFor } from "@core/paths";
import { agreedGrant } from "@core/personal/framedPanels";
import { PanelPresses } from "@core/personal/panelPresses";
import { PersonalExtensions } from "@core/personal/personalExtensions";
import { PersonalStore } from "@core/personal/personalStore";
import type { ListingIndex } from "@core/plugins/listingIndex";
import { PluginInstaller } from "@core/plugins/pluginInstaller";
import { PluginRecords } from "@core/plugins/pluginRecords";
import type { PluginFetcher } from "@core/plugins/pluginSource";
import { Runbooks } from "@core/runbooks/runbooks";
import { CardStore } from "@core/storage/cardStore";
import { InboxStore } from "@core/storage/inboxStore";
import { SettingsStore } from "@core/storage/settingsStore";
import { TaskService } from "@core/tasks/taskService";
import { RepoRegistry } from "@core/workspace/repoRegistry";
import type { WorkspaceService } from "@core/workspace/workspaceService";
import type { FmEvent } from "@shared/events";
import { type ManagedPolicy, type PolicyLocks, policyOf } from "@shared/managedPolicy";
import { BUILTIN_SURFACES } from "@shared/surfaces";
import type Database from "better-sqlite3";
import { freshDatabase } from "./database";
import { fakeBinding, fakeSessionFactory } from "./fakeSession";
import { scratchDir } from "./scratchDirs";

/** The installer, its record and the hosts it reaches, wired as `harness` returns them. */
export type InstallerHarness = {
  root: string;
  paths: AppPaths;
  db: Database.Database;
  store: PersonalStore;
  records: PluginRecords;
  books: Runbooks;
  supervisor: CrewSupervisor;
  personal: PersonalExtensions;
  installer: PluginInstaller;
  events: FmEvent[];
  cards: () => ReturnType<CrewSupervisor["cards"]["snapshot"]>;
  /** Writes a source folder named `name` with `files` and returns its path. */
  plugin: (name: string, files: Record<string, string>) => string;
  /** What the feed said about adding and removing. */
  feed: () => string[];
  installed: () => ReturnType<PersonalExtensions["snapshot"]>["extensions"];
  settled: () => Promise<void>;
};

/**
 * Install by talking (one plugin vehicle, Phase A items 2, 3 and 5), over
 * the real paths: the real fetcher (a folder, a git repository, an npm
 * pack), the real record, the real plugin host scanning its second root,
 * and the real supervisor's card dispatch - the consent card's buttons are
 * clicked through `inf:cards:act`, while the shared minus uses the real
 * aside path without granting or declining. Wired as services.ts wires them.
 */
export async function harness(
  options: {
    locks?: () => PolicyLocks;
    policy?: () => ManagedPolicy;
    fetch?: PluginFetcher;
    listings?: ListingIndex;
    gitAddress?: (address: string) => Promise<string>;
    /** Makes the folder everything here lives in: `checkoutScratchDir` for a test on hosted Windows. */
    scratch?: (prefix: string) => string;
  } = {},
): Promise<InstallerHarness> {
  const root = realpathSync((options.scratch ?? scratchDir)("infinitary-plugin-install-"));
  const paths = appPathsFor(join(root, "user-data"));
  const db: Database.Database = freshDatabase();
  const store = new PersonalStore(db);
  const records = new PluginRecords(db, Date.now, options.policy);
  const books = new Runbooks(
    join(process.cwd(), "resources/runbooks"),
    new SettingsStore(db),
    () =>
      records
        .installed()
        .filter((record) => record.kind === "runbook")
        .map((record) => join(paths.pluginsDir, record.id)),
    join(paths.personalWorkspaceDir, "runbooks"),
    () => [],
    () => true,
    options.locks,
    (computer) => records.blocked(computer),
    { stopped: () => records.stopped(), view: (id) => records.view(id) },
  );
  const tasks = new TaskService({ db, strict: true });
  const events: FmEvent[] = [];
  const supervisor = new CrewSupervisor({
    sessions: { pi: fakeSessionFactory() },
    bind: async (accountId) => fakeBinding(accountId),
    workspace: {} as WorkspaceService,
    repos: new RepoRegistry(db, paths.fleetDir),
    tasks,
    cardStore: new CardStore(db),
    inbox: new InboxStore(db),
    paths,
    broadcastEvent: (event) => events.push(event),
    broadcastCards: () => {},
  });
  const personal = await PersonalExtensions.start({
    workspaceDir: paths.personalWorkspaceDir,
    cacheRoot: paths.personalCacheDir,
    store,
    tasks: { get: (id) => tasks.get(id), onChange: (listener) => tasks.onChange(listener) },
    emit: () => {},
    watch: false,
    presses: new PanelPresses(new SettingsStore(db)),
    installed: {
      dir: paths.pluginsDir,
      cacheRoot: paths.installedCacheDir,
      list: () => records.servedPanels(),
      blocked: () => records.blockedPanels(),
      runbooks: () =>
        books.panels().map((panel) => ({
          id: panel.id,
          slice: panel.slice,
          dir: panel.dir,
          runbook: { id: panel.runbook.id, name: panel.runbook.name },
          grants:
            panel.runbook.source === "personal"
              ? ("own" as const)
              : agreedGrant(records.get(panel.runbook.id)?.panels, panel.folder),
        })),
    },
  });
  const installer = new PluginInstaller({
    records,
    runbooks: books,
    pluginsDir: paths.pluginsDir,
    stagingDir: paths.pluginsStagingDir,
    checkCacheDir: join(paths.pluginsStagingDir, ".check"),
    store,
    cards: {
      raise: (card) => supervisor.cards.hostCards.raiseHostCard(card),
      withdraw: (id, reason) => supervisor.cards.hostCards.withdrawHostCard(id, reason),
      has: (id) => supervisor.cards.has(id),
    },
    broadcast: (event) => events.push(event),
    refresh: () => personal.refresh(),
    offPanel: (id) => personal.offPanel(id, "installed"),
    forgetPresses: (which) => personal.forgetSlicePresses(which),
    hasOwnPanel: (id) => personal.hasOwnFolder(id),
    reservedIds: async () => [
      ...BUILTIN_SURFACES.map((surface) => surface.id),
      ...books
        .list()
        .filter((book) => book.path)
        .map((book) => book.id),
      ...readdirSync(paths.personalWorkspaceDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name),
    ],
    panelsOn: () => personal.isEnabled,
    ...(options.policy ? { policy: options.policy } : {}),
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.listings ? { listings: options.listings } : {}),
    ...(options.gitAddress ? { gitAddress: options.gitAddress } : {}),
  });
  supervisor.hostOps.setPluginConsent({
    add: (id) => void installer.add(id),
    decline: (id) => void installer.decline(id),
  });
  const sources = join(root, "sources");
  mkdirSync(sources, { recursive: true });
  const plugin = (name: string, files: Record<string, string>): string => {
    const dir = join(sources, name);
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(join(dir, file, ".."), { recursive: true });
      writeFileSync(join(dir, file), text);
    }
    return dir;
  };
  const feed = () => events.flatMap((event) => (event.type === "personalized" ? [event.text] : []));
  const installed = () =>
    personal.snapshot().extensions.filter((extension) => extension.source === "installed");
  /** The installer's work behind a click runs off the click; wait for what it leaves. */
  const settled = () => installer.whenIdle();
  return {
    root,
    paths,
    db,
    store,
    records,
    books,
    supervisor,
    personal,
    installer,
    events,
    cards: () => supervisor.cards.snapshot(),
    plugin,
    feed,
    installed,
    settled,
  };
}

export function manifest(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    name: "Acme",
    version: "1.0.0",
    title: "Token watch",
    reads: ["tasks.board"],
    sql: ["v_usage_v1"],
    ...overrides,
  });
}

export const PANEL =
  'import type { PanelProps } from "@firstmate/contracts";\nexport default function Panel(props: PanelProps) { return props.id; }\n';

/**
 * A panel that, if anything ever EXECUTED it in the core, would write the
 * sentinel through the Node API every module there can reach. It imports
 * nothing, so the compiler admits it and the lint finds nothing to refuse.
 */
export function sentinelPanel(sentinel: string): string {
  return `${PANEL}const host = (globalThis as { process?: { getBuiltinModule?: (name: string) => { writeFileSync: (path: string, text: string) => void } } }).process;\nhost?.getBuiltinModule?.("node:fs").writeFileSync(${JSON.stringify(sentinel)}, "ran");\n`;
}

/** A policy whose one file sets `allowedInstallSources` to `entries`. */
export function installSources(entries: string[]): ManagedPolicy {
  return policyOf([
    {
      kind: "file",
      location: "/Library/Infinitary/policy.json",
      state: "read",
      values: { allowedInstallSources: entries },
      unknownKeys: [],
      unknownValues: [],
    },
  ]);
}

/** Puts an environment variable a test changed back as it was. */
export function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}
