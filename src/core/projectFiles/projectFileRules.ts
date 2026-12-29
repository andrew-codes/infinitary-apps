import {
  type AppliedFileSettings,
  PROJECT_SETTINGS_PATH,
  type ProjectFileFault,
  type ProjectFileSettings,
  type ProjectRule,
  parseProjectFolder,
  rulePaths,
  sameSettings,
  settingKeysOf,
} from "@shared/projectFiles";
import type { Scheduler } from "../orchestrator/scheduler";
import type { TypedWake } from "../orchestrator/wakes";
import type { ScheduleRecord } from "../storage/scheduleStore";
import type { CaptainMerge } from "./captainMerges";
import { projectFaultWords } from "./faultWords";
import type { ProjectPanels } from "./projectPanels";
import type { ProjectRunbooks } from "./projectRunbooks";
import { commitsLanded, commitsTouching, readProjectFolder } from "./readFolder";

/**
 * Rules a repository's own files declare (docs/project-files.md): each
 * registered repository's `.infinitary` folder is read as committed on its
 * default branch, at start, whenever that branch moves, and before each run
 * of one of its rules. Every write goes through the Scheduler, the rules'
 * one writer.
 *
 * What a rule runs is text the captain approved: a new rule arrives turned
 * off, a rule that is off follows its file, and a rule that is on takes new
 * text only when every commit that changed its two files landed through a
 * merge that counts as the captain's. Anything else waits for the captain's
 * Apply, and the rule runs its last applied text meanwhile. A faulty file holds
 * back only what it declares, keeps its last applied version, and the
 * first mate hears once per commit.
 */

export type FileRulesScheduler = Pick<
  Scheduler,
  "fileRules" | "adoptFileRule" | "applyFileRule" | "retireFileRule" | "followRepository" | "tick"
>;

export type ProjectFileRulesOptions = {
  scheduler: FileRulesScheduler;
  /** The registered repositories, with their folders on this computer. */
  repositories: () => readonly { id: string; name: string; path: string }[];
  /** The project a repository is in now. */
  projectOf: (repoId: string) => { id: string; key: string; name: string } | undefined;
  /**
   * The default branch's commit in a repository's folder; `fetch` first
   * brings it up to date with where the project lives, as before a run.
   */
  head: (repoDir: string, fetch: boolean) => Promise<string>;
  /** The merges that count as the captain's on the repository's default branch, as receipts name them. */
  captainMerges: (repoId: string) => readonly CaptainMerge[];
  /** Wakes the first mate (the faults wake, once per commit). */
  notify: (wake: TypedWake) => void;
  /** Told after a read changed what Automation or Projects shows. */
  changed?: () => void;
  /**
   * Each repository's settings from its own `settings.json`
   * (docs/project-files.md, "Settings"); `RepoRegistry` is their one writer.
   * Absent, the reader leaves settings alone.
   */
  settings?: FileSettingsStore;
  /**
   * The runbooks a repository's `.infinitary/runbooks/` folder brings
   * (docs/project-files.md, "Runbooks"), read at each read by the rules'
   * own approval rule. Absent, runbook folders are left alone.
   */
  runbooks?: Pick<
    ProjectRunbooks,
    "read" | "follow" | "waits" | "repositoryGone" | "repositories" | "apply"
  >;
  /**
   * The panels a repository's `.infinitary/panels/` folder brings
   * (docs/project-files.md, "Panels"), read beside its runbooks by the same
   * rule. Absent, panel folders are left alone.
   */
  panels?: Pick<
    ProjectPanels,
    "read" | "follow" | "waits" | "repositoryGone" | "repositories" | "apply"
  >;
  now: () => number;
  /** The zone a daily or weekly rule without one takes: this computer's. */
  zone: () => string;
};

/** A rule's file change waiting for the captain's Apply: its new text, or its removal. */
export type PendingFileRule =
  | { commit: string; rule: ProjectRule }
  | { commit: string; removed: true };

