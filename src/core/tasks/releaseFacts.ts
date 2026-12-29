import { type BuildSide, compareBuilds } from "@shared/buildIdentity";
import type { ReleaseFact } from "@shared/taskAsks";
import { git } from "../workspace/git";
import { completeHistory, heldCommits, holds } from "../workspace/projectTags";
import type { TagReader } from "../workspace/tagReader";

/**
 * One merged or landed task a read wants a release fact for; `since` also
 * asks when its change took effect, for work the board no longer lists.
 */
export type ReleaseWant = { taskId: string; folder: string; commit: string; since?: true };

/** A connected computer's build, as its hello said it. */
export type ComputerBuild = { name: string; side: BuildSide };

/**
 * The builds a release fact is read against: the home's version and the
 * commit it runs (null when it names none, such as a development run), and
 * each connected computer's.
 */
export type ReleaseBuilds = {
  home: BuildSide & { version: string; commit: string | null };
  computers: readonly ComputerBuild[];
};

/**
 * A fact as read, and, for a want that asked `since` whose merge the
 * home's build holds, when the first release of the home's own line
 * holding it was tagged (`releaseLineOf`): Your asks keeps its message
 * `ASK_KEEP_MS` from then (`AskBoard`). Undefined where the change counts
 * as in effect from its task's close.
 */
export type ReadFact = { fact: ReleaseFact; effectSince?: number };

/** How many build commits' histories are kept: the home's and a few computers'. */
const HISTORIES_KEPT = 8;

/**
 * Release facts for Your asks (docs/task-board.md, "Your asks"), read with
 * git in each project's folder and kept until the builds or the wanted
 * merges change, or the next look (`look`, on the tag waits' cadence).
 *
 * Where a folder's history holds the commit the home runs, a merge is in
 * effect when that commit holds it, and each connected computer whose
 * build commit lacks it is named. Elsewhere the fact is the earliest tag
 * of any name holding the merge (`TagReader.firstTag`, no expression), or
 * none; while a project's tags cannot be read there is no fact.
 */
export class ReleaseFacts {
  private readonly facts = new Map<string, ReadFact>();
  /**
   * Each build commit's whole history by folder: a commit's ancestors never
   * change, so one listing answers every merge against it.
   */
  private readonly histories = new Map<string, Promise<ReadonlySet<string>>>();
  private wanted: readonly ReleaseWant[] = [];
  /** The wants and builds the kept facts were read for. */
  private readFor = "";
  private reading: Promise<void> | undefined;
  private again = false;

  constructor(
    private readonly options: {
      tags: Pick<TagReader, "firstTag" | "firstHoldingAt">;
      builds: () => ReleaseBuilds;
      /** Called after a read that changed a fact. */
      changed: () => void;
    },
  ) {}

  /**
   * The kept facts for `wants`, by task id; a want or build the kept facts
   * were not read for starts a read, whose change calls `changed`.
   */
  read(wants: readonly ReleaseWant[]): Map<string, ReadFact> {
    this.wanted = wants;
    if (signatureOf(wants, this.options.builds()) !== this.readFor) void this.look();
    const known = new Map<string, ReadFact>();
    for (const want of wants) {
      const fact = this.facts.get(want.taskId);
      if (fact) known.set(want.taskId, fact);
    }
    return known;
  }

  /**
   * Reads every wanted fact again; settles once read. A look asked while
   * one runs reads again after it.
   */
  look(): Promise<void> {
    if (this.reading) {
      this.again = true;
      return this.reading;
    }
    this.reading = (async () => {
      do {
        this.again = false;
        await this.readAll();
      } while (this.again);
    })().finally(() => {
      this.reading = undefined;
    });
    return this.reading;
  }

  private async readAll(): Promise<void> {
    const wants = this.wanted;
    const builds = this.options.builds();
    const byFolder = new Map<string, ReleaseWant[]>();
    for (const want of wants) {
      const folderWants = byFolder.get(want.folder);
      if (folderWants) folderWants.push(want);
      else byFolder.set(want.folder, [want]);
    }
    const read = new Map<string, ReadFact>();
    for (const [folder, folderWants] of byFolder) {
      for (const [taskId, fact] of await this.factsIn(folder, folderWants, builds))
        read.set(taskId, fact);
    }
    const before = JSON.stringify([...this.facts].sort());
    this.facts.clear();
    for (const [taskId, fact] of read) this.facts.set(taskId, fact);
    this.readFor = signatureOf(wants, builds);
    if (JSON.stringify([...this.facts].sort()) !== before) this.options.changed();
  }

