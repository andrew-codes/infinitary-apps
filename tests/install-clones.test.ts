import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { cloneOrCopy } from "../scripts/clone-or-copy.ts";
import {
  ARCHES,
  type Arch,
  cachedTreeDir,
  ensureBundledGit,
  type ManifestEntry,
  unpackTree,
} from "../scripts/ensure-bundled-git.ts";
import { hostEnv } from "../src/core/hostEnv";
import { unsharedBytes as privateBytes } from "../src/core/workspace/macFiles";
import { scratchDir } from "./helpers/scratchDirs";

/**
 * `pnpm install` places the app's git (vendor/git), the ONNX runtime files
 * (src/renderer/src/generated/ort) and Electron in every working copy of this
 * project. On a Mac each one is an APFS clone, so the copies share those
 * blocks instead of each holding its own; where cloning cannot run, a plain
 * copy lands.
 * These run the install steps against real files and, on a Mac, read APFS's
 * own count of the bytes a file shares with no clone.
 */

const repoRoot = join(__dirname, "..");
const isMac = process.platform === "darwin";
const MIB = 1024 * 1024;

function plantFolder(dir: string): Buffer {
  const program = randomBytes(MIB);
  mkdirSync(join(dir, "bin"), { recursive: true });
  mkdirSync(join(dir, "share"), { recursive: true });
  writeFileSync(join(dir, "bin", "tool"), program);
  chmodSync(join(dir, "bin", "tool"), 0o755);
  writeFileSync(join(dir, "share", "readme"), "nested\n");
  symlinkSync("../bin/tool", join(dir, "share", "tool"));
  return program;
}

function expectSameFolder(copy: string, program: Buffer): void {
  expect(readFileSync(join(copy, "bin", "tool")).equals(program)).toBe(true);
  expect(statSync(join(copy, "bin", "tool")).mode & 0o111).toBe(0o111);
  expect(readFileSync(join(copy, "share", "readme"), "utf8")).toBe("nested\n");
  expect(readlinkSync(join(copy, "share", "tool"))).toBe("../bin/tool");
}

describe("cloneOrCopy", () => {
  it("copies a folder whole, links kept as links, sharing the program's blocks on a Mac", async () => {
    const dir = scratchDir("infinitary-clone-");
    const program = plantFolder(join(dir, "source"));

    cloneOrCopy(join(dir, "source"), join(dir, "copy"));

    expectSameFolder(join(dir, "copy"), program);
    if (isMac) expect(await privateBytes(join(dir, "copy", "bin", "tool"))).toBe(0);
  });

  it("lands a plain copy when cloning cannot run", async () => {
    const dir = scratchDir("infinitary-clone-");
    const program = plantFolder(join(dir, "source"));

    cloneOrCopy(join(dir, "source"), join(dir, "copy"), { cp: "/usr/bin/false" });

    expectSameFolder(join(dir, "copy"), program);
    if (isMac) expect(await privateBytes(join(dir, "copy", "bin", "tool"))).toBeGreaterThan(0);
  });

  it("refuses a target that already exists", () => {
    const dir = scratchDir("infinitary-clone-");
    plantFolder(join(dir, "source"));
    mkdirSync(join(dir, "copy"));

    expect(() => cloneOrCopy(join(dir, "source"), join(dir, "copy"))).toThrow(/already exists/);
  });
});

/**
 * A stand-in for one of dugite's macOS archives: git's own programs, two it
 * prunes (git-lfs, Git Credential Manager) and a link between programs.
 */
function plantArchive(cacheDir: string, arch: Arch): ManifestEntry & { git: Buffer } {
  const tree = scratchDir("infinitary-git-archive-");
  const git = randomBytes(MIB);
  const core = join(tree, "libexec", "git-core");
  mkdirSync(join(tree, "bin"), { recursive: true });
  mkdirSync(core, { recursive: true });
  writeFileSync(join(tree, "bin", "git"), git);
  chmodSync(join(tree, "bin", "git"), 0o755);
  writeFileSync(join(core, "git-remote-http"), "remote\n");
  writeFileSync(join(core, "git-lfs"), "lfs\n");
  writeFileSync(join(core, "git-credential-manager"), "gcm\n");
  symlinkSync("../../bin/git", join(core, "git-upload-pack"));
  mkdirSync(cacheDir, { recursive: true });
  const name = `fixture-git-${arch}.tar.gz`;
  const packed = spawnSync("/usr/bin/tar", ["-czf", join(cacheDir, name), "-C", tree, "."]);
  expect(packed.status).toBe(0);
  const checksum = createHash("sha256")
    .update(readFileSync(join(cacheDir, name)))
    .digest("hex");
  // Nothing answers here: a download attempt fails the run instead of reaching out.
  return { name, url: "http://127.0.0.1:9/unreachable", checksum, git };
}

