import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  capabilitiesSchema,
  capabilitiesWithin,
  type PluginCapabilities,
} from "@shared/plugins/manifest";
import { PROJECT_PANELS_FOLDER, type ProjectFileFault } from "@shared/projectFiles";
import {
  type ProjectPanelView,
  projectPanelCardId,
  projectPanelItemId,
  projectPanelItemOf,
  projectPanelShownId,
  projectPanelSlice,
} from "@shared/projectPanels";
import { z } from "zod";
import type { RunbookPanelEntry } from "../personal/framedPanels";
import { panelAddedLine, panelUpdatedLine } from "../personal/panelLines";
import { panelConsentBody, panelConsentTitle } from "../plugins/consentWords";
import { type CheckedProjectPanel, checkProjectPanel, listPanelFolders } from "./panelFolders";
import type { ProjectRunbookCards } from "./projectRunbooks";
import { runbookTreeAt, runbookTreeChanges, writeRunbookTree } from "./runbookFolders";

/**
 * Panels from a repository's own `.infinitary/panels/` folder
 * (docs/project-files.md, "Panels"; INF-14675's approved plan, part 2). The
 * one writer of their saved switches, grants and kept copies, under
 * `<userData>/project-panels/`.
 *
 * A panel a repository brings arrives off and draws nothing. The captain's
 * Add it on the host's add card, which names what it reads and does, keeps
 * the version the card showed and records those grants; only kept copies
 * draw. A later version within the grants replaces the kept copy when every
 * commit touching its folder landed through a merge the captain clicked,
 * and otherwise waits for Apply, as a project runbook's does. A version
 * asking for more never replaces it by any merge: the kept copy draws on
 * and Allow puts the add card up for the new grants. A copy draws only in
 * its own project, so a move puts it back to offered, off; its saved data,
 * keyed by repository and folder, stays until the repository leaves.
 */

/** One panel the captain added: the version its kept copy holds, what was agreed, its project and its switch. */
const savedPanelSchema = z.strictObject({
  repoId: z.string(),
  folder: z.string(),
  /** The project it was added in; a move puts it back to offered. */
  project: z.string(),
  commit: z.string(),
  /** Its folder's tree at `commit`, so a read that finds the same tree moves only the commit. */
  tree: z.string(),
  on: z.boolean(),
  at: z.number(),
  title: z.string(),
  /** What the captain agreed to on its add card; a kept copy never asks for more. */
  agreed: capabilitiesSchema,
});
type SavedPanel = z.infer<typeof savedPanelSchema>;
/** An add card up: the commit, tree and grants it shows and the project it names. The card outlives a restart, so this does. */
const askingSchema = z.strictObject({
  id: z.string(),
  commit: z.string(),
  tree: z.string(),
  project: z.string(),
  capabilities: capabilitiesSchema,
});
type Asking = z.infer<typeof askingSchema>;
const savedSchema = z.strictObject({
  version: z.literal(1),
  panels: z.array(savedPanelSchema),
  asking: z.array(askingSchema),
});

/** What the last read of a repository found in one panel folder. */
type Offer = { tree: string; dir: string } & (
  | { panel: CheckedProjectPanel }
  | { faults: ProjectFileFault[]; error: string }
);
type RepoRead = { head: string; name: string; offers: Map<string, Offer> };
/** A change to an added panel's folder that does not apply by itself: Apply, or Allow when it asks for more. */
type Waiting = NonNullable<ProjectPanelView["waiting"]> & { tree?: string };

