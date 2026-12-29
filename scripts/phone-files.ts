/**
 * The phone's generated files, which git never holds: every build writes them
 * (docs/testing/phone-files.md).
 *
 *   node scripts/phone-files.ts             writes them all
 *   node scripts/phone-files.ts --if-none   writes them only when none is written yet
 *   node scripts/phone-files.ts --install   writes them for `pnpm install`, warning instead of failing
 *   node scripts/phone-files.ts --list      names the written ones, NUL-separated, to pack for another computer
 *
 * `pnpm install` runs it, as it compiles the desktop's messages; set
 * INFINITARY_PHONE_FILES=skip for an install whose files arrive another way,
 * such as the phone check's Macs, which take the ones its Linux job wrote.
 * A generator that fails never fails an install, which the desktop needs; a
 * phone build and the code checks run this command itself, which does fail.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cloneOrCopy } from "./clone-or-copy.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The phone's generated files, as .gitignore lists them; the Tailscale notice stays committed. */
export const PHONE_FILES = [
  "ios/**/*.generated.*",
  "ios/**/Localizable.strings",
  "ios/**/Localizable.stringsdict",
  "ios/**/InfoPlist.strings",
  "ios/**/AppShortcuts.strings",
  "ios/Infinitary/InfinitaryApp/CardAssets/**",
  "ios/Infinitary/InfinitaryApp/Assets.xcassets/LaunchBackground.colorset/Contents.json",
  "android/**/*.generated.*",
  "android/app/src/main/res/values*/strings.xml",
  "android/app/src/main/res/values*/colors.xml",
  "android/app/src/main/res/xml/locales_config.xml",
  "android/app/src/main/assets/cards/**",
] as const;

const PATTERNS = PHONE_FILES.map(
  (pattern) =>
    new RegExp(
      `^${pattern
        .split(/(\*\*\/|\*\*|\*)/)
        .map((piece) =>
          piece === "**/" ? "(?:.*/)?" : piece === "**" ? ".*" : piece === "*" ? "[^/]*" : piece.replace(/[.+?^${}()|[\]\\]/g, "\\$&"),
        )
        .join("")}$`,
    ),
);

/** What a build leaves in the phone folders, which may hold names the patterns match. */
const BUILD_OUTPUT = /(^|\/)(build|\.build|\.gradle|\.kotlin|DerivedData|node_modules)\//;

export const isPhoneFile = (path: string): boolean => !BUILD_OUTPUT.test(path) && PATTERNS.some((each) => each.test(path));

/**
 * The generators, in order. The message compiler goes first: the generators
 * after it read the desktop's compiled messages and the phone's. The card
 * generator leaves scripts/phone-card-modules.generated.json alone, which is
 * committed: written here it would make its own check pass on any change.
 */
export const PHONE_FILE_RUNS: readonly (readonly string[])[] = [
  ["scripts/generate-messages.ts", "--phone", "--build"],
  ["scripts/generate-phone-contract.ts"],
  ["scripts/generate-phone-theme.ts"],
  ["scripts/generate-phone-scene.ts"],
  ["scripts/generate-phone-conversation.ts"],
  ["scripts/generate-phone-call-turns.ts"],
  ["scripts/generate-phone-cards.ts", "--files-only"],
  ["scripts/generate-phone-settings.ts"],
];

function git(root: string, args: readonly string[], options: { input?: string; env?: NodeJS.ProcessEnv } = {}): string {
  return execFileSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    maxBuffer: 512 * 1024 * 1024,
    ...(options.input === undefined ? {} : { input: options.input }),
    ...(options.env ? { env: options.env } : {}),
  });
}

/** The phone files in a working copy that git does not track: what a generator wrote there. */
export function writtenPhoneFiles(root: string): string[] {
  return git(root, ["ls-files", "-z", "--others", "--", "ios", "android"]).split("\0").filter(isPhoneFile);
}

/**
 * Writes every phone file in `root`, first removing the ones already there:
 * git would not show a file whose source has gone, and a build would still
 * read it. A generator that fails leaves none, so no build reads half a set.
 */
export function writePhoneFiles(root: string = ROOT, stdio: "inherit" | "pipe" = "inherit"): void {
  const clear = () => {
    for (const path of writtenPhoneFiles(root)) rmSync(join(root, path));
  };
  clear();
  try {
    for (const [script, ...args] of PHONE_FILE_RUNS)
      execFileSync(process.execPath, [script!, ...args], {
        cwd: root,
        // The choosers print their own answers on stdout, which a generator's words would join.
        stdio: stdio === "inherit" ? "inherit" : ["ignore", "pipe", "pipe"],
        maxBuffer: 64 * 1024 * 1024,
      });
  } catch (error) {
    clear();
    throw error;
  }
}

