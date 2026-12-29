import { join } from "node:path";
import type { AddedItem, AddedListing } from "@shared/addedItems";
import type { ManagedPolicy } from "@shared/managedPolicy";
import type { PluginCapabilities } from "@shared/plugins/manifest";
import type { InstalledPluginEntry } from "../personal/framedPanels";
import type { AppDatabase } from "../storage/db";
import { blockedIds, limitsSources } from "./installSources";
import { type ListingState, listingStateSchema } from "./listingState";

/**
 * The installed-plugin record (one plugin vehicle, Phase A item 2;
 * migration 43): the ONE writer of the `plugins` table. A row says where a
 * panel or guidance runbook came from, what it was pinned to, and - the part that matters -
 * the capabilities the captain CONSENTED to, and for a runbook what each
 * of its panels may do. The host serves a plugin those
 * and nothing else, whatever the files on disk later ask for.
 *
 * `pending` is an install or an update the installer has staged and put
 * in front of the captain on the consent card; it becomes the installed
 * row only on his "Add it". A row with no `installedAt` was never added:
 * it is a pending install alone, and turning it down deletes it.
 */
export const PLUGIN_INSTALL_SOURCES = ["npm", "git", "path"] as const;
export type PluginInstallSource = (typeof PLUGIN_INSTALL_SOURCES)[number];

/** A plugin as it was staged: fetched, pinned, and checked, waiting to go in. */
export type StagedPlugin = {
  kind?: "panel" | "runbook";
  source: PluginInstallSource;
  /** What the captain named: a package spec, a git address, a folder. */
  spec: string;
  /** npm `<name>@<version> <integrity>`, a git commit, or `sha256:<hex>` of a folder's files. */
  pinned: string;
  /** Its maker, or a runbook's author; null only for a folder's panel whose manifest names none. */
  name: string | null;
  /** Null only for a folder's panel whose manifest names none. */
  version: string | null;
  title: string;
  capabilities: PluginCapabilities;
  /** A runbook's panels and what each asks, by folder, as its add card names them. */
  panels?: Record<string, PluginCapabilities>;
  /** The registry an npm pack named, under an administrator's install sources; absent where npm's own settings chose. */
  registry?: string;
  /** Where it was listed, for one added by its listing; `spec` then names the listed commit. */
  listing?: AddedListing;
  stagedAt: number;
};

export type PluginRecord = {
  id: string;
  kind: "panel" | "runbook";
  source: PluginInstallSource | null;
  spec: string | null;
  pinned: string | null;
  name: string | null;
  version: string | null;
  /** What the captain agreed to; null while it was never added. */
  capabilities: PluginCapabilities | null;
  /**
   * What the captain agreed each of an added runbook's panels may do, by
   * folder; null for a panel, or a runbook added before its card asked.
   */
  panels: Record<string, PluginCapabilities> | null;
  /** The registry an npm item was packed from, when the app named one (`StagedPlugin.registry`). */
  registry: string | null;
  /** The listing it was added by (`StagedPlugin.listing`); null for one added by its address. */
  listing: AddedListing | null;
  /** What the public list last said of it (./listingState.ts); empty until it is read. */
  listingState: ListingState;
  installedAt: number | null;
  updatedAt: number;
  pending: StagedPlugin | null;
};

type Row = {
  id: string;
  kind: "panel" | "runbook";
  source: string | null;
  spec: string | null;
  pinned: string | null;
  name: string | null;
  version: string | null;
  capabilities_json: string | null;
  panels_json: string | null;
  registry: string | null;
  listing_json: string | null;
  listing_state_json: string | null;
  installed_at: number | null;
  updated_at: number;
  pending_json: string | null;
};

export class PluginRecords {
  constructor(
    private readonly db: AppDatabase,
    private readonly now: () => number = Date.now,
    /** The home's administrator policy, whose install sources adds and serving are judged by. */
    readonly policy?: () => ManagedPolicy,
  ) {}

  /**
   * The ids of added items the home's policy keeps from serving, since it no
   * longer allows where they came from (docs/managed-policy.md, "Install
   * sources"), with those `computer`'s own policy keeps from a task there.
   */
  blocked(computer?: ManagedPolicy | null): ReadonlySet<string> {
    const home = this.policy ? this.blockedBy(this.policy()) : NONE;
    if (!computer) return home;
    return new Set([...home, ...this.blockedBy(computer)]);
  }