export type ProjectPanelsOptions = {
  /** `<userData>/project-panels`, which this class alone writes. */
  root: string;
  /** Where panels compile while they are checked, as added panels do. */
  cacheRoot: string;
  repository: (repoId: string) => { id: string; name: string; path: string } | undefined;
  projectOf: (repoId: string) => { id: string; name: string } | undefined;
  /** Sets a panel shown as `shownId` to project `projectId` alone, on its first turn-on. */
  place?: (shownId: string, projectId: string) => void;
  /** Clears the saved data, kept files and places of a repository's panels when it leaves. */
  clearData?: (repoId: string, shownIds: string[]) => Promise<void> | void;
  /** Whether the panels the captain's added panels toggle are on, for the added line's tail. */
  panelsOn?: () => boolean;
  now: () => number;
};

/** The add-plugin and decline-plugin arg a project panel's card sends: its switch id and the commit shown. */
export const PROJECT_PANEL_CONSENT = "project-panel:";

export class ProjectPanels {
  private saved: SavedPanel[] = [];
  private readonly reads = new Map<string, RepoRead>();
  private readonly waiting = new Map<string, Waiting>();
  private readonly asking = new Map<string, Asking>();
  private readonly listeners = new Set<() => void>();
  private cards: ProjectRunbookCards | undefined;

  constructor(private readonly options: ProjectPanelsOptions) {
    this.load();
  }

  bindCards(cards: ProjectRunbookCards): void {
    this.cards = cards;
  }

  /** The panel host's part, bound once the layout and the panels' saved data exist. */
  bindHome(home: Pick<ProjectPanelsOptions, "place" | "clearData" | "panelsOn">): void {
    Object.assign(this.options, home);
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }

  private get statePath(): string {
    return join(this.options.root, "state.json");
  }

  private load(): void {
    if (!existsSync(this.statePath)) return;
    try {
      const state = savedSchema.parse(JSON.parse(readFileSync(this.statePath, "utf8")));
      this.saved = state.panels;
      for (const asked of state.asking) this.asking.set(asked.id, asked);
    } catch (error) {
      // An unreadable record draws nothing: every project panel is offered again, off.
      console.warn("[project-panels] could not read the saved switches", error);
    }
  }

  private save(): void {
    mkdirSync(this.options.root, { recursive: true });
    const temporary = `${this.statePath}.${randomUUID()}`;
    writeFileSync(
      temporary,
      `${JSON.stringify({ version: 1, panels: this.saved, asking: [...this.asking.values()] }, null, 2)}\n`,
    );
    renameSync(temporary, this.statePath);
  }

  /** The kept copy's folder, named for the id it is shown under, which a panel's folder name must be. */
  private keptDir(repoId: string, folder: string): string {
    return join(this.options.root, "kept", repoId, projectPanelShownId(repoId, folder));
  }

  private readDir(repoId: string, folder: string): string {
    return join(this.options.root, "read", repoId, projectPanelShownId(repoId, folder));
  }

  private find(repoId: string, folder: string): SavedPanel | undefined {
    return this.saved.find((one) => one.repoId === repoId && one.folder === folder);
  }

  private endAsk(id: string, reason: "superseded" | "obsolete"): void {
    if (this.asking.delete(id)) this.save();
    this.cards?.withdraw(projectPanelCardId(id), reason);
  }

  /** Forgets an added panel's switch and kept copy; its saved data stays until its repository leaves. */
  private forget(saved: SavedPanel): void {
    this.saved = this.saved.filter((one) => one !== saved);
    rmSync(this.keptDir(saved.repoId, saved.folder), { recursive: true, force: true });
    this.waiting.delete(projectPanelItemId(saved.repoId, saved.folder));
    this.save();
  }

  private at(folder: string): string {
    return `${PROJECT_PANELS_FOLDER}/${folder}`;
  }

  /**
   * Writes and checks one version of a panel's folder at `into`: the
   * installer's tree bounds, then the added panel's checks.
   */
  private async check(
    repo: { id: string; path: string },
    folder: string,
    tree: string,
    into: string,
  ): Promise<{ panel: CheckedProjectPanel } | { faults: ProjectFileFault[]; error: string }> {
    const written = await writeRunbookTree(repo.path, folder, tree, into, PROJECT_PANELS_FOLDER);
    if ("faults" in written)
      // i18n-exempt: an unreadable panel's reason, as an added one's is shown (docs/ui-plugins.md)
      return { faults: written.faults, error: "Its files are past what a panel may hold." };
    return checkProjectPanel(
      into,
      projectPanelShownId(repo.id, folder),
      this.options.cacheRoot,
      this.at(folder),
    );
  }

