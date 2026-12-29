import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  capabilitiesSchema,
  capabilitiesWithin,
  type PluginCapabilities,
} from "@shared/plugins/manifest";
import type { ProjectFileFault } from "@shared/projectFiles";
import { projectRunbookPanelShownId, projectRunbookPanelSlice } from "@shared/projectPanels";
import {
  type ProjectRunbookView,
  projectRunbookCardId,
  projectRunbookId,
  projectRunbookOf,
  type RunbookManifest,
  type RunbookView,
} from "@shared/runbooks";
import { z } from "zod";
import type { RunbookPanelEntry } from "../personal/framedPanels";
import { type ConsentPanel, runbookConsentBody } from "../plugins/consentWords";
import { runbookAddedLine, runbookConsentTitle } from "../runbooks/words";
import { type CheckedProjectPanel, checkProjectPanel, runbookPanelDir } from "./panelFolders";
import {
  type CheckedProjectRunbook,
  checkProjectRunbook,
  folderPath,
  listRunbookFolders,
  runbookTreeAt,
  runbookTreeChanges,
  writeRunbookTree,
} from "./runbookFolders";

/**
 * Runbooks from a repository's own `.infinitary/runbooks/` folder
 * (docs/project-files.md, "Runbooks"; INF-14675's approved plan, part 1).
 * The one writer of their saved switches and kept copies, under
 * `<userData>/project-runbooks/`.
 *
 * Nothing a repository brings serves before the captain's Add it on the
 * host's add card: a runbook a commit, a joining repository or a move
 * brings is offered, off. Add it copies the version its card showed into a
 * kept copy, and only kept copies serve. A later version replaces the kept
 * copy only when every commit that touched its folder landed through a
 * merge that counts as the captain's (`ProjectFileRules`' rule); any other waits for
 * Apply while the kept copy serves. A copy serves only its own project, so
 * a move puts it back to offered, off, and a removed repository's copies go.
 */

/** One runbook the captain added: the version its kept copy holds, its project and its switch. */
const savedRunbookSchema = z.strictObject({
  repoId: z.string(),
  folder: z.string(),
  /** The project it was added in; a move puts it back to offered. */
  project: z.string(),
  commit: z.string(),
  /** Its folder's tree at `commit`, so a read that finds the same tree moves only the commit. */
  tree: z.string(),
  on: z.boolean(),
  at: z.number(),
  /** What the captain agreed to for each panel it lists, by its folder; a kept copy's panels never ask for more. */
  panels: z.record(z.string(), capabilitiesSchema).optional(),
});
type SavedRunbook = z.infer<typeof savedRunbookSchema>;
/** An add card up, with the commit and tree it shows and the project it names; the card outlives a restart, so this does. */
const askingSchema = z.strictObject({
  id: z.string(),
  commit: z.string(),
  tree: z.string(),
  project: z.string(),
  /** What its card named for each panel it lists. */
  panels: z.record(z.string(), capabilitiesSchema).optional(),
});
type Asking = z.infer<typeof askingSchema>;
const savedSchema = z.strictObject({
  version: z.literal(1),
  runbooks: z.array(savedRunbookSchema),
  asking: z.array(askingSchema),
});

/** What the last read of a repository found in one runbook folder. */
type Offer = {
  tree: string;
  /** The read's own copy of the folder, which `crewPart` and the list read before it is added. */
  dir: string;
} & (
  | { manifest: CheckedProjectRunbook; panels: Record<string, CheckedProjectPanel> }
  | { faults: ProjectFileFault[]; error: string }
);

/** The last read of one repository, with the name it had then, for the line when it goes. */
type RepoRead = { head: string; name: string; offers: Map<string, Offer> };

/** A change to an added runbook's folder the captain did not merge, waiting for Apply. */
type Waiting = NonNullable<ProjectRunbookView["waiting"]> & { tree?: string };

/** One project runbook that serves: its kept copy and the project it serves. */
export type ServingProjectRunbook = {
  id: string;
  manifest: RunbookManifest;
  dir: string;
  project: { id: string; name: string };
  repository: { id: string; name: string };
};

