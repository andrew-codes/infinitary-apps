import { randomUUID } from "node:crypto";
import { cp, lstat, mkdir, rm, rmdir, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { git, gitFailure } from "./git";

/**
 * For a git whose failure is read: git and the system's own words untranslated.
 * Not `LC_ALL=C`, which a project's own filters would inherit and read text as ASCII under.
 */
export const GIT_SAYS_ENGLISH = { LANGUAGE: "en" };

type Entry = { path: string; mode: string; sha: string };

/**
 * Puts a project folder back after a merge in it failed partway. Git writes
 * the files, then its index, then moves the branch, and undoes neither of
 * the first two when a later step fails: the folder keeps half the change,
 * and every later merge there is refused for "uncommitted changes" (outside
 * issue #2624).
 *
 * Only what the merge wrote is put back: a path whose content is the
 * merge's own version, or that the merge had removed to write it. A file
 * holding anything else was edited meanwhile and stays as it is.
 */
export class MergeUndo {
  private staged: string | undefined;

  private constructor(
    private readonly root: string,
    /** In the git folder, so no status or merge sees it. */
    readonly scratch: string,
    private readonly from: string,
    private readonly head: string,
    /** What the merge writes; undefined when git is too old to say (`checkLocalMergeTree`). */
    private readonly tree: string | undefined,
    private readonly ignored: readonly string[],
    /** The folder's own status, read only when no tree can tell what the merge wrote. */
    private readonly status: string | undefined,
  ) {}

  /**
   * Taken before the merge: keeps a copy of each ignored file where the
   * merge writes, since git replaces those without asking and holds no copy.
   */
  static async before(
    repoDir: string,
    from: string,
    head: string,
    tree: string | undefined,
  ): Promise<MergeUndo> {
    const root = await git(repoDir, ["rev-parse", "--show-toplevel"]);
    const scratch = await git(root, [
      "rev-parse",
      "--path-format=absolute",
      "--git-path",
      `infinitary-merge-${randomUUID().slice(0, 8)}`,
    ]);
    const added = (
      await git(
        root,
        ["diff", "--name-only", "--no-renames", "--diff-filter=A", "-z", from, head],
        { trim: false },
      )
    )
      .split("\0")
      .filter(Boolean);
    const ignored = new Set<string>();
    for (const path of added) {
      const inTheWay = await firstInTheWay(root, path);
      if (inTheWay) ignored.add(inTheWay);
    }
    const status = tree ? undefined : await statusOf(root);
    const undo = new MergeUndo(root, scratch, from, head, tree, [...ignored], status);
    try {
      for (const path of ignored) await copy(join(root, path), join(undo.kept, path));
    } catch (caught) {
      await undo.done();
      throw caught;
    }
    return undo;
  }

  private get kept(): string {
    return join(this.scratch, "ignored");
  }

  /** Whether this merge stopped at its commit. Another merge's MERGE_HEAD is the person's own. */
  async merging(): Promise<boolean> {
    const merging = await git(this.root, ["rev-parse", "--verify", "--quiet", "MERGE_HEAD"]).catch(
      () => "",
    );
    return merging === this.head;
  }

  /**
   * The tree a merge by a git before 2.38 left staged, for the undo of one
   * git no longer knows of: switching to a new branch forgets the merge and
   * keeps its files.
   */
  wrote(tree: string): void {
    this.staged = tree;
  }

  /** `conflicted` when the merge left unmerged paths, which only git's own abort clears. */
  async run(conflicted: boolean): Promise<void> {
    const merging = await this.merging();
    // An abort refuses the whole folder over one file edited meanwhile, so
    // where the tree is known the merge is only forgotten and `putBack` goes file by file.
    if (merging)
      await git(this.root, ["merge", this.tree && !conflicted ? "--quit" : "--abort"], {
        env: GIT_SAYS_ENGLISH,
      });
    const wrote = this.tree ?? (merging ? undefined : this.staged);
    if (wrote) await this.putBack(wrote);
    // Without a tree nothing tells the merge's files from the person's, so none is touched.
    else if ((await statusOf(this.root)) !== this.status || (!merging && this.ignored.length > 0))
      // i18n-exempt: part of the first mate's settle result; Activity uses the catalog.
      throw new Error("this git is older than 2.38, which cannot say what the merge wrote");
    for (const path of this.ignored) await copy(join(this.kept, path), join(this.root, path));
  }

  /** Never fails the merge it follows: a copy left behind costs only its space. */
  async done(): Promise<void> {
    await rm(this.scratch, { recursive: true, force: true }).catch((caught: unknown) =>
      console.warn(`[workspace] ${this.scratch} stays: ${gitFailure(caught)}`),
    );
  }

  private async putBack(tree: string): Promise<void> {
    const changed = await this.changes(["diff-tree", "-r"], this.from, tree);
    if (changed.length === 0) return;
    const wrote = await this.holding(changed, tree);

    const staged = await this.changes(["diff-index", "--cached"], tree);
    const notStaged = new Set(staged.map((entry) => entry.path));
    const unstage = changed.filter((entry) => !notStaged.has(entry.path));
    if (unstage.length > 0)
      await git(
        this.root,
        ["reset", "--quiet", "--pathspec-from-file=-", "--pathspec-file-nul", "HEAD"],
        { input: list(unstage), env: { ...GIT_SAYS_ENGLISH, GIT_LITERAL_PATHSPECS: "1" } },
      );

    // What the index holds now, beside what the merge wrote: a path it does
    // not list is the merge's own, and one it does goes back to its version.
    const ours = new Set(changed.map((entry) => entry.path));
    const behind = (await this.changes(["diff-index", "--cached"], tree)).filter(
      (entry) => ours.has(entry.path) && entry.mode !== SUBMODULE,
    );
    // Removed first: a file the merge added can stand where a folder was.
    for (const entry of behind)
      if (entry.mode === ABSENT && wrote.has(entry.path)) await this.remove(entry.path);
    const restore: Entry[] = [];
    for (const entry of behind)
      if (entry.mode !== ABSENT && (wrote.has(entry.path) || !(await stat(this.root, entry.path))))
        restore.push(entry);
    // Not `-u`, which needs the index's lock once files are already gone.
    if (restore.length > 0)
      await git(this.root, ["checkout-index", "--force", "-z", "--stdin"], {
        input: list(restore),
      });
  }

  /** The paths whose file on disk is `tree`'s version, read through git so its filters apply. */
  private async holding(changed: readonly Entry[], tree: string): Promise<Set<string>> {
    const written = changed.filter((entry) => entry.mode !== ABSENT && entry.mode !== SUBMODULE);
    await mkdir(this.scratch, { recursive: true });
    const index = join(this.scratch, `${tree}.index`);
    const env = { GIT_INDEX_FILE: index };
    await rm(index, { force: true });
    await git(this.root, ["update-index", "-z", "--index-info"], {
      env,
      input: written.map(({ mode, sha, path }) => `${mode} ${sha}\t${path}\0`).join(""),
    });
    // Exits 1 when a file differs, which is the answer read next.
    await git(this.root, ["update-index", "-q", "--refresh"], { env }).catch(() => {});
    const differs = new Set(
      (await git(this.root, ["diff-files", "--name-only", "-z"], { env, trim: false }))
        .split("\0")
        .filter(Boolean),
    );
    return new Set(written.map((entry) => entry.path).filter((path) => !differs.has(path)));
  }

  /** Each path that differs, with its mode and object on the newer side. */
  private async changes(command: string[], ...sides: string[]): Promise<Entry[]> {
    const raw = (
      await git(this.root, [...command, "--raw", "--no-renames", "--no-abbrev", "-z", ...sides], {
        trim: false,
      })
    ).split("\0");
    const entries: Entry[] = [];
    for (let at = 0; at + 1 < raw.length; at += 2) {
      const [, mode = "", , sha = ""] = (raw[at] ?? "").split(" ");
      entries.push({ path: raw[at + 1] ?? "", mode, sha });
    }
    return entries;
  }

  private async remove(path: string): Promise<void> {
    await unlink(join(this.root, path));
    // Git keeps no empty folder, so one left by the removed file goes with it.
    for (let dir = dirname(path); dir !== "."; dir = dirname(dir)) {
      const emptied = await rmdir(join(this.root, dir)).then(
        () => true,
        () => false,
      );
      if (!emptied) return;
    }
  }
}

const ABSENT = "000000";
const SUBMODULE = "160000";

const list = (entries: readonly Entry[]) => entries.map((entry) => `${entry.path}\0`).join("");

const statusOf = (root: string) =>
  git(root, ["status", "--porcelain", "--untracked-files=all", "-z"], { trim: false });

const stat = (root: string, path: string) => lstat(join(root, path)).catch(() => undefined);

/** What stands at `path`, or at a folder above it that is a file; undefined when it is free. */
async function firstInTheWay(root: string, path: string): Promise<string | undefined> {
  const parts = path.split("/");
  for (let depth = 1; depth <= parts.length; depth++) {
    const at = parts.slice(0, depth).join("/");
    const found = await stat(root, at);
    if (!found) return undefined;
    if (depth === parts.length || !found.isDirectory()) return at;
  }
  return undefined;
}

/** Fills in what is missing at `to`, and replaces nothing that stands there. */
async function copy(from: string, to: string): Promise<void> {
  const standing = await lstat(to).catch(() => undefined);
  if (standing && !(standing.isDirectory() && (await lstat(from)).isDirectory())) return;
  await cp(from, to, {
    recursive: true,
    force: false,
    preserveTimestamps: true,
    verbatimSymlinks: true,
  });
}