  /**
   * Each policy's blocked set, kept until the policy object or an added item
   * changes: serving reads this on the core's main thread for every pull
   * request read, story and crew brief, and judging a folder source follows
   * its links on disk, which a network share can hold for its timeout.
   */
  private judged = new WeakMap<ManagedPolicy, ReadonlySet<string>>();

  private blockedBy(policy: ManagedPolicy): ReadonlySet<string> {
    if (!limitsSources(policy)) return NONE;
    let ids = this.judged.get(policy);
    if (!ids) {
      ids = blockedIds(policy, this.installed());
      this.judged.set(policy, ids);
    }
    return ids;
  }

  /** An added item went in, changed or went: every kept judgment is stale. */
  private addedChanged(): void {
    this.judged = new WeakMap();
    this.stoppedIds = undefined;
  }

  private stoppedIds: ReadonlySet<string> | undefined;

  /**
   * The ids of added items a harmful withdrawal stopped, which serve nothing
   * until their owner turns them back on. Kept as `blocked`'s are.
   */
  stopped(): ReadonlySet<string> {
    this.stoppedIds ??= new Set(
      this.installed().flatMap((record) =>
        record.listingState.halt === "stopped" ? [record.id] : [],
      ),
    );
    return this.stoppedIds;
  }

  /** Writes what the public list said of an added item, and nothing else of its record. */
  setListingState(id: string, state: ListingState): void {
    this.db
      // i18n-exempt: a database statement, which no person reads.
      .prepare("UPDATE plugins SET listing_state_json = ? WHERE id = ?")
      .run(JSON.stringify(state), id);
    this.addedChanged();
  }

  /** The added panels that serve: every one neither the policy nor a harmful withdrawal stops. */
  servedPanels(): InstalledPluginEntry[] {
    const blocked = this.blocked();
    const stopped = this.stopped();
    return this.installed().flatMap((record) => {
      const fromFolder = record.source === "path";
      if (record.kind !== "panel" || !record.capabilities) return [];
      if (blocked.has(record.id) || stopped.has(record.id)) return [];
      if (!record.name && !fromFolder) return [];
      return [{ id: record.id, name: record.name, capabilities: record.capabilities, fromFolder }];
    });
  }

  /** The added panels kept from serving, by the policy or by a harmful withdrawal, which Settings lists for Remove. */
  blockedPanels(): { id: string; name: string | null; stopped?: true }[] {
    const blocked = this.blocked();
    const stopped = this.stopped();
    return this.installed().flatMap(({ id, kind, name }) =>
      kind === "panel" && (blocked.has(id) || stopped.has(id))
        ? [{ id, name, ...(blocked.has(id) ? {} : { stopped: true as const }) }]
        : [],
    );
  }

  /** What Settings and the phones show of an added item. */
  view(id: string): AddedItem | undefined {
    const record = this.get(id);
    if (!record?.installedAt) return undefined;
    const { listing, listingState: said } = record;
    const spec = record.spec ?? "";
    // A listed add's spec is its repository's address and the commit (./listedAdd.ts).
    const hash = listing ? spec.lastIndexOf("#") : spec.length;
    const address = spec.slice(0, hash);
    const item = {
      id,
      author: record.name ?? "",
      source: listing?.folder ? `${address}/${listing.folder}` : address,
      version: record.version ?? "",
    };
    if (!listing) return item;
    const stopped = said.halt === "stopped";
    return {
      ...item,
      commit: spec.slice(hash + 1),
      ...(said.newer && said.newer !== listing.version && !stopped ? { update: said.newer } : {}),
      ...(record.pending ? { asking: true as const } : {}),
      ...(said.withdrawn ? { withdrawn: said.withdrawn } : {}),
      ...(stopped ? { stopped: true as const } : {}),
    };
  }

  get(id: string): PluginRecord | undefined {
    const row = this.db.prepare("SELECT * FROM plugins WHERE id = ?").get(id) as Row | undefined;
    return row ? fromRow(row) : undefined;
  }

  installed(): PluginRecord[] {
    return (
      this.db
        .prepare("SELECT * FROM plugins WHERE installed_at IS NOT NULL ORDER BY id")
        .all() as Row[]
    ).map(fromRow);
  }