export type ProjectRunbooksOptions = {
  /** `<userData>/project-runbooks`, which this class alone writes. */
  root: string;
  /** A registered repository by id, with its folder on this computer. */
  repository: (repoId: string) => { id: string; name: string; path: string } | undefined;
  /** The project a repository is in now. */
  projectOf: (repoId: string) => { id: string; name: string } | undefined;
  /** Where the panels a runbook lists compile while they are checked, as added panels do. */
  cacheRoot?: string;
  /** Sets a panel shown as `shownId` to project `projectId` alone, on its runbook's first turn-on. */
  place?: (shownId: string, projectId: string) => void;
  /** Clears the saved data and places of the panels a repository's runbooks list when it leaves. */
  clearData?: (repoId: string, shownIds: string[]) => Promise<void> | void;
  now: () => number;
};

/** What the add card needs of the host's cards and feed, bound once they exist. */
export type ProjectRunbookCards = {
  raise: (card: {
    id: string;
    title: string;
    meta: string;
    body: string;
    actions: {
      id: string;
      label: string;
      variant: "primary" | "secondary";
      default?: boolean;
      effect: { kind: "host"; op: "add-plugin" | "decline-plugin"; arg: string };
    }[];
  }) => void;
  withdraw: (id: string, reason: "superseded" | "obsolete") => void;
  line: (text: string) => void;
};

/** The add-plugin and decline-plugin arg a project runbook's card sends: its id and the commit shown. */
export const PROJECT_RUNBOOK_CONSENT = "project-runbook:";

export class ProjectRunbooks {
  private saved: SavedRunbook[] = [];
  /** Each kept copy's manifest by runbook id, read from disk once: every open and card fact asks what serves. */
  private readonly manifests = new Map<string, RunbookManifest>();
  private readonly reads = new Map<string, RepoRead>();
  private readonly waiting = new Map<string, Waiting>();
  /** Each add card up, by runbook id. */
  private readonly asking = new Map<string, Asking>();
  private readonly listeners = new Set<() => void>();
  private cards: ProjectRunbookCards | undefined;
  /** The built-in runbooks by id and name, which `replaces` may name. */
  private builtins: { id: string; name: string }[] = [];
  /** Whether replacing a built-in turns it off: not one the administrator's policy locks. */
  private replaceable: (id: string) => boolean = () => true;

  constructor(private readonly options: ProjectRunbooksOptions) {
    this.load();
  }

  bindCards(cards: ProjectRunbookCards): void {
    this.cards = cards;
  }

  /** Where the panels its runbooks list are set on their first turn-on, bound once the layout exists. */
  bindPlace(
    place: NonNullable<ProjectRunbooksOptions["place"]>,
    clearData?: ProjectRunbooksOptions["clearData"],
  ): void {
    this.options.place = place;
    if (clearData) this.options.clearData = clearData;
  }

  bindBuiltins(
    builtins: { id: string; name: string }[],
    replaceable: (id: string) => boolean,
  ): void {
    this.builtins = builtins;
    this.replaceable = replaceable;
  }