  /**
   * Keeps one version as the panel's kept copy when it asks for no more than
   * `agreed`, replacing the last whole: written beside it, checked, then
   * moved into its place.
   */
  private async keep(
    repo: { id: string; path: string },
    folder: string,
    tree: string,
    agreed: PluginCapabilities,
  ): Promise<{ panel: CheckedProjectPanel } | { error: string }> {
    const target = this.keptDir(repo.id, folder);
    const next = join(
      this.options.root,
      "next",
      randomUUID(),
      projectPanelShownId(repo.id, folder),
    );
    const checked = await this.check(repo, folder, tree, next);
    const drop = () => rmSync(join(next, ".."), { recursive: true, force: true });
    if ("faults" in checked) {
      drop();
      return { error: checked.error };
    }
    if (!capabilitiesWithin(checked.panel.capabilities, agreed)) {
      drop();
      // i18n-exempt: a feed line's reason in the core's words, as the installer's are
      return { error: "It asks for more than you agreed to." };
    }
    if (!this.options.repository(repo.id)) {
      drop();
      // i18n-exempt: a feed line's reason in the core's words, as the installer's are
      return { error: "Its repository left the app." };
    }
    rmSync(target, { recursive: true, force: true });
    mkdirSync(join(target, ".."), { recursive: true });
    renameSync(next, target);
    drop();
    return checked;
  }

  /**
   * One read of a repository at `head` (`ProjectFileRules`): offers each
   * panel folder, keeps a merged change within an added panel's grants,
   * waits on any other, and answers the faults of what it holds back.
   */
  async read(
    repo: { id: string; name: string; path: string },
    head: string,
    approved: (from: string, paths: readonly string[]) => Promise<boolean>,
  ): Promise<ProjectFileFault[]> {
    const added = this.saved.filter((one) => one.repoId === repo.id).map(({ folder }) => folder);
    const listing = await listPanelFolders(repo.path, head, new Set(added));
    const before = this.reads.get(repo.id);
    const offers = new Map<string, Offer>();
    const faults = [...listing.faults];
    for (const [folder, tree] of listing.trees) {
      const earlier = before?.offers.get(folder);
      if (earlier?.tree === tree) {
        offers.set(folder, earlier);
        if ("faults" in earlier) faults.push(...earlier.faults);
        continue;
      }
      const dir = this.readDir(repo.id, folder);
      const checked = await this.check(repo, folder, tree, dir);
      if ("faults" in checked) faults.push(...checked.faults);
      offers.set(folder, { tree, dir, ...checked });
    }
    for (const folder of before?.offers.keys() ?? [])
      if (!offers.has(folder))
        rmSync(this.readDir(repo.id, folder), { recursive: true, force: true });
    if (!this.options.repository(repo.id)) {
      rmSync(join(this.options.root, "read", repo.id), { recursive: true, force: true });
      return faults;
    }
    this.reads.set(repo.id, { head, name: repo.name, offers });
    this.follow(repo.id, repo.name);
    for (const saved of this.saved.filter((one) => one.repoId === repo.id)) {
      const id = projectPanelItemId(repo.id, saved.folder);
      const offer = offers.get(saved.folder);
      const paths = [this.at(saved.folder)];
      if (!offer) {
        if (!saved.on || (await approved(saved.commit, paths))) {
          this.forget(saved);
          continue;
        }
        this.waiting.set(id, { commit: head, removed: true, files: [] });
        continue;
      }
      if (offer.tree === saved.tree) {
        this.waiting.delete(id);
        if (saved.commit !== head) {
          saved.commit = head;
          this.save();
        }
        continue;
      }
      // A refused version holds back only itself: the kept copy draws on, and nothing waits.
      if ("faults" in offer) {
        this.waiting.delete(id);
        continue;
      }
      const more = !capabilitiesWithin(offer.panel.capabilities, saved.agreed);
      if (!more && (await approved(saved.commit, paths))) {
        const kept = await this.keep(repo, saved.folder, offer.tree, saved.agreed);
        if ("panel" in kept && this.saved.includes(saved)) {
          saved.commit = head;
          saved.tree = offer.tree;
          saved.title = kept.panel.title;
          saved.at = this.options.now();
          this.waiting.delete(id);
          this.save();
        }
        continue;
      }
      const files = await runbookTreeChanges(
        repo.path,
        saved.folder,
        saved.tree,
        offer.tree,
        PROJECT_PANELS_FOLDER,
      );
      if (this.saved.includes(saved))
        this.waiting.set(id, {
          commit: head,
          tree: offer.tree,
          ...(more ? { more: true as const } : {}),
          files,
        });
    }
    for (const id of [...this.asking.keys()]) {
      const named = projectPanelItemOf(id);
      const asked = this.asking.get(id);
      const offer = named?.repoId === repo.id ? offers.get(named.folder) : undefined;
      if (named?.repoId === repo.id && (!offer || offer.tree !== asked?.tree))
        this.endAsk(id, "obsolete");
    }
    this.changed();
    return faults;
  }

