import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { formats, repositoryTrip } from "../../../tests/helpers/repositoryTrip";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { cloneProject } from "./clone";
import { APP_GIT_IDENTITY, git } from "./git";

/**
 * The one clone both computers make of a project (docs/helper.md, "One
 * rule on every computer"): what each kind of clone holds, and the one
 * answer an empty remote gets. Real git against a bare
 * repository on disk; nothing reaches the network.
 */

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Real git, watched: what the clone asked `git()` for.
vi.mock("./git", async (importOriginal) => {
  const real = await importOriginal<typeof import("./git")>();
  return { ...real, git: vi.fn(real.git) };
});

const TIMEOUT_MS = 60_000;

type ObjectFormat = "sha1" | "sha256";

/**
 * A project where it lives: `main` and `docs` branches and a `v1` tag, its
 * objects in `format` whatever this computer's git makes by default.
 */
async function origin(format: ObjectFormat = "sha1") {
  const root = scratchDir("infinitary-clone-");
  const bare = join(root, "origin.git");
  const made = ["--quiet", `--object-format=${format}`, "--initial-branch=main"];
  await git(root, ["init", ...made, "--bare", bare]);
  const seed = join(root, "seed");
  await git(root, ["init", ...made, seed]);
  await git(seed, ["remote", "add", "origin", bare]);
  writeFileSync(join(seed, "README.md"), "# website\n");
  await git(seed, ["add", "-A"]);
  await git(seed, [...APP_GIT_IDENTITY, "commit", "-q", "-m", "chore: start the website"]);
  const trip = await repositoryTrip(seed);
  await git(seed, ["push", "--quiet", "--mirror", "origin"]);
  return { root, bare, ...trip };
}

