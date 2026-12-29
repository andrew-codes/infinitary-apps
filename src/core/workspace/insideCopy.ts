import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  NO_SUCH_COMMAND,
  type Start,
  scriptInside,
} from "../../../worker-environments/lib/files.ts";
import { cloneSettingsDir, ownGitDir } from "./cloneSettings";
import { git, gitConfigValue } from "./git";
import { stashesOf } from "./stashes";
import { pathExists } from "./worktreeLink";

/**
 * A task's working copy that lives inside its environment, with no folder of
 * this computer shared with it (docs/worker-environments.md, "The copy
 * inside"). Every command works on the copy inside. The clone at the task's
 * folder here becomes its mirror: the app reads work there as it does any
 * clone's, no command ever runs in it, and git alone carries work between the
 * two, over the driver's exec stream.
 *
 * Nothing inside can push here or name what is written: the app fetches, into
 * a repository whose settings nothing inside has seen.
 */
export type InsideCopy = {
  /** The environment's own id, so that a copy made again is told from the one before it. */
  id: string;
  /** The working copy's folder inside. */
  path: string;
  start: Start;
  /** Git's address for the copy, with git's own `options` for the side inside. */
  address: (options?: readonly string[]) => string;
};

type Find = (taskId: string) => Promise<InsideCopy | undefined>;
let find: Find | undefined;

/** The app's environments say which tasks' copies are inside; nobody asked, none is. */
export function configureInsideCopies(by: Find | undefined): void {
  find = by;
}

/** The task's copy inside once its work is there; undefined while the clone here is the only copy. */
export async function insideCopyOf(taskId: string): Promise<InsideCopy | undefined> {
  return find?.(taskId);
}

/** Git inside, where the copy's own hooks and watcher would be a command's, and never the app's to wait for. */
// i18n-exempt: a shell script run inside
const GIT = `
cd -- "$1" || exit 1
git() { command git -c core.hooksPath=/dev/null -c core.fsmonitor=false -c gc.auto=0 "$@"; }
`;

/** <path> <object format>, and the settings on its input. What is there was left by an entry cut short. */
// i18n-exempt: a shell script run inside
const MAKE = `
mkdir -p -- "$1" && cd -- "$1" || exit 1
command -v git >/dev/null || { echo "the environment's image has no git" >&2; exit ${NO_SUCH_COMMAND}; }
find . -mindepth 1 -maxdepth 1 -exec rm -rf {} + || exit 1
if [ "$2" = sha1 ]; then git init --quiet . ; else git init --quiet "--object-format=$2" . ; fi || exit 1
cat >>.git/config
`;

/** <path> <branch or commit> <origin's default branch or nothing> <tree or nothing>, and the exclude file on its input. */
// i18n-exempt: a shell script run inside
const SETTLE = `${GIT}
mkdir -p .git/info && cat >.git/info/exclude || exit 1
case $2 in
  refs/*) git symbolic-ref HEAD "$2" ;;
  *) git update-ref --no-deref HEAD "$2" ;;
esac || exit 1
[ -z "$3" ] || git symbolic-ref refs/remotes/origin/HEAD "$3" || exit 1
git reset --quiet --hard || exit 1
if [ -n "$4" ]; then
  git read-tree --reset -u "$4" && git reset --quiet || exit 1
fi
# The newest has the lowest name and is stored last.
git for-each-ref --sort=-refname '--format=%(objectname)' refs/infinitary/in/stash >.git/infinitary-in || exit 1
while read -r stash; do
  git update-ref --create-reflog -m "$(git log -1 --format=%s "$stash")" refs/stash "$stash" || exit 1
done <.git/infinitary-in
rm -f .git/infinitary-in
git for-each-ref '--format=delete %(refname)' refs/infinitary/in | git update-ref --stdin
`;

/**
 * Puts the work on refs the app can fetch, and says what they are. Edits on
 * no commit are written as a tree through an index of its own, so the one a
 * command may be using stays as it was.
 */
