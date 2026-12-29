import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FOLDER_WORKTREE_REF } from "@shared/files";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { folderDigest as digest } from "../../../tests/helpers/folderDigest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { git } from "../workspace/git";
import { bundleFolder, landFolder, lookFolder } from "./folderBundle";

// Integration budget (docs/test-cohorts.md): each case runs real git on a
// folder, its bundle and the copy made from it.
vi.setConfig({ testTimeout: 15_000 });

// A copy checks out under the home's own git settings, as any clone does, so
// Git for Windows' system core.autocrlf writes CRLF where the folder holds LF.
// With no system or global settings, a copy's bytes are git's alone.
beforeEach(() => {
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  vi.stubEnv(
    "GIT_CONFIG_GLOBAL",
    join(scratchDir("infinitary-folder-bundle-config-"), "gitconfig"),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
});

/**
 * The outside request's ask (INF-15297's approved plan, part folder-elsewhere):
 * a folder on another computer, with no remote, added as a project. That
 * computer bundles every branch and tag with the files git does not ignore
 * that differ from its checkout; the copy is made from the bundle; the
 * folder itself is never written.
 */

const AUTHOR = ["-c", "user.name=Sam Rivera", "-c", "user.email=sam@example.com"];

async function commit(dir: string, message: string): Promise<void> {
  await git(dir, ["add", "-A"]);
  await git(dir, [...AUTHOR, "commit", "-q", "-m", message]);
}

/** A web project on the other computer as a person leaves it mid-work: two branches, a tag, edits not committed, a secret git ignores. */
async function websiteFolder(root: string): Promise<string> {
  const folder = join(root, "website");
  mkdirSync(folder);
  await git(folder, ["init", "-q", "-b", "main"]);
  writeFileSync(join(folder, ".gitignore"), ".env\nnode_modules/\n");
  writeFileSync(join(folder, "index.html"), "<h1>Bakery</h1>\n");
  writeFileSync(join(folder, "menu.html"), "<ul><li>Bread</li></ul>\n");
  await commit(folder, "feat: the bakery's first page");
  await git(folder, ["tag", "v1"]);
  await git(folder, ["switch", "-q", "-c", "idea"]);
  writeFileSync(join(folder, "hours.html"), "<p>Open 7 to 3</p>\n");
  await commit(folder, "feat: opening hours");
  await git(folder, ["switch", "-q", "main"]);
  writeFileSync(join(folder, "index.html"), "<h1>Bakery on Main Street</h1>\n");
  await git(folder, ["rm", "-q", "menu.html"]);
  writeFileSync(join(folder, "contact.html"), "<p>Call us</p>\n");
  writeFileSync(join(folder, ".env"), "STRIPE_KEY=sk_test_kept_there\n");
  mkdirSync(join(folder, "node_modules"));
  writeFileSync(join(folder, "node_modules", "left.js"), "module.exports = 1;\n");
  return folder;
}

/** Bundles `folder` and makes its copy at `target`, as the home does with what the other computer sends. */
async function bringOver(folder: string, root: string, target: string) {
  const file = join(root, "folder.bundle");
  const made = await bundleFolder(folder, join(root, "work"), file);
  const { bundled, ...rest } = made;
  await landFolder(target, rest, bundled ? file : undefined, rest.facts.remotes);
  return made;
}

async function refs(dir: string): Promise<string[]> {
  return (await git(dir, ["for-each-ref", "--format=%(refname)"])).split("\n").filter(Boolean);
}

describe("bringing a folder over from the computer it is on", () => {
  it("brings every branch and tag and the changed files as uncommitted changes, leaves ignored files, and writes nothing into the folder", async () => {
    const root = scratchDir("infinitary-folder-bundle-");
    const folder = await websiteFolder(root);
    const before = digest(folder);
    const target = join(root, "projects", "website");
    mkdirSync(join(root, "projects"));

    const made = await bringOver(folder, root, target);

    expect(digest(folder)).toEqual(before);
    expect(made.facts).toEqual({
      folder,
      name: "website",
      git: true,
      branch: "main",
      remotes: [],
    });
    expect(await refs(target)).toEqual(["refs/heads/idea", "refs/heads/main", "refs/tags/v1"]);
    expect(await git(target, ["symbolic-ref", "--short", "HEAD"])).toBe("main");
    expect(await git(target, ["rev-parse", "main"])).toBe(await git(folder, ["rev-parse", "main"]));
    expect(await git(target, ["rev-parse", "idea"])).toBe(await git(folder, ["rev-parse", "idea"]));
    expect((await git(target, ["status", "--porcelain"], { trim: false })).split("\n")).toEqual([
      " M index.html",
      " D menu.html",
      "?? contact.html",
      "",
    ]);
    expect(readFileSync(join(target, "index.html"), "utf8")).toBe(
      "<h1>Bakery on Main Street</h1>\n",
    );
    expect(existsSync(join(target, ".env"))).toBe(false);
    expect(existsSync(join(target, "node_modules"))).toBe(false);
    expect(await git(target, ["remote"])).toBe("");
  });

  it("keeps the folder's remotes, without a sign-in in their address", async () => {
    const root = scratchDir("infinitary-folder-bundle-remote-");
    const folder = await websiteFolder(root);
    await git(folder, [
      "remote",
      "add",
      "origin",
      "https://sam:ghp_secret@github.com/bakery/website.git",
    ]);
    const target = join(root, "website-copy");

    const made = await bringOver(folder, root, target);

    expect(made.facts.remotes).toEqual([
      { name: "origin", url: "https://github.com/bakery/website.git" },
    ]);
    expect(await git(target, ["remote", "get-url", "origin"])).toBe(
      "https://github.com/bakery/website.git",
    );
  });

  it("brings a folder without git as one commit on main through a git folder outside it, following its .gitignore", async () => {
    const root = scratchDir("infinitary-folder-bundle-plain-");
    const folder = join(root, "recipes");
    mkdirSync(join(folder, "cakes"), { recursive: true });
    writeFileSync(join(folder, "cakes", "lemon.md"), "# Lemon cake\n");
    writeFileSync(join(folder, ".gitignore"), "*.log\n");
    writeFileSync(join(folder, "oven.log"), "preheated\n");
    const before = digest(folder);
    const target = join(root, "recipes-copy");

    const made = await bringOver(folder, root, target);

    expect(digest(folder)).toEqual(before);
    expect(existsSync(join(folder, ".git"))).toBe(false);
    expect(made.facts.git).toBe(false);
    expect(made.branch).toBe("main");
    expect(await git(target, ["ls-files"])).toBe(".gitignore\ncakes/lemon.md");
    expect(await git(target, ["status", "--porcelain"])).toBe("");
    expect(existsSync(join(target, "oven.log"))).toBe(false);
  });

  it("brings a detached checkout at its commit, and a repository with no commit yet with its files", async () => {
    const root = scratchDir("infinitary-folder-bundle-detached-");
    const folder = await websiteFolder(root);
    await git(folder, ["stash", "-q", "-u"]);
    const tagged = await git(folder, ["rev-parse", "v1"]);
    await git(folder, ["-c", "advice.detachedHead=false", "checkout", "-q", "v1"]);
    const detachedCopy = join(root, "detached-copy");

    const detached = await bringOver(folder, root, detachedCopy);

    expect(detached.branch).toBeNull();
    expect(await git(detachedCopy, ["rev-parse", "HEAD"])).toBe(tagged);
    expect(await git(detachedCopy, ["status", "--porcelain"])).toBe("");

    const fresh = join(root, "fresh");
    mkdirSync(fresh);
    await git(fresh, ["init", "-q", "-b", "trunk"]);
    writeFileSync(join(fresh, "notes.md"), "first notes\n");
    const freshCopy = join(root, "fresh-copy");

    const unborn = await bringOver(fresh, root, freshCopy);

    expect(unborn).toMatchObject({ branch: "trunk", head: null });
    expect(await git(freshCopy, ["symbolic-ref", "--short", "HEAD"])).toBe("trunk");
    expect(await git(freshCopy, ["status", "--porcelain"])).toBe("?? notes.md");
    expect(await refs(freshCopy)).toEqual([]);
  });

  it("leaves no bundle ref in the copy and nothing of its own git folder behind", async () => {
    const root = scratchDir("infinitary-folder-bundle-clean-");
    const folder = await websiteFolder(root);
    const target = join(root, "copy");

    const made = await bringOver(folder, root, target);

    expect(made.worktree).not.toBeNull();
    expect(await refs(target)).not.toContain(FOLDER_WORKTREE_REF);
    expect(existsSync(join(root, "work"))).toBe(false);
  });

  it("refuses a folder inside another repository, and removes a copy whose making failed", async () => {
    const root = scratchDir("infinitary-folder-bundle-refused-");
    const folder = await websiteFolder(root);
    mkdirSync(join(folder, "assets"));

    await expect(lookFolder(join(folder, "assets"))).rejects.toThrow(
      "is inside another git repository: add the folder at its top instead.",
    );

    const file = join(root, "folder.bundle");
    const { bundled: _bundled, ...made } = await bundleFolder(folder, join(root, "work"), file);
    const target = join(root, "copy");
    await expect(
      landFolder(target, made, join(root, "no-such.bundle"), made.facts.remotes),
    ).rejects.toThrow();
    expect(existsSync(target)).toBe(false);
  });
});
