import { createHash, randomUUID } from "node:crypto";
import {
  appendFile,
  copyFile,
  lstat,
  mkdir,
  readFile,
  readlink,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { entriesOf, walk } from "../files/noFollow";
import { taskCloneAt } from "./taskCloneFile";
import { pathExists } from "./worktreeLink";

/**
 * The settings the app's git reads a task's own clone with
 * (docs/worker-environments.md, "The task's clone").
 *
 * A command in the clone's container can write the clone's `.git/config`, and
 * git starts the programs such a file names: a filter, a text converter, an
 * external diff, a file watcher, an SSH command. Read with it, the app would
 * start those outside the container. No list of overrides closes that, since a
 * filter has whatever name the file gives it.
 *
 * So the app keeps the settings the clone was made with in a folder no
 * container is given, which also leads to the clone's objects and refs. Named
 * as git's common folder, it is where git reads settings, while the checkout,
 * its index and its branch stay the clone's own.
 */
export const CLONE_SETTINGS_FOLDER = ".clone-settings";

/** What git keeps in the common folder beside its settings; `objects` last, as the sign the rest are linked. */
const SHARED = [
  "refs",
  "packed-refs",
  "reftable",
  "logs",
  "info",
  "shallow",
  "lfs",
  "modules",
  "objects",
];

/** What git writes in the clone's git folder beside the shared parts, through a link where one stands in its place. */
const WRITTEN = new Set(["index", "HEAD", ...SHARED]);

type GitRunner = (repoDir: string, args: string[]) => Promise<string>;

export function cloneSettingsDir(cwd: string): string {
  const root = resolve(cwd);
  return join(dirname(root), CLONE_SETTINGS_FOLDER, basename(root));
}

/** The task's clone `dir` is or lies in; null for any other folder. */
export function cloneAround(dir: string): string | null {
  if (!dir) return null;
  for (let at = resolve(dir); ; at = dirname(at)) {
    if (taskCloneAt(at)) return at;
    if (at === dirname(at)) return null;
  }
}

/** Keeps the settings of the repository at `gitDir`, which no container has had yet, for the clone it becomes at `cwd`. */
export async function keepCloneSettings(cwd: string, gitDir: string): Promise<void> {
  const settings = cloneSettingsDir(cwd);
  await rm(settings, { recursive: true, force: true });
  await mkdir(settings, { recursive: true, mode: 0o700 });
  await writeHead(settings);
  await copyFile(join(gitDir, "config"), join(settings, "config"));
}

/**
 * The tips the clone at `cwd` was made with or brought its branch at. Kept
 * with its settings, since what a clone itself says it holds is a command's
 * inside to change.
 */
export async function broughtTips(cwd: string): Promise<ReadonlySet<string>> {
  const text = await readFile(join(cloneSettingsDir(cwd), "brought"), "utf8").catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return "";
    },
  );
  return new Set(text.split("\n").filter(Boolean));
}

export async function noteBroughtTip(cwd: string, tip: string): Promise<void> {
  await appendFile(join(cloneSettingsDir(cwd), "brought"), `${tip}\n`, { mode: 0o600 });
}

export async function forgetCloneSettings(cwd: string): Promise<void> {
  await rm(cloneSettingsDir(cwd), { recursive: true, force: true });
}

/** The clone at `cwd` as a repository to fetch from, which git serves by the app's settings. */
export async function cloneRepository(cwd: string): Promise<string> {
  await cloneEnvironment(cwd, cwd);
  return cloneSettingsDir(cwd);
}

/**
 * What git's environment names to read the clone at `root`, or the repository
 * checked out inside it that `dir` lies in, by the app's settings.
 */
export async function cloneEnvironment(
  root: string,
  dir: string,
  run?: GitRunner,
): Promise<{ GIT_DIR: string; GIT_WORK_TREE: string; GIT_COMMON_DIR: string }> {
  const gitDir = await ownGitDir(root);
  const top = dirname(gitDir);
  const settings = cloneSettingsDir(root);
  if (!(await pathExists(join(settings, "config"))))
    throw new Error(`The git settings kept for ${root} are gone.`);
  await link(settings, gitDir);
  const inner = run && (await repositoryInside(top, dir));
  if (!inner) return { GIT_DIR: gitDir, GIT_WORK_TREE: top, GIT_COMMON_DIR: settings };
  const name = createHash("sha256").update(relative(top, inner.workTree)).digest("hex");
  const own = join(settings, "inside", name.slice(0, 16));
  await mkdir(own, { recursive: true, mode: 0o700 });
  await writeHead(own);
  await write(join(own, "config"), await plainSettings(run, settings, inner.gitDir));
  await link(own, inner.gitDir);
  return { GIT_DIR: inner.gitDir, GIT_WORK_TREE: inner.workTree, GIT_COMMON_DIR: own };
}

/**
 * The clone's git folder, refused unless it is a folder of the clone's own:
 * a link or a file in its place, which a command inside can leave, would
 * have the app read some other repository as the task's. So is one with a
 * link where git writes, which would have the app write over the file it
 * names.
 */
