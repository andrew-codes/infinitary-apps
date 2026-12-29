import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { git } from "./git";
import type { DispatchBase } from "./workspaceService";

/** The branches a default branch falls back to, whose refs every listing holds. */
const FALLBACK_NAMES: readonly string[] = ["main", "master"];
const ORIGIN = "refs/remotes/origin/";

/**
 * Lists, in one git, the refs a project's default-branch head is read from
 * without a fetch (`WorkspaceService.dispatchBase` with the host default):
 * origin's `HEAD`, and `main`, `master` and `name` here and at origin. A line
 * holds a ref, its commit and the ref a symbolic one names; a missing ref,
 * or a symbolic one naming nothing, has no line.
 */
export function defaultBranchRefs(repoDir: string, name?: string): Promise<string> {
  // i18n-exempt: git's own format fields, read only by `listedName`
  return git(repoDir, [
    "for-each-ref",
    "--format=%(refname) %(objectname) %(symref)",
    ...listedRefs(name),
  ]);
}

/** The refs `defaultBranchRefs` lists, origin's `HEAD` first. */
function listedRefs(name?: string): string[] {
  const names = new Set([...FALLBACK_NAMES, ...(name ? [name] : [])]);
  return [
    `${ORIGIN}HEAD`,
    ...[...names].flatMap((each) => [`refs/heads/${each}`, `${ORIGIN}${each}`]),
  ];
}

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

/**
 * What the git folder `gitFolder` keeps of the refs `refs` names, read with
 * no git: each one's own file, and the identity of `packed-refs`, where git
 * keeps a ref it has no file for. Undefined where these do not settle what
 * a listing of `refs` shows: a folder whose refs git keeps in a reftable, a
 * ref file naming a ref outside `refs`, or a file that cannot be read.
 *
 * A ref's file is compared by its text. `packed-refs` is compared by its
 * device, inode, size and change times, not its text, which in a project
 * with many tags runs to megabytes: git writes a new `packed-refs` beside
 * the old one and renames it over it, so a rewrite brings a new inode or
 * new times, and git checks its own cached `packed-refs` by the same fields.
 */
async function refFiles(gitFolder: string, refs: readonly string[]): Promise<string | undefined> {
  if (await exists(join(gitFolder, "reftable"))) return undefined;
  const absent = (error: NodeJS.ErrnoException) => {
    // A folder in a ref file's place holds other refs under that name, never this ref.
    if (error.code === "ENOENT" || error.code === "ENOTDIR" || error.code === "EISDIR") return "";
    throw error;
  };
  try {
    const [packed, ...files] = await Promise.all([
      stat(join(gitFolder, "packed-refs"), { bigint: true }).then(
        (found) => `${found.dev}:${found.ino}:${found.size}:${found.mtimeNs}:${found.ctimeNs}`,
        absent,
      ),
      ...refs.map((ref) =>
        readFile(join(gitFolder, ref), "utf8").then((text) => text.trim(), absent),
      ),
    ]);
    // A symbolic ref's listing line holds its target's commit, so its target must be read here too.
    const named = files.some(
      (text) => text.startsWith("ref:") && !refs.includes(text.slice("ref:".length).trim()),
    );
    if (named) return undefined;
    return [packed, ...refs.map((ref, at) => `${ref} ${files[at]}`)].join("\n");
  } catch {
    return undefined;
  }
}

/**
 * origin's `HEAD` as the git folder `gitFolder` keeps it, read with no git:
 * its file's text, or "" when it has none. A symbolic `HEAD` naming a branch
 * origin lacks has no line in any listing, yet `defaultBranchName` still takes
 * that branch. Git keeps a symbolic ref only as its own file under `refs/`,
 * never among packed refs; a folder whose refs git keeps in a reftable has no
 * such file, and answers undefined.
 */
async function originHeadFile(gitFolder: string): Promise<string | undefined> {
  if (await exists(join(gitFolder, "reftable"))) return undefined;
  return readFile(join(gitFolder, "refs", "remotes", "origin", "HEAD"), "utf8").catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return "";
      throw error;
    },
  );
}

/**
 * The branch `defaultBranchName` picks when the refs alone decide it:
 * origin's declared default, else `main` or `master` where either is.
 * Undefined when the checked-out branch decides, which no listing holds.
 */
