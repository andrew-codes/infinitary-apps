import { isUtf8 } from "node:buffer";
import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { AddedListing, AddedUpdateAnswer } from "@shared/addedItems";
import type { Card } from "@shared/cards";
import type { FmEvent } from "@shared/events";
import { said, saidLine } from "@shared/i18n/said";
import {
  type ListedAddAnswer,
  type ListedLook,
  type ListedRefusal,
  type Listing,
  listedFilesPage,
} from "@shared/listings";
import type { ManagedPolicy } from "@shared/managedPolicy";
import { type OffPanel, sameOffPanel } from "@shared/personal/panelRemoval";
import { canonicalCapabilities, consentSummary } from "@shared/plugins/manifest";
import { runbookPanelSlice } from "@shared/runbooks";
import { errorText } from "../personal/errorText";
import { panelAddedLine, panelUpdatedLine } from "../personal/panelLines";
import type { PersonalStore } from "../personal/personalStore";
import { runbookOutline } from "../runbooks/outline";
import { checkRunbookFiles } from "../runbooks/runbookFiles";
import type { Runbooks } from "../runbooks/runbooks";
import { runbookAddedLine, runbookConsentTitle, runbookRemovedLine } from "../runbooks/words";
import { withdrawnCardId } from "./addedListings";
import { changedFiles } from "./changedFiles";
import {
  type ConsentSource,
  type PanelUpdate,
  panelConsentBody,
  panelConsentTitle,
  runbookConsentBody,
  runbookUpdateWords,
  savedWords,
} from "./consentWords";
import {
  gitSourceOf,
  judgeSource,
  limitsSources,
  refusedAtClick,
  type SourcePlace,
  type SourceVerdict,
  sourcePlaceOf,
} from "./installSources";
import {
  checkInstallTree,
  type InstallablePanel,
  type InstallableRunbook,
  type InstallItem,
} from "./installTree";
import { goneAtClick, type ListedAdd, listedAdd, notAsListed, notListedWords } from "./listedAdd";
import type { ListingIndex } from "./listingIndex";
import type {
  PluginInstallSource,
  PluginRecord,
  PluginRecords,
  StagedPlugin,
} from "./pluginRecords";
import {
  type FetchedPlugin,
  fetchPluginSource,
  gitFetchAddress,
  type PluginFetcher,
  PluginSourceError,
  sourceIdentity,
} from "./pluginSource";

/**
 * Install by talking (one plugin vehicle, Phase A item 3; captain's A2a):
 * the Firstmate's `install_plugin` call names npm, a git address or a
 * folder, and the installer
 *
 * 1. fetches it as plain files and pins it (./pluginSource.ts);
 * 2. checks it is a panel this version can hold - one manifest with a
 *    name and a version, which only a panel from a folder may leave out,
 *    a `panel.tsx` whose imports the compiler admits,
 *    a lint with no refusal, capabilities the host serves, and NO server
 *    code: an installed plugin runs nothing of its own in the core in v1
 *    (A1a) - and refuses with one sentence otherwise;
 * 3. stages it and puts ONE consent card in front of the captain, built
 *    from `consentSummary`: what it can read, in his words. Only his click
 *    on "Add it" - a host effect, which the app never lets a card body or
 *    an agent run - puts it in (`add`); only "Don't add" turns it down
 *    (`decline`). The minus keeps the staged offer pending;
 * 4. on "Add it" moves the files into `userData/plugins/<id>`, records the
 *    consented capabilities, says so in one feed line, and rescans - the
 *    plugin host then registers it beside the captain's own panels.
 *
 * A tree with runbook.json takes guidance admission instead: its own consent
 * every time, and a declared built-in replacement. Its add card names each
 * panel the runbook lists and what it can read, and one click agrees to the
 * guidance and the panels together; the record keeps each panel's grants,
 * and the panels show while the runbook is on (docs/runbooks.md, "Panels").
 *
 * A listed one (docs/personal-panels.md, "Adding a listed one") is named by
 * its listing's id: the public index says which repository, folder and commit
 * that is, and from there it is the git add above, held to that one commit at
 * the fetch and to the index again at the click. Its card shows what the
 * files reach, as any other's does; the index words nothing on it.
 *
 * Update in Settings (`update`) is that same listed add of an item already
 * here (docs/personal-panels.md, "Updates and withdrawals"). A listed
 * runbook's card then shows each changed file before and after. An item a
 * harmful withdrawal stopped takes no files until its owner turns it back on.
 *
 * An update of a panel already added asks again only when its
 * capabilities differ from what he agreed to or it stops naming the maker
 * the panel shows; otherwise it goes straight in with one feed line.
 * `uninstall` is `personalize remove`'s for a panel he added.
 */
export type PluginInstallRequest = {
  /** `listed`: `spec` is a public listing's id. */
  source: PluginInstallSource | "listed";
  spec: string;
  action?: "add" | "remove";
};