/** The tree of `commit` with the phone files now written in the checkout `from` added, in `root`'s objects. */
function withWritten(root: string, commit: string, from: string): string {
  const paths = writtenPhoneFiles(from);
  const objects = git(from, ["hash-object", "-w", "--no-filters", "--stdin-paths"], { input: paths.join("\n") })
    .split("\n")
    .filter(Boolean);
  const folder = mkdtempSync(join(tmpdir(), "phone-tree-"));
  try {
    const env = { ...process.env, GIT_INDEX_FILE: join(folder, "index") };
    git(root, ["read-tree", commit], { env });
    git(root, ["update-index", "-z", "--add", "--index-info"], {
      env,
      input: paths.map((path, at) => `100644 ${objects[at]!}\t${path}\0`).join(""),
    });
    return git(root, ["write-tree"], { env }).trim();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** The files that decide what `pnpm install` puts in node_modules. */
const INSTALL_INPUTS = ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "patches"];

/**
 * A commit's own dependencies in its scratch checkout. The same inputs give the
 * checkout's installed packages, copied: a link to them instead would change
 * the module paths the card bundles record, and so every host's text.
 */
function install(root: string, checkout: string, commit: string): void {
  let same = existsSync(join(root, "node_modules"));
  try {
    git(root, ["diff", "--quiet", "HEAD", commit, "--", ...INSTALL_INPUTS]);
  } catch {
    same = false;
  }
  if (same) cloneOrCopy(join(root, "node_modules"), join(checkout, "node_modules"));
  else
    execFileSync("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], {
      cwd: checkout,
      env: { ...process.env, INFINITARY_PHONE_FILES: "skip" },
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 64 * 1024 * 1024,
    });
  // Built, never committed, and read by the generators.
  execFileSync(process.execPath, ["scripts/generate-messages.ts", "--compiled"], {
    cwd: checkout,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/**
 * The tree of `commit` as its build would have it, its phone files in place,
 * which `git diff` and `git merge-tree` read as they read a commit that held
 * them. A commit from before the files left git is its own tree; a later one
 * has them written by its own generators, in a scratch checkout. With
 * `inPlace`, the commit is the one checked out in `root`, whose files are
 * written there, for the chooser to read.
 */
function phoneTree(root: string, commit: string, { inPlace = false } = {}): string {
  const key = `${root}\0${git(root, ["rev-parse", `${commit}^{commit}`]).trim()}`;
  const known = TREES.get(key);
  if (known) return known;
  const tree = versionTree(root, commit, inPlace);
  TREES.set(key, tree);
  return tree;
}

/** A chooser asks for one version more than once, and each writing takes about a minute. */
const TREES = new Map<string, string>();

/** Whether a commit is from before the phone files left git, so its copies are what someone committed, not a build's. */
export function holdsPhoneFiles(root: string, commit: string): boolean {
  const held = git(root, ["ls-tree", "-r", "-z", "--name-only", "--full-tree", commit, "--", "ios", "android"]);
  return held.split("\0").some(isPhoneFile);
}

function versionTree(root: string, commit: string, inPlace: boolean): string {
  if (holdsPhoneFiles(root, commit)) return git(root, ["rev-parse", `${commit}^{tree}`]).trim();
  if (inPlace) {
    writePhoneFiles(root, "pipe");
    return withWritten(root, commit, root);
  }
  const folder = mkdtempSync(join(tmpdir(), "phone-files-"));
  const checkout = join(folder, "checkout");
  try {
    git(root, ["worktree", "add", "--quiet", "--detach", checkout, commit]);
    install(root, checkout, commit);
    // Its own command, so its own list of generators.
    execFileSync(process.execPath, ["scripts/phone-files.ts"], {
      cwd: checkout,
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 64 * 1024 * 1024,
    });
    return withWritten(root, commit, checkout);
  } finally {
    if (existsSync(checkout)) git(root, ["worktree", "remove", "--force", checkout]);
    rmSync(folder, { recursive: true, force: true });
  }
}

/**
 * A change's version as the choosers compare it: the trees of the commit where
 * `head` left `from`, and of `head`. One commit differs from itself in no file,
 * so nothing is written for it: phone.yml's release call compares HEAD with
 * HEAD. With `sincePass`, the version is merged with the pass's, so both sides
 * need their files all the same. A checked-out `head` has its files left
 * written in `root`.
 */
export function phoneVersion(
  root: string,
  from: string,
  head: string,
  { sincePass = false } = {},
): { point: string; head: string } {
  const commit = (ref: string) => git(root, ["rev-parse", `${ref}^{commit}`]).trim();
  const point = git(root, ["merge-base", from, head]).trim();
  if (!sincePass && point === commit(head)) return { point, head: point };
  const checkedOut = commit(head) === commit("HEAD");
  const tree = (ref: string) => phoneTree(root, ref, { inPlace: checkedOut && commit(ref) === commit("HEAD") });
  return { point: tree(point), head: tree(head) };
}

/**
 * The phone files that differ between `from` and the checked-out HEAD, as the
 * choosers read them now that git holds none: `paths` names them, and `before`
 * and `after` are the trees `git diff` compares for one file's lines. HEAD's
 * files are left written in `root`.
 */
export function phoneChange(root: string, from: string): { before: string; after: string; paths: string[] } {
  const { point: before, head: after } = phoneVersion(root, from, "HEAD");
  const paths = git(root, ["diff", "--name-only", "--no-renames", "-z", before, after]).split("\0").filter(isPhoneFile);
  return { before, after, paths };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--list")) process.stdout.write(writtenPhoneFiles(ROOT).map((path) => `${path}\0`).join(""));
  else if (process.env.INFINITARY_PHONE_FILES === "skip")
    console.log("INFINITARY_PHONE_FILES=skip: the phone's generated files are left as they are.");
  else if (process.argv.includes("--install")) {
    try {
      writePhoneFiles();
    } catch (error) {
      // A failed generator has said why above; a failed git command says it only here.
      console.warn(error instanceof Error ? error.message : String(error));
      console.warn("The phone's generated files were not written. Run node scripts/phone-files.ts to write them before building a phone app.");
    }
  } else if (!process.argv.includes("--if-none") || !writtenPhoneFiles(ROOT).length) writePhoneFiles();
}