function listedName(refs: string, originHead: string | undefined): string | undefined {
  const lines = refs.split("\n").map((line) => line.split(" "));
  const declared =
    originHead === undefined
      ? lines.find(([ref]) => ref === `${ORIGIN}HEAD`)?.[2]
      : originHead.match(/^ref: (\S+)/)?.[1];
  if (declared?.startsWith(ORIGIN)) return declared.slice(ORIGIN.length);
  return FALLBACK_NAMES.find((name) =>
    lines.some(([ref]) => ref === `refs/heads/${name}` || ref === `${ORIGIN}${name}`),
  );
}

type Kept = {
  sha: string;
  /** The branch the read named, whose refs the next listing holds. */
  name?: string;
  /** What was seen just before the read, kept only when it holds everything the read used. */
  seen?: string;
  /** What `refFiles` read before `seen` was listed, kept only beside `seen`. */
  files?: string;
};

/**
 * The commit a project's own `.infinitary` files are read at
 * (`WorkspaceService.projectFilesHead`). A full read takes five to eight
 * gits, and the project-files look asks it of every project each minute; on
 * Linux each git start takes 10 to 30 ms, and a crewmate start's gits waited
 * behind 150 a minute for 30 projects (INF-15981). A read that fetches
 * nothing first reads the files git keeps those refs in, with no git, and
 * answers the last head while they are unchanged; once one changed, it lists
 * the refs the head depends on in one git, reads origin's `HEAD` from its
 * file, and answers the last head while both are unchanged. On a Linux
 * runner, where a journey looks every 2 seconds, those listings were 300 of
 * the 490 gits started while nine crewmates started together, and git starts,
 * then on the main thread, held it for most of that time (INF-16816).
 *
 * A head the checked-out branch decides is read in full each time, since no
 * listing holds `HEAD`, and so is one in a reftable folder unless origin's
 * `HEAD` names a branch origin has. A change to the folder's remotes alone,
 * such as a new `origin` or push address with no ref moving, is read at the
 * next read that fetches first or finds a ref moved.
 */
export class ProjectFilesHeads {
  private readonly kept = new Map<string, Kept>();
  private readonly gitFolders = new Map<string, string>();

  constructor(private readonly read: (repoDir: string, fetch: boolean) => Promise<DispatchBase>) {}

  async head(repoDir: string, fetch: boolean): Promise<string> {
    // A fetch moves origin's refs, so the read after it lists them again.
    if (fetch) return (await this.read(repoDir, true)).sha;
    const kept = this.kept.get(repoDir);
    const gitFolder = await this.gitFolder(repoDir);
    // Seen before the read, never after: a ref that moves between the two
    // then shows at the next look, where a later look would vouch for an
    // earlier head. The files are read before the listing for the same reason.
    const files = await refFiles(gitFolder, listedRefs(kept?.name));
    if (files !== undefined && kept?.files === files) return kept.sha;
    const refs = await defaultBranchRefs(repoDir, kept?.name);
    const originHead = await originHeadFile(gitFolder);
    // With no file to read, a listed origin `HEAD` still shows where it
    // points, since a move to a branch origin lacks drops its line.
    const seen =
      originHead !== undefined
        ? `${refs}\n\n${originHead}`
        : refs.split("\n").some((line) => line.startsWith(`${ORIGIN}HEAD `))
          ? refs
          : undefined;
    if (seen !== undefined && kept?.seen === seen) {
      // Files that changed with no ref moving, as when git packs its refs, vouch for the same head from now on.
      if (files !== undefined) this.kept.set(repoDir, { ...kept, files });
      return kept.sha;
    }
    const base = await this.read(repoDir, false);
    // A local branch itself named `origin/...` parses wrong here, and then
    // never matches the listed name, so it is only read in full each time.
    const name = base.ref === "HEAD" ? undefined : base.ref.replace(/^origin\//, "");
    const listed =
      seen !== undefined &&
      name !== undefined &&
      name === listedName(refs, originHead) &&
      (FALLBACK_NAMES.includes(name) || name === kept?.name);
    this.kept.set(repoDir, {
      sha: base.sha,
      ...(name === undefined ? {} : { name }),
      ...(listed ? { seen, ...(files === undefined ? {} : { files }) } : {}),
    });
    return base.sha;
  }

  /** The git folder every working copy of `repoDir` shares, asked of git once. */
  private async gitFolder(repoDir: string): Promise<string> {
    const known = this.gitFolders.get(repoDir);
    if (known !== undefined) return known;
    const found = await git(repoDir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    this.gitFolders.set(repoDir, found);
    return found;
  }
}