  /** One folder's facts: by the home's build where the folder holds it, else by tag. */
  private async factsIn(
    folder: string,
    wants: readonly ReleaseWant[],
    builds: ReleaseBuilds,
  ): Promise<Map<string, ReadFact>> {
    const facts = new Map<string, ReadFact>();
    const home = builds.home.commit;
    const computerCommits = builds.computers.flatMap((computer) =>
      computer.side.build?.commit ? [computer.side.build.commit] : [],
    );
    let present: Map<string, { commit: string }>;
    try {
      present = await heldCommits(
        folder,
        home ? [home, ...computerCommits, ...wants.map((want) => want.commit)] : [],
      );
    } catch {
      // A folder git cannot read has no facts this look.
      return facts;
    }
    if (home && present.has(home)) {
      try {
        for (const want of wants) {
          // A merge the folder has not fetched yet is in no build it can answer for.
          const merge = present.get(want.commit)?.commit;
          if (!merge) continue;
          // A build's history lists full ids, where a close may have saved a short one.
          const held = await this.holdsIn(folder, merge, home);
          const lacking: string[] = [];
          for (const computer of builds.computers) {
            const commit = computer.side.build?.commit;
            // A build that names no commit, or one the folder lacks, says nothing either way.
            const lacks = compareBuilds(builds.home, computer.side).same
              ? !held
              : commit !== undefined &&
                present.has(commit) &&
                !(await this.holdsIn(folder, merge, commit));
            if (lacks) lacking.push(computer.name);
          }
          const since =
            held && want.since
              ? await this.options.tags
                  .firstHoldingAt(folder, [want.commit], releaseLineOf(builds.home.version))
                  // Tags that cannot be read leave the change in effect from its close.
                  .catch(() => undefined)
              : undefined;
          facts.set(want.taskId, {
            fact: { kind: "build", holds: held, version: builds.home.version, lacking },
            ...(since ? { effectSince: since.at } : {}),
          });
        }
      } catch {
        return new Map();
      }
      return facts;
    }
    // One listing of the folder's tags serves every want read at the same time (`TagReader`).
    const answers = await Promise.all(
      wants.map((want) => this.options.tags.firstTag(folder, want.commit, "")),
    );
    wants.forEach((want, index) => {
      const answer = answers[index];
      if (answer && "tag" in answer)
        facts.set(want.taskId, { fact: { kind: "tag", tag: answer.tag } });
    });
    return facts;
  }

  /**
   * Whether `build`'s history holds `merge`: from one listing of that
   * history in a folder whose history is complete, else from git once per
   * pair (`holds`), which a shallow folder needs.
   */
  private async holdsIn(folder: string, merge: string, build: string): Promise<boolean> {
    if (!completeHistory(folder)) return holds(folder, merge, build);
    const key = `${folder}\0${build}`;
    let history = this.histories.get(key);
    if (!history) {
      history = git(folder, ["rev-list", build]).then(
        (listed) => new Set(listed.split("\n").map((line) => line.trim())),
      );
      this.histories.set(key, history);
      history.catch(() => this.histories.delete(key));
      if (this.histories.size > HISTORIES_KEPT) {
        const oldest = this.histories.keys().next().value;
        if (oldest !== undefined) this.histories.delete(oldest);
      }
    }
    return (await history).has(merge);
  }
}

/**
 * The tag names of the home's own release line: an alpha takes the first
 * alpha or stable release holding a change, a stable only the next stable.
 * These are Infinitary's own tag names (docs/alpha.md), which hold only
 * where a folder's history holds the home's build; a project without them
 * has no tag, and its change counts as in effect from its task's close.
 */
export function releaseLineOf(version: string): string {
  // i18n-exempt: regular expressions over tag names
  return version.includes("-") ? "^v[0-9]" : "^v[0-9]+\\.[0-9]+\\.[0-9]+$";
}

function signatureOf(wants: readonly ReleaseWant[], builds: ReleaseBuilds): string {
  return JSON.stringify([
    wants.map((want) => [want.taskId, want.folder, want.commit, want.since ?? false]).sort(),
    builds.home,
    builds.computers.map((computer) => [computer.name, computer.side]),
  ]);
}