// i18n-exempt: a shell script run inside
const SNAPSHOT = `${GIT}
index=$PWD/.git/infinitary-out
# A reading cut short leaves its locks, and nothing but a reading takes these.
rm -f "$index" "$index.lock"
[ ! -d .git/refs/infinitary/out ] || find .git/refs/infinitary/out -name '*.lock' -exec rm -f {} +
[ ! -f .git/index ] || cp .git/index "$index" || exit 1
# Exported in a shell of its own: some shells give a function's commands no variable set before its name.
apart() ( export GIT_INDEX_FILE="$index" LC_ALL=C; git "$@" )
# Git stages every other file when it can stage one of them in no way, such as an empty repository.
said=$(apart add --ignore-errors -A 2>&1 >/dev/null) || partly=1
tree=$(apart write-tree) || exit 1
# It names a repository made in the copy with a slash at the end, and only warns of a folder it cannot open.
left=$(
  [ -z "$partly" ] || apart ls-files --others --modified --exclude-standard 2>/dev/null | grep -v '/"*$'
  printf '%s\\n' "$said" | grep "^warning: could not open directory '.*': Permission denied$" |
    sed "s/^[^']*'//; s/': Permission denied$//"
)
rm -f "$index"
git update-ref refs/infinitary/out/tree "$tree" || exit 1
if at=$(git rev-parse --verify --quiet 'HEAD^{commit}'); then
  git update-ref refs/infinitary/out/head "$at" || exit 1
else
  at=
  git update-ref -d refs/infinitary/out/head
fi
count=100000
if git show-ref --verify --quiet refs/stash; then
  git reflog show --format=%H refs/stash -- >.git/infinitary-out || exit 1
  while read -r stash; do
    git update-ref "refs/infinitary/out/stash/$count" "$stash" || exit 1
    count=$((count + 1))
  done <.git/infinitary-out
  rm -f .git/infinitary-out
fi
while git show-ref --verify --quiet "refs/infinitary/out/stash/$count"; do
  git update-ref -d "refs/infinitary/out/stash/$count" || exit 1
  count=$((count + 1))
done
branch=$(git symbolic-ref --quiet HEAD)
case $branch in refs/heads/*) ;; *) branch= ;; esac
echo "branch $branch"
echo "head $at"
echo "tree $tree"
[ -z "$left" ] || printf '%s\\n' "$left" | sed 's/^/left /'
git for-each-ref '--format=%(objectname) %(refname)' refs/heads refs/tags refs/remotes refs/infinitary
`;

/** <path> <branch>: goes to the branch, already given, unless that would lose an edit. */
// i18n-exempt: a shell script run inside
const CHECKOUT = `${GIT}
git checkout --quiet "$2" --
`;

/** <path> <branch> <commit>: the branch starts at the commit from now on, and is checked out. */
// i18n-exempt: a shell script run inside
const MOVE = `${GIT}
git checkout --quiet -B "$2" "$3" --
`;

/** <path> [<settings section>]...: the sections are what its input says from now on. */
// i18n-exempt: a shell script run inside
const CONFIGURE = `${GIT}
shift
for section do git config --remove-section "$section" 2>/dev/null; done
cat >>.git/config
`;

const EXT = ["-c", "protocol.version=2", "-c", "protocol.ext.allow=always"];
/** A push to a checked-out branch is refused otherwise, and one from a shallow repository. */
const TAKES = ["-c", "receive.denyCurrentBranch=ignore", "-c", "receive.shallowUpdate=true"];
const CARRIED = ["refs/heads/*", "refs/tags/*", "refs/remotes/*", "refs/infinitary/*"];
const same = (ref: string) => `+${ref}:${ref}`;

function push(cwd: string, copy: InsideCopy, refspecs: readonly string[]): Promise<string> {
  return git(cwd, [...EXT, "push", "--quiet", "--no-verify", copy.address(TAKES), ...refspecs]);
}

/**
 * Lays the clone at `cwd` down inside, whole: its commits, branches and what
 * they follow, its saved work, and its edits. It starts over what an entry
 * cut short left, so until the caller notes that it ended, the clone here is
 * the copy that counts.
 */