/** An add whose place is known: a listed one's is its repository at the listed commit. */
type PlacedRequest = { source: PluginInstallSource; spec: string; listed?: ListedAdd };

/** How an add ended, with the sentence the first mate is answered; Community words `why` itself. */
type InstallAnswer = { said: string } & (
  | { state: "asking" | "updated" | "same" }
  | { state: "refused"; why: ListedRefusal }
);

function refused(why: ListedRefusal, said: string): InstallAnswer {
  // i18n-exempt: a tool answer the first mate words for the person.
  return { state: "refused", why, said: `Not added: ${said}` };
}

export type PluginCards = {
  raise: (card: Omit<Card, "author" | "priority" | "status" | "createdAt">) => void;
  withdraw: (id: string, reason: string) => void;
  has: (id: string) => boolean;
};

export type PluginInstallerOptions = {
  records: PluginRecords;
  runbooks?: Runbooks;
  pluginsDir: string;
  stagingDir: string;
  /** Where a staged panel is compiled to prove its imports; never served. */
  checkCacheDir: string;
  store: PersonalStore;
  cards: PluginCards;
  broadcast: (event: FmEvent) => void;
  /** The plugin host's rescan; the snapshot it pushes is what registers a panel. */
  refresh: () => Promise<void>;
  /** Ids an added plugin may not take: the app's own panels and the captain's own. */
  reservedIds: () => Promise<string[]>;
  hasOwnPanel?: (id: string) => Promise<boolean>;
  offPanel?: (id: string) => Promise<OffPanel | null>;
  /** Forgets the captain's press in the panels whose slices `which` names (`PersonalExtensions.forgetSlicePresses`). */
  forgetPresses?: (which: (slice: string) => boolean) => void;
  /** Whether the one switch has the panels on (A3a); an add while off says so. */
  panelsOn: () => boolean;
  fetch?: PluginFetcher;
  /** The public list a listed add is resolved by; absent, none is. */
  listings?: Pick<ListingIndex, "newest" | "still">;
  /**
   * The home's administrator policy, whose `allowedInstallSources` says
   * where an add may come from (docs/managed-policy.md, "Install sources").
   */
  policy?: () => ManagedPolicy;
  /** The address git fetches once the person's git settings rewrite it (`gitFetchAddress`). */
  gitAddress?: (address: string, cwd: string) => Promise<string>;
  log?: (message: string) => void;
};

export function consentCardId(pluginId: string): string {
  return `card-plugin-${pluginId}`;
}

/** What a line calls a runbook's author when its record holds none. */
const UNNAMED_AUTHOR = "its author";

