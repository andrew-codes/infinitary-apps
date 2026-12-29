import { existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isFileOrderChannel } from "@shared/files";
import { afterEach, describe, expect, it, vi } from "vitest";
import { folderDigest } from "../../../tests/helpers/folderDigest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { Computer } from "../computers/computers";
import { deviceFolders, FOLDER_BUNDLE_CHANGE, folderComputersOf } from "../computers/folders";
import { FileReach } from "../files/fileReach";
import { readCopy } from "../files/fileRouter";
import { openInMemoryDatabase } from "../storage/db";
import { git } from "./git";
import { RepoRegistry } from "./repoRegistry";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Integration budget (docs/test-cohorts.md): each case bundles a real folder and makes its copy.
vi.setConfig({ testTimeout: 15_000 });

/**
 * The outside request's ask (INF-15297's approved plan, part folder-elsewhere):
 * a folder that exists only on another computer, with no remote, added as a
 * project. That computer is a files reach over its own home folder, asked
 * over a link that carries JSON as the helper's does (`run.ts`).
 */

const MINI = { id: "mini", name: "Mac mini" };

const AUTHOR = ["-c", "user.name=Sam Rivera", "-c", "user.email=sam@example.com"];

type Standing = { reach: ReturnType<Computer["reach"]>; lists: boolean };

/**
 * The other computer and the home's registry, its projects in the fleet
 * root. `signIns` names that computer's own sign-in folder, under its home.
 */
function world(standing: Standing = { reach: "in-reach", lists: true }, signIns?: string) {
  const home = scratchDir("infinitary-elsewhere-mini-home-");
  const reach = new FileReach({
    home,
    protectedPlaces: signIns ? [join(home, signIns)] : [],
    stagingDir: join(scratchDir("infinitary-elsewhere-mini-staging-"), "set-aside"),
  });
  const folders = deviceFolders(async (channel, args) => {
    if (!isFileOrderChannel(channel)) throw new Error(`${channel} is not a file order`);
    return JSON.parse(JSON.stringify(await reach.answer(channel, args)));
  });
  const port = {
    at: (id: string | null) =>
      ({
        id,
        reach: () => standing.reach,
        supports: (change: string) => standing.lists && change === FOLDER_BUNDLE_CHANGE,
        folders,
      }) as unknown as Computer,
  };
  const fleetRoot = scratchDir("infinitary-elsewhere-fleet-");
  const registry = new RepoRegistry(openInMemoryDatabase(), fleetRoot, {
    appDataDir: scratchDir("infinitary-elsewhere-app-data-"),
  });
  const landing = scratchDir("infinitary-elsewhere-landing-");
  registry.bindFolders(
    folderComputersOf(port, () => [MINI]),
    async (read, copy, from) => {
      const file = join(landing, String(copy.sha256));
      await readCopy(read, copy, file, from);
      return file;
    },
  );
  closes.push(() => reach.close());
  return { home, registry, fleetRoot, standing };
}

const closes: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closes.splice(0)) await close();
});

/** A bakery's site on the other computer, mid-work: a second branch, a tag, edits not committed, a secret git ignores. */
async function bakery(home: string): Promise<string> {
  const folder = join(home, "code", "bakery");
  mkdirSync(folder, { recursive: true });
  await git(folder, ["init", "-q", "-b", "main"]);
  writeFileSync(join(folder, ".gitignore"), ".env\n");
  writeFileSync(join(folder, "index.html"), "<h1>Bakery</h1>\n");
  await git(folder, ["add", "-A"]);
  await git(folder, [...AUTHOR, "commit", "-q", "-m", "feat: the bakery's first page"]);
  await git(folder, ["tag", "v1"]);
  await git(folder, ["branch", "idea"]);
  writeFileSync(join(folder, "index.html"), "<h1>Bakery on Main Street</h1>\n");
  writeFileSync(join(folder, "hours.html"), "<p>Open 7 to 3</p>\n");
  writeFileSync(join(folder, ".env"), "STRIPE_KEY=sk_test_kept_there\n");
  return folder;
}