export async function enterInside(cwd: string, copy: InsideCopy): Promise<void> {
  const gitDir = await ownGitDir(cwd);
  const format = await git(gitDir, ["rev-parse", "--show-object-format"]);
  await scriptInside(copy.start, MAKE, [copy.path, format], await settingsText(gitDir));
  await rm(`${mirrorIndex(cwd)}.lock`, { force: true });
  await seedMirrorIndex(cwd);
  const env = { GIT_INDEX_FILE: mirrorIndex(cwd) };
  const tree = await git(cwd, ["write-tree"], { env });
  const stashes = await stashesOf(gitDir);
  await push(cwd, copy, [
    ...CARRIED.map(same),
    "^refs/infinitary/out/*",
    `+${tree}:refs/infinitary/in/tree`,
    ...stashes.map((sha, at) => `+${sha}:refs/infinitary/in/stash/${100000 + at}`),
  ]);
  const read = (args: string[]) => git(gitDir, args).catch(() => "");
  const head =
    (await read(["symbolic-ref", "--quiet", "HEAD"])) || (await read(["rev-parse", "HEAD"]));
  const origin = await read(["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"]);
  const exclude = await readFile(join(gitDir, "info/exclude")).catch(() => "");
  await scriptInside(copy.start, SETTLE, [copy.path, head, origin, tree], exclude);
}

/** What each copy last said it holds, so that a reading with nothing new fetches nothing. */
const brought = new Map<string, { said: string; left: readonly string[] }>();

/**
 * The files and folders the last reading of a copy could not bring, by git's
 * own names. A repository made inside the copy is not one: it comes as its commit.
 */
export function leftInside(id: string): readonly string[] {
  return brought.get(id)?.left ?? [];
}

/** Makes the clone at `cwd` hold what the copy inside does: commits, saved work, edits and which branch it is on. */
export async function bringOut(cwd: string, copy: InsideCopy): Promise<void> {
  const said = await scriptInside(copy.start, SNAPSHOT, [copy.path]);
  if (brought.get(copy.id)?.said === said) return;
  const { branch, head, tree, left } = snapshotIn(said);
  if (left.length)
    console.warn(`[workspace] git inside ${copy.path} could not read ${left.join(", ")}`);
  await git(cwd, [
    ...EXT,
    "fetch",
    "--quiet",
    "--prune",
    "--no-tags",
    "--no-write-fetch-head",
    "--no-recurse-submodules",
    "--no-auto-maintenance",
    // Nobody works in the mirror, so its checked-out branch moves like any other.
    "--update-head-ok",
    "--update-shallow",
    copy.address(),
    ...CARRIED.map(same),
  ]);
  if (branch) {
    await git(cwd, ["check-ref-format", branch]);
    await git(cwd, ["symbolic-ref", "HEAD", branch]);
  } else if (head) await git(cwd, ["update-ref", "--no-deref", "HEAD", head]);
  await takeStashes(cwd);
  // Only a reading works in the mirror, one at a time, so a lock there is one cut short's.
  await rm(join(await ownGitDir(cwd), "index.lock"), { force: true });
  await rm(`${mirrorIndex(cwd)}.lock`, { force: true });
  if (!(await pathExists(mirrorIndex(cwd)))) await seedMirrorIndex(cwd);
  const env = { GIT_INDEX_FILE: mirrorIndex(cwd) };
  await git(cwd, ["read-tree", "--reset", "-u", tree], { env });
  await git(cwd, ["read-tree", ...(head ? [head] : ["--empty"])]);
  // It says with its exit code that files differ from the index, as edits do.
  await git(cwd, ["update-index", "-q", "--refresh"]).catch(() => "");
  brought.set(copy.id, { said, left });
}

/** The copy's environment is gone, and what it last said with it. */
export function forgetInside(id: string): void {
  brought.delete(id);
}

/** Gives the copy inside the clone's own refs `names`, as they stand here. */
export async function giveInside(
  cwd: string,
  copy: InsideCopy,
  names: readonly string[],
): Promise<void> {
  if (names.length) await push(cwd, copy, names.map(same));
}