  /** A repository that moved to another project: its panels arrive there off, to be added again. */
  follow(repoId: string, name: string): void {
    const project = this.options.projectOf(repoId);
    for (const [id, asked] of [...this.asking]) {
      if (projectPanelItemOf(id)?.repoId === repoId && asked.project !== project?.id)
        this.endAsk(id, "obsolete");
    }
    const moved = this.saved.filter(
      (one) => one.repoId === repoId && (!project || one.project !== project.id),
    );
    if (moved.length === 0) return;
    for (const saved of moved) this.forget(saved);
    this.cards?.line(
      // i18n-exempt: a feed line in the core's words, as an added panel's is
      `${name}'s ${moved.length === 1 ? "panel" : `${moved.length} panels`} moved with it and ${moved.length === 1 ? "is" : "are"} off until you add ${moved.length === 1 ? "it" : "them"} again`,
    );
    this.changed();
  }

  /** Whether an added panel of a repository draws another version than the last read found, so each look reads again. */
  waits(repoId: string): boolean {
    const offers = this.reads.get(repoId)?.offers;
    if (!offers) return false;
    return this.saved.some((one) => {
      if (one.repoId !== repoId) return false;
      const offer = offers.get(one.folder);
      return !offer || ("panel" in offer && offer.tree !== one.tree);
    });
  }

  /** A repository the app no longer has: its panels unmount at once, their copies, switches and saved data gone. */
  async repositoryGone(repoId: string, name?: string): Promise<void> {
    const known = name ?? this.reads.get(repoId)?.name;
    const gone = this.saved.filter((one) => one.repoId === repoId);
    const folders = new Set([
      ...gone.map(({ folder }) => folder),
      ...(this.reads.get(repoId)?.offers.keys() ?? []),
    ]);
    for (const saved of gone) this.forget(saved);
    for (const id of [...this.asking.keys()]) {
      if (projectPanelItemOf(id)?.repoId === repoId) this.endAsk(id, "obsolete");
    }
    this.reads.delete(repoId);
    rmSync(join(this.options.root, "read", repoId), { recursive: true, force: true });
    rmSync(join(this.options.root, "kept", repoId), { recursive: true, force: true });
    this.changed();
    await this.options.clearData?.(
      repoId,
      [...folders].map((folder) => projectPanelShownId(repoId, folder)),
    );
    if (gone.length > 0)
      this.cards?.line(
        // i18n-exempt: a feed line in the core's words, as a removed panel's is
        `removed ${gone.length === 1 ? "the panel" : `${gone.length} panels`} from ${known ?? "a repository taken off the app"}`,
      );
  }