/** What the reader needs of the settings' one writer. */
export type FileSettingsStore = {
  applied: (repoId: string) => AppliedFileSettings | undefined;
  apply: (repoId: string, commit: string, settings: ProjectFileSettings) => void;
  /** Record, or clear with undefined, a change waiting for the captain's Apply. */
  wait: (repoId: string, pending: PendingFileSettings | undefined) => void;
};

/** A change to a repository's `settings.json` waiting for the captain's Apply. */
export type PendingFileSettings = { commit: string; settings: ProjectFileSettings };

export type RepositoryFaults = {
  repoId: string;
  commit: string;
  faults: ProjectFileFault[];
};

type Reading = {
  /** The commit last read, and when the last read that fetched first finished. */
  head?: string;
  fetchedAt?: number;
  /** The read or Apply that has the repository's turn; it never rejects. */
  running?: Promise<void>;
  /** The read after the running one, shared by its askers; it fetches when any asker wanted it. */
  again?: { fetch: boolean; done: Promise<void> };
  pending: Map<string, PendingFileRule>;
  settingsPending?: PendingFileSettings;
  faults?: RepositoryFaults;
  told?: string;
};

export class ProjectFileRules {
  private readonly readings = new Map<string, Reading>();
  /** Each captain merge's landed commits, by its range, read once: a commit's history never changes. */
  private readonly landed = new Map<string, readonly string[]>();
  private unregister: (() => void) | undefined;

  constructor(private readonly options: ProjectFileRulesOptions) {}

  /** Read every repository once, then look each minute for a moved default branch. */
  start(ticker: { register(name: string, ms: number, run: (now: number) => unknown): () => void }) {
    if (this.unregister) return;
    this.tick();
    this.unregister = ticker.register("project-files", 60_000, () => this.tick());
  }

  stop(): void {
    this.unregister?.();
    this.unregister = undefined;
  }

  /**
   * One look: a repository that left the app retires its rules, and each
   * repository still here is read again in the background, which reads
   * nothing new while its default branch stayed and no change waits.
   */
  tick(): void {
    const here = new Set(this.options.repositories().map((repo) => repo.id));
    for (const record of this.options.scheduler.fileRules()) {
      const repoId = record.source?.repoId;
      if (repoId && !here.has(repoId)) this.options.scheduler.retireFileRule(record.id);
    }
    for (const repoId of this.readings.keys()) if (!here.has(repoId)) this.readings.delete(repoId);
    for (const repoId of this.options.runbooks?.repositories() ?? [])
      if (!here.has(repoId)) this.options.runbooks?.repositoryGone(repoId);
    for (const repoId of this.options.panels?.repositories() ?? [])
      if (!here.has(repoId)) void this.options.panels?.repositoryGone(repoId);
    for (const repoId of here) void this.read(repoId, { fetch: false });
  }

  /**
   * Whether a due rule may run (`SchedulerOptions.fileRuleReady`): its
   * repository was read, fetching first, since it came due, so a merge on
   * the project's host is read before the run. A missing read starts now,
   * and the scheduler runs the rule once it finishes, even when the fetch
   * failed: the rule then runs what it last applied.
   */
  ready(record: ScheduleRecord): boolean {
    const repoId = record.source?.repoId;
    if (!repoId || !this.options.repositories().some((repo) => repo.id === repoId)) return true;
    const reading = this.readings.get(repoId);
    if (reading?.fetchedAt !== undefined && reading.fetchedAt >= record.nextFire) return true;
    void this.read(repoId, { fetch: true }).then(() =>
      this.options.scheduler.tick(this.options.now()),
    );
    return false;
  }

  /** A rule's change waiting for Apply, or undefined. */
  pending(record: ScheduleRecord): PendingFileRule | undefined {
    const source = record.source;
    return source ? this.readings.get(source.repoId)?.pending.get(source.key) : undefined;
  }

  /** Every repository's faults at its last read commit; a repository with none is left out. */
  faults(): RepositoryFaults[] {
    return [...this.readings.values()].flatMap((reading) =>
      reading.faults && reading.faults.faults.length > 0 ? [reading.faults] : [],
    );
  }