/** An install `commit` moved aside while its update goes in: `.old-<id>-<uuid>`. */
const OLD_INSTALL = /^\.old-(.+)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class PluginInstaller {
  private readonly fetch: PluginFetcher;
  private readonly gitAddress: (address: string, cwd: string) => Promise<string>;
  private readonly log: (message: string) => void;
  /** One operation per plugin at a time: an add racing an uninstall would leave half of each. */
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: PluginInstallerOptions) {
    this.fetch = options.fetch ?? fetchPluginSource;
    this.gitAddress = options.gitAddress ?? gitFetchAddress;
    this.log = options.log ?? (() => {});
  }

  /**
   * The Firstmate's install: fetch, check, and either ask or apply. Only an
   * update asking for nothing new goes in unasked, and never one that stops
   * naming the maker the panel shows.
   */
  install(request: PluginInstallRequest): Promise<string> {
    return this.serial(() => this.runInstall(request));
  }

  /** Community's Add: the same add by a listing, answered for a window to word. */
  async addListed(id: string): Promise<ListedAddAnswer> {
    const answer = await this.serial(() => this.runListed(id));
    switch (answer.state) {
      case "asking":
        return { state: "asking", cardId: consentCardId(id) };
      case "updated":
      case "same":
        return { state: "added" };
      case "refused":
        return { state: "refused", why: answer.why };
    }
  }

  /** The built-in runbook that adding runbook `id` turns off, undefined when none. */
  private turnsOff(
    id: string,
    replaces: string | undefined,
  ): { id: string; name: string } | undefined {
    const books = this.options.runbooks;
    if (!books?.addingTurnsOff(id, replaces)) return undefined;
    return books.builtins().find((book) => book.id === replaces);
  }

  /**
   * What a listed item's own files say, for its page in Community: a
   * runbook's files as text and what they hold, a panel's reach. They are fetched and checked as
   * an add's are, at the listed commit, then removed: nothing is staged,
   * recorded or asked, so it needs no place in the queue.
   */
  async lookListed(id: string): Promise<ListedLook> {
    const no = (why: ListedRefusal): ListedLook => ({ state: "refused", why });
    const listed = await this.options.listings?.newest(id);
    if (!listed || "why" in listed) return no(listed?.why ?? "unlisted");
    const request = listedAdd(listed);
    const judged = await this.judge(request.source, request.spec);
    if (!judged.allowed) return no("blocked");
    const workDir = join(this.options.stagingDir, `.look-${randomUUID()}`);
    try {
      const fetched = await this.fetchPlaced(request, workDir);
      if ("state" in fetched) return no(fetched.state === "refused" ? fetched.why : "unusable");
      const verdict = await checkInstallTree(fetched.dir, fetched.suggestedId, {
        cacheRoot: this.options.checkCacheDir,
        // Looking takes no name, so one already taken here can still be read.
        reservedIds: async () => [],
        builtins: () => this.options.runbooks?.builtins() ?? [],
      });
      if (!("kind" in verdict) || notAsListed(request.listed, itemOf(verdict)))
        return no("unusable");
      if (verdict.kind === "panel")
        return { state: "panel", reach: consentSummary(verdict.checked.capabilities) };
      const off = this.turnsOff(verdict.manifest.id, verdict.manifest.replaces);
      return {
        state: "runbook",
        files: await readableFiles(fetched.dir),
        inside: {
          ...(await runbookOutline(fetched.dir, verdict.manifest)),
          ...(off ? { turnsOff: { id: off.id, name: off.name } } : {}),
        },
      };
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  }

  /** Whether this listing's item is added here, by its listing or by its repository's address. */
  holdsListed(listing: Listing): boolean {
    const record = this.options.records.get(listing.id);
    if (!record?.installedAt || record.kind !== listing.kind) return false;
    return record.listing
      ? isOfListing(record.listing, listing)
      : listing.folder === undefined && identityOf(record) === `git:${listing.repository}`;
  }

  /**
   * The captain's Update on an added item's row: the listed add at the newest version.
   */
  update(id: string): Promise<AddedUpdateAnswer> {
    return this.serial(async () => {
      const { records, cards } = this.options;
      const { listing } = records.get(id) ?? {};
      if (!listing) return { went: "refused" };
      await this.runInstall({ source: "listed", spec: listing.id });
      const now = records.get(id);
      const card = consentCardId(id);
      if (now?.pending?.listing && cards.has(card)) return { went: "asking", card };
      const row = records.view(id);
      // The ask above read the list again, so a row still offering a version did not get it.
      return { went: row && !row.update && !row.withdrawn && !row.stopped ? "in" : "refused" };
    });
  }

  /** The captain's "Add it" on the consent card. */
  add(id: string): Promise<void> {
    return this.serial(() => this.runAdd(id));
  }

  /** The captain's explicit "Don't add"; the minus never declines the offer. */
  decline(id: string): Promise<void> {
    return this.serial(() => this.runDecline(id));
  }

  /** Remove an installed item and its records, with the same queue as add. */
  uninstall(id: string): Promise<{ removed: boolean; title?: string; keptSharedState?: boolean }> {
    return this.serial(() => this.runUninstall(id));
  }

  /** A panel row cannot remove a runbook that has since taken the same id. */
  uninstallPanel(
    id: string,
    confirmed?: OffPanel,
  ): Promise<{ removed: boolean; title?: string; keptSharedState?: boolean }> {
    return this.serial(() => this.runUninstall(id, "panel", confirmed));
  }

  /**
   * At boot: a staged plugin whose card is no longer on the stack was
   * answered or lost while the app was down, and nothing adds it now; a
   * staging directory no record explains goes too.
   */
  reconcile(): Promise<void> {
    // In the chain, so no install of this run is ever mid-way while it sweeps.
    return this.serial(() => this.runReconcile());
  }

  private async runReconcile(): Promise<void> {
    for (const record of this.options.records.pending()) {
      if (this.options.cards.has(consentCardId(record.id))) continue;
      this.options.records.dropPending(record.id);
      await rm(join(this.options.stagingDir, record.id), { recursive: true, force: true });
    }
    // What a quit mid-install left (INF-3307 audit): a fetch, a check, a
    // staged copy no pending record names, or an install moved aside for an
    // update that never landed - which goes back in place if nothing took it.
    const pending = new Set(this.options.records.pending().map((record) => record.id));
    for (const name of await readdir(this.options.stagingDir).catch(() => [])) {
      if (pending.has(name)) continue;
      const path = join(this.options.stagingDir, name);
      const id = OLD_INSTALL.exec(name)?.[1];
      const target = id ? join(this.options.pluginsDir, id) : null;
      const installed = id ? this.options.records.get(id)?.installedAt : null;
      if (target && installed && !(await isDirectory(target))) {
        await rename(path, target).catch((error: unknown) => {
          this.log(`plugins: could not put ${name} back: ${errorText(error)}`);
        });
        continue;
      }
      await rm(path, { recursive: true, force: true });
    }
  }

  /** Settles once every install, add, turn-down and removal asked for so far has. */
  whenIdle(): Promise<void> {
    return this.chain.then(() => undefined);
  }

  private serial<T>(run: () => Promise<T>): Promise<T> {
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => {});
    return next;
  }

  private async runInstall(request: PluginInstallRequest): Promise<string> {
    if (request.action === "remove") {
      const record = this.options.records.get(request.spec);
      if (record?.kind !== "runbook") return "That added runbook is not available.";
      const restores = this.blockedReplacement(record.id);
      const result = await this.runUninstall(record.id);
      if (result.removed && restores) this.restoreBuiltin(restores);
      if (result.removed)
        this.options.broadcast({
          type: "personalized",
          text: runbookRemovedLine(result.title ?? record.id, record.name ?? UNNAMED_AUTHOR),
        });
      return result.removed
        ? "The runbook was removed; the feed line is the answer."
        : "That runbook is not added.";
    }
    const { source, spec } = request;
    return (
      source === "listed" ? await this.runListed(spec) : await this.runPlaced({ source, spec })
    ).said;
  }

  private async runListed(spec: string): Promise<InstallAnswer> {
    const listings = this.options.listings;
    // i18n-exempt: a tool answer the first mate words for the person.
    if (!listings) return refused("unlisted", "this app cannot add a listed panel or runbook.");
    const listed = await listings.newest(spec.trim());
    if ("why" in listed) return refused(listed.why, notListedWords(listed.why, spec.trim()));
    return this.runPlaced(listedAdd(listed));
  }

  /** The files a place holds; a listed place's are its listed commit's, or refused. */
  private async fetchPlaced(
    { source, spec, listed }: PlacedRequest,
    workDir: string,
    registry?: string,
  ): Promise<FetchedPlugin | InstallAnswer> {
    let fetched: FetchedPlugin;
    try {
      fetched = await this.fetch({
        source,
        spec,
        workDir,
        ...(listed ? { asCommitted: true } : {}),
        ...(listed?.added.folder === undefined ? {} : { folder: listed.added.folder }),
        ...(registry ? { registry } : {}),
      });
    } catch (error) {
      return refused(
        "unfetched",
        error instanceof PluginSourceError
          ? error.message
          : // i18n-exempt: a tool answer the first mate words for the person.
            `could not fetch it (${errorText(error)}).`,
      );
    }
    if (listed && fetched.pinned !== listed.commit)
      return refused(
        "unfetched",
        // i18n-exempt: a tool answer the first mate words for the person.
        `its repository answered with other files than "${listed.added.id}" lists.`,
      );
    return fetched;
  }

  private async runPlaced(request: PlacedRequest): Promise<InstallAnswer> {
    const { listed } = request;
    // Before anything is fetched: a place the policy does not allow is never reached.
    const judged = await this.judge(request.source, request.spec);
    if (!judged.allowed) return refused("blocked", judged.refusal);
    const registry = judged.registry;
    const workDir = join(this.options.stagingDir, `.fetch-${randomUUID()}`);
    try {
      const fetched = await this.fetchPlaced(request, workDir, registry);
      if ("state" in fetched) return fetched;
      let settled: InstallAnswer | undefined;
      const verdict = await checkInstallTree(fetched.dir, fetched.suggestedId, {
        cacheRoot: this.options.checkCacheDir,
        reservedIds: this.options.reservedIds,
        builtins: () => this.options.runbooks?.builtins() ?? [],
        fromFolder: request.source === "path",
        settled: (item) => {
          settled = this.settledByRecord(item, request, fetched, registry);
          return settled?.said;
        },
      });
      // The check stops with an answer only when the record gave one.
      if ("answer" in verdict) return settled as InstallAnswer;
      if ("refusal" in verdict)
        return refused(
          listed && (await this.nameTaken(listed.added.id)) ? "taken" : "unusable",
          verdict.refusal,
        );
      const other = listed && notAsListed(listed, itemOf(verdict));
      if (other) return refused("unusable", other);
      if (verdict.kind === "runbook")
        return await this.stageRunbook(request, fetched, verdict, registry);
      const { id, checked } = verdict;
      const existing = this.options.records.get(id);
      const staged: StagedPlugin = {
        source: request.source,
        spec: request.spec.trim(),
        pinned: fetched.pinned,
        name: listed?.added.author ?? checked.maker,
        version: checked.version,
        title: checked.manifest.title ?? id,
        capabilities: checked.capabilities,
        ...(registry ? { registry } : {}),
        ...(listed ? { listing: listed.added } : {}),
        stagedAt: Date.now(),
      };
      const stagedDir = join(this.options.stagingDir, id);
      await rm(stagedDir, { recursive: true, force: true });
      await rename(fetched.dir, stagedDir);
      const agreed = existing?.installedAt ? existing.capabilities : null;
      // The list may have been read again during the fetch.
      if (this.options.records.stopped().has(id)) {
        await rm(stagedDir, { recursive: true, force: true });
        return refused("withdrawn", notListedWords("withdrawn", id));
      }
      const sameGrants =
        agreed !== null &&
        canonicalCapabilities(agreed) === canonicalCapabilities(staged.capabilities);
      // Its title would stop saying someone else made it, which only the captain's yes does.
      const dropsMaker = agreed && staged.name === null ? (existing?.name ?? null) : null;
      if (sameGrants && dropsMaker === null) {
        // An update asking for nothing he did not already agree to (A2a).
        await this.commit(id, staged, existing);
        const to = staged.version === null ? "" : ` to ${staged.version}`;
        return {
          state: "updated",
          said: `Updated ${namedWords(staged)}${to}. It asks for nothing new, so it went in without asking the captain again.`,
        };
      }
      this.options.records.stage(id, staged);
      this.options.cards.raise(
        consentCard(
          id,
          staged,
          agreed && {
            title: staged.title,
            version: staged.version,
            ...(dropsMaker === null ? {} : { dropsMaker }),
            ...(sameGrants ? { sameGrants } : {}),
          },
        ),
      );
      const at = staged.version === null ? "" : ` ${staged.version}`;
      return {
        state: "asking",
        said: `${namedWords(staged)}${at} is fetched and checked. The captain is asked on a card what it can read; it goes in only if they say yes there. Say nothing more about it.`,
      };
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  }

  private async nameTaken(id: string): Promise<boolean> {
    const builtins = this.options.runbooks?.builtins() ?? [];
    return (
      builtins.some((book) => book.id === id) || (await this.options.reservedIds()).includes(id)
    );
  }

  /**
   * What the home's policy says about an add from `spec`: the place it
   * names, and for git also where the person's git settings send it, must
   * each be allowed. `registry` is an npm item's, once packed: null when
   * npm's own settings chose it.
   */
  private async judge(
    source: PluginInstallSource,
    spec: string,
    registry?: string | null,
  ): Promise<SourceVerdict> {
    const policy = this.options.policy?.();
    if (!policy || !limitsSources(policy)) return { allowed: true };
    const places: SourcePlace[] = [sourcePlaceOf(source, spec)];
    if (source === "git" && places[0]?.kind !== "none") {
      const hash = spec.lastIndexOf("#");
      const address = (hash > 0 ? spec.slice(0, hash) : spec).trim();
      await mkdir(this.options.stagingDir, { recursive: true });
      places.push(
        await this.gitAddress(address, this.options.stagingDir).then(
          (rewritten) => gitSourceOf(rewritten),
          (): SourcePlace => ({ kind: "none" }),
        ),
      );
    }
    return judgeSource(policy, places, source === "npm" ? registry : undefined);
  }

  /**
   * What the record already settles about an item before its files are judged
   * further: a name another source or kind holds, or the version already added.
   */
  private settledByRecord(
    { kind, id }: InstallItem,
    request: PlacedRequest,
    fetched: FetchedPlugin,
    registry?: string,
  ): InstallAnswer | undefined {
    const existing = this.options.records.get(id);
    const { listed } = request;
    if (this.options.records.stopped().has(id))
      return refused(
        "withdrawn",
        // i18n-exempt: a tool answer the first mate words for the person.
        `"${id}" was withdrawn from the list as harmful and is stopped. Only the captain turns it back on or removes it, on its card or in Settings.`,
      );
    if (listed && listedElsewhere(existing, listed))
      return refused("moved", notListedWords("moved", id));
    const identity = `${request.source}:${fetched.identity}`;
    // Two listings are told apart by their repository's number alone: an address can change hands.
    const sameSource = (record: PluginRecord) =>
      listed && record.listing
        ? isOfListing(record.listing, listed.added)
        : identityOf(record) === identity;
    if (kind === "runbook") {
      return (existing?.installedAt && (existing.kind !== "runbook" || !sameSource(existing))) ||
        (existing?.pending && existing.pending.kind !== "runbook")
        ? // i18n-exempt: a tool answer the first mate words for the person.
          refused("taken", "that name was already added from somewhere else; remove it first.")
        : undefined;
    }
    if (existing?.kind === "runbook" || existing?.pending?.kind === "runbook")
      // i18n-exempt: a tool answer the first mate words for the person.
      return refused("taken", "that name belongs to a runbook.");
    if (existing?.installedAt && identityOf(existing) && !sameSource(existing)) {
      return refused(
        "taken",
        // i18n-exempt: a tool answer the first mate words for the person.
        `a panel called "${id}" was already added from ${existing.spec}; remove it first.`,
      );
    }
    // The same version packed from another registry goes on, so the registry
    // the policy names is saved and a panel added before it serves again. So
    // does one added by its address and now by its listing, which is saved.
    if (
      existing?.installedAt &&
      existing.pinned === fetched.pinned &&
      existing.registry === (registry ?? null) &&
      (!listed || existing.listing)
    ) {
      const version = existing.version === null ? "" : ` (${existing.version})`;
      return {
        state: "same",
        said: `"${id}" is already added at that version${version}; nothing changed.`,
      };
    }
    return undefined;
  }

  private async stageRunbook(
    request: PlacedRequest,
    fetched: FetchedPlugin,
    { id, manifest, panels: panelGrants }: InstallableRunbook,
    registry?: string,
  ): Promise<InstallAnswer> {
    const { listed } = request;
    const books = this.options.runbooks;
    // i18n-exempt: a tool answer the first mate words for the person.
    if (!books) return refused("unusable", "this app cannot add runbooks.");
    try {
      const panels = Object.fromEntries(
        panelGrants.map(({ folder, capabilities }) => [folder, capabilities]),
      );
      const staged: StagedPlugin = {
        kind: "runbook",
        source: request.source,
        spec: request.spec.trim(),
        pinned: fetched.pinned,
        name: listed?.added.author ?? manifest.author,
        version: manifest.version,
        title: manifest.name,
        capabilities: {},
        ...(panelGrants.length ? { panels } : {}),
        ...(registry ? { registry } : {}),
        ...(listed ? { listing: listed.added } : {}),
        stagedAt: Date.now(),
      };
      const existing = this.options.records.get(id);
      // Compared before the staged copy moves, so a failed read leaves nothing staged.
      const update =
        listed && existing?.installedAt && existing.version !== manifest.version
          ? {
              name: manifest.name,
              from: existing.version ?? "",
              to: manifest.version,
              files: await changedFiles(join(this.options.pluginsDir, id), fetched.dir),
            }
          : undefined;
      const words = update && runbookUpdateWords(manifest.name);
      const dir = join(this.options.stagingDir, id);
      await rm(dir, { recursive: true, force: true });
      await rename(fetched.dir, dir);
      this.options.records.stage(id, staged);
      const replacement = this.turnsOff(id, manifest.replaces)?.name;
      this.options.cards.raise({
        id: consentCardId(id),
        title: words ? savedWords(words.title) : runbookConsentTitle(manifest.name),
        meta: metaOf(staged),
        body: runbookConsentBody({
          description: manifest.description,
          source: consentSource(staged),
          projects: Boolean(manifest.projects),
          ...(replacement ? { replacement } : {}),
          panels: panelGrants,
          ...(update ? { update } : {}),
        }),
        actions: [
          {
            id: "add",
            label: words ? savedWords(words.update) : "Add it",
            variant: "primary",
            default: true,
            effect: { kind: "host", op: "add-plugin", arg: id },
          },
          {
            id: "decline",
            label: words ? savedWords(words.keep) : "Don't add",
            variant: "secondary",
            effect: { kind: "host", op: "decline-plugin", arg: id },
          },
        ],
      });
      return {
        state: "asking",
        said: "The runbook is fetched and pinned. Only the captain's consent card adds it, with the panels it names. Say nothing more about it.",
      };
    } catch (error) {
      return refused("unusable", errorText(error));
    }
  }

  private async runAdd(id: string): Promise<void> {
    const record = this.options.records.get(id);
    const staged = record?.pending;
    if (!record || !staged) return;
    const stagedDir = join(this.options.stagingDir, id);
    if (!(await isDirectory(stagedDir))) {
      this.options.records.dropPending(id);
      this.options.broadcast({
        type: "firstmate_note",
        text: `Could not add "${staged.title}": its files are gone - ask again to add it`,
      });
      return;
    }
    if (this.options.records.stopped().has(id)) {
      await this.runDecline(id);
      this.options.broadcast({
        type: "firstmate_note",
        ...saidLine(goneAtClick(staged.title, "withdrawn")),
      });
      return;
    }
    // The policy may have changed since it was fetched: the click is judged again.
    const judged = await this.judge(staged.source, staged.spec, staged.registry ?? null);
    if (!judged.allowed) {
      await this.runDecline(id);
      this.options.broadcast({
        type: "firstmate_note",
        ...saidLine(refusedAtClick(staged.title, judged)),
      });
      return;
    }
    const { listing } = staged;
    if (listing) {
      // So may the index: what the card showed goes in only while it is still what is listed.
      const now = await this.options.listings?.still(listing.id, listing.version, staged.pinned);
      if (!now || "why" in now) {
        await this.runDecline(id);
        this.options.broadcast({
          type: "firstmate_note",
          ...saidLine(goneAtClick(staged.title, now?.why ?? "unlisted")),
        });
        return;
      }
    }
    if (staged.kind === "runbook") {
      try {
        checkRunbookFiles(stagedDir);
      } catch (error) {
        await this.runDecline(id);
        this.options.broadcast({
          type: "firstmate_note",
          text: `Could not add the runbook: ${errorText(error)}`,
        });
        return;
      }
    }
    await this.commit(id, staged, record);
  }

  private async commit(id: string, staged: StagedPlugin, previous?: PluginRecord): Promise<void> {
    const target = join(this.options.pluginsDir, id);
    const old = join(this.options.stagingDir, `.old-${id}-${randomUUID()}`);
    // Read before the files move: an update keeps a switch its owner turned off.
    // The version already here, asked for again, is an add as its card says.
    const listedUpdate = Boolean(
      previous?.installedAt && staged.listing && previous.version !== staged.version,
    );
    const on = !listedUpdate || this.options.runbooks?.isOn(id);
    await mkdir(this.options.pluginsDir, { recursive: true });
    if (await isDirectory(target)) await rename(target, old);
    await rename(join(this.options.stagingDir, id), target).catch(async (error) => {
      if (await isDirectory(old)) await rename(old, target);
      throw error;
    });
    await rm(old, { recursive: true, force: true });
    this.options.records.commit(id, staged);
    this.options.cards.withdraw(consentCardId(id), "superseded");
    if (staged.kind === "runbook") {
      // An update keeps the same folder, so the kept scan would serve the replaced files.
      this.options.runbooks?.reread();
      // A runbook the policy locks serves as locked, so its switch is left alone.
      if (on && !this.options.runbooks?.locked(id)) this.options.runbooks?.set(id, true);
      const manifest = checkRunbookFiles(target);
      if (listedUpdate && staged.listing) {
        this.options.broadcast({
          type: "personalized",
          ...saidLine(
            said("feedRunbookUpdated", {
              title: staged.title,
              author: staged.listing.author,
              version: staged.listing.version,
            }),
          ),
        });
        await this.options.refresh();
        return;
      }
      const replacement = this.turnsOff(id, manifest.replaces)?.name;
      this.options.broadcast({
        type: "personalized",
        text: runbookAddedLine(staged.title, staged.name ?? UNNAMED_AUTHOR, replacement),
      });
      // Its panels show once the click is through, the agreement recorded.
      await this.options.refresh();
      return;
    }
    const panelsOn = this.options.panelsOn();
    this.options.broadcast({
      type: "personalized",
      text: previous?.installedAt
        ? panelUpdatedLine(staged.title, staged.name, staged.version, panelsOn)
        : panelAddedLine(staged.title, staged.name, panelsOn),
    });
    await this.options.refresh();
  }

  private async runDecline(id: string): Promise<void> {
    const record = this.options.records.get(id);
    if (!record?.pending) return;
    this.options.records.dropPending(id);
    await rm(join(this.options.stagingDir, id), { recursive: true, force: true });
    this.log(`plugins: the captain did not add ${id}`);
  }

  /**
   * The built-in a blocked runbook replaced, when it serves in that runbook's
   * place now (docs/runbooks.md, "Adding and removing"): its own switch is
   * still the off one adding the runbook left. One the person switched the
   * runbook off over, or one the policy locks or keeps off, is not serving.
   */
  private blockedReplacement(id: string): string | undefined {
    const books = this.options.runbooks;
    const { records } = this.options;
    if (!books || !(records.blocked().has(id) || records.stopped().has(id))) return undefined;
    let replaces: string | undefined;
    try {
      replaces = checkRunbookFiles(join(this.options.pluginsDir, id)).replaces;
    } catch {
      // Unreadable files served nothing, so no built-in stood in for them.
      return undefined;
    }
    // A locked built-in serves as the policy sets it, and its switch refuses a change.
    if (!replaces || books.locked(replaces) || !books.isOn(replaces)) return undefined;
    return replaces;
  }

  /** Removing a blocked runbook leaves the crew served what it was served while blocked. */
  private restoreBuiltin(id: string): void {
    this.options.runbooks?.set(id, true);
  }

  private async runUninstall(
    id: string,
    kind?: "panel",
    confirmed?: OffPanel,
  ): Promise<{ removed: boolean; title?: string; keptSharedState?: boolean }> {
    const record = this.options.records.get(id);
    if (!record?.installedAt || (kind && record.kind !== kind)) return { removed: false };
    const title = await readTitle(join(this.options.pluginsDir, id), id, record.kind);
    // A runbook's panels keep their data under the runbook's own name; every
    // slice it owns goes with it, whatever its files list now.
    const owned = runbookPanelSlice(id, "");
    const slices =
      record.kind === "runbook"
        ? this.options.store.slices().filter((slice) => slice.startsWith(owned))
        : [];
    let keptSharedState: boolean | undefined;
    if (confirmed) {
      const current = await this.options.offPanel?.(id);
      if (!current || !sameOffPanel(current, confirmed)) return { removed: false };
      keptSharedState = current.sharedData === true;
    }
    await rm(join(this.options.pluginsDir, id), { recursive: true, force: true });
    await rm(join(this.options.stagingDir, id), { recursive: true, force: true });
    this.options.cards.withdraw(consentCardId(id), "removed");
    this.options.cards.withdraw(withdrawnCardId(id), "removed");
    this.options.records.delete(id);
    keptSharedState ??= record.kind === "panel" && (await this.options.hasOwnPanel?.(id));
    if (!keptSharedState) this.options.store.clearExtension(id);
    for (const slice of slices) this.options.store.clearExtension(slice);
    // A press is kept whether or not the panel saved data, so it goes by the runbook's name.
    if (record.kind === "runbook") this.options.forgetPresses?.((slice) => slice.startsWith(owned));
    await this.options.refresh();
    return { removed: true, title, ...(keptSharedState ? { keptSharedState } : {}) };
  }
}