  /** The name of the built-in a runbook turns off in its project, or none where policy keeps that built-in as it is. */
  private turnsOff({ replaces }: RunbookManifest): string | undefined {
    if (!replaces || !this.replaceable(replaces)) return undefined;
    return this.builtins.find((one) => one.id === replaces)?.name;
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
      this.saved = state.runbooks;
      for (const asked of state.asking) this.asking.set(asked.id, asked);
    } catch (error) {
      // An unreadable record serves nothing: every project runbook is offered again, off.
      console.warn("[project-runbooks] could not read the saved switches", error);
      return;
    }
    for (const { repoId, folder } of this.saved) {
      try {
        const file = join(this.keptDir(repoId, folder), "runbook.json");
        this.manifests.set(
          projectRunbookId(repoId, folder),
          JSON.parse(readFileSync(file, "utf8")) as RunbookManifest,
        );
      } catch (error) {
        // A kept copy that cannot be read serves nothing; the others serve on.
        console.warn(`[project-runbooks] could not read the kept copy of ${folder}`, error);
      }
    }
  }

  private save(): void {
    mkdirSync(this.options.root, { recursive: true });
    const temporary = `${this.statePath}.${randomUUID()}`;
    writeFileSync(
      temporary,
      `${JSON.stringify({ version: 1, runbooks: this.saved, asking: [...this.asking.values()] }, null, 2)}\n`,
    );
    renameSync(temporary, this.statePath);
  }

  private keptDir(repoId: string, folder: string): string {
    return join(this.options.root, "kept", repoId, folder);
  }

  private readDir(repoId: string, folder: string): string {
    return join(this.options.root, "read", repoId, folder);
  }

  private find(repoId: string, folder: string): SavedRunbook | undefined {
    return this.saved.find((one) => one.repoId === repoId && one.folder === folder);
  }

  private endAsk(id: string, reason: "superseded" | "obsolete"): void {
    if (this.asking.delete(id)) this.save();
    this.cards?.withdraw(projectRunbookCardId(id), reason);
  }

  private forget(saved: SavedRunbook): void {
    this.saved = this.saved.filter((one) => one !== saved);
    rmSync(this.keptDir(saved.repoId, saved.folder), { recursive: true, force: true });
    this.waiting.delete(projectRunbookId(saved.repoId, saved.folder));
    this.manifests.delete(projectRunbookId(saved.repoId, saved.folder));
    this.save();
  }

  /**
   * Keeps the files of one version as the runbook's kept copy, replacing the
   * last whole: written beside it, then moved into its place.
   */
  private async keep(
    repo: { id: string; path: string },
    folder: string,
    tree: string,
    agreed: Record<string, PluginCapabilities> | undefined,
  ): Promise<
    | { manifest: CheckedProjectRunbook; panels: Record<string, CheckedProjectPanel> }
    | { error: string }
  > {
    const target = this.keptDir(repo.id, folder);
    const next = `${target}.${randomUUID()}`;
    const written = await writeRunbookTree(repo.path, folder, tree, next);
    if ("faults" in written)
      // i18n-exempt: an unreadable runbook's reason, as an added one's is shown (docs/runbooks.md)
      return { error: "Its files are past what a runbook may hold." };
    const checked = await checkProjectRunbook(
      next,
      folder,
      this.identity(repo.id, tree),
      this.builtins.map(({ id }) => id),
    );
    if ("faults" in checked) {
      rmSync(next, { recursive: true, force: true });
      return { error: checked.error };
    }
    const panels = await this.checkPanels(repo.id, folder, next, checked.manifest);
    if ("faults" in panels || !panelsWithin(panels.panels, agreed)) {
      rmSync(next, { recursive: true, force: true });
      return {
        error:
          "error" in panels
            ? panels.error
            : // i18n-exempt: a feed line's reason in the core's words, as the installer's are
              "Its panels ask for more than you agreed to.",
      };
    }
    if (!this.options.repository(repo.id)) {
      rmSync(next, { recursive: true, force: true });
      // i18n-exempt: a feed line's reason in the core's words, as the installer's are
      return { error: "Its repository left the app." };
    }
    rmSync(target, { recursive: true, force: true });
    renameSync(next, target);
    this.manifests.set(projectRunbookId(repo.id, folder), checked.manifest);
    return { manifest: checked.manifest, panels: panels.panels };
  }

  /**
   * Checks each panel a runbook lists, written out at `dir`, as an added
   * panel is: one refused holds the whole runbook back with its reason.
   */
  private async checkPanels(
    repoId: string,
    folder: string,
    dir: string,
    manifest: RunbookManifest,
  ): Promise<
    { panels: Record<string, CheckedProjectPanel> } | { faults: ProjectFileFault[]; error: string }
  > {
    const panels: Record<string, CheckedProjectPanel> = {};
    for (const panel of manifest.panels ?? []) {
      const at = `${folderPath(folder)}/${panel.replace(/^\.\//, "").replace(/\/+$/, "")}`;
      const shown = projectRunbookPanelShownId(repoId, folder, panel);
      const cacheRoot = this.options.cacheRoot;
      if (!shown || !cacheRoot)
        return {
          faults: [
            { kind: "invalid", path: `${folderPath(folder)}/runbook.json`, field: "panels" },
          ],
          // i18n-exempt: an unreadable runbook's reason, as an added one's is shown (docs/runbooks.md)
          error: `Its panel ${panel} cannot be shown under a panel's name.`,
        };
      let panelDir: string;
      try {
        panelDir = runbookPanelDir(dir, panel);
      } catch (error) {
        return {
          faults: [
            { kind: "invalid", path: `${folderPath(folder)}/runbook.json`, field: "panels" },
          ],
          error: error instanceof Error ? error.message : String(error),
        };
      }
      const checked = await checkProjectPanel(panelDir, shown, cacheRoot, at);
      if ("faults" in checked)
        // i18n-exempt: an unreadable runbook's reason, as an added one's is shown (docs/runbooks.md)
        return { faults: checked.faults, error: `Its panel ${panel}: ${checked.error}` };
      panels[panel] = checked.panel;
    }
    return { panels };
  }

  private identity(repoId: string, version: string): { author: string; version: string } {
    return {
      author: this.options.repository(repoId)?.name ?? repoId,
      version: version.slice(0, 12),
    };
  }

  /**
   * One read of a repository at `head` (`ProjectFileRules`): offers each
   * runbook folder, keeps a merged change to an added one, waits on any
   * other, and answers the faults of what it holds back. `approved` says
   * whether every commit since `from` touching `paths` landed through a
   * merge that counts as the captain's.
   */
  async read(
    repo: { id: string; name: string; path: string },
    head: string,
    approved: (from: string, paths: readonly string[]) => Promise<boolean>,
  ): Promise<ProjectFileFault[]> {
    const added = this.saved.filter((one) => one.repoId === repo.id).map(({ folder }) => folder);
    const listing = await listRunbookFolders(repo.path, head, new Set(added));
    const before = this.reads.get(repo.id);
    const offers = new Map<string, Offer>();
    const faults = [...listing.faults];
    const builtins = this.builtins.map(({ id }) => id);
    for (const [folder, tree] of listing.trees) {
      const earlier = before?.offers.get(folder);
      if (earlier?.tree === tree) {
        offers.set(folder, earlier);
        if ("faults" in earlier) faults.push(...earlier.faults);
        continue;
      }
      const dir = this.readDir(repo.id, folder);
      const written = await writeRunbookTree(repo.path, folder, tree, dir);
      if ("faults" in written) {
        faults.push(...written.faults);
        offers.set(folder, {
          tree,
          dir,
          faults: written.faults,
          // i18n-exempt: an unreadable runbook's reason, as an added one's is shown (docs/runbooks.md)
          error: "Its files are past what a runbook may hold.",
        });
        continue;
      }
      const checked = await checkProjectRunbook(
        dir,
        folder,
        this.identity(repo.id, head),
        builtins,
      );
      if ("faults" in checked) {
        faults.push(...checked.faults);
        offers.set(folder, { tree, dir, ...checked });
        continue;
      }
      const panels = await this.checkPanels(repo.id, folder, dir, checked.manifest);
      if ("faults" in panels) faults.push(...panels.faults);
      offers.set(folder, {
        tree,
        dir,
        ...("faults" in panels ? panels : { manifest: checked.manifest, ...panels }),
      });
    }
    for (const folder of before?.offers.keys() ?? [])
      if (!offers.has(folder))
        rmSync(this.readDir(repo.id, folder), { recursive: true, force: true });
    // The repository may have left the app while git answered, its copies removed before the last were written.
    if (!this.options.repository(repo.id)) {
      rmSync(join(this.options.root, "read", repo.id), { recursive: true, force: true });
      return faults;
    }
    this.reads.set(repo.id, { head, name: repo.name, offers });
    this.follow(repo.id, repo.name);
    for (const saved of this.saved.filter((one) => one.repoId === repo.id)) {
      const id = projectRunbookId(repo.id, saved.folder);
      const offer = offers.get(saved.folder);
      if (!offer) {
        if (!saved.on) {
          this.forget(saved);
          continue;
        }
        if (await approved(saved.commit, [folderPath(saved.folder)])) {
          this.forget(saved);
          continue;
        }
        this.waiting.set(id, { commit: head, removed: true, files: [] });
        continue;
      }
      if (offer.tree === saved.tree) {
        // A runbook added before its panels were asked about has no grant for them, which asks for more.
        if ("panels" in offer && !panelsWithin(offer.panels, saved.panels))
          this.waiting.set(id, { commit: head, tree: offer.tree, more: true, files: [] });
        else this.waiting.delete(id);
        if (saved.commit !== head) {
          saved.commit = head;
          this.save();
        }
        continue;
      }
      // A faulty version holds back only itself: the kept copy serves, and nothing waits.
      if ("faults" in offer) {
        this.waiting.delete(id);
        continue;
      }
      // A version whose panels ask for more than agreed never applies by merge: Allow asks the captain.
      const more = !panelsWithin(offer.panels, saved.panels);
      if (!more && (await approved(saved.commit, [folderPath(saved.folder)]))) {
        const kept = await this.keep(repo, saved.folder, offer.tree, saved.panels);
        if ("manifest" in kept) {
          saved.commit = head;
          saved.tree = offer.tree;
          saved.at = this.options.now();
          this.waiting.delete(id);
          this.save();
        }
        continue;
      }
      const files = await runbookTreeChanges(repo.path, saved.folder, saved.tree, offer.tree);
      if (this.saved.includes(saved))
        this.waiting.set(id, {
          commit: head,
          tree: offer.tree,
          ...(more ? { more: true as const } : {}),
          files,
        });
    }
    for (const id of [...this.asking.keys()]) {
      const named = projectRunbookOf(id);
      if (named?.repoId === repo.id && !offers.has(named.folder)) this.endAsk(id, "obsolete");
    }
    this.changed();
    return faults;
  }

  /**
   * A repository that moved to another project: the runbooks added in the
   * old one arrive in the new one off, to be added there again, and an add
   * card that names the old one goes.
   */
  follow(repoId: string, name: string): void {
    const project = this.options.projectOf(repoId);
    for (const [id, asked] of [...this.asking]) {
      if (projectRunbookOf(id)?.repoId === repoId && asked.project !== project?.id)
        this.endAsk(id, "obsolete");
    }
    const moved = this.saved.filter(
      (one) => one.repoId === repoId && (!project || one.project !== project.id),
    );
    if (moved.length === 0) return;
    for (const saved of moved) this.forget(saved);
    this.cards?.line(
      // i18n-exempt: a feed line in the core's words, as an added runbook's is
      `${name}'s ${moved.length === 1 ? "runbook" : `${moved.length} runbooks`} moved with it and ${moved.length === 1 ? "is" : "are"} off until you add ${moved.length === 1 ? "it" : "them"} again`,
    );
    this.changed();
  }

  /**
   * Whether an added runbook of a repository serves another version than the
   * last read found, so each look reads again: its change waits for Apply,
   * or landed while its add card was up, which no later commit may tell.
   */
  waits(repoId: string): boolean {
    const offers = this.reads.get(repoId)?.offers;
    if (!offers) return false;
    return this.saved.some((one) => {
      if (one.repoId !== repoId) return false;
      const offer = offers.get(one.folder);
      return !offer || ("manifest" in offer && offer.tree !== one.tree);
    });
  }

  /** A repository the app no longer has: its runbooks stop at once, their copies and switches gone. */
  repositoryGone(repoId: string, name?: string): void {
    const known = name ?? this.reads.get(repoId)?.name;
    const gone = this.saved.filter((one) => one.repoId === repoId);
    // Read before the copies go: the panels its kept and last-read runbooks list, whose data and places go too.
    const shownIds = new Set<string>();
    const listed = (folder: string, manifest: { panels?: string[] } | undefined) => {
      for (const panel of manifest?.panels ?? []) {
        const id = projectRunbookPanelShownId(repoId, folder, panel);
        if (id) shownIds.add(id);
      }
    };
    for (const saved of gone)
      listed(saved.folder, this.manifests.get(projectRunbookId(repoId, saved.folder)));
    for (const [folder, offer] of this.reads.get(repoId)?.offers ?? [])
      if ("manifest" in offer) listed(folder, offer.manifest);
    for (const saved of gone) this.forget(saved);
    for (const id of [...this.asking.keys()]) {
      if (projectRunbookOf(id)?.repoId === repoId) this.endAsk(id, "obsolete");
    }
    this.reads.delete(repoId);
    rmSync(join(this.options.root, "read", repoId), { recursive: true, force: true });
    rmSync(join(this.options.root, "kept", repoId), { recursive: true, force: true });
    if (gone.length > 0)
      this.cards?.line(
        // i18n-exempt: a feed line in the core's words, as a removed runbook's is
        `removed ${gone.length === 1 ? "the runbook" : `${gone.length} runbooks`} from ${known ?? "a repository taken off the app"}`,
      );
    this.changed();
    void Promise.resolve(this.options.clearData?.(repoId, [...shownIds])).catch((error: unknown) =>
      console.warn(`[project-runbooks] could not clear the panel data of ${repoId}`, error),
    );
  }

  /** The repositories this has read, keeps runbooks of or has an add card up for. */
  repositories(): string[] {
    const asked = [...this.asking.keys()].flatMap((id) => projectRunbookOf(id)?.repoId ?? []);
    return [...new Set([...this.reads.keys(), ...this.saved.map((one) => one.repoId), ...asked])];
  }

  /**
   * The captain's switch, or the first mate's: off is a plain switch, and on
   * turns back on a runbook already added in this project; one never added
   * puts up its add card, which only the captain's Add it answers. Answers
   * whether it turned on now.
   */
  set(id: string, on: boolean): "on" | "off" | "asking" {
    const named = projectRunbookOf(id);
    if (!named) throw new Error("This runbook is not available.");
    const saved = this.find(named.repoId, named.folder);
    const project = this.options.projectOf(named.repoId);
    if (!on) {
      if (this.asking.has(id)) this.endAsk(id, "obsolete");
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

  /** Puts up the add card for an offered runbook, at the version its folder was last read at. */
  private ask(id: string): void {
    const named = projectRunbookOf(id);
    const read = named && this.reads.get(named.repoId);
    const offer = named && read?.offers.get(named.folder);
    const repo = named && this.options.repository(named.repoId);
    const project = named && this.options.projectOf(named.repoId);
    if (!named || !read || !offer || !repo || !project)
      throw new Error("This runbook is not available.");
    if (!("manifest" in offer)) throw new Error(offer.error);
    if (!this.cards) throw new Error("This runbook cannot be added yet. Try again in a moment.");
    const manifest = offer.manifest;
    const replacement = this.turnsOff(manifest);
    const panels = Object.fromEntries(
      Object.entries(offer.panels).map(([folder, panel]) => [folder, panel.capabilities]),
    );
    this.asking.set(id, {
      id,
      commit: read.head,
      tree: offer.tree,
      project: project.id,
      ...(Object.keys(panels).length > 0 ? { panels } : {}),
    });
    this.save();
    const arg = `${PROJECT_RUNBOOK_CONSENT}${id}#${read.head}`;
    this.cards.raise({
      id: projectRunbookCardId(id),
      title: runbookConsentTitle(manifest.name),
      meta: `${repo.name} ${read.head.slice(0, 12)}`,
      body: runbookConsentBody({
        description: manifest.description,
        source: {
          author: repo.name,
          spec: `${folderPath(named.folder)} at ${read.head.slice(0, 12)}`,
          folder: false,
        },
        projects: false,
        project: project.name,
        ...(replacement ? { replacement } : {}),
        panels: Object.values(offer.panels).map(
          (panel): ConsentPanel => ({ title: panel.title, capabilities: panel.capabilities }),
        ),
      }),
      actions: [
        {
          id: "add",
          // i18n-exempt: the host's add card in the core's words, as the installer's is
          label: "Add it",
          variant: "primary",
          default: true,
          effect: { kind: "host", op: "add-plugin", arg },
        },
        {
          id: "decline",
          // i18n-exempt: the host's add card in the core's words, as the installer's is
          label: "Don't add",
          variant: "secondary",
          effect: { kind: "host", op: "decline-plugin", arg },
        },
      ],
    });
    this.changed();
  }

  /**
   * The captain's Add it: keeps the version the card showed, at its commit,
   * and turns it on. A card whose runbook moved to another project, or
   * whose repository went, adds nothing.
   */
  async add(arg: string): Promise<void> {
    try {
      await this.addAt(arg);
    } catch (error) {
      this.cards?.line(
        // i18n-exempt: a feed line in the core's words, as the installer's are
        `could not add the runbook: ${error instanceof Error ? error.message : String(error)}`,
      );
      this.changed();
    }
  }

  private async addAt(arg: string): Promise<void> {
    const { id, commit } = consentArg(arg);
    const asked = this.asking.get(id);
    const named = projectRunbookOf(id);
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
      (await runbookTreeAt(repo.path, commit, named.folder)) !== asked.tree
    )
      // i18n-exempt: a feed line's reason in the core's words, as the installer's are
      throw new Error("its card was out of date. Turn it on again in Settings.");
    const { tree } = asked;
    const kept = await this.keep(repo, named.folder, tree, asked.panels);
    if ("error" in kept) {
      this.cards?.line(
        // i18n-exempt: a feed line in the core's words, as the installer's are
        `could not add the runbook ${named.folder} from ${repo.name}: ${kept.error}`,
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
      tree,
      on: true,
      at: this.options.now(),
      ...(asked.panels ? { panels: asked.panels } : {}),
    });
    this.waiting.delete(id);
    this.save();
    // On their runbook's first turn-on its panels are set to its own project; the captain's later choice stands.
    for (const panel of Object.keys(kept.panels)) {
      const shown = projectRunbookPanelShownId(named.repoId, named.folder, panel);
      if (!earlier?.panels?.[panel] && shown) this.options.place?.(shown, project.id);
    }
    const replacement = this.turnsOff(kept.manifest);
    this.cards?.line(
      runbookAddedLine(
        kept.manifest.name,
        repo.name,
        replacement && `${replacement} in ${project.name}`,
      ),
    );
    this.changed();
  }

  /** The captain's Don't add. */
  decline(arg: string): void {
    const { id } = consentArg(arg);
    this.endAsk(id, "obsolete");
    this.changed();
  }

  /**
   * The captain's Apply of a waiting change, at the commit Settings showed:
   * the kept copy takes that version, or the runbook goes when its folder
   * was removed. Refused when the change moved since. The caller reads the
   * repository first and starts no read until this ends
   * (`ProjectFileRules.applyInTurn`).
   */
  async apply(id: string, commit: string): Promise<void> {
    const named = projectRunbookOf(id);
    const waiting = this.waiting.get(id);
    const saved = named && this.find(named.repoId, named.folder);
    const repo = named && this.options.repository(named.repoId);
    if (!named || !saved || !repo || !waiting || waiting.commit !== commit)
      throw new Error("The runbook changed since Settings showed it. Look at the change again.");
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
    const kept = await this.keep(repo, named.folder, waiting.tree, saved.panels);
    if ("error" in kept) throw new Error(kept.error);
    saved.commit = commit;
    saved.tree = waiting.tree;
    saved.at = this.options.now();
    this.waiting.delete(id);
    this.save();
    this.changed();
  }

  /** The project runbooks that serve now: added, on, in the project they were added in, kept copy whole. */
  serving(): ServingProjectRunbook[] {
    return this.saved
      .filter((saved) => saved.on)
      .flatMap((saved): ServingProjectRunbook[] => {
        const project = this.options.projectOf(saved.repoId);
        const repo = this.options.repository(saved.repoId);
        const dir = this.keptDir(saved.repoId, saved.folder);
        const id = projectRunbookId(saved.repoId, saved.folder);
        const manifest = this.manifests.get(id);
        if (!project || project.id !== saved.project || !repo || !manifest) return [];
        return [
          {
            id,
            manifest: { ...manifest, id, author: repo.name, version: saved.commit.slice(0, 12) },
            dir,
            project,
            repository: { id: repo.id, name: repo.name },
          },
        ];
      })
      .sort(
        (a, b) =>
          a.project.name.localeCompare(b.project.name) ||
          a.manifest.id.localeCompare(b.manifest.id),
      );
  }

  /**
   * The panels the project runbooks that serve list, each within what the
   * captain agreed to on its runbook's card, or mounting nothing when the
   * runbook was added before its panels were asked about.
   */
  panelEntries(allowed = true): RunbookPanelEntry[] {
    if (!allowed) return [];
    return this.serving().flatMap((runbook) => {
      const named = projectRunbookOf(runbook.id);
      const saved = named && this.find(named.repoId, named.folder);
      if (!named || !saved) return [];
      const asksMore = this.waiting.get(runbook.id)?.more === true;
      return (runbook.manifest.panels ?? []).flatMap((panel): RunbookPanelEntry[] => {
        const id = projectRunbookPanelShownId(named.repoId, named.folder, panel);
        if (!id) return [];
        let dir: string;
        try {
          dir = runbookPanelDir(runbook.dir, panel);
        } catch {
          return [];
        }
        const agreed =
          saved.panels && Object.hasOwn(saved.panels, panel) ? saved.panels[panel] : undefined;
        return [
          {
            id,
            slice: projectRunbookPanelSlice(named.repoId, named.folder, panel),
            dir,
            runbook: { id: runbook.id, name: runbook.project.name },
            grants: agreed ? { within: agreed } : "unasked",
            project: runbook.project,
            ...(asksMore ? { asksMore: true as const } : {}),
          },
        ];
      });
    });
  }

  /** The runbook whose panel is shown as `shownId`, for the status mark's Allow. */
  itemOf(shownId: string): string | undefined {
    return this.panelEntries().find((panel) => panel.id === shownId)?.runbook.id;
  }

  /** The status mark's Allow: puts the add card up for a version whose panels ask for more. */
  allow(id: string): boolean {
    if (this.waiting.get(id)?.more !== true) return false;
    this.ask(id);
    return true;
  }

  /**
   * A runbook's files for a read by the first mate (`Runbooks.crewPart`): the
   * kept copy of an added one, or the last read's copy of one only offered.
   */
  folderOf(
    id: string,
  ):
    | { manifest: RunbookManifest; dir: string; on: boolean; project: { id: string; name: string } }
    | undefined {
    const named = projectRunbookOf(id);
    const project = named && this.options.projectOf(named.repoId);
    if (!named || !project) return undefined;
    const saved = this.find(named.repoId, named.folder);
    const kept = saved && this.manifests.get(id);
    if (kept)
      return {
        manifest: { ...kept, id },
        dir: this.keptDir(named.repoId, named.folder),
        on: saved.on && saved.project === project.id,
        project,
      };
    const offer = this.reads.get(named.repoId)?.offers.get(named.folder);
    if (offer && "manifest" in offer)
      return { manifest: { ...offer.manifest, id }, dir: offer.dir, on: false, project };
    return undefined;
  }

  /**
   * Every project runbook as Settings and the first mate list it: each one
   * a read offered or the captain added, by project, then by folder.
   * `allowed` false: the administrator's `disableRepositorySkills` keeps
   * them all from serving.
   */
  views(allowed: boolean): RunbookView[] {
    const ids = new Set<string>();
    for (const [repoId, read] of this.reads)
      for (const folder of read.offers.keys()) ids.add(projectRunbookId(repoId, folder));
    for (const saved of this.saved) ids.add(projectRunbookId(saved.repoId, saved.folder));
    const views: (RunbookView & { project: ProjectRunbookView })[] = [];
    for (const id of ids) {
      const named = projectRunbookOf(id);
      if (!named) continue;
      const repo = this.options.repository(named.repoId);
      const project = this.options.projectOf(named.repoId);
      if (!repo || !project) continue;
      const read = this.reads.get(named.repoId);
      const offer = read?.offers.get(named.folder);
      const saved = this.find(named.repoId, named.folder);
      const added = saved && saved.project === project.id ? saved : undefined;
      const folder = this.folderOf(id);
      const manifest = folder?.manifest;
      const waiting = this.waiting.get(id);
      const replaces = manifest && this.turnsOff(manifest);
      const commit = added?.commit ?? read?.head;
      views.push({
        id,
        name: manifest?.name ?? named.folder,
        description: manifest?.description ?? "",
        enabled: allowed && Boolean(added?.on),
        ...(offer && "error" in offer && !added ? { error: offer.error } : {}),
        project: {
          id: project.id,
          name: project.name,
          repository: { id: repo.id, name: repo.name },
          folder: named.folder,
          ...(commit ? { commit } : {}),
          ...(this.asking.has(id) ? { asking: true as const } : {}),
          ...(allowed ? {} : { policyOff: true as const }),
          ...(replaces ? { replaces } : {}),
          ...(manifest?.panels?.length ? { panels: manifest.panels } : {}),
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
        },
      });
    }
    return views.sort(
      (a, b) => a.project.name.localeCompare(b.project.name) || a.id.localeCompare(b.id),
    );
  }

  /** The project a repository is in now, which its runbooks serve alone. */
  projectOf(repoId: string): { id: string; name: string } | undefined {
    return this.options.projectOf(repoId);
  }

  /** How many runbooks each repository brings, as its last read found them, for the move and setup cards. */
  countOf(repoId: string): number {
    return this.reads.get(repoId)?.offers.size ?? 0;
  }
}

/** Whether every panel a version lists asks for no more than what was agreed for its folder. */
function panelsWithin(
  asked: Record<string, CheckedProjectPanel>,
  agreed: Record<string, PluginCapabilities> | undefined,
): boolean {
  return Object.entries(asked).every(([folder, panel]) => {
    const granted = agreed && Object.hasOwn(agreed, folder) ? agreed[folder] : undefined;
    return granted !== undefined && capabilitiesWithin(panel.capabilities, granted);
  });
}

function consentArg(arg: string): { id: string; commit: string } {
  const rest = arg.slice(PROJECT_RUNBOOK_CONSENT.length);
  const hash = rest.lastIndexOf("#");
  return hash < 0
    ? { id: rest, commit: "" }
    : { id: rest.slice(0, hash), commit: rest.slice(hash + 1) };
}