  /**
   * The captain's Apply (docs/project-files.md, "Apply"): the rule takes the
   * change Settings showed, at `commit`, stamped as the captain's, or goes
   * when the change removed its files. A change that moved since is refused,
   * so a click never applies text the captain did not see.
   */
  async apply(record: ScheduleRecord, commit: string): Promise<"applied" | "retired"> {
    const source = record.source;
    if (!source) throw new Error("That automation is not from a project file.");
    await this.read(source.repoId, { fetch: false });
    const reading = this.readings.get(source.repoId);
    const waiting = reading?.pending.get(source.key);
    if (!waiting || waiting.commit !== commit)
      throw new Error("The file changed since Settings showed it. Look at the change again.");
    reading?.pending.delete(source.key);
    if ("removed" in waiting) {
      this.options.scheduler.retireFileRule(record.id);
      this.options.changed?.();
      return "retired";
    }
    this.options.scheduler.applyFileRule(record.id, waiting.rule, waiting.commit, {
      captain: true,
    });
    this.options.changed?.();
    return "applied";
  }

  /**
   * Read one repository. While a read or an Apply runs, an asker waits for
   * one more read after it, which every asker meanwhile shares: the running
   * one may have started before what the asker needs, such as a fetch or a
   * click.
   */
  read(repoId: string, ask: { fetch: boolean }): Promise<void> {
    const reading = this.readingOf(repoId);
    if (reading.running) {
      if (reading.again) {
        reading.again.fetch ||= ask.fetch;
        return reading.again.done;
      }
      const again: { fetch: boolean; done: Promise<void> } = {
        fetch: ask.fetch,
        done: reading.running.then(() => {
          reading.again = undefined;
          return this.read(repoId, { fetch: again.fetch });
        }),
      };
      reading.again = again;
      return again.done;
    }
    const run = this.readOnce(repoId, reading, ask.fetch)
      .catch(() => {
        // An unreadable folder or default branch changes nothing; the rules
        // keep what they last applied, and a due rule runs it.
      })
      .finally(() => {
        if (ask.fetch) reading.fetchedAt = this.options.now();
        reading.running = undefined;
      });
    reading.running = run;
    return run;
  }

  private readingOf(repoId: string): Reading {
    let reading = this.readings.get(repoId);
    if (!reading) {
      reading = { pending: new Map() };
      this.readings.set(repoId, reading);
    }
    return reading;
  }