function plantArchives(cacheDir: string) {
  const archives = new Map(ARCHES.map((arch) => [arch, plantArchive(cacheDir, arch)]));
  const entryFor = (arch: Arch) => {
    const archive = archives.get(arch);
    if (!archive) throw new Error(`no archive for ${arch}`);
    return archive;
  };
  return { entryFor };
}

function expectPlacedGit(vendorDir: string, arch: Arch, entry: ManifestEntry & { git: Buffer }) {
  const tree = join(vendorDir, `darwin-${arch}`);
  expect(readFileSync(join(tree, "bin", "git")).equals(entry.git)).toBe(true);
  expect(statSync(join(tree, "bin", "git")).mode & 0o111).toBe(0o111);
  expect(readdirSync(join(tree, "libexec", "git-core")).sort()).toEqual([
    "git-remote-http",
    "git-upload-pack",
  ]);
  expect(readlinkSync(join(tree, "libexec", "git-core", "git-upload-pack"))).toBe("../../bin/git");
  expect(readFileSync(join(tree, ".infinitary-source"), "utf8")).toBe(
    `${entry.name} ${entry.checksum}\n`,
  );
}

describe("ensure-bundled-git.ts", () => {
  it("unpacks each archive once and clones its pruned tree into every working copy", async () => {
    const cacheDir = scratchDir("infinitary-git-cache-");
    const { entryFor } = plantArchives(cacheDir);
    const first = join(scratchDir("infinitary-copy-a-"), "vendor", "git");
    const second = join(scratchDir("infinitary-copy-b-"), "vendor", "git");

    await ensureBundledGit({ vendorDir: first, cacheDir, entryFor });
    // The second working copy needs neither the archive nor the network.
    for (const arch of ARCHES) rmSync(join(cacheDir, entryFor(arch).name));
    await ensureBundledGit({ vendorDir: second, cacheDir, entryFor });

    for (const arch of ARCHES) {
      expectPlacedGit(first, arch, entryFor(arch));
      expectPlacedGit(second, arch, entryFor(arch));
      expect(existsSync(join(cachedTreeDir(entryFor(arch), cacheDir), "bin", "git"))).toBe(true);
      if (isMac) {
        expect(await privateBytes(join(first, `darwin-${arch}`, "bin", "git"))).toBe(0);
        expect(await privateBytes(join(second, `darwin-${arch}`, "bin", "git"))).toBe(0);
      }
    }
  });

  it("leaves a placed tree alone and replaces one stamped for another archive", async () => {
    const cacheDir = scratchDir("infinitary-git-cache-");
    const { entryFor } = plantArchives(cacheDir);
    const vendorDir = join(scratchDir("infinitary-copy-"), "vendor", "git");
    await ensureBundledGit({ vendorDir, cacheDir, entryFor });
    const placed = statSync(join(vendorDir, "darwin-arm64", "bin", "git")).ino;
    writeFileSync(join(vendorDir, "darwin-x64", ".infinitary-source"), "an-older-archive 0\n");

    await ensureBundledGit({ vendorDir, cacheDir, entryFor });

    expect(statSync(join(vendorDir, "darwin-arm64", "bin", "git")).ino).toBe(placed);
    expectPlacedGit(vendorDir, "x64", entryFor("x64"));
    expect(readdirSync(vendorDir).sort()).toEqual(["darwin-arm64", "darwin-x64"]);
  });

  it("keeps the cached tree another install placed first", () => {
    const cacheDir = scratchDir("infinitary-git-cache-");
    const { entryFor } = plantArchives(cacheDir);
    const entry = entryFor("arm64");
    const tree = cachedTreeDir(entry, cacheDir);
    unpackTree(join(cacheDir, entry.name), entry, tree);
    const placed = statSync(join(tree, "bin", "git")).ino;

    unpackTree(join(cacheDir, entry.name), entry, tree);

    expect(statSync(join(tree, "bin", "git")).ino).toBe(placed);
    expect(readdirSync(join(cacheDir, "trees"))).toEqual([entry.name.replace(/\.tar\.gz$/, "")]);
  });
});

type OrtAssets = {
  FILES: string[];
  ortDist: () => string;
  copyOrtAssets: (options: { outDir: string }) => string;
};