export async function ownGitDir(cwd: string): Promise<string> {
  const gitDir = join(cwd, ".git");
  const own = await lstat(gitDir).catch(() => undefined);
  if (!own?.isDirectory()) throw new Error(`${cwd} no longer holds a git repository of its own.`);
  for (const { name, kind } of await entriesOf(gitDir))
    if (kind === "link" && WRITTEN.has(name)) throw leadsOut(cwd, name);
  return realpath(gitDir);
}

/**
 * Refuses the clone at `cwd` while a link stands anywhere among its refs and
 * their logs, or in place of one of its folders of objects. Asked before a
 * command that can write, since a project can have a file for each of
 * thousands of refs.
 */
export async function refuseLinksWithin(cwd: string): Promise<void> {
  const gitDir = await ownGitDir(cwd);
  for (const folder of ["refs", "logs", "objects"])
    await walk(join(gitDir, folder), ({ name, kind }) => {
      if (kind === "link") throw leadsOut(cwd, `${folder}/${name}`);
      return folder !== "objects";
    });
}

const leadsOut = (cwd: string, name: string) =>
  new Error(`The git folder of ${cwd} holds a link at ${name}, so the app writes nothing there.`);

/** `https://name:token@host/path` as `https://host/path`, wherever it stands in `text`; an SSH address keeps its user name, which is no secret. */
export function withoutSignIn(text: string): string {
  // Up to the last @ before the path, since a password can hold one.
  return text
    .replace(/(https?:\/\/)[^/]*@/gi, "$1")
    .replace(/([a-z][a-z0-9+.-]*:\/\/[^/:@]*):[^/]*@/gi, "$1@");
}

/** The repository between `dir` and the clone's `top`, such as a submodule's checkout. */
async function repositoryInside(
  top: string,
  dir: string,
): Promise<{ workTree: string; gitDir: string } | undefined> {
  const real = await realpath(dir);
  if (!isIn(top, real)) throw new Error(`${dir} leads out of its task's clone.`);
  if (isIn(join(top, ".git"), real)) return undefined;
  for (let at = real; at !== top; at = dirname(at)) {
    const link = join(at, ".git");
    const entry = await lstat(link).catch(() => undefined);
    if (!entry) continue;
    const named = entry.isFile()
      ? /^gitdir: (.+)$/m.exec(await readFile(link, "utf8"))?.[1]
      : entry.isDirectory()
        ? ".git"
        : undefined;
    const gitDir = named && (await realpath(resolve(at, named)).catch(() => undefined));
    if (!gitDir || !isIn(top, gitDir) || (await pathExists(join(gitDir, "commondir"))))
      throw new Error(`${at} is checked out from a repository its task's clone does not hold.`);
    return { workTree: at, gitDir };
  }
  return undefined;
}

const isIn = (top: string, path: string) => path === top || path.startsWith(top + sep);

/**
 * What says how a repository inside the clone keeps its files, taken from its
 * own settings, and how this computer does, from the clone's kept ones. Each
 * value is one git gives no program to, and is written only as a plain word.
 */
async function plainSettings(run: GitRunner, settings: string, gitDir: string): Promise<string> {
  const read = async (file: string, keys: string) =>
    (
      await run(settings, ["config", "--file", file, "--null", "--get-regexp", keys]).catch(
        () => "",
      )
    )
      .split("\0")
      .map((entry) => entry.split("\n"));
  const entries = [
    ...(await read(
      join(settings, "config"),
      "^core\\.(filemode|ignorecase|precomposeunicode|symlinks|longpaths)$",
    )),
    ...(await read(
      join(gitDir, "config"),
      "^(core\\.repositoryformatversion|extensions\\.(objectformat|refstorage))$",
    )),
  ];
  return entries
    .flatMap(([key = "", value = ""]) => {
      const [section, name] = key.split(".");
      return name && /^\w+$/.test(value) ? [`[${section}]\n\t${name} = ${value}\n`] : [];
    })
    .join("");
}

/** Git takes a folder for a repository only with a HEAD; the checkout's own is read from its git folder. */
async function writeHead(folder: string): Promise<void> {
  // i18n-exempt: a git format
  await write(join(folder, "HEAD"), "ref: refs/heads/none\n");
}

/** Whole or not at all, since other git commands read the folder meanwhile. */
async function write(file: string, text: string): Promise<void> {
  if ((await readFile(file, "utf8").catch(() => undefined)) === text) return;
  const making = `${file}.${randomUUID()}`;
  await writeFile(making, text, { mode: 0o600 });
  await rename(making, file);
}

async function link(folder: string, gitDir: string): Promise<void> {
  const to = (name: string) => join(gitDir, name);
  const leads = async (name: string) =>
    (await readlink(join(folder, name)).catch(() => undefined)) === to(name);
  if (await leads("objects")) return;
  for (const name of SHARED) {
    if (await leads(name)) continue;
    const making = join(folder, `${name}.${randomUUID()}`);
    await symlink(to(name), making);
    await rename(making, join(folder, name));
  }
}