/** Checks a branch inside out, moved to `at` when that is given and is a commit the copy holds. */
export async function checkOutInside(copy: InsideCopy, branch: string, at?: string): Promise<void> {
  if (at) await scriptInside(copy.start, MOVE, [copy.path, branch, at]);
  else await scriptInside(copy.start, CHECKOUT, [copy.path, branch]);
}

/** Gives the copy inside what the clone here says of the settings `sections`. */
export async function configureInside(
  cwd: string,
  copy: InsideCopy,
  sections: readonly string[],
): Promise<void> {
  const text = await settingsText(await ownGitDir(cwd), sections);
  await scriptInside(copy.start, CONFIGURE, [copy.path, ...sections], text);
}

/**
 * The remotes and what the branches follow, as the clone's own settings file
 * has them: that file holds no sign-in (`taskClone.ts`), and the rest of it
 * says how this computer keeps files.
 */
async function settingsText(gitDir: string, sections?: readonly string[]): Promise<string> {
  const listed = await git(
    gitDir,
    ["config", "--file", join(gitDir, "config"), "--null", "--list"],
    { trim: false },
  );
  const lines: string[] = [];
  for (const entry of listed.split("\0")) {
    const [, section = "", name = "", value = ""] =
      /^(.+)\.([^.\n]+)\n([\s\S]*)$/.exec(entry) ?? [];
    const carried = sections
      ? sections.includes(section)
      : /^(remote|branch)\./.test(section) ||
        /^extensions\.partialclone$/i.test(`${section}.${name}`);
    if (!carried) continue;
    const dot = section.indexOf(".");
    const kind = dot < 0 ? section : section.slice(0, dot);
    const title = dot < 0 ? kind : `${kind} ${gitConfigValue(section.slice(dot + 1))}`;
    lines.push(`[${title}]`, `\t${name} = ${gitConfigValue(value)}`);
    // Git reads an extension only in a repository of this version.
    if (kind === "extensions") lines.push("[core]", "\trepositoryformatversion = 1");
  }
  return lines.map((line) => `${line}\n`).join("");
}

/** The mirror's index of every file it shows, edits included; its ordinary one holds the checked-out commit. */
const mirrorIndex = (cwd: string) => join(cloneSettingsDir(cwd), "mirror-index");

async function seedMirrorIndex(cwd: string): Promise<void> {
  const env = { GIT_INDEX_FILE: mirrorIndex(cwd) };
  await git(cwd, ["read-tree", "HEAD"], { env }).catch(() =>
    git(cwd, ["read-tree", "--empty"], { env }),
  );
  await git(cwd, ["add", "-A"], { env });
}

/** The saved work the last fetch brought, stored here as git's own, newest first. */
async function takeStashes(cwd: string): Promise<void> {
  const gitDir = await ownGitDir(cwd);
  const wanted = (
    await git(gitDir, ["for-each-ref", "--format=%(objectname)", "refs/infinitary/out/stash"])
  )
    .split("\n")
    .filter(Boolean);
  const held = await stashesOf(gitDir);
  if (held.join() === wanted.join()) return;
  if (held.length) await git(gitDir, ["update-ref", "-d", "refs/stash"]);
  for (const sha of wanted.reverse())
    await git(gitDir, ["update-ref", "--create-reflog", "-m", "stash", "refs/stash", sha]);
}

type Snapshot = { branch: string; head: string; tree: string; left: string[] };

/** What the copy says of itself. A command inside can change any of it, so a name or an id of another shape is refused. */
function snapshotIn(said: string): Snapshot {
  const found =
    /^branch (|refs\/heads\/\S+)\nhead (|[0-9a-f]{40,64})\ntree ([0-9a-f]{40,64})\n((?:left .+\n)*)/.exec(
      said,
    );
  if (!found) throw new Error("The working copy inside does not read as a repository.");
  const [, branch = "", head = "", tree = "", left = ""] = found;
  return {
    branch,
    head,
    tree,
    left: [...left.matchAll(/^left (.+)$/gm)].map(([, name = ""]) => name),
  };
}
