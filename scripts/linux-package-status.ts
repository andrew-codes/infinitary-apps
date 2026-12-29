import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchVersion, statusApi, tokenEnv } from "./change-status.ts";

/**
 * The commit status that holds a pushed branch which edits how the Linux
 * packages are made or checked until linux-packages.yml passed at its version
 * (docs/testing/linux-package-status.md). It exists because
 * INF-16590 changed how the package checks install, asked for no run, and its
 * first real run was an alpha.
 *
 *   node scripts/linux-package-status.ts --base <change base>
 *
 * ci.yml's `journeys-list`: when the change touches a file below and no
 * earlier version's pass still holds, write `packages` (the status
 * description) and `packages-head` to the step's outputs, for ci.yml's
 * `hold-for-packages` to post the status failed; post success when an earlier
 * pass holds; post nothing otherwise. linux-packages.yml posts the success.
 *
 * No package is imported: a held batch's fix runs this with no install.
 */

export const STATUS = "Linux packages the change requests";

/**
 * The files that make or check the Linux packages; a path ending in a slash
 * stands for everything under it (docs/linux-packages.md, "The checks").
 */
export const PACKAGE_FILES = [
  "electron-builder.yml",
  "electron-builder.linux.yml",
  "packaging/linux/",
  "packaging/build/linux-icons/",
  "scripts/check-linux-package.sh",
  "scripts/linux-store-case.sh",
  "scripts/apt-next-mirror.sh",
  "scripts/package-check-attempts.sh",
  "scripts/fetch-published-linux-packages.sh",
  "scripts/linux-package-sums.ts",
  "scripts/linux-recipes.ts",
  ".github/workflows/linux-packages.yml",
  ".github/workflows/check-images.yml",
  ".github/actions/linux-packages/",
  ".github/actions/linux-check-image/",
  ".github/actions/electron-download/zips.mjs",
  ".github/actions/electron-builder-tools/",
  "src/main/linuxStartup.ts",
  "tests/installed/",
  "playwright.installed.config.ts",
];

/** The sections of electron-builder.yml no Linux package reads. */
const MAC_SECTIONS = ["mac", "dmg"];

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

export function listed(file: string): boolean {
  return PACKAGE_FILES.some((entry) => (entry.endsWith("/") ? file.startsWith(entry) : file === entry));
}

/**
 * electron-builder.yml without its Mac sections: each runs from its key in the
 * first column through the indented and blank lines under it.
 */
export function withoutMacSections(yaml: string): string {
  let skipping = false;
  return yaml
    .split("\n")
    .filter((line) => {
      if (/^\S/.test(line)) skipping = MAC_SECTIONS.some((key) => line.startsWith(`${key}:`));
      return !skipping && line.trim() !== "";
    })
    .join("\n");
}

/**
 * The listed files that differ between two versions, read tree to tree. A file
 * moved away from a listed path counts as removed from it.
 */
export function packageFilesChanged(base: string, head: string, root = ROOT, env?: NodeJS.ProcessEnv): string[] {
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 });
  const changed = git("diff", "--name-only", "--no-renames", "-z", base, head).split("\0").filter(Boolean);
  return changed.filter((file) => {
    if (!listed(file)) return false;
    if (file !== "electron-builder.yml") return true;
    const at = (version: string) => withoutMacSections(git("show", `${version}:${file}`));
    return at(base) !== at(head);
  });
}

/** The status description, which names the request to make. */
export function holding(files: readonly string[]): string {
  const more = files.length > 1 ? ` and ${files.length - 1} more` : "";
  return `Request linux-packages.yml on this branch: the change edits ${files[0]}${more}`.slice(0, 140);
}

async function branch(base: string): Promise<void> {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
  const head = git("rev-parse", "HEAD");
  // The blobless checkout fetches electron-builder.yml's old versions on
  // demand, so these reads carry the run's token.
  const signedIn = process.env.GITHUB_TOKEN ? tokenEnv(process.env.GITHUB_TOKEN) : undefined;
  const files = packageFilesChanged(base, head, ROOT, signedIn);
  if (files.length === 0) {
    console.log("The change edits nothing that makes or checks the Linux packages, so no status holds it.");
    return;
  }
  console.log(`The change edits ${files.length} files that make or check the Linux packages:\n${files.join("\n")}`);
  const github = statusApi(STATUS, "linux-packages.yml");
  // A request that finished before this step already proved this version.
  if ((await github.status(head))?.state === "success") {
    console.log(`"${STATUS}" already reads success on ${head}.`);
    return;
  }
  const branchName = process.env.GITHUB_REF_NAME ?? git("rev-parse", "--abbrev-ref", "HEAD");
  try {
    const kept = await keptPass(github, branchName, head, signedIn);
    if (kept) {
      console.log(`${kept.description} (${kept.link}).`);
      await github.post(head, "success", kept.description, kept.link);
      return;
    }
  } catch (error) {
    // An earlier pass that cannot be read is no pass: the change asks for its request again.
    console.log(`Could not read an earlier pass, so none holds: ${error instanceof Error ? error.message : String(error)}`);
  }
  // A request that passed while the earlier pass was weighed has marked this version already.
  if ((await github.status(head))?.state === "success") {
    console.log(`"${STATUS}" turned success on ${head} meanwhile.`);
    return;
  }
  console.log(`No pass holds at ${head}: the branch check's last job holds it until linux-packages.yml passes.`);
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, `packages=${holding(files)}\npackages-head=${head}\n`);
}

/**
 * The newest earlier pass on the branch, when the files that differ from the
 * passed version hold none that makes or checks the packages; an older one
 * differs from this version by more, so only the newest is weighed.
 */
async function keptPass(
  github: ReturnType<typeof statusApi>,
  branchName: string,
  head: string,
  env: NodeJS.ProcessEnv | undefined,
): Promise<{ description: string; link: string } | undefined> {
  for (const run of await github.passingRequests(branchName)) {
    if (run.head_sha === head) continue;
    // A request that packaged another version than its own marks none.
    const proof = await github.status(run.head_sha);
    if (proof?.state !== "success") continue;
    if (!fetchVersion(ROOT, run.head_sha, github.token)) {
      console.log(`The passed version ${run.head_sha} can no longer be fetched, so its pass cannot be read.`);
      return undefined;
    }
    const since = packageFilesChanged(run.head_sha, head, ROOT, env);
    if (since.length === 0)
      return {
        description: `Linux packages passed at ${run.head_sha.slice(0, 7)}; nothing that makes them changed since`,
        link: proof.target_url ?? run.html_url,
      };
    console.log(`The pass at ${run.head_sha} does not hold; changed since:\n${since.join("\n")}`);
    return undefined;
  }
  return undefined;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [flag, base] = process.argv.slice(2);
  if (flag !== "--base" || !base) throw new Error("Name the change's base: --base <ref>");
  await branch(base);
}