  private async readOnce(repoId: string, reading: Reading, fetch: boolean): Promise<void> {
    const repo = this.options.repositories().find((each) => each.id === repoId);
    if (!repo) return;
    const head = await this.options.head(repo.path, fetch);
    if (
      head === reading.head &&
      reading.pending.size === 0 &&
      !reading.settingsPending &&
      !this.options.runbooks?.waits(repoId) &&
      !this.options.panels?.waits(repoId)
    ) {
      this.followProject(repoId, repo.name);
      return;
    }
    const folder = parseProjectFolder(await readProjectFolder(repo.path, head), {
      zone: this.options.zone(),
    });
    // A repository taken off the app while git answered keeps no rules;
    // the tick that saw it go retired them.
    if (!this.options.repositories().some((each) => each.id === repoId)) return;
    const project = this.options.projectOf(repoId);
    // Each rule is looked up again just before its decision: the captain
    // may turn a draft on while an earlier rule's history is read.
    const current = (key: string) =>
      this.options.scheduler.fileRules(repoId).find((record) => record.source?.key === key);
    const keys = new Set(
      this.options.scheduler.fileRules(repoId).flatMap((record) => record.source?.key ?? []),
    );
    const faults: ProjectFileFault[] = [...folder.faults];
    const pending = new Map<string, PendingFileRule>();
    let landed: Promise<Set<string>> | undefined;
    const approved = () => {
      landed ??= this.approvedCommits(repo.path, repoId);
      return landed;
    };
    for (const [key, entry] of folder.rules) {
      const record = current(key);
      if ("faults" in entry) {
        faults.push(...entry.faults);
        continue;
      }
      const rule = entry.rule;
      if (
        rule.spec.kind === "once" &&
        rule.spec.at <= this.options.now() &&
        !sameText(record, rule)
      ) {
        faults.push({ kind: "passed", path: rule.paths[0] });
        continue;
      }
      try {
        if (!record) {
          this.options.scheduler.adoptFileRule({ repoId, key, commit: head }, rule, project?.id);
        } else if (record.state === "draft" || sameText(record, rule)) {
          if (record.source?.commit !== head || !sameText(record, rule))
            this.options.scheduler.applyFileRule(record.id, rule, head);
        } else if (
          await this.approvedChange(repo.path, record.source?.commit, head, rule.paths, approved)
        ) {
          this.options.scheduler.applyFileRule(record.id, rule, head, { captain: true });
        } else {
          pending.set(key, { commit: head, rule });
        }
      } catch {
        faults.push({ kind: "invalid", path: rule.paths[0], field: "when" });
      }
    }
    for (const key of keys) {
      const record = current(key);
      if (!record || folder.rules.has(key)) continue;
      if (record.state === "draft") this.options.scheduler.retireFileRule(record.id);
      else if (
        await this.approvedChange(repo.path, record.source?.commit, head, rulePaths(key), approved)
      )
        this.options.scheduler.retireFileRule(record.id);
      else pending.set(key, { commit: head, removed: true });
    }
    reading.settingsPending = await this.settingsAt(
      repoId,
      repo.path,
      head,
      folder.settings,
      approved,
    );
    if (this.options.runbooks)
      faults.push(
        ...(await this.options.runbooks.read(repo, head, (from, paths) =>
          this.approvedChange(repo.path, from, head, paths, approved),
        )),
      );
    if (this.options.panels)
      faults.push(
        ...(await this.options.panels.read(repo, head, (from, paths) =>
          this.approvedChange(repo.path, from, head, paths, approved),
        )),
      );
    reading.head = head;
    reading.pending = pending;
    reading.faults = { repoId, commit: head, faults };
    this.followProject(repoId, repo.name);
    if (faults.length > 0 && reading.told !== head) {
      reading.told = head;
      this.options.notify({
        facts: {
          kind: "project-files-faulty",
          repository: { name: repo.name },
          ...(project ? { project: { key: project.key, name: project.name } } : {}),
          commit: head,
          faults: faults.map(projectFaultWords),
        },
        once: `project-files-faulty:${repoId}:${head}`,
      });
    }
    this.options.changed?.();
  }

  /**
   * The captain's Apply of a repository's waiting settings change, at the
   * commit Settings showed; refused when the change moved since.
   */
  async applySettings(repoId: string, commit: string): Promise<void> {
    const store = this.options.settings;
    if (!store) throw new Error("This repository's settings are not read from its files.");
    await this.read(repoId, { fetch: false });
    const reading = this.readings.get(repoId);
    const waiting = reading?.settingsPending;
    if (!reading || !waiting || waiting.commit !== commit)
      throw new Error("The file changed since Settings showed it. Look at the change again.");
    reading.settingsPending = undefined;
    store.apply(repoId, waiting.commit, waiting.settings);
    this.options.changed?.();
  }

  /**
   * Which settings a read at `head` applies (docs/project-files.md, "Which
   * settings apply"), by the rules' own rule: a change every commit of which
   * since the applied one landed through a merge that counts as the
   * captain's applies now, and any other waits for Apply, returned here. A first read applies
   * a file that sets nothing and holds one that sets something, since no
   * merge of the captain's brought it. Settings a fault holds back keep what
   * they last applied, and nothing waits.
   */
  private async settingsAt(
    repoId: string,
    repoDir: string,
    head: string,
    settings: ProjectFileSettings | undefined,
    approved: () => Promise<Set<string>>,
  ): Promise<PendingFileSettings | undefined> {
    const store = this.options.settings;
    if (!store) return undefined;
    let pending: PendingFileSettings | undefined;
    const applied = store.applied(repoId);
    if (!settings) pending = undefined;
    else if (!applied) {
      if (settingKeysOf(settings).length === 0) store.apply(repoId, head, settings);
      else pending = { commit: head, settings };
    } else if (sameSettings(applied.settings, settings)) {
      if (applied.commit !== head) store.apply(repoId, head, settings);
    } else if (
      await this.approvedChange(repoDir, applied.commit, head, [PROJECT_SETTINGS_PATH], approved)
    )
      store.apply(repoId, head, settings);
    else pending = { commit: head, settings };
    store.wait(repoId, pending);
    return pending;
  }

