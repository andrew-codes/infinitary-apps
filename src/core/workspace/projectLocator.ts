import { homedir } from "node:os";
import { join } from "node:path";
import { childFolders, HELD, heldFoldersWords, pathKind, ReadLimit, textAt } from "./heldReads";

/**
 * locate_project's host side (contract v1, spec section 1.4 + G-2): typed
 * project lookup on disk, replacing prompt-steered bash exploration.
 * Case-insensitive basename match - exact first, then substring - over a
 * fixed root list: the fleet root's managed repos (via the registry, so
 * adopted symlinks resolve to their real paths), ~/github at org and repo
 * level, the common project parents, and ~ one level deep. Never follows
 * symlinks out, never enters hidden or system directories. Read-only.
 *
 * Every read goes through `heldReads`, off the main thread and within one
 * time limit: a folder macOS holds for a person's answer is named in
 * `held` instead of holding the app (issue #1546).
 */

export type LocatedProject = {
  path: string;
  isGitRepo: boolean;
  origin?: string;
  repoId?: string;
  /** The folder could not be looked inside within the limit, so whether it is a git repo is not known. */
  unread?: true;
};

export type Located = {
  found: LocatedProject[];
  /** Folders whose read had not finished at the limit. */
  held: string[];
};

export type LocateOptions = {
  /** Managed repos (the fleet root's contents, by their real paths). */
  managed: { id: string; name: string; path: string }[];
  home?: string;
  limitMs?: number;
};

const MAX_RESULTS = 8;

/** Home children never entered: system directories, per the spec. */
const SYSTEM_DIRS = new Set(["Library", "Applications"]);

const PROJECT_PARENTS = ["projects", "code", "src", "work", "dev", "Documents"];

export async function locateProject(name: string, options: LocateOptions): Promise<Located> {
  const needle = name.trim().toLowerCase();
  if (!needle) return { found: [], held: [] };
  const home = options.home ?? homedir();
  let limit = new ReadLimit(options.limitMs);
  const held = new Set<string>();
  const dirsOf = async (dir: string): Promise<string[]> => {
    const listed = await limit.within(childFolders(dir));
    if (listed === HELD) {
      held.add(dir);
      return [];
    }
    return listed.filter((child) => !SYSTEM_DIRS.has(child));
  };

  try {
    const candidates = new Map<string, { path: string; base: string; repoId?: string }>();
    const add = (path: string, base: string, repoId?: string) => {
      if (!candidates.has(path))
        candidates.set(path, { path, base, ...(repoId ? { repoId } : {}) });
    };

    // Managed repos first: adopted data never moves, so the registry's real
    // paths stand in for the fleet root's symlinks.
    for (const repo of options.managed) {
      add(repo.path, repo.name, repo.id);
    }

    const github = join(home, "github");
    const parents = PROJECT_PARENTS.map((parent) => join(home, parent));
    // Every root is read at once, so one held folder costs the limit once.
    const [homeChildren, orgs, ...parentChildren] = await Promise.all([
      dirsOf(home),
      dirsOf(github).then((names) =>
        Promise.all(names.map(async (org) => ({ org, repos: await dirsOf(join(github, org)) }))),
      ),
      ...parents.map(dirsOf),
    ]);
    for (const child of homeChildren) add(join(home, child), child);
    for (const { org, repos } of orgs) {
      add(join(github, org), org);
      for (const repo of repos) add(join(github, org, repo), repo);
    }
    parents.forEach((dir, index) => {
      for (const child of parentChildren[index] ?? []) add(join(dir, child), child);
    });

    const exact: { path: string; repoId?: string }[] = [];
    const partial: { path: string; repoId?: string }[] = [];
    for (const candidate of candidates.values()) {
      const base = candidate.base.toLowerCase();
      if (base === needle) exact.push(candidate);
      else if (base.includes(needle)) partial.push(candidate);
    }
    const picked = [...exact, ...partial].slice(0, MAX_RESULTS);
    // The candidates get a limit of their own: when a held root used up the
    // first, a race against it would answer HELD before any read could finish.
    // A candidate can itself be a protected folder, such as ~/Documents for "doc".
    limit.clear();
    limit = new ReadLimit(options.limitMs);
    const found = await Promise.all(
      picked.map(async (candidate): Promise<LocatedProject> => {
        const repoId = candidate.repoId ? { repoId: candidate.repoId } : {};
        const gitDir = join(candidate.path, ".git");
        const kind = await limit.within(pathKind(gitDir));
        if (kind === HELD) {
          held.add(candidate.path);
          return { path: candidate.path, isGitRepo: false, ...repoId, unread: true };
        }
        // A worktree's or submodule's .git is a file naming its repository, with no config of its own.
        const isGitRepo = kind !== "none";
        const origin = kind === "folder" ? await limit.within(originOf(gitDir)) : undefined;
        if (origin === HELD) held.add(candidate.path);
        return {
          path: candidate.path,
          isGitRepo,
          ...(origin && origin !== HELD ? { origin } : {}),
          ...repoId,
        };
      }),
    );
    return { found, held: [...held] };
  } finally {
    limit.clear();
  }
}

/** The origin remote's url from .git/config, without spawning git. */
async function originOf(gitDir: string): Promise<string | undefined> {
  const config = await textAt(join(gitDir, "config"));
  const section = config?.split(/\[remote "origin"\]/)[1];
  if (!section) return undefined;
  const beforeNext = section.split(/\n\[/)[0] ?? section;
  return beforeNext.match(/\burl\s*=\s*(.+)/)?.[1]?.trim();
}

export function renderLocated(name: string, { found, held }: Located, limitMs?: number): string {
  const heldLines = held.length > 0 ? [heldFoldersWords(held, limitMs)] : [];
  if (found.length === 0) {
    // i18n-exempt: a tool answer served to the first mate, not shown to a person
    const where = held.length > 0 ? " in the folders that could be read" : "";
    return [
      // i18n-exempt: a tool answer served to the first mate, not shown to a person
      `No project matching "${name}" found on disk${where}. Ask the user with one decision card if the work needs it.`,
      ...heldLines,
    ].join("\n");
  }
  const lines = found.map((result) => {
    const parts = [
      result.path,
      // i18n-exempt: a tool answer served to the first mate, not shown to a person
      result.unread ? "not looked inside yet" : result.isGitRepo ? "git repo" : "not a git repo",
      // i18n-exempt: a tool answer served to the first mate, not shown to a person
      ...(result.origin ? [`origin ${result.origin}`] : []),
      // i18n-exempt: a tool answer served to the first mate, not shown to a person
      ...(result.repoId ? [`already managed (repo_id: ${result.repoId})`] : []),
    ];
    return `- ${parts.join(" | ")}`;
  });
  return [
    // i18n-exempt: a tool answer served to the first mate, not shown to a person
    `Found ${found.length} candidate${found.length > 1 ? "s" : ""}:`,
    ...lines,
    ...heldLines,
  ].join("\n");
}