describe("adding a folder on another computer as a project", () => {
  it("copies it into the projects folder with every branch, tag and change, and leaves the folder there as it is", async () => {
    const { home, registry, fleetRoot } = world();
    // That computer answers with the folder's real path (macOS temp folders sit under /private).
    // The native form resolves a Windows short name (RUNNER~1) as the folder's
    // own reading of the path does; the plain one keeps it.
    const folder = realpathSync.native(await bakery(home));
    const before = folderDigest(folder);
    const spec = { kind: "adopt" as const, path: "~/code/bakery", computer: MINI.id };

    expect(await registry.check(spec)).toEqual({
      name: "bakery",
      origin: null,
      host: null,
      startsGit: false,
      from: { computer: "Mac mini", folder, git: true },
    });
    const added = await registry.setup(spec);

    expect(folderDigest(folder)).toEqual(before);
    expect(added).toMatchObject({
      created: true,
      copiedFrom: { computer: "Mac mini", folder },
      repo: { name: "bakery", setupKind: "adopt", origin: null, delivery: "local-only" },
    });
    const copy = added.repo.path;
    expect(copy).toBe(join(fleetRoot, "bakery"));
    expect(await git(copy, ["for-each-ref", "--format=%(refname)"])).toBe(
      "refs/heads/idea\nrefs/heads/main\nrefs/tags/v1",
    );
    expect(await git(copy, ["status", "--porcelain"], { trim: false })).toBe(
      " M index.html\n?? hours.html\n",
    );
    expect(existsSync(join(copy, ".env"))).toBe(false);
    expect(await git(copy, ["remote"])).toBe("");
  });

  it("keeps the folder's origin, and answers a folder whose origin a project already has as that project", async () => {
    const { home, registry } = world();
    const folder = await bakery(home);
    await git(folder, ["remote", "add", "origin", "https://github.com/bakery/site.git"]);
    const spec = { kind: "adopt" as const, path: folder, computer: MINI.id };

    const added = await registry.setup(spec);

    expect(added.repo).toMatchObject({
      origin: "https://github.com/bakery/site.git",
      delivery: "direct-pr",
    });
    expect(await git(added.repo.path, ["remote", "get-url", "origin"])).toBe(
      "https://github.com/bakery/site.git",
    );
    expect(await registry.check(spec)).toEqual({ existing: added.repo });
    expect(await registry.setup(spec)).toEqual({ repo: added.repo, created: false });
  });

  // The captain's answer on this change's review (path-remote): a remote that
  // is a folder on that computer stays as a second remote, and the project
  // starts with Local merge.
  it("keeps an origin that is a folder on that computer as a second remote, and starts the project with Local merge", async () => {
    const { home, registry } = world();
    const folder = await bakery(home);
    const bare = join(home, "backups", "bakery.git");
    await git(home, ["init", "-q", "--bare", bare]);
    await git(folder, ["remote", "add", "origin", bare]);
    const spec = { kind: "adopt" as const, path: folder, computer: MINI.id };

    expect(await registry.check(spec)).toMatchObject({
      origin: null,
      from: { folderOrigin: { name: "origin-on-mac-mini", url: bare } },
    });
    const added = await registry.setup(spec);

    expect(added.repo).toMatchObject({ origin: null, delivery: "local-only" });
    expect(await git(added.repo.path, ["remote"])).toBe("origin-on-mac-mini");
    expect(await git(added.repo.path, ["remote", "get-url", "origin-on-mac-mini"])).toBe(bare);
  });

  it("refuses a path that is a file there, and makes nothing", async () => {
    const { home, registry, fleetRoot } = world();
    await bakery(home);
    await expect(
      registry.setup({ kind: "adopt", path: "~/code/bakery/index.html", computer: MINI.id }),
    ).rejects.toThrow(
      "~/code/bakery/index.html is a file, not a folder: name the project's folder.",
    );
    expect(readdirSync(fleetRoot)).toEqual([]);
  });

  it("refuses a folder that holds that computer's own sign-ins, or a sign-in file among its changes, and makes nothing", async () => {
    const { home, registry, fleetRoot } = world(undefined, ".claude");
    mkdirSync(join(home, ".claude"));
    writeFileSync(join(home, ".claude", "settings.json"), "{}\n");
    await expect(registry.setup({ kind: "adopt", path: "~", computer: MINI.id })).rejects.toThrow(
      "~ holds the app's own sign-ins or keys, which are never copied: name a folder that does not hold them.",
    );
    const folder = await bakery(home);
    writeFileSync(join(folder, ".credentials.json"), '{"token":"kept-there"}\n');
    await expect(
      registry.setup({ kind: "adopt", path: "~/code/bakery", computer: MINI.id }),
    ).rejects.toThrow("holds the app's own sign-ins or keys");
    expect(readdirSync(fleetRoot)).toEqual([]);
  });

  it("refuses a computer out of reach or on an older Infinitary in words that say what passes, and makes nothing", async () => {
    const out = world({ reach: "out-of-reach", lists: true });
    await bakery(out.home);
    await expect(
      out.registry.setup({ kind: "adopt", path: "~/code/bakery", computer: MINI.id }),
    ).rejects.toThrow("Mac mini is out of reach now; add its folder once it is back in reach.");
    const older = world({ reach: "in-reach", lists: false });
    await bakery(older.home);
    await expect(
      older.registry.check({ kind: "adopt", path: "~/code/bakery", computer: MINI.id }),
    ).rejects.toThrow(
      "Infinitary on Mac mini must be updated before a folder there can be added as a project.",
    );
    await expect(
      older.registry.setup({ kind: "adopt", path: "~/code/bakery", computer: "studio" }),
    ).rejects.toThrow("No computer that runs work has the id studio");
    expect(readdirSync(out.fleetRoot)).toEqual([]);
    expect(readdirSync(older.fleetRoot)).toEqual([]);
  });
});