function identityOf(record: PluginRecord): string | null {
  if (!record.source || !record.spec || !record.pinned) return null;
  return `${record.source}:${sourceIdentity(record.source, record.spec, record.pinned)}`;
}

/**
 * Whether an item was added by this listing: the same id over the same
 * repository, by GitHub's number for it, since its address may change.
 */
function isOfListing(
  kept: AddedListing,
  listed: Pick<AddedListing, "id" | "repositoryId">,
): boolean {
  return kept.id === listed.id && kept.repositoryId === listed.repositoryId;
}

/**
 * Whether an item added by this listing holds other files under the version
 * the index lists now: a listed version never changes, so the index is wrong.
 */
function listedElsewhere(
  existing: PluginRecord | undefined,
  { added, commit }: ListedAdd,
): boolean {
  return (
    existing?.listing?.id === added.id &&
    existing.listing.version === added.version &&
    existing.pinned !== commit
  );
}

/** Its maker and version in the card's small line; a folder's panel may name neither. */
function metaOf({ name, version }: StagedPlugin): string {
  return [name, version].filter((word) => word !== null).join(" ");
}

/** The panel in an answer to the first mate: its title, and its maker when it names one. */
function namedWords({ title, name }: StagedPlugin): string {
  return name === null ? `"${title}"` : `"${title}" by ${name}`;
}