  /** The repositories this has read, keeps panels of or has an add card up for. */
  repositories(): string[] {
    const asked = [...this.asking.keys()].flatMap((id) => projectPanelItemOf(id)?.repoId ?? []);
    return [...new Set([...this.reads.keys(), ...this.saved.map((one) => one.repoId), ...asked])];
  }

  /**
   * The captain's switch: off is a plain switch, and on turns back on a
   * panel already added in this project; one never added puts up its add
   * card, which only the captain's Add it answers.
   */
  set(id: string, on: boolean): "on" | "off" | "asking" {
    const named = projectPanelItemOf(id);
    if (!named) throw new Error("This panel is not available.");
    const saved = this.find(named.repoId, named.folder);
    const project = this.options.projectOf(named.repoId);
    if (!on) {
      if (this.asking.has(id) && !saved) this.endAsk(id, "obsolete");
      if (saved?.on) {
        saved.on = false;
        this.save();
        this.changed();
      }
      return "off";
    }
    if (saved && project && saved.project === project.id) {
      if (!saved.on) {
        saved.on = true;
        this.save();
        this.changed();
      }
      return "on";
    }
    this.ask(id);
    return "asking";
  }

  /**
   * The status mark's Allow, or Apply of a change that asks for more: puts
   * the add card up for the newer version, naming what it now asks for.
   * Answers false when nothing of this id asks.
   */
  allow(id: string): boolean {
    const named = projectPanelItemOf(id);
    const waiting = named && this.waiting.get(id);
    if (!named || !waiting?.more) return false;
    this.ask(id);
    return true;
  }

  /** Whether `shownId` names one of these panels, for the status mark's Allow. */
  itemOf(shownId: string): string | undefined {
    for (const saved of this.saved)
      if (projectPanelShownId(saved.repoId, saved.folder) === shownId)
        return projectPanelItemId(saved.repoId, saved.folder);
    return undefined;
  }

  /** Puts up the add card for a panel at the version its folder was last read at. */
  private ask(id: string): void {
    const named = projectPanelItemOf(id);
    const read = named && this.reads.get(named.repoId);
    const offer = named && read?.offers.get(named.folder);
    const repo = named && this.options.repository(named.repoId);
    const project = named && this.options.projectOf(named.repoId);
    if (!named || !read || !offer || !repo || !project)
      throw new Error("This panel is not available.");
    if (!("panel" in offer)) throw new Error(offer.error);
    if (!this.cards) throw new Error("This panel cannot be added yet. Try again in a moment.");
    const saved = this.find(named.repoId, named.folder);
    const update = saved && saved.project === project.id ? saved : undefined;
    this.asking.set(id, {
      id,
      commit: read.head,
      tree: offer.tree,
      project: project.id,
      capabilities: offer.panel.capabilities,
    });
    this.save();
    const arg = `${PROJECT_PANEL_CONSENT}${id}#${read.head}`;
    this.cards.raise({
      id: projectPanelCardId(id),
      title: panelConsentTitle(offer.panel.title, { project: repo.name }, Boolean(update)),
      meta: `${repo.name} ${read.head.slice(0, 12)}`,
      body: panelConsentBody({
        source: {
          author: repo.name,
          project: true,
          spec: `${this.at(named.folder)} at ${read.head.slice(0, 12)}`,
          folder: false,
        },
        capabilities: offer.panel.capabilities,
        ...(update ? { update: { title: update.title, version: update.commit.slice(0, 12) } } : {}),
      }),
      actions: [
        {
          id: "add",
          // i18n-exempt: the host's add card in the core's words, as the installer's is
          label: update ? "Update it" : "Add it",
          variant: "primary",
          default: true,
          effect: { kind: "host", op: "add-plugin", arg },
        },
        {
          id: "decline",
          // i18n-exempt: the host's add card in the core's words, as the installer's is
          label: update ? "Keep this version" : "Don't add",
          variant: "secondary",
          effect: { kind: "host", op: "decline-plugin", arg },
        },
      ],
    });
    this.changed();
  }

