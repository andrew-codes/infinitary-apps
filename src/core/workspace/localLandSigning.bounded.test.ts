import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appPathsFor } from "../paths";
import * as gitCommands from "./git";
import { WorkspaceService } from "./workspaceService";

/**
 * The rule (outside issue #948, whose local merges went in unsigned): in a
 * project set to sign its commits, a local merge that writes a merge commit
 * writes it signed, or changes neither the branch nor the folder and says
 * that signing stopped it. A project that does not sign merges as before.
 *
 * A bounded check: every way below for a signer to answer, by where the
 * merge is written, by the project's own setting, by whether main moved.
 * Real git signs with an SSH key made for the case, and git's own
 * `verify-commit` reads each signature.
 */

// Integration budget (docs/test-cohorts.md): real git on every case.
vi.setConfig({ testTimeout: 15_000 });

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

beforeEach(() => {
  // The run holds signing off over every project's own setting (tests/helpers/runnerGitSettings.ts).
  for (const name of Object.keys(process.env))
    if (/^GIT_CONFIG_(COUNT|KEY_|VALUE_)/.test(name)) vi.stubEnv(name, undefined);
  vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
  // No key of the person's own is offered or asked for.
  vi.stubEnv("SSH_AUTH_SOCK", undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const git = gitCommands.git;

function write(root: string, path: string, content: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

/** Where the merge is written; a git before 2.38 cannot write a merge's tree beside the folder. */
const PLACES = {
  "in the folder": { folder: "main", oldGit: false },
  "in the folder, by a git before 2.38": { folder: "main", oldGit: true },
  "beside the folder": { folder: "notes", oldGit: false },
} as const;
type Place = keyof typeof PLACES;
const places = Object.keys(PLACES) as Place[];

const SIGNERS = ["signs", "has no key", "never answers"] as const;
type Signer = (typeof SIGNERS)[number];

/**
 * A project whose task branch waits to go in. Its signer is `ssh-keygen`
 * behind a script that counts each signature asked for and first runs
 * `whileSigning`, as a person's own window would take its time.
 */
async function project(
  options: {
    place?: Place;
    signer?: Signer;
    setting?: "true" | "false" | "unset";
    mainMoved?: boolean;
    whileSigning?: string;
  } = {},
) {
  const { place = "in the folder", signer = "signs", setting = "true" } = options;
  const dir = scratchDir("infinitary-land-signing-");
  const keys = scratchDir("infinitary-land-signing-key-");
  const key = join(keys, "id");
  const asked = join(keys, "asked");
  const program = join(keys, "signer");
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "test", "-f", key]);
  write(keys, "allowed", `test@localhost ${readFileSync(`${key}.pub`, "utf8")}`);
  write(
    keys,
    "signer",
    `#!/bin/sh
case "$*" in *"-Y sign"*)
  echo asked >> '${asked}'
  ${
    signer === "never answers"
      ? "exec sleep 600"
      : (options.whileSigning ?? "").replaceAll("$DIR", `'${dir}'`)
  }
esac
exec ssh-keygen "$@"
`,
  );
  chmodSync(program, 0o755);

  await git(dir, ["init", "--quiet", "--initial-branch=main"]);
  for (const [name, value] of [
    ["user.name", "Test"],
    ["user.email", "test@localhost"],
    ["maintenance.auto", "false"],
    ["gpg.format", "ssh"],
    ["user.signingkey", signer === "has no key" ? join(keys, "gone") : key],
    ["gpg.ssh.program", program],
    ["gpg.ssh.allowedSignersFile", join(keys, "allowed")],
    ...(setting === "unset" ? [] : [["commit.gpgsign", setting]]),
  ] as [string, string][])
    await git(dir, ["config", name, value]);
  const commit = async (message: string) => {
    await git(dir, ["add", "--all"]);
    await git(dir, ["commit", "--quiet", "-m", message]);
  };
  write(dir, "chart.md", "old\n");
  await commit("docs: first chart");
  await git(dir, ["checkout", "--quiet", "-b", "task"]);
  write(dir, "chart.md", "new\n");
  write(dir, "added.md", "new\n");
  await commit("docs: new chart");
  const head = await git(dir, ["rev-parse", "HEAD"]);
  await git(dir, ["checkout", "--quiet", "main"]);
  if (options.mainMoved ?? true) {
    write(dir, "main-moved.md", "moved\n");
    await commit("docs: main moved");
  }
  const from = await git(dir, ["rev-parse", "main"]);
  if (PLACES[place].folder !== "main")
    await git(dir, ["checkout", "--quiet", "-b", PLACES[place].folder]);
  write(dir, "my draft.md", "half written\n");

  if (PLACES[place].oldGit)
    vi.spyOn(gitCommands, "git").mockImplementation(async (repo, args, opts) =>
      // An option git does not know exits 129, as `merge-tree --write-tree` does before 2.38.
      git(repo, args[0] === "merge-tree" ? ["merge-tree", "--not-an-option"] : args, opts),
    );
  const workspace = new WorkspaceService(
    appPathsFor(scratchDir("infinitary-land-signing-data-")),
    // A signer that answers gets the wait people get, so a slow host never cuts it off.
    signer === "never answers" ? { signingWaitMs: 500 } : {},
  );
  const land = () =>
    workspace.landTaskWork({ taskId: "task1234", cwd: dir, branch: "task", repoDir: dir });
  return {
    dir,
    head,
    from,
    land,
    timesAsked: () =>
      existsSync(asked) ? readFileSync(asked, "utf8").trim().split("\n").length : 0,
  };
}

/** The branch, the index and every file of the folder, with anything a merge left in `.git`. */
const folderOf = async (dir: string) => ({
  main: await git(dir, ["rev-parse", "main"]),
  head: await git(dir, ["symbolic-ref", "HEAD"]),
  index: await git(dir, ["ls-files", "--stage"]),
  status: await git(dir, ["status", "--porcelain"]),
  files: Object.fromEntries(
    readdirSync(dir)
      .filter((name) => name !== ".git")
      .map((name) => [name, readFileSync(join(dir, name), "utf8")]),
  ),
  gitFolder: readdirSync(join(dir, ".git")).filter((name) =>
    /^MERGE_|^infinitary-|\.lock$/.test(name),
  ),
});

const isSigned = (dir: string, commit: string) =>
  git(dir, ["verify-commit", commit]).then(
    () => true,
    () => false,
  );
const parentsOf = async (dir: string, commit: string) =>
  (await git(dir, ["log", "-1", "--format=%P", commit])).split(" ");

const signs = places.flatMap((place) => SIGNERS.map((signer) => ({ place, signer })));

describe("a project that signs its commits, whose main moved", () => {
  it.each(places)("gets a signed merge commit, written %s", async (place) => {
    const { dir, head, from, land, timesAsked } = await project({ place });

    const { mode, landed } = await land();
    expect(mode).toBe("merge");
    expect(landed).toEqual({ sha: await git(dir, ["rev-parse", "main"]), from });
    expect(await parentsOf(dir, "main")).toEqual([from, head]);
    expect(await isSigned(dir, "main")).toBe(true);
    expect(timesAsked()).toBe(1);
    expect(await git(dir, ["show", "main:chart.md"])).toBe("new");
    expect(await git(dir, ["status", "--porcelain"])).toBe('?? "my draft.md"');
  });

  it.each(signs.filter(({ signer }) => signer !== "signs"))(
    "changes nothing when its signer $signer, written $place",
    async ({ place, signer }) => {
      const { dir, land } = await project({ place, signer });
      const before = await folderOf(dir);

      await expect(land()).rejects.toMatchObject({
        name: "MergeNotSigned",
        unanswered: signer === "never answers",
      });
      expect(await folderOf(dir)).toEqual(before);
    },
  );
});

describe("a merge that needs no signature", () => {
  it.each(signs)(
    "fast-forwards while main has not moved, though its signer $signer, $place",
    async ({ place, signer }) => {
      const { dir, head, land, timesAsked } = await project({ place, signer, mainMoved: false });

      expect(await land()).toMatchObject({ mode: "fast-forward", landed: { sha: head } });
      expect(await git(dir, ["rev-parse", "main"])).toBe(head);
      expect(timesAsked()).toBe(0);
    },
  );

  it.each(
    signs.flatMap((one) => (["false", "unset"] as const).map((setting) => ({ ...one, setting }))),
  )(
    "goes in unsigned with commit.gpgsign $setting, though its signer $signer, $place",
    async ({ place, signer, setting }) => {
      const { dir, head, from, land, timesAsked } = await project({ place, signer, setting });

      expect(await land()).toMatchObject({ mode: "merge" });
      expect(await parentsOf(dir, "main")).toEqual([from, head]);
      expect(await isSigned(dir, "main")).toBe(false);
      expect(timesAsked()).toBe(0);
    },
  );
});

describe("what happens while the signer is asked", () => {
  it.each(places)("signs once though a git lock is held after it, written %s", async (place) => {
    const { dir, land, timesAsked } = await project({ place });
    const lock = join(dir, ".git/refs/heads/main.lock");
    const run = vi.mocked(gitCommands.git).getMockImplementation?.() ?? git;
    let held = false;
    vi.spyOn(gitCommands, "git").mockImplementation(async (repo, args, options) => {
      const moves =
        ["merge", "update-ref"].includes(args[0] ?? "") && !args.includes("--no-commit");
      if (!moves || held) return run(repo, args, options);
      held = true;
      writeFileSync(lock, "");
      return run(repo, args, options).finally(() => rmSync(lock, { force: true }));
    });

    expect(await land()).toMatchObject({ mode: "merge" });
    expect(await isSigned(dir, "main")).toBe(true);
    expect(timesAsked()).toBe(1);
  });

  it("keeps an edit the person made in the folder, and merges nothing", async () => {
    const { dir, from, land } = await project({ whileSigning: "echo mine > $DIR/chart.md" });

    await expect(land()).rejects.toThrow(/^The repository has uncommitted changes/);
    expect(await git(dir, ["rev-parse", "main"])).toBe(from);
    expect(readFileSync(join(dir, "chart.md"), "utf8")).toBe("mine\n");
  });

  it("merges into main, not into a branch the person switched the folder to", async () => {
    const { dir, from, head, land, timesAsked } = await project({
      whileSigning: "git -C $DIR checkout --quiet -b ideas",
    });

    await land();
    expect(await parentsOf(dir, "main")).toEqual([from, head]);
    expect(await isSigned(dir, "main")).toBe(true);
    expect(await git(dir, ["rev-parse", "ideas"])).toBe(from);
    expect(await git(dir, ["symbolic-ref", "--short", "HEAD"])).toBe("ideas");
    expect(await git(dir, ["status", "--porcelain"])).toBe('?? "my draft.md"');
    expect(timesAsked()).toBe(1);
  });

  it.each(["signs", "has no key"] as const)(
    "merges nothing once the person switched the folder, by a git before 2.38 whose signer %s",
    async (signer) => {
      const { dir, from, land } = await project({
        place: "in the folder, by a git before 2.38",
        signer,
        whileSigning: "git -C $DIR checkout --quiet -b ideas",
      });
      const before = await folderOf(dir);

      await expect(land()).rejects.toThrow();
      expect(await folderOf(dir)).toEqual({ ...before, head: "refs/heads/ideas" });
      expect(await git(dir, ["rev-parse", "ideas"])).toBe(from);
    },
  );

  it("does not move the branch once the person has it checked out", async () => {
    const { dir, from, land } = await project({
      place: "beside the folder",
      whileSigning: "git -C $DIR checkout --quiet main",
    });

    await expect(land()).rejects.toThrow("main is checked out at");
    expect(await git(dir, ["rev-parse", "main"])).toBe(from);
    expect(await git(dir, ["status", "--porcelain"])).toBe('?? "my draft.md"');
  });

  it("signs again on the commit another program moved the branch to", async () => {
    const { dir, head, land } = await project({
      place: "beside the folder",
      whileSigning: `[ $(wc -l < "$(dirname "$0")/asked") -gt 1 ] || git -C $DIR update-ref refs/heads/main "$(git -C $DIR -c user.name=Test -c user.email=test@localhost commit-tree -p main -m theirs 'main^{tree}')"`,
    });

    await land();
    const [onto = "", merged] = await parentsOf(dir, "main");
    expect(await git(dir, ["log", "-1", "--format=%s", onto])).toBe("theirs");
    expect(merged).toBe(head);
    expect(await isSigned(dir, "main")).toBe(true);
  });
});