function consentSource(staged: StagedPlugin): ConsentSource {
  const { listing } = staged;
  if (!listing) return { author: staged.name, spec: staged.spec, folder: staged.source === "path" };
  const address = staged.spec.slice(0, staged.spec.lastIndexOf("#"));
  return {
    author: staged.name,
    spec: listing.folder ? `${address}/${listing.folder}` : address,
    folder: false,
    page: listedFilesPage(address, staged.pinned, listing.folder),
    listing: { id: listing.id, version: listing.version },
  };
}

/** The consent card (A2a): what the panel can do, in the rows a runbook's card uses too. */
function consentCard(
  id: string,
  staged: StagedPlugin,
  update: PanelUpdate | null,
): Omit<Card, "author" | "priority" | "status" | "createdAt"> {
  const body = panelConsentBody({
    source: consentSource(staged),
    capabilities: staged.capabilities,
    ...(update ? { update } : {}),
  });
  return {
    id: consentCardId(id),
    title: panelConsentTitle(staged.title, staged.name, update !== null),
    meta: metaOf(staged),
    body,
    actions: [
      {
        id: "add",
        label: update ? "Update it" : "Add it",
        variant: "primary",
        default: true,
        effect: { kind: "host", op: "add-plugin", arg: id },
      },
      {
        id: "decline",
        label: update ? "Keep the old one" : "Don't add",
        variant: "secondary",
        effect: { kind: "host", op: "decline-plugin", arg: id },
      },
    ],
  };
}