  /** The folder of each added item of `kind`, inside `pluginsDir`. */
  installedDirs(kind: PluginRecord["kind"], pluginsDir: string): string[] {
    return this.installed().flatMap((record) =>
      record.kind === kind ? [join(pluginsDir, record.id)] : [],
    );
  }

  pending(): PluginRecord[] {
    return (
      this.db
        .prepare("SELECT * FROM plugins WHERE pending_json IS NOT NULL ORDER BY id")
        .all() as Row[]
    ).map(fromRow);
  }

  /** Stages an install or an update; a second stage for the same id replaces the first. */
  stage(id: string, staged: StagedPlugin): void {
    const at = this.now();
    this.db
      .prepare(
        `INSERT INTO plugins (id, updated_at, pending_json) VALUES (?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET pending_json = excluded.pending_json, updated_at = excluded.updated_at`,
      )
      .run(id, at, JSON.stringify(staged));
  }

  /**
   * The staged plugin goes in: its source, pin, name, version and the
   * capabilities it asked for become the record, in one statement. The first
   * install stamps `installedAt`; an update keeps it.
   */
  commit(id: string, staged: StagedPlugin): PluginRecord {
    const at = this.now();
    this.db
      .prepare(
        `INSERT INTO plugins (id, kind, source, spec, pinned, name, version, capabilities_json, panels_json, registry, listing_json, installed_at, updated_at, pending_json)
         VALUES (@id, @kind, @source, @spec, @pinned, @name, @version, @capabilities, @panels, @registry, @listing, @at, @at, NULL)
         ON CONFLICT (id) DO UPDATE SET
           kind = excluded.kind, source = excluded.source, spec = excluded.spec, pinned = excluded.pinned,
           name = excluded.name, version = excluded.version,
           capabilities_json = excluded.capabilities_json, panels_json = excluded.panels_json,
           registry = excluded.registry, listing_json = excluded.listing_json,
           installed_at = COALESCE(plugins.installed_at, excluded.installed_at),
           updated_at = excluded.updated_at, pending_json = NULL`,
      )
      .run({
        id,
        kind: staged.kind ?? "panel",
        source: staged.source,
        spec: staged.spec,
        pinned: staged.pinned,
        name: staged.name,
        version: staged.version,
        capabilities: JSON.stringify(staged.capabilities),
        panels: staged.panels ? JSON.stringify(staged.panels) : null,
        registry: staged.registry ?? null,
        listing: staged.listing ? JSON.stringify(staged.listing) : null,
        at,
      });
    this.addedChanged();
    return this.get(id) as PluginRecord;
  }

  /** The captain turned the staged plugin down: an update leaves the installed one as it was. */
  dropPending(id: string): void {
    this.db.transaction(() => {
      this.db
        .prepare("UPDATE plugins SET pending_json = NULL, updated_at = ? WHERE id = ?")
        .run(this.now(), id);
      this.db.prepare("DELETE FROM plugins WHERE id = ? AND installed_at IS NULL").run(id);
    })();
  }

  delete(id: string): void {
    this.db.prepare("DELETE FROM plugins WHERE id = ?").run(id);
    this.addedChanged();
  }
}

const NONE: ReadonlySet<string> = new Set();

function fromRow(row: Row): PluginRecord {
  return {
    id: row.id,
    kind: row.kind,
    source: (row.source as PluginInstallSource | null) ?? null,
    spec: row.spec,
    pinned: row.pinned,
    name: row.name,
    version: row.version,
    capabilities: row.capabilities_json
      ? (JSON.parse(row.capabilities_json) as PluginCapabilities)
      : null,
    panels: row.panels_json
      ? (JSON.parse(row.panels_json) as Record<string, PluginCapabilities>)
      : null,
    registry: row.registry ?? null,
    listing: row.listing_json ? (JSON.parse(row.listing_json) as AddedListing) : null,
    listingState: listingStateSchema.parse(JSON.parse(row.listing_state_json ?? "{}")),
    installedAt: row.installed_at,
    updatedAt: row.updated_at,
    pending: row.pending_json ? (JSON.parse(row.pending_json) as StagedPlugin) : null,
  };
}
