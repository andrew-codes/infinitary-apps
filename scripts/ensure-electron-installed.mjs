#!/usr/bin/env node
// Electron 43's published npm tarball dropped the `postinstall` lifecycle
// script that used to download Electron.app: the registry metadata still
// lists `scripts.postinstall = node install.js`, but the tarball's own
// package.json has no `scripts` field at all, only `bin` entries (`electron`,
// `install-electron`). pnpm therefore has no lifecycle hook to run for the
// electron package, so a plain `pnpm install` leaves node_modules/electron
// with just the Node wrapper and no binary - anything that reads its
// dist/path.txt directly (electron-vite's dev/build) fails with
// "Electron uninstall" instead of self-healing.
//
// Run electron's own installer (install.js, aka the `install-electron` bin)
// here rather than reimplementing the download. It already no-ops fast
// (no network) once dist/ matches the installed version, so this step stays
// cheap on every repeat install.
//
// The installer caches Electron's zip but unpacks it again for every working
// copy, about 300 MB each. On a Mac the first unpacked dist/ of a version is
// therefore kept under ~/Library/Caches and every later install clones it
// (scripts/clone-or-copy.ts), so the copies share its blocks. Elsewhere most
// disks cannot clone, and the kept tree would only be one more full copy.
import { createRequire } from "node:module";
import { spawnSync as nodeSpawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cloneOrCopy } from "./clone-or-copy.ts";

/** What the installer leaves in the package. path.txt comes last: with it in place the installer reads the package as installed. */
const UNPACKED = ["dist", "electron.d.ts", "path.txt"];

/** The installer's own settings for another platform, chip or folder: such an install is not the one kept. */
const OVERRIDES = [
  "ELECTRON_INSTALL_PLATFORM",
  "ELECTRON_INSTALL_ARCH",
  "ELECTRON_OVERRIDE_DIST_PATH",
  "npm_config_platform",
  "npm_config_arch",
];

const UNUSED_TREE_MS = 14 * 24 * 60 * 60 * 1000;

export function resolveElectronDir(cwd = process.cwd()) {
  const require = createRequire(join(cwd, "package.json"));
  return dirname(require.resolve("electron/package.json"));
}

/** Clones the installed files of `from` into `to`, replacing what a broken install left there. */
function place(from, to) {
  for (const name of UNPACKED) {
    const target = join(to, name);
    if (name === "electron.d.ts" && !existsSync(join(from, name))) continue;
    const partial = `${target}.${process.pid}.partial`;
    rmSync(partial, { recursive: true, force: true });
    cloneOrCopy(join(from, name), partial);
    rmSync(target, { recursive: true, force: true });
    renameSync(partial, target);
  }
}

/** Keeps `electronDir`'s freshly unpacked Electron at `tree`; two installs may do so at once, and the first stays. */
function keep(electronDir, tree) {
  const partial = `${tree}.${process.pid}.partial`;
  try {
    rmSync(partial, { recursive: true, force: true });
    mkdirSync(partial, { recursive: true });
    place(electronDir, partial);
    if (!existsSync(tree)) renameSync(partial, tree);
  } catch (error) {
    if (!existsSync(tree)) {
      console.warn(
        `[infinitary] Electron could not be kept for other working copies: ${error.message}`,
      );
    }
  }
  rmSync(partial, { recursive: true, force: true });
}

function removeUnusedTrees(cacheDir, now) {
  for (const name of existsSync(cacheDir) ? readdirSync(cacheDir) : []) {
    const tree = join(cacheDir, name);
    const age = now - (statSync(tree, { throwIfNoEntry: false })?.mtimeMs ?? now);
    if (age > UNUSED_TREE_MS) rmSync(tree, { recursive: true, force: true });
  }
}

export function ensureElectronInstalled(
  electronDir,
  {
    spawnSync = nodeSpawnSync,
    platform = process.platform,
    cacheDir = join(homedir(), "Library", "Caches", "infinitary", "electron"),
  } = {},
) {
  const { version } = JSON.parse(readFileSync(join(electronDir, "package.json"), "utf8"));
  const shares = platform === "darwin" && !OVERRIDES.some((name) => process.env[name]);
  const tree = join(cacheDir, `${version}-${platform}-${process.arch}`);
  const unpacks = !existsSync(join(electronDir, "path.txt"));
  if (shares && unpacks && existsSync(tree)) {
    try {
      place(tree, electronDir);
      const now = new Date();
      utimesSync(tree, now, now);
    } catch (error) {
      // The installer below sees no complete install and unpacks its own, which is then kept instead.
      rmSync(tree, { recursive: true, force: true });
      console.warn(`[infinitary] Electron could not be cloned: ${error.message}`);
    }
  }

  const result = spawnSync(process.execPath, [join(electronDir, "install.js")], {
    stdio: "inherit",
  });

  if (result.error || result.status !== 0) {
    const reason = result.error
      ? result.error.message
      : result.status !== null
        ? `exit code ${result.status}`
        : `signal ${result.signal}`;
    console.error(
      `[infinitary] Electron binary could not be downloaded (electron's installer failed: ${reason}). ` +
        "pnpm install cannot finish without a runnable Electron binary - check network access and re-run `pnpm install`.",
    );
    return 1;
  }

  // Only what the installer just unpacked is kept: `pnpm dev` signs an older dist/ in place.
  if (shares && unpacks && !existsSync(tree) && existsSync(join(electronDir, "path.txt"))) {
    keep(electronDir, tree);
  }
  if (shares) removeUnusedTrees(cacheDir, Date.now());
  return 0;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  process.exit(ensureElectronInstalled(resolveElectronDir()));
}