describe("the one clone of a project", () => {
  it.each(formats)(
    "gives the home every %s branch and tag, with the default branch checked out tracking origin",
    async (format) => {
      const { root, bare, main } = await origin(format);
      const dir = join(root, "home");
      expect(await cloneProject(bare, dir, { bare: false, timeoutMs: TIMEOUT_MS })).toEqual({
        empty: false,
      });
      expect(await git(dir, ["symbolic-ref", "--short", "HEAD"])).toBe("main");
      expect(await git(dir, ["rev-parse", "HEAD"])).toBe(main);
      expect(await git(dir, ["rev-parse", "--abbrev-ref", "main@{upstream}"])).toBe("origin/main");
      expect(await git(dir, ["rev-parse", "origin/docs"])).toBe(main);
      expect(await git(dir, ["rev-parse", "v1^{commit}"])).toBe(main);
      expect(await git(dir, ["symbolic-ref", "refs/remotes/origin/HEAD"])).toBe(
        "refs/remotes/origin/main",
      );
      expect(await git(dir, ["status", "--short"])).toBe("");
    },
  );

  it.each(formats)(
    "gives a computer that runs work a bare %s repository holding the default branch alone",
    async (format) => {
      const { root, bare, main } = await origin(format);
      const dir = join(root, "there.git");
      expect(await cloneProject(bare, dir, { bare: true, timeoutMs: TIMEOUT_MS })).toEqual({
        empty: false,
      });
      expect(await git(dir, ["rev-parse", "--is-bare-repository"])).toBe("true");
      expect(await git(dir, ["rev-parse", "--show-object-format"])).toBe(format);
      expect(await git(dir, ["symbolic-ref", "HEAD"])).toBe("refs/heads/main");
      expect(await git(dir, ["for-each-ref", "--format=%(refname) %(objectname)"])).toBe(
        [
          `refs/heads/main ${main}`,
          `refs/remotes/origin/HEAD ${main}`,
          `refs/remotes/origin/main ${main}`,
        ].join("\n"),
      );
    },
  );

  // A first clone on Windows failed with EBUSY: the cleanup `git()` starts
  // behind a fetch unless told not to (gitCleanup.integration.test.ts) was
  // still working inside the clone's folder when the clone was renamed into
  // place, which Windows refuses.
  it("tells git() to start no cleanup behind a bare clone's fetch", async () => {
    const { root, bare } = await origin();
    const dir = join(root, "there.git");
    vi.mocked(git).mockClear();
    await cloneProject(bare, dir, { bare: true, timeoutMs: TIMEOUT_MS });
    const fetches = vi.mocked(git).mock.calls.filter(([, args]) => args[0] === "fetch");
    expect(fetches).toHaveLength(1);
    expect(fetches[0]?.[0]).toBe(dir);
    expect(fetches[0]?.[1]).toContain("--no-auto-maintenance");
  });

  // Outside issue #2119: a computer that runs work could not start a task in a
  // project whose repository uses SHA-256, as git fetches only between
  // repositories of one object format. A git that makes SHA-256 repositories
  // by default must not fail every SHA-1 project the same way.
  it("keeps a SHA-1 project's clone in SHA-1 on a computer whose git makes SHA-256 repositories", async () => {
    const { root, bare, main } = await origin("sha1");
    const dir = join(root, "there.git");
    const before = process.env.GIT_DEFAULT_HASH;
    process.env.GIT_DEFAULT_HASH = "sha256";
    try {
      const plain = join(scratchDir("infinitary-clone-default-"), "plain.git");
      await git(root, ["init", "--quiet", "--bare", plain]);
      expect(await git(plain, ["rev-parse", "--show-object-format"])).toBe("sha256");
      expect(await cloneProject(bare, dir, { bare: true, timeoutMs: TIMEOUT_MS })).toEqual({
        empty: false,
      });
    } finally {
      if (before === undefined) delete process.env.GIT_DEFAULT_HASH;
      else process.env.GIT_DEFAULT_HASH = before;
    }
    expect(await git(dir, ["rev-parse", "--show-object-format"])).toBe("sha1");
    expect(await git(dir, ["rev-parse", "refs/heads/main"])).toBe(main);
  });

  it.each([false, true])(
    "answers an empty remote as empty, bare %s, with nothing fetched",
    async (bareClone) => {
      const root = scratchDir("infinitary-clone-empty-");
      const empty = join(root, "empty.git");
      await git(root, ["init", "--quiet", "--bare", "--initial-branch=main", empty]);
      const dir = join(root, "copy");
      expect(await cloneProject(empty, dir, { bare: bareClone, timeoutMs: TIMEOUT_MS })).toEqual({
        empty: true,
      });
      expect(await git(dir, ["for-each-ref"])).toBe("");
      expect(await git(dir, ["remote", "get-url", "origin"])).toBe(empty);
    },
  );

  it("names the home's unborn branch as the empty remote does, tracking origin", async () => {
    const root = scratchDir("infinitary-clone-empty-");
    const empty = join(root, "empty.git");
    await git(root, ["init", "--quiet", "--bare", "--initial-branch=trunk", empty]);
    const dir = join(root, "home");
    await cloneProject(empty, dir, { bare: false, timeoutMs: TIMEOUT_MS });
    expect(await git(dir, ["symbolic-ref", "--short", "HEAD"])).toBe("trunk");
    expect(await git(dir, ["config", "branch.trunk.remote"])).toBe("origin");
    expect(await git(dir, ["config", "branch.trunk.merge"])).toBe("refs/heads/trunk");
  });

  it("refuses a remote with branches but no default branch, and leaves no folder behind", async () => {
    const { root, bare } = await origin();
    await git(bare, ["symbolic-ref", "HEAD", "refs/heads/gone"]);
    const dir = join(root, "copy");
    await expect(cloneProject(bare, dir, { bare: false, timeoutMs: TIMEOUT_MS })).rejects.toThrow(
      "The project's origin declares no default branch.",
    );
    expect(existsSync(dir)).toBe(false);
  });
});