/** An added item's own name, as its files give it. */
export async function readTitle(dir: string, id: string, kind = "panel"): Promise<string> {
  try {
    const raw = JSON.parse(
      await readFile(join(dir, kind === "runbook" ? "runbook.json" : "manifest.json"), "utf8"),
    ) as {
      name?: unknown;
      title?: unknown;
    };
    return kind === "runbook" && typeof raw.name === "string"
      ? raw.name
      : typeof raw.title === "string"
        ? raw.title
        : id;
  } catch {
    return id;
  }
}

/** A checked item as its listing names it. */
function itemOf(item: InstallablePanel | InstallableRunbook) {
  const { version } = item.kind === "panel" ? item.checked : item.manifest;
  return { id: item.id, kind: item.kind, version };
}

/** Every file of a checked runbook, in name order, each that is text with its words. */
async function readableFiles(dir: string) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  const names = entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join("/"))
    .sort();
  const files: { name: string; size: number; text?: string }[] = [];
  for (const name of names) {
    const bytes = await readFile(join(dir, ...name.split("/")));
    const text = isUtf8(bytes) && !bytes.includes(0) ? bytes.toString("utf8") : undefined;
    files.push({ name, size: bytes.length, ...(text === undefined ? {} : { text }) });
  }
  return files;
}

async function isDirectory(path: string): Promise<boolean> {
  return (await stat(path).catch(() => null))?.isDirectory() ?? false;
}