  /** The captain's Add it: keeps the version the card showed with the grants it named, and turns it on. */
  async add(arg: string): Promise<void> {
    try {
      await this.addAt(arg);
    } catch (error) {
      this.cards?.line(
        // i18n-exempt: a feed line in the core's words, as the installer's are
        `could not add the panel: ${error instanceof Error ? error.message : String(error)}`,
      );
      this.changed();
    }
  }

  private async addAt(arg: string): Promise<void> {
    const { id, commit } = consentArg(arg);
    const asked = this.asking.get(id);
    const named = projectPanelItemOf(id);
    const repo = named && this.options.repository(named.repoId);
    const project = named && this.options.projectOf(named.repoId);
    this.endAsk(id, "superseded");
    if (
      !named ||
      !repo ||
      !project ||
      !asked ||
      asked.commit !== commit ||
      asked.project !== project.id ||
      (await runbookTreeAt(repo.path, commit, named.folder, PROJECT_PANELS_FOLDER)) !== asked.tree
    )
      // i18n-exempt: a feed line's reason in the core's words, as the installer's are
      throw new Error("its card was out of date. Turn it on again in Settings.");
    const kept = await this.keep(repo, named.folder, asked.tree, asked.capabilities);
    if ("error" in kept) {
      this.cards?.line(
        // i18n-exempt: a feed line in the core's words, as the installer's are
        `could not add the panel ${named.folder} from ${repo.name}: ${kept.error}`,
      );
      this.changed();
      return;
    }
    const earlier = this.find(named.repoId, named.folder);
    if (earlier) this.saved = this.saved.filter((one) => one !== earlier);
    this.saved.push({
      repoId: named.repoId,
      folder: named.folder,
      project: project.id,
      commit,
      tree: asked.tree,
      on: true,
      at: this.options.now(),
      title: kept.panel.title,
      agreed: asked.capabilities,
    });
    this.waiting.delete(id);
    this.save();
    const shown = projectPanelShownId(named.repoId, named.folder);
    // On its first turn-on a panel is set to its own project; the captain's later choice stands.
    if (!earlier) this.options.place?.(shown, project.id);
    const panelsOn = this.options.panelsOn?.() ?? true;
    this.cards?.line(
      earlier
        ? panelUpdatedLine(kept.panel.title, { project: repo.name }, commit.slice(0, 12), panelsOn)
        : panelAddedLine(kept.panel.title, { project: repo.name }, panelsOn),
    );
    this.changed();
  }

  /** The captain's Don't add or Keep this version. */
  decline(arg: string): void {
    const { id } = consentArg(arg);
    this.endAsk(id, "obsolete");
    this.changed();
  }

  /**
   * The captain's Apply of a waiting change, at the commit Settings showed:
   * the kept copy takes that version, or the panel goes when its folder was
   * removed. A change asking for more puts its add card up instead.
   */
  async apply(id: string, commit: string): Promise<void> {
    const named = projectPanelItemOf(id);
    const waiting = this.waiting.get(id);
    const saved = named && this.find(named.repoId, named.folder);
    const repo = named && this.options.repository(named.repoId);
    if (!named || !saved || !repo || !waiting || waiting.commit !== commit)
      throw new Error("The panel changed since Settings showed it. Look at the change again.");
    if (waiting.removed) {
      this.forget(saved);
      this.changed();
      return;
    }
    if (waiting.more) {
      this.ask(id);
      return;
    }
    if (!waiting.tree) throw new Error("This change cannot be applied.");
    const kept = await this.keep(repo, named.folder, waiting.tree, saved.agreed);
    if ("error" in kept) throw new Error(kept.error);
    saved.commit = commit;
    saved.tree = waiting.tree;
    saved.title = kept.panel.title;
    saved.at = this.options.now();
    this.waiting.delete(id);
    this.save();
    this.changed();
  }

