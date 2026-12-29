import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../../tests/helpers/scratchDirs";
import { chromeArguments } from "./chromeArguments";
import { chromeCacheFolder, chromeMajor, chromeTooOld, removeCachesOutside } from "./chromeEngine";

describe("installed browser compatibility", () => {
  it("reads the version from either Chromium product response", () => {
    expect(chromeMajor("Chrome/157.0.8103.51")).toBe(157);
    expect(chromeMajor("Edg/157.0.4341.60")).toBe(157);
    expect(chromeMajor("unknown")).toBeUndefined();
  });

  // Outside issue #550: on a Mac, Chrome 155 and older draw nothing in a window created
  // minimized, as every task browser's is, so its page never reaches a picture; 156 draws it.
  it("refuses a Mac's Chrome or Edge older than 156", () => {
    expect(chromeTooOld("Chrome/140.0.7339.185", "darwin")).toBe(true);
    expect(chromeTooOld("Chrome/155.0.8059.84", "darwin")).toBe(true);
    expect(chromeTooOld("Edg/140.0.3485.54", "darwin")).toBe(true);
    expect(chromeTooOld("Chrome/156.0.8078.80", "darwin")).toBe(false);
    expect(chromeTooOld("Edg/157.0.4341.60", "darwin")).toBe(false);
  });

  it("keeps driving Chrome 135 and newer on Linux and Windows", () => {
    for (const platform of ["linux", "win32"] as const) {
      expect(chromeTooOld("Chrome/140.0.7339.185", platform)).toBe(false);
      expect(chromeTooOld("Chrome/135.0.7049.42", platform)).toBe(false);
      expect(chromeTooOld("Chrome/134.0.6998.165", platform)).toBe(true);
    }
  });

  it("starts Edge with a private pipe and a guarded, isolated profile", () => {
    const args = chromeArguments(
      "/scratch/task-browser-edge-kept",
      "darwin",
      "127.0.0.1:8123",
      "edge",
    );
    expect(args).toEqual(
      expect.arrayContaining([
        "--remote-debugging-pipe",
        "--user-data-dir=/scratch/task-browser-edge-kept",
        "--disk-cache-dir=/scratch/task-browser-edge-kept",
        "--proxy-server=127.0.0.1:8123",
        "--proxy-bypass-list=<-loopback>",
      ]),
    );
  });
});

// INF-16035: on a Mac, and on Linux under ~/.config, Chrome kept a profile's
// disk cache in the cache folder, outside the profile the files command
// refuses, and a fresh profile's stayed there after its folder went.
describe("the disk cache Chrome keeps outside a profile", () => {
  it("finds it where Chrome keeps it: the profile's path under the cache folder", () => {
    expect(
      chromeCacheFolder(
        "/Users/sam/Library/Application Support/infinitary/task-browser-chrome-kept",
        "darwin",
        { CFFIXED_USER_HOME: "/Users/sam" },
      ),
    ).toBe("/Users/sam/Library/Caches/infinitary/task-browser-chrome-kept");
    expect(
      chromeCacheFolder("/home/sam/.config/infinitary/work/chromium/task-browser-edge", "linux", {
        HOME: "/home/sam",
      }),
    ).toBe("/home/sam/.cache/infinitary/work/chromium/task-browser-edge");
    expect(
      chromeCacheFolder("/data/config/infinitary/task-browser-profiles/chrome-1", "linux", {
        HOME: "/home/sam",
        XDG_CONFIG_HOME: "/data/config",
        XDG_CACHE_HOME: "/data/cache",
      }),
    ).toBe("/data/cache/infinitary/task-browser-profiles/chrome-1");
  });

  it("finds none where Chrome keeps it inside the profile", () => {
    // Windows always does, and elsewhere a profile outside the app data folder does.
    expect(
      chromeCacheFolder(
        "C:\\Users\\sam\\AppData\\Roaming\\infinitary\\task-browser-chrome",
        "win32",
        {},
      ),
    ).toBeUndefined();
    expect(
      chromeCacheFolder("/tmp/run/task-browser-chrome-kept", "darwin", {
        CFFIXED_USER_HOME: "/Users/sam",
      }),
    ).toBeUndefined();
    expect(
      chromeCacheFolder("/home/sam/.config-old/task-browser-chrome", "linux", {
        HOME: "/home/sam",
      }),
    ).toBeUndefined();
    expect(
      chromeCacheFolder("/Users/sam/Library/Application Support", "darwin", {
        CFFIXED_USER_HOME: "/Users/sam",
      }),
    ).toBeUndefined();
    // One folder for both: the cache's path is the profile's own, never removed.
    expect(
      chromeCacheFolder("/home/sam/.local/share/infinitary/task-browser-chrome-kept", "linux", {
        HOME: "/home/sam",
        XDG_CONFIG_HOME: "/home/sam/.local/share",
        XDG_CACHE_HOME: "/home/sam/.local/share",
      }),
    ).toBeUndefined();
  });

  it("removes the caches of the profiles it names, and nothing else in the cache folder", async () => {
    const home = scratchDir("chrome-caches-");
    const data = join(home, "Library", "Application Support", "infinitary");
    const caches = join(home, "Library", "Caches", "infinitary");
    // The cache folder as Chrome and the app left it on a Mac.
    const files = {
      kept: join(caches, "task-browser-chrome-kept", "Default", "Cache", "Cache_Data", "data_0"),
      code: join(caches, "task-browser-chrome-kept", "Default", "Code Cache", "js", "index"),
      fresh: join(
        caches,
        "task-browser-profiles",
        "chrome-7b1d",
        "Default",
        "Cache",
        "Cache_Data",
        "index",
      ),
      git: join(caches, "bundled-git", "git"),
      other: join(caches, "crewmates", "5d0c2e7b", "notes"),
    };
    for (const file of Object.values(files)) {
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, "x");
    }
    await removeCachesOutside(
      [join(data, "task-browser-chrome-kept"), join(data, "task-browser-profiles")],
      "darwin",
      { CFFIXED_USER_HOME: home },
    );
    expect(readdirSync(caches).sort()).toEqual(["bundled-git", "crewmates"]);
    expect(existsSync(files.git)).toBe(true);
    expect(existsSync(files.other)).toBe(true);
  });
});