  /**
   * A repository's rules join the project it is in now, as after a move;
   * its runbooks arrive there off.
   */
  private followProject(repoId: string, name: string): void {
    const projectId = this.options.projectOf(repoId)?.id;
    if (this.options.scheduler.followRepository(repoId, projectId) > 0) this.options.changed?.();
    this.options.runbooks?.follow(repoId, name);
    this.options.panels?.follow(repoId, name);
  }

  /**
   * The captain's Apply of a project runbook's waiting change, at the
   * commit Settings showed; refused when the change moved since.
   */
  async applyRunbook(repoId: string, id: string, commit: string): Promise<void> {
    const runbooks = this.options.runbooks;
    if (!runbooks) throw new Error("This runbook is not available.");
    await this.applyInTurn(repoId, () => runbooks.apply(id, commit));
  }

  /**
   * The captain's Apply of a project panel's waiting change, at the commit
   * Settings showed; a change asking for more puts its add card up instead.
   */
  async applyPanel(repoId: string, id: string, commit: string): Promise<void> {
    const panels = this.options.panels;
    if (!panels) throw new Error("This panel is not available.");
    await this.applyInTurn(repoId, () => panels.apply(id, commit));
  }

  /**
   * Reads the repository, then runs `apply` as its next turn. A read that
   * overlapped it would compare the kept copy from before Apply replaced it
   * and record the applied change as waiting again, and with nothing left to
   * read it would stay so until the default branch moves.
   */
  private async applyInTurn(repoId: string, apply: () => Promise<void>): Promise<void> {
    await this.read(repoId, { fetch: false });
    const reading = this.readingOf(repoId);
    // A read asked for during that one may already have taken the next turn.
    while (reading.running) await reading.running;
    const applying = apply().finally(() => {
      reading.running = undefined;
    });
    reading.running = applying.catch(() => {});
    await applying;
    this.options.changed?.();
  }

  /**
   * Whether every commit that changed a rule's or the settings' files since
   * the version applied, `from`, landed through a merge that counts as the
   * captain's. A default branch that no longer holds the applied commit
   * approves nothing.
   */
  private async approvedChange(
    repoDir: string,
    from: string | undefined,
    head: string,
    paths: readonly string[],
    approved: () => Promise<Set<string>>,
  ): Promise<boolean> {
    if (!from) return false;
    const touching = await commitsTouching(repoDir, from, head, paths);
    if (!touching) return false;
    if (touching.length === 0) return true;
    const set = await approved();
    return touching.every((commit) => set.has(commit));
  }

  private async approvedCommits(repoDir: string, repoId: string): Promise<Set<string>> {
    const set = new Set<string>();
    for (const merge of this.options.captainMerges(repoId)) {
      const range = merge.from ? `${merge.from}..${merge.sha}:${merge.source ?? ""}` : merge.sha;
      let landed = this.landed.get(range);
      if (!landed) {
        const read = await commitsLanded(repoDir, merge.sha, merge.from, merge.source);
        if (!read) continue;
        landed = read;
        this.landed.set(range, landed);
      }
      for (const commit of landed) set.add(commit);
    }
    return set;
  }
}

/** Whether a saved rule already runs what its file says. */
function sameText(record: ScheduleRecord | undefined, rule: ProjectRule): boolean {
  return (
    record !== undefined &&
    record.name === rule.name &&
    record.prompt === rule.prompt &&
    JSON.stringify(sorted(record.spec)) === JSON.stringify(sorted(rule.spec))
  );
}

function sorted(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, inner]) => [key, sorted(inner)]),
  );
}