describe("copy-ort-assets.mjs", () => {
  it("places the installed runtime files over the last run's, cloned on a Mac", async () => {
    const script = pathToFileURL(join(repoRoot, "scripts", "copy-ort-assets.mjs")).href;
    const { FILES, ortDist, copyOrtAssets } = (await import(script)) as OrtAssets;
    const outDir = join(scratchDir("infinitary-ort-"), "generated", "ort");

    copyOrtAssets({ outDir });
    copyOrtAssets({ outDir });

    expect(readdirSync(outDir).sort()).toEqual([...FILES].sort());
    for (const file of FILES) {
      expect(readFileSync(join(outDir, file)).equals(readFileSync(join(ortDist(), file)))).toBe(
        true,
      );
      if (isMac) expect(await privateBytes(join(outDir, file))).toBe(0);
    }
  });
});

describe.runIf(isMac)("one unpacked Electron for every working copy", () => {
  /** An installer that unpacks 8 MB, counts its unpacks and, as Electron's own does, stops at a complete install. */
  const UNPACKS = `
    const fs = require("fs");
    const path = require("path");
    const at = (...names) => path.join(__dirname, ...names);
    if (fs.existsSync(at("path.txt")) && fs.existsSync(at("dist", "app", "binary"))) process.exit(0);
    fs.appendFileSync(at("unpacked.log"), "x");
    fs.mkdirSync(at("dist", "app"), { recursive: true });
    fs.writeFileSync(at("dist", "app", "binary"), require("crypto").randomBytes(8 << 20), { mode: 0o755 });
    fs.symlinkSync("binary", at("dist", "app", "current"));
    fs.writeFileSync(at("path.txt"), "app/binary");
  `;
  let folder: string;
  beforeEach(() => {
    folder = scratchDir("infinitary-electron-shared-");
  });

  /** The install's own step, with a home of its own for the kept trees. */
  const runStep = (project: string) =>
    spawnSync(process.execPath, [join(repoRoot, "scripts", "ensure-electron-installed.mjs")], {
      cwd: project,
      encoding: "utf8",
      env: { ...hostEnv(), HOME: join(folder, "home") },
    });

  function install(name: string, version = "1.0.0") {
    const project = join(folder, name);
    const electronDir = join(project, "node_modules", "electron");
    mkdirSync(electronDir, { recursive: true });
    writeFileSync(join(electronDir, "package.json"), JSON.stringify({ name: "electron", version }));
    writeFileSync(join(electronDir, "install.js"), UNPACKS);
    const result = runStep(project);
    expect(result.status, result.stderr).toBe(0);
    return {
      electronDir,
      binary: join(electronDir, "dist", "app", "binary"),
      unpacked: existsSync(join(electronDir, "unpacked.log")),
    };
  }
  const kept = () => join(folder, "home", "Library", "Caches", "infinitary", "electron");

  it("unpacks a version once and clones it into every later copy", async () => {
    const first = install("first");
    const second = install("second");
    expect([first.unpacked, second.unpacked]).toEqual([true, false]);
    expect(readFileSync(second.binary).equals(readFileSync(first.binary))).toBe(true);
    expect(statSync(second.binary).mode & 0o777).toBe(0o755);
    expect(readlinkSync(join(dirname(second.binary), "current"))).toBe("binary");
    expect(readFileSync(join(second.electronDir, "path.txt"), "utf8")).toBe("app/binary");
    // Every block is shared: with the kept tree, and through it with the other copy.
    expect(await privateBytes(first.binary)).toBe(0);
    expect(await privateBytes(second.binary)).toBe(0);
  });

  it("gives another version its own tree, and removes one no install used for two weeks", () => {
    install("first");
    const [old] = readdirSync(kept());
    const longAgo = new Date(Date.now() - 15 * 24 * 60 * 60 * 1000);
    utimesSync(join(kept(), old ?? ""), longAgo, longAgo);
    expect(install("second", "2.0.0").unpacked).toBe(true);
    expect(readdirSync(kept())).toEqual([(old ?? "").replace("1.0.0", "2.0.0")]);
  });

  it("unpacks its own when the kept tree lost files", () => {
    install("first");
    const [tree] = readdirSync(kept());
    rmSync(join(kept(), tree ?? "", "dist"), { recursive: true });
    const second = install("second");
    expect(second.unpacked).toBe(true);
    expect(existsSync(second.binary)).toBe(true);
    // What it unpacked is kept in the broken tree's place.
    expect(install("third").unpacked).toBe(false);
  });

  it("never keeps an Electron a working copy already had, which may be signed", () => {
    const first = install("first");
    rmSync(kept(), { recursive: true });
    writeFileSync(first.binary, "signed");
    expect(runStep(join(folder, "first")).status).toBe(0);
    expect(existsSync(kept())).toBe(false);
    expect(readFileSync(first.binary, "utf8")).toBe("signed");
  });
});