  /**
   * The panels that draw now: added, on, in the project they were added in,
   * each served within what was agreed. `allowed` false: the administrator's
   * `disableRepositorySkills` keeps everything a repository brings away.
   */
  serving(allowed = true): RunbookPanelEntry[] {
    if (!allowed) return [];
    return this.saved
      .filter((saved) => saved.on)
      .flatMap((saved): RunbookPanelEntry[] => {
        const project = this.options.projectOf(saved.repoId);
        if (!project || project.id !== saved.project || !this.options.repository(saved.repoId))
          return [];
        const id = projectPanelItemId(saved.repoId, saved.folder);
        return [
          {
            id: projectPanelShownId(saved.repoId, saved.folder),
            slice: projectPanelSlice(saved.repoId, saved.folder),
            dir: this.keptDir(saved.repoId, saved.folder),
            runbook: { id, name: project.name },
            grants: { within: saved.agreed },
            project,
            ...(this.waiting.get(id)?.more ? { asksMore: true as const } : {}),
          },
        ];
      });
  }

  /** Every project panel as Settings lists it: each one a read offered or the captain added, by project, then folder. */
  views(allowed = true): ProjectPanelView[] {
    const ids = new Set<string>();
    for (const [repoId, read] of this.reads)
      for (const folder of read.offers.keys()) ids.add(projectPanelItemId(repoId, folder));
    for (const saved of this.saved) ids.add(projectPanelItemId(saved.repoId, saved.folder));
    const views: ProjectPanelView[] = [];
    for (const id of ids) {
      const named = projectPanelItemOf(id);
      if (!named) continue;
      const repo = this.options.repository(named.repoId);
      const project = this.options.projectOf(named.repoId);
      if (!repo || !project) continue;
      const read = this.reads.get(named.repoId);
      const offer = read?.offers.get(named.folder);
      const saved = this.find(named.repoId, named.folder);
      const added = saved && saved.project === project.id ? saved : undefined;
      const waiting = this.waiting.get(id);
      const commit = added?.commit ?? read?.head;
      views.push({
        id,
        panel: projectPanelShownId(named.repoId, named.folder),
        title: added?.title ?? (offer && "panel" in offer ? offer.panel.title : named.folder),
        enabled: allowed && Boolean(added?.on),
        ...(offer && "error" in offer && !added ? { error: offer.error } : {}),
        project,
        repository: { id: repo.id, name: repo.name },
        folder: named.folder,
        ...(commit ? { commit } : {}),
        ...(this.asking.has(id) ? { asking: true as const } : {}),
        ...(waiting && added
          ? {
              waiting: {
                commit: waiting.commit,
                ...(waiting.removed ? { removed: true as const } : {}),
                ...(waiting.more ? { more: true as const } : {}),
                files: waiting.files,
              },
            }
          : {}),
      });
    }
    return views.sort(
      (a, b) => a.project.name.localeCompare(b.project.name) || a.folder.localeCompare(b.folder),
    );
  }

  /** How many panels each repository brings, as its last read found them, for the move and setup cards. */
  countOf(repoId: string): number {
    return this.reads.get(repoId)?.offers.size ?? 0;
  }
}

function consentArg(arg: string): { id: string; commit: string } {
  const rest = arg.slice(PROJECT_PANEL_CONSENT.length);
  const hash = rest.lastIndexOf("#");
  return hash < 0
    ? { id: rest, commit: "" }
    : { id: rest.slice(0, hash), commit: rest.slice(hash + 1) };
}
