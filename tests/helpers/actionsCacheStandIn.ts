import { globSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

/**
 * A runner's workspace, temporary folder and home, as job logs name them,
 * relative to the root a test makes its runners under: GitHub's Mac, GitHub's
 * Linux machine, a container job on that machine, and the placement service's
 * virtual Mac, whose temporary folder and home are also the paths main's
 * saved cache entries were hashed from.
 */
export const RUNNER_FOLDERS = {
  "GitHub's Mac": {
    workspace: "Users/runner/work/infinitary-apps/infinitary-apps",
    temp: "Users/runner/work/_temp",
    home: "Users/runner",
  },
  "a virtual Mac": {
    workspace: "Users/admin/actions-runner/_work/infinitary-apps/infinitary-apps",
    temp: "Users/admin/actions-runner/_work/_temp",
    home: "Users/admin",
  },
  "GitHub's Linux machine": {
    workspace: "home/runner/work/infinitary-apps/infinitary-apps",
    temp: "home/runner/work/_temp",
    home: "home/runner",
  },
  "a container job": {
    workspace: "__w/infinitary-apps/infinitary-apps",
    temp: "__w/_temp",
    home: "github/home",
  },
} as const;

export type RunnerKind = keyof typeof RUNNER_FOLDERS;

/** A runner's folders made under `root`, empty, as a fresh machine starts with them. */
export function runnerFolders(root: string, kind: RunnerKind) {
  const folders = Object.fromEntries(
    Object.entries(RUNNER_FOLDERS[kind]).map(([name, path]) => [name, join(root, path)]),
  ) as Record<keyof (typeof RUNNER_FOLDERS)[RunnerKind], string>;
  for (const folder of Object.values(folders)) mkdirSync(folder, { recursive: true });
  return folders;
}

type Entry = { key: string; version: string; files: Map<string, { body: Buffer; mode: number }> };

/**
 * The Actions cache as actions/cache keeps it, for steps run from a runner's
 * workspace: an entry answers only a restore whose paths, as written, are
 * the ones it was saved with (actions/cache hashes them into the entry's
 * version), and keeps each file relative to the saving job's workspace, with
 * its mode, writing it back relative to the restoring job's. A path with a `.` or
 * `..` segment past its start is refused, as actions/cache's glob refuses it.
 */
export class ActionsCacheStandIn {
  private readonly entries: Entry[] = [];

  /** Saves what `paths` name in `workspace` under `key`, unless the key is taken. */
  save(key: string, paths: string[], workspace: string): string[] {
    const files: Entry["files"] = new Map();
    for (const pattern of patterns(paths)) {
      for (const match of globSync(resolve(workspace, pattern))) {
        for (const file of filesUnder(match)) {
          files.set(relative(workspace, file).split(sep).join("/"), {
            body: readFileSync(file),
            mode: statSync(file).mode & 0o777,
          });
        }
      }
    }
    if (files.size > 0 && !this.entries.some((entry) => entry.key === key)) {
      this.entries.push({ key, version: version(paths), files });
    }
    return [...files.keys()].sort();
  }

  /**
   * Restores the newest entry whose key is `key`, or else starts with one of
   * `restoreKeys`, among those saved with these same `paths`.
   */
  restore(
    key: string,
    paths: string[],
    workspace: string,
    restoreKeys: string[] = [],
  ): { hit: boolean; matched: string } {
    const asked = version(paths);
    const readable = this.entries.filter((entry) => entry.version === asked).reverse();
    const entry =
      readable.find((each) => each.key === key) ??
      readable.find((each) => restoreKeys.some((prefix) => prefix && each.key.startsWith(prefix)));
    if (!entry) return { hit: false, matched: "" };
    for (const [name, { body, mode }] of entry.files) {
      const target = resolve(workspace, name);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, body, { mode });
    }
    return { hit: entry.key === key, matched: entry.key };
  }
}

/** A cache step's `path` input, one path a line, as actions/cache reads it. */
export function cachePaths(input: string): string[] {
  return input
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function patterns(paths: string[]): string[] {
  for (const path of paths) {
    const segments = path.split(/[\\/]/).slice(isAbsolute(path) ? 1 : 0);
    if (segments.some((segment, at) => segment === ".." || (segment === "." && at > 0))) {
      throw new Error(`Invalid pattern '${path}'. Relative pathing '.' and '..' is not allowed.`);
    }
  }
  return paths;
}

function version(paths: string[]): string {
  return paths.join("|");
}

function filesUnder(path: string): string[] {
  if (!statSync(path).isDirectory()) return [path];
  return globSync("**/*", { cwd: path })
    .map((name) => join(path, name))
    .filter((file) => statSync(file).isFile());
}
