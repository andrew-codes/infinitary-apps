import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type HomeCopySystem, homeCopyPlaced, homeSelfUpdate, placeHomeCopy } from "./homeCopy";

// #1605: a first mate moved onto a Mac whose work keeps a copy in its data folder starts from a
// copy in that account's ~/Applications, which can update itself (docs/devices.md, "The first
// mate's copy on a Mac"). The Mac's ditto, xattr and plutil are stood in by files in each bundle.

/** A bundle as a folder whose files stand in for its version and receipt. */
function bundle(path: string, version: string, receipt?: string): string {
  mkdirSync(join(path, "Contents"), { recursive: true });
  writeFileSync(join(path, "Contents", "version"), version);
  if (receipt) writeFileSync(join(path, "Contents", "receipt"), receipt);
  return path;
}

function system(fails?: "copy" | "mark"): HomeCopySystem & { copies: string[] } {
  const copies: string[] = [];
  const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : null);
  return {
    copies,
    copy: async (from, to) => {
      if (fails === "copy") throw new Error("ditto: No space left on device");
      copies.push(from);
      bundle(to, read(join(from, "Contents", "version")) ?? "");
    },
    mark: async (at) => {
      if (fails === "mark") throw new Error("xattr: Operation not permitted");
      writeFileSync(join(at, "Contents", "receipt"), "direct");
    },
    version: async (at) => read(join(at, "Contents", "version")),
    receipt: async (at) =>
      read(join(at, "Contents", "receipt")) === "direct" ? "direct" : "unknown",
  };
}

function mac() {
  const root = scratchDir("infinitary-home-copy-");
  const homeDir = join(root, "home");
  mkdirSync(homeDir, { recursive: true });
  const kept = bundle(join(root, "work", "app", "Infinitary.app"), "0.8.20");
  return { homeDir, kept, placed: join(homeDir, "Applications", "Infinitary.app") };
}

describe("the copy a first mate moved onto a Mac starts from", () => {
  it("places the kept copy in ~/Applications, marked as a disk image's, leaving nothing beside it", async () => {
    const { homeDir, kept, placed } = mac();
    const tools = system();
    const lines: string[] = [];
    expect(await placeHomeCopy({ kept, homeDir, system: tools, log: (l) => lines.push(l) })).toBe(
      placed,
    );
    expect(await tools.receipt(placed)).toBe("direct");
    expect(await tools.version(placed)).toBe("0.8.20");
    expect(readdirSync(join(homeDir, "Applications"))).toEqual(["Infinitary.app"]);
    expect(lines).toEqual([]);
    // Once placed, Start at login and a later start name it without placing it again.
    expect(await homeCopyPlaced(kept, homeDir)).toBe(placed);
  });

  it("keeps a newer copy there, which the first mate updated itself, and a confirmed copy of the same version", async () => {
    const { homeDir, kept, placed } = mac();
    bundle(placed, "0.8.21", "direct");
    const tools = system();
    expect(await placeHomeCopy({ kept, homeDir, system: tools, log: () => {} })).toBe(placed);
    expect(await tools.version(placed)).toBe("0.8.21");
    const same = mac();
    bundle(same.placed, "0.8.20", "direct");
    expect(
      await placeHomeCopy({ kept: same.kept, homeDir: same.homeDir, system: tools, log: () => {} }),
    ).toBe(same.placed);
    expect(tools.copies).toEqual([]);
  });

  it("replaces an older copy there, and an unconfirmed one of the same version", async () => {
    for (const [version, receipt] of [
      ["0.8.19", "direct"],
      ["0.8.20", undefined],
    ] as const) {
      const { homeDir, kept, placed } = mac();
      bundle(placed, version, receipt);
      const tools = system();
      expect(await placeHomeCopy({ kept, homeDir, system: tools, log: () => {} })).toBe(placed);
      expect(tools.copies).toEqual([kept]);
      expect(await tools.version(placed)).toBe("0.8.20");
      expect(await tools.receipt(placed)).toBe("direct");
      expect(readdirSync(join(homeDir, "Applications"))).toEqual(["Infinitary.app"]);
    }
  });

  it("answers null and logs why when the copy cannot be placed, keeping the copy there as it was", async () => {
    for (const fails of ["copy", "mark"] as const) {
      const { homeDir, kept, placed } = mac();
      bundle(placed, "0.8.19", "direct");
      const lines: string[] = [];
      const tools = system(fails);
      expect(
        await placeHomeCopy({ kept, homeDir, system: tools, log: (l) => lines.push(l) }),
      ).toBeNull();
      expect(lines).toHaveLength(1);
      expect(await tools.version(placed)).toBe("0.8.19");
      expect(readdirSync(join(homeDir, "Applications"))).toEqual(["Infinitary.app"]);
    }
  });

  it("places nothing for a copy that is no Mac bundle, or where nothing is kept", async () => {
    const { homeDir } = mac();
    const tools = system();
    for (const kept of [
      null,
      join(homeDir, "Infinitary.AppImage"),
      join(homeDir, "Infinitary.exe"),
    ]) {
      expect(await placeHomeCopy({ kept, homeDir, system: tools, log: () => {} })).toBeNull();
      expect(await homeCopyPlaced(kept, homeDir)).toBe(kept);
      expect(await homeSelfUpdate(kept, homeDir)).toBeUndefined();
    }
    expect(tools.copies).toEqual([]);
  });

  it("tells the Ready list the first mate could not update itself only where ~/Applications cannot be written", async () => {
    const { homeDir, kept, placed } = mac();
    const all = async () => true;
    const none = async () => false;
    expect(await homeSelfUpdate(kept, homeDir, all)).toBe(true);
    expect(await homeSelfUpdate(kept, homeDir, none)).toBe(false);
    // Neither the home folder nor Applications there yet: the nearest folder that is decides.
    expect(await homeSelfUpdate(kept, join(homeDir, "absent"), async (at) => at === homeDir)).toBe(
      true,
    );
    bundle(placed, "0.8.20", "direct");
    expect(await homeSelfUpdate(kept, homeDir, async (at) => at !== placed)).toBe(false);
    expect(await homeSelfUpdate(kept, homeDir, all)).toBe(true);
  });
});
